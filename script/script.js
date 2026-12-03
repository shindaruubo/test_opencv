(() => {
    // =========================================================
    // 設定パラメータ（debug.js / check.js 基準）
    // =========================================================
    const FEATURES_JSON_URL = './features.json';
    const MAX_INPUT_SIDE = 450;     // 入力画像（カメラ含む）の長辺上限px
    const TARGET_CAM_ASPECT = 400 / 350;    // カメラ撮影の縦横比（プレビューと合わせる）
    const INPUT_MAX_FEATURES = 1000; // 入力側から抽出するORB点数（背景の映り込み対策で多めに設定。check.js完全一致なら500）
    const PAD = 40;                 // ORBの端31px無視対策の余白
    const PAD_COLOR = '#000000';
    const RATIO_THRESHOLD = 0.75;   // Lowe's Ratio Test の閾値
    const MIN_MATCH_COUNT = 5;      // 最低一致点数

    // =========================================================
    // DOM要素の取得
    // =========================================================
    const statusEl = document.getElementById('status');
    const jsonStatusEl = document.getElementById('json-status');
    const debugBtn = document.getElementById('debug-btn');

    const video = document.getElementById('video');
    const guideBox = document.getElementById('guide-box');
    const cameraMsgEl = document.getElementById('camera-msg');
    const snapBtn = document.getElementById('snap');

    const fileInput = document.getElementById('file_input');
    const pasteCanvas = document.getElementById('paste_canvas');

    const resultAreaEl = document.getElementById('result-area');
    const judgeResultEl = document.getElementById('judgeResult');
    const scrollTopBtn = document.getElementById('scroll-top-btn');
    const modeToggleBtn = document.getElementById('mode-toggle-btn');
    const zoomBtns = document.querySelectorAll('.zoom-btn');

    // 実験段階の機能
    // もう要らないのでコメントアウト
    //const pastedMetaEl = document.getElementById('pastedMeta');
    //const pastedCanvas = document.getElementById('pastedCanvas');

    // =========================================================
    // 状態管理
    // =========================================================
    let savedFeaturesList = [];
    let isCvReady = false;
    let isJsonReady = false;
    let debugflg = true; // true: PAD=40 + 白黒マスクあり / false: 余白なし
    let lastInputCanvas = null; // デバッグトグル時の再計算用
    let currentStream = null; // カメラ停止用に保持
    let currentMode = detectMobileDevice() ? 'mobile' : 'pc';
    let cameraZoom = 1.0;

    // =========================================================
    // 初期化処理（OpenCV.js と ./features.json を並列で待機）
    // =========================================================
    const cvReady = (async () => {
        if (typeof cv === 'undefined') {
            throw new Error('OpenCV.js が見つかりません');
        }
        if (cv instanceof Promise) {
            cv = await cv;
        } else if (!cv.Mat) {
            await new Promise((resolve) => {
                const prev = cv.onRuntimeInitialized;
                cv.onRuntimeInitialized = () => {
                    if (prev) prev();
                    resolve();
                };
            });
        }
        isCvReady = true;
    })();

    const jsonReady = (async () => {
        try {
            const res = await fetch(`${FEATURES_JSON_URL}?t=${Date.now()}`, {
                cache: 'no-store'
            });
            if (!res.ok) {
                throw new Error(`HTTP ${res.status}`);
            }
            const parsed = await res.json();
            if (!Array.isArray(parsed) || parsed.length === 0) {
                throw new Error('JSONの中身が空、または配列形式ではありません');
            }
            savedFeaturesList = parsed;
            isJsonReady = true;
            // 成功時は裏側を意識させないため表示しない
            if (jsonStatusEl) {
                jsonStatusEl.style.display = 'none';
            }
        } catch (err) {
            console.error(err);
            if (jsonStatusEl) {
                jsonStatusEl.style.display = 'none';
            }
        }
    })();

    const allReady = Promise.all([cvReady, jsonReady]).then(() => {
        if (isCvReady && isJsonReady) {
            statusEl.textContent = currentMode === 'mobile'
                ? '準備完了！カメラで地図を撮影してください。'
                : '準備完了！画像を貼り付け（Ctrl+V）または選択してください。';
        } else if (isCvReady && !isJsonReady) {
            statusEl.textContent = '地図データの読み込みに失敗しました。ページを再読み込みしてください。';
        }
    }).catch((err) => {
        console.error(err);
        statusEl.textContent = '初期化エラー: ' + (err.message || err);
    });

    // =========================================================
    // カメラの起動（スマホは強制的に背面、PCは通常カメラ）
    // =========================================================
    async function startCamera() {
        if (currentStream) return; // 既に起動済みなら何もしない
        cameraMsgEl.style.display = 'none';
        snapBtn.disabled = false;

        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
            showCameraWarning('このブラウザ/環境ではカメラを利用できません（下部の切替ボタンから画像選択を使えます）。');
            snapBtn.disabled = true;
            return;
        }

        try {
            const stream = await navigator.mediaDevices.getUserMedia({
                video: {
                    facingMode: { exact: 'environment' },
                    width: { ideal: 1920 },
                    height: { ideal: 1080 }
                },
                audio: false
            });
            currentStream = stream;
            video.srcObject = stream;
        } catch (err) {
            try {
                const stream = await navigator.mediaDevices.getUserMedia({
                    video: {
                        width: { ideal: 1920 },
                        height: { ideal: 1080 }
                    },
                    audio: false
                });
                currentStream = stream;
                video.srcObject = stream;
            } catch (err2) {
                showCameraWarning('カメラを起動できませんでした（' + err2.message + '）。下のボタンで貼り付けモードに切替できます。');
                snapBtn.disabled = true;
            }
        }
    }

    // 初期表示モードを適用（スマホならカメラ起動、PCならペースト画面のみ）
    applyMode(currentMode);

    function showCameraWarning(msg) {
        cameraMsgEl.textContent = msg;
        cameraMsgEl.style.display = 'block';
    }

    function detectMobileDevice() {
        if (navigator.userAgentData && typeof navigator.userAgentData.mobile === 'boolean') {
            return navigator.userAgentData.mobile;
        }
        const ua = navigator.userAgent || '';
        const isTouchMac = navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1; // iPadOS対策
        return /iPhone|iPad|iPod|Android/i.test(ua) || isTouchMac;
    }

    function stopCamera() {
        if (currentStream) {
            currentStream.getTracks().forEach((track) => track.stop());
            currentStream = null;
        }
        video.srcObject = null;
        video.style.width = '';
        video.style.height = '';
    }

    // スクロール後に object-fit:cover が崩れる対策 ＋ デジタルズーム反映
    // video要素自体の縦横比をカメラ映像と同じ比率にして中央配置する
    function fitVideoToStage() {
        const vw = video.videoWidth;
        const vh = video.videoHeight;
        const stage = video.parentElement;
        if (!vw || !vh || !stage) return;

        const sw = stage.clientWidth;
        const sh = stage.clientHeight;
        if (!sw || !sh) return;

        const videoAspect = vw / vh;
        const stageAspect = sw / sh;

        if (videoAspect < stageAspect) {
            // 縦長映像（スマホ縦持ち等）→ 横幅100%・高さをはみ出させる（× ズーム倍率）
            video.style.width = `${100 * cameraZoom}%`;
            video.style.height = `${(stageAspect / videoAspect) * 100 * cameraZoom}%`;
        } else {
            // 横長映像（PC等）→ 高さ100%・横幅をはみ出させる（× ズーム倍率）
            video.style.height = `${100 * cameraZoom}%`;
            video.style.width = `${(videoAspect / stageAspect) * 100 * cameraZoom}%`;
        }
    }

    function setCameraZoom(zoom) {
        cameraZoom = zoom;
        zoomBtns.forEach((btn) => {
            btn.classList.toggle('is-active', Number(btn.dataset.zoom) === zoom);
        });
        fitVideoToStage();
    }

    zoomBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
            const zoom = Number(btn.dataset.zoom);
            if (zoom > 0) {
                setCameraZoom(zoom);
            }
        });
    });

    video.addEventListener('loadedmetadata', fitVideoToStage);
    video.addEventListener('resize', fitVideoToStage);
    window.addEventListener('resize', fitVideoToStage);

    let isResumingCamera = false;

    // スリープ復帰・バックグラウンド復帰時にカメラ映像とサイズ補正をリフレッシュ
    async function handleCameraResume() {
        if (currentMode !== 'mobile' || isResumingCamera) return;
        isResumingCamera = true;

        try {
            const track = currentStream?.getVideoTracks?.()[0];

            if (!track || track.readyState !== 'live' || track.muted) {
                // スリープ中にOS側でカメラが切断・ミュートされていた場合は再取得
                stopCamera();
                await startCamera();
            } else {
                // ストリームは生きているが描画が崩れた場合：srcObjectを付け直して描画レイヤーを再構築
                const stream = currentStream;
                video.srcObject = null;
                video.srcObject = stream;
                try {
                    await video.play();
                } catch (_) {
                    // autoplayで自動再生される場合は無視
                }
            }

            fitVideoToStage();
            setTimeout(fitVideoToStage, 300);
        } finally {
            isResumingCamera = false;
        }
    }

    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
            handleCameraResume();
        }
    });

    window.addEventListener('pageshow', (e) => {
        if (e.persisted) {
            handleCameraResume();
        }
    });

    async function applyMode(mode) {
        currentMode = mode;
        document.body.classList.remove('mode-mobile', 'mode-pc');
        document.body.classList.add(mode === 'mobile' ? 'mode-mobile' : 'mode-pc');

        if (mode === 'mobile') {
            if (modeToggleBtn) modeToggleBtn.textContent = '📋 PC用（貼り付け）に切替';
            await startCamera();
            if (isCvReady && isJsonReady) {
                statusEl.textContent = '準備完了！カメラで地図を撮影してください。';
            }
        } else {
            if (modeToggleBtn) modeToggleBtn.textContent = '📷 スマホ用（カメラ）に切替';
            stopCamera();
            if (isCvReady && isJsonReady) {
                statusEl.textContent = '準備完了！画像を貼り付け（Ctrl+V）または選択してください。';
            }
        }
    }

    if (modeToggleBtn) {
        modeToggleBtn.addEventListener('click', () => {
            applyMode(currentMode === 'mobile' ? 'pc' : 'mobile');
        });
    }

    // =========================================================
    // ソース側キャンバスの初期案内文
    // =========================================================
    function drawPlaceholder() {
        const ctx = pasteCanvas.getContext('2d');
        ctx.clearRect(0, 0, pasteCanvas.width, pasteCanvas.height);
        ctx.fillStyle = '#666';
        ctx.font = 'bold 15px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        const cx = pasteCanvas.width / 2;
        const cy = pasteCanvas.height / 2;
        ctx.fillText('Win + Shift + S で地図を範囲選択', cx, cy - 16);
        ctx.fillStyle = '#0078d4';
        ctx.fillText('この画面で Ctrl + V で貼り付け', cx, cy + 14);
    }
    drawPlaceholder();

    // =========================================================
    // 入力画像をリサイズして統一形式のキャンバスに起こす
    // =========================================================
    function createResizedCanvas(source, origW, origH) {
        let drawW = origW;
        let drawH = origH;
        if (Math.max(drawW, drawH) > MAX_INPUT_SIDE) {
            const scale = MAX_INPUT_SIDE / Math.max(drawW, drawH);
            drawW = Math.round(drawW * scale);
            drawH = Math.round(drawH * scale);
        }

        const canvas = document.createElement('canvas');
        canvas.width = drawW;
        canvas.height = drawH;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(source, 0, 0, drawW, drawH);
        return canvas;
    }

    // 緑のガイド枠の内側に映っている部分だけを切り抜いてCanvas化
    function captureGuideBoxCanvas(videoEl, guideEl) {
        const vw = videoEl.videoWidth;
        const vh = videoEl.videoHeight;
        const videoRect = videoEl.getBoundingClientRect();
        const guideRect = guideEl ? guideEl.getBoundingClientRect() : null;

        // 念のため要素サイズが取れない場合は従来の比率トリミングにフォールバック
        if (!guideRect || videoRect.width <= 0 || videoRect.height <= 0 || guideRect.width <= 0) {
            return createResizedCanvas(videoEl, vw, vh);
        }

        // object-fit: cover による映像の拡大率と表示オフセットを計算
        const scale = Math.max(videoRect.width / vw, videoRect.height / vh);
        const renderedW = vw * scale;
        const renderedH = vh * scale;
        const videoOriginX = videoRect.left + (videoRect.width - renderedW) / 2;
        const videoOriginY = videoRect.top + (videoRect.height - renderedH) / 2;

        // ガイド枠の座標を、元のカメラ映像（vw × vh）のピクセル座標に変換
        let sx = (guideRect.left - videoOriginX) / scale;
        let sy = (guideRect.top - videoOriginY) / scale;
        let sw = guideRect.width / scale;
        let sh = guideRect.height / scale;

        // 範囲外にはみ出さないよう丸め・クランプ
        sx = Math.max(0, sx);
        sy = Math.max(0, sy);
        sw = Math.min(vw - sx, sw);
        sh = Math.min(vh - sy, sh);

        let drawW = Math.round(sw);
        let drawH = Math.round(sh);
        if (Math.max(drawW, drawH) > MAX_INPUT_SIDE) {
            const resizeScale = MAX_INPUT_SIDE / Math.max(drawW, drawH);
            drawW = Math.round(drawW * resizeScale);
            drawH = Math.round(drawH * resizeScale);
        }

        const canvas = document.createElement('canvas');
        canvas.width = drawW;
        canvas.height = drawH;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(videoEl, sx, sy, sw, sh, 0, 0, drawW, drawH);
        return canvas;
    }

    // ファイル/Blobから判定を実行
    async function handleInputFile(file) {
        if (!file || !file.type.startsWith('image/')) return;

        let bitmap = null;
        try {
            bitmap = await createImageBitmap(file);
            const resizedCanvas = createResizedCanvas(bitmap, bitmap.width, bitmap.height);

            // 入力欄のキャンバスにもプレビュー表示
            pasteCanvas.width = resizedCanvas.width;
            pasteCanvas.height = resizedCanvas.height;
            pasteCanvas.getContext('2d').drawImage(resizedCanvas, 0, 0);

            lastInputCanvas = resizedCanvas;
            await judgeFromCanvas(resizedCanvas);
            scrollToResult();
        } catch (err) {
            console.error(err);
            statusEl.textContent = '画像の読み込みに失敗しました: ' + (err.message || err);
        } finally {
            if (bitmap && typeof bitmap.close === 'function') {
                bitmap.close();
            }
        }
    }

    // カメラ撮影から判定を実行
    snapBtn.addEventListener('click', async () => {
        if (!video.videoWidth || !video.videoHeight) {
            alert('カメラ映像がまだ準備できていません');
            return;
        }

        const resizedCanvas = captureGuideBoxCanvas(video, guideBox);
        lastInputCanvas = resizedCanvas;
        await judgeFromCanvas(resizedCanvas);
        scrollToResult();
    });

    // =========================================================
    // 貼り付け（Ctrl+V）・D&D・ファイル選択イベント
    // =========================================================
    window.addEventListener('paste', async (e) => {
        const items = e.clipboardData?.items;
        if (!items) return;

        for (const item of items) {
            if (item.type.startsWith('image/')) {
                e.preventDefault();
                const file = item.getAsFile();
                if (file) {
                    await handleInputFile(file);
                }
                return;
            }
        }
    });

    pasteCanvas.addEventListener('dragover', (e) => {
        e.preventDefault();
        pasteCanvas.classList.add('is-dragover');
    });

    pasteCanvas.addEventListener('dragleave', () => {
        pasteCanvas.classList.remove('is-dragover');
    });

    pasteCanvas.addEventListener('drop', async (e) => {
        e.preventDefault();
        pasteCanvas.classList.remove('is-dragover');

        const files = e.dataTransfer?.files;
        if (!files || files.length === 0) return;

        for (const file of files) {
            if (file.type.startsWith('image/')) {
                await handleInputFile(file);
                break;
            }
        }
    });

    fileInput.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        if (file) {
            await handleInputFile(file);
        }
        e.target.value = '';
    });

    // =========================================================
    // 余白デバッグ ON/OFF トグル & スクロール制御
    // =========================================================
    function updateDebugBtnUI() {
        if (!debugBtn) return;
        if (debugflg) {
            debugBtn.textContent = '🛠 外枠の余白＋マスク：ON（40px余白あり）';
            debugBtn.classList.add('is-on');
        } else {
            debugBtn.textContent = '🛠 外枠の余白＋マスク：OFF（余白なし）';
            debugBtn.classList.remove('is-on');
        }
    }
    updateDebugBtnUI();

    if (debugBtn) {
        debugBtn.addEventListener('click', async () => {
            debugflg = !debugflg;
            updateDebugBtnUI();
            if (lastInputCanvas) {
                await judgeFromCanvas(lastInputCanvas);
            }
        });
    }

    scrollTopBtn.addEventListener('click', () => {
        window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    function scrollToResult() {
        requestAnimationFrame(() => {
            resultAreaEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
    }

    // =========================================================
    // OpenCV.js 特徴点抽出 & JSONデータとの高速マッチング（check.js流用）
    // =========================================================
    function createPaddedCanvas(srcCanvas, pad, bgColor) {
        const canvas = document.createElement('canvas');
        canvas.width = srcCanvas.width + pad * 2;
        canvas.height = srcCanvas.height + pad * 2;
        const ctx = canvas.getContext('2d');

        if (pad > 0) {
            ctx.fillStyle = bgColor;
            ctx.fillRect(0, 0, canvas.width, canvas.height);
        }
        ctx.drawImage(srcCanvas, pad, pad);
        return canvas;
    }

    function createMaskCanvas(origWidth, origHeight, pad) {
        const canvas = document.createElement('canvas');
        canvas.width = origWidth + pad * 2;
        canvas.height = origHeight + pad * 2;
        const ctx = canvas.getContext('2d');

        ctx.fillStyle = '#000000';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        ctx.fillStyle = '#ffffff';
        ctx.fillRect(pad, pad, origWidth, origHeight);
        return canvas;
    }

    async function judgeFromCanvas(inputCanvas) {
        await allReady;

        if (!isCvReady) {
            statusEl.textContent = 'OpenCV.js の準備ができていません。';
            return;
        }
        if (!isJsonReady || savedFeaturesList.length === 0) {
            statusEl.textContent = '地図データが読み込まれていません。';
            return;
        }

        statusEl.textContent = '画像を解析・マッチング中...';

        const currentPad = debugflg ? PAD : 0;
        let detector = null;
        let src = null, maskSrc = null, mask = null, gray = null;
        let keypoints = null, descriptors = null;
        // 実験時の処理
        //let rgb = null, dst = null;
        try {
            const startTime = performance.now();

            const workCanvas = currentPad > 0
                ? createPaddedCanvas(inputCanvas, currentPad, PAD_COLOR)
                : inputCanvas;

            detector = new cv.ORB(INPUT_MAX_FEATURES);
            if (typeof detector.setMaxFeatures === 'function') {
                detector.setMaxFeatures(INPUT_MAX_FEATURES);
            }

            src = cv.imread(workCanvas);
            gray = new cv.Mat();
            // 実験時の処理
            //rgb = new cv.Mat();
            mask = new cv.Mat();
            keypoints = new cv.KeyPointVector();
            descriptors = new cv.Mat();
            // 実験時の処理
            //dst = new cv.Mat();

            if (currentPad > 0) {
                const maskCanvas = createMaskCanvas(inputCanvas.width, inputCanvas.height, currentPad);
                maskSrc = cv.imread(maskCanvas);
                cv.cvtColor(maskSrc, mask, cv.COLOR_RGBA2GRAY);
            }

            cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);

            // 実験時の処理
            //cv.cvtColor(src, rgb, cv.COLOR_RGBA2RGB);

            // 入力画像の特徴点・記述子を抽出
            detector.detectAndCompute(gray, mask, keypoints, descriptors);

            /* 実験時の処理
            const inputKeypoints = [];
            for (let i = 0; i < keypoints.size(); i++) {
                const kp = keypoints.get(i);
                inputKeypoints.push({
                    x: kp.pt.x - currentPad,
                    y: kp.pt.y - currentPad
                });
            }*/

            // features.json の全候補とマッチング
            const results = savedFeaturesList.map((saved) =>
                // 実験時の関数呼び出し
                // 本番用に差し替え
                //compareDescriptors(saved, descriptors, inputKeypoints)
                compareDescriptors(saved, descriptors)
            );

            // 一致点数が多い順（同数なら平均距離が小さい順）にソート
            results.sort((a, b) => {
                if (b.matchCount !== a.matchCount) {
                    return b.matchCount - a.matchCount;
                }
                return a.avgDistance - b.avgDistance;
            });

            const best = results[0];
            const elapsed = (performance.now() - startTime).toFixed(1);

            /* 実験時の処理
            // 特徴点の可視化（緑＝抽出特徴点）
            cv.drawKeypoints(rgb, keypoints, dst, new cv.Scalar(0, 255, 0, 255));
            cv.imshow(pastedCanvas, dst);

            // デバッグ表示：元画像枠（赤点線）＋ 1位と一致した点（赤丸）
            const ctx = pastedCanvas.getContext('2d');
            if (currentPad > 0) {
                ctx.strokeStyle = 'rgba(255, 0, 0, 0.7)';
                ctx.lineWidth = 1;
                ctx.setLineDash([4, 4]);
                ctx.strokeRect(currentPad, currentPad, inputCanvas.width, inputCanvas.height);
                ctx.setLineDash([]);
            }

            if (best && best.matchCount > 0) {
                ctx.strokeStyle = '#ff0000';
                ctx.lineWidth = 2;
                best.matchedPoints.forEach((pt) => {
                    if (!pt) return;
                    ctx.beginPath();
                    ctx.arc(pt.x + currentPad, pt.y + currentPad, 6, 0, Math.PI * 2);
                    ctx.stroke();
                });
            }

            pastedMetaEl.textContent =
                `サイズ: ${inputCanvas.width}×${inputCanvas.height} px / 特徴点数: ${keypoints.size()} / 比較時間: ${elapsed} ms`;
            */

            renderJudgeResult(results);

            if (best && best.matchCount >= MIN_MATCH_COUNT) {
                statusEl.textContent = `判定完了！ 1位: ${best.name}（一致 ${best.matchCount}点 / ${elapsed} ms）`;
            } else {
                statusEl.textContent = `判定完了（一致する画像が見つかりませんでした / ${elapsed} ms）`;
            }
        } catch (err) {
            console.error(err);
            statusEl.textContent = '解析中にエラーが発生しました: ' + (err.message || err);
        } finally {
            if (detector) detector.delete();
            if (src) src.delete();
            if (maskSrc) maskSrc.delete();
            if (mask) mask.delete();
            if (gray) gray.delete();
            // 実験時の処理
            //if (rgb) rgb.delete();
            if (keypoints) keypoints.delete();
            if (descriptors) descriptors.delete();
            // 実験時の処理
            //if (dst) dst.delete();
        }
    }

    /* 実験時の関数
       本番用に差し替え
    function compareDescriptors(savedData, des2, inputKeypoints) {
        if (!savedData.descriptors || savedData.descriptors.rows < 2 || des2.rows < 2) {
            return {
                name: savedData.name,
                matchCount: 0,
                avgDistance: Infinity,
                savedKeypointCount: savedData.keypoints ? savedData.keypoints.length : 0,
                matchedPoints: []
            };
        }

        let des1 = null;
        let bf = null;
        let matches = null;

        try {
            des1 = cv.matFromArray(
                savedData.descriptors.rows,
                savedData.descriptors.cols,
                savedData.descriptors.type,
                savedData.descriptors.data
            );

            bf = new cv.BFMatcher(cv.NORM_HAMMING, false);
            matches = new cv.DMatchVectorVector();

            bf.knnMatch(des2, des1, matches, 2);

            let distanceSum = 0;
            const matchedPoints = [];

            for (let i = 0; i < matches.size(); i++) {
                const match = matches.get(i);
                try {
                    if (match.size() >= 2) {
                        const m = match.get(0);
                        const n = match.get(1);

                        if (m.distance < RATIO_THRESHOLD * n.distance) {
                            distanceSum += m.distance;
                            matchedPoints.push(inputKeypoints[m.queryIdx]);
                        }
                    }
                } finally {
                    if (match && match.delete) match.delete();
                }
            }

            const count = matchedPoints.length;
            return {
                name: savedData.name,
                matchCount: count,
                avgDistance: count > 0 ? distanceSum / count : Infinity,
                savedKeypointCount: savedData.keypoints ? savedData.keypoints.length : 0,
                matchedPoints
            };
        } finally {
            if (des1) des1.delete();
            if (bf) bf.delete();
            if (matches) matches.delete();
        }
    }*/

    function compareDescriptors(savedData, des2) {
        if (!savedData.descriptors || savedData.descriptors.rows < 2 || des2.rows < 2) {
            return {
                name: savedData.name,
                matchCount: 0,
                avgDistance: Infinity,
                savedKeypointCount: savedData.keypoints ? savedData.keypoints.length : 0
            };
        }

        let des1 = null;
        let bf = null;
        let matches = null;

        try {
            des1 = cv.matFromArray(
                savedData.descriptors.rows,
                savedData.descriptors.cols,
                savedData.descriptors.type,
                savedData.descriptors.data
            );

            bf = new cv.BFMatcher(cv.NORM_HAMMING, false);
            matches = new cv.DMatchVectorVector();

            bf.knnMatch(des2, des1, matches, 2);

            let matchCount = 0;
            let distanceSum = 0;

            for (let i = 0; i < matches.size(); i++) {
                const match = matches.get(i);
                try {
                    if (match.size() >= 2) {
                        const m = match.get(0);
                        const n = match.get(1);

                        if (m.distance < RATIO_THRESHOLD * n.distance) {
                            matchCount++;
                            distanceSum += m.distance;
                        }
                    }
                } finally {
                    if (match && match.delete) match.delete();
                }
            }

            return {
                name: savedData.name,
                matchCount,
                avgDistance: matchCount > 0 ? distanceSum / matchCount : Infinity,
                savedKeypointCount: savedData.keypoints ? savedData.keypoints.length : 0
            };
        } finally {
            if (des1) des1.delete();
            if (bf) bf.delete();
            if (matches) matches.delete();
        }
    }

    function renderJudgeResult(results) {
        const best = results[0];
        let html = '';

        if (!best || best.matchCount < MIN_MATCH_COUNT) {
            html += `
                <div class="no-match">
                    <strong>判定：一致する画像が見つかりませんでした</strong><br>
                    <small>（最大一致数: ${best ? best.matchCount : 0} 点 / 判定基準: ${MIN_MATCH_COUNT} 点以上）</small>
                </div>
            `;
        } else {
            html += `
                <div class="best-match">
                    一番近い画像：<strong>${escapeHtml(best.name)}</strong><br>
                    <span style="font-size: 0.92rem;">
                        一致した特徴点：<strong>${best.matchCount} 点</strong>（平均距離: ${best.avgDistance.toFixed(1)}）
                    </span>
                </div>
            `;
        }

        html += `
            <div class="table-wrap">
                <table>
                    <thead>
                        <tr>
                            <th>順位</th>
                            <th>プレビュー</th>
                            <th>画像</th>
                            <th>一致数</th>
                            <th>平均距離</th>
                            <th>元点数</th>
                        </tr>
                    </thead>
                    <tbody>
        `;

        results.forEach((r, idx) => {
            const distText = Number.isFinite(r.avgDistance) ? r.avgDistance.toFixed(1) : '-';
            const isTop3 = idx < 3;
            const safeName = escapeHtml(r.name);

            const previewHtml = isTop3
                ? `<img src="${safeName}" alt="${safeName}" style="max-width: 90px; max-height: 70px; display: block; border: 1px solid #ddd; border-radius: 4px; background: #fafafa;" onerror="this.style.display='none'">`
                : `<span style="color: #aaa; font-size: 12px;">-</span>`;

            html += `
                <tr class="${idx === 0 && r.matchCount >= MIN_MATCH_COUNT ? 'rank-1' : ''}">
                    <td>${idx + 1}位</td>
                    <td>${previewHtml}</td>
                    <td>${safeName}</td>
                    <td><strong>${r.matchCount}</strong></td>
                    <td>${distText}</td>
                    <td>${r.savedKeypointCount}</td>
                </tr>
            `;
        });

        html += `</tbody></table></div>`;
        judgeResultEl.innerHTML = html;
    }

    function escapeHtml(str) {
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }
})();
