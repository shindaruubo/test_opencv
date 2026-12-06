(() => {
    // =========================================================
    // 設定パラメータ
    // =========================================================
    const FEATURES_JSON_URL = './features.json';
    const MAX_INPUT_SIDE = 450;       // 入力画像（カメラ含む）の長辺上限px
    const INPUT_MAX_FEATURES = 1000;  // 入力側から抽出するORB点数
    const PAD = 40;                   // ORBの端31px無視対策の余白
    const PAD_COLOR = '#000000';
    const RATIO_THRESHOLD = 0.75;     // Lowe's Ratio Test の閾値

    // 確信度判定パラメータ（実機の様子を見て微調整しやすいよう上部に集約）
    const MIN_MATCH_COUNT = 5;        // 最低一致点数（これ未満は一致なし）
    const CONFIDENT_MIN_MATCH = 10;   // トリプルスコアで「自信あり」とみなす最低一致点数
    const TRIPLE_RATIO = 3.0;         // 圧勝倍率（これでしょ？）
    const DOUBLE_MIN_MATCH = 8;       // 3回連続1位で「自信あり」とみなすベスト一致点数
    const DOUBLE_RATIO = 2.0;         // 3回連続1位時の合計倍率

    // スマホ連写（案A）設定
    const BURST_COUNT = 3;            // 先撮り枚数
    const BURST_INTERVAL_MS = 150;    // 撮影間隔（3枚で約0.3秒）

    // =========================================================
    // DOM要素の取得
    // =========================================================
    const statusEl = document.getElementById('status');
    const jsonStatusEl = document.getElementById('json-status');

    const video = document.getElementById('video');
    const guideBox = document.getElementById('guide-box');
    const cameraMsgEl = document.getElementById('camera-msg');
    const snapBtn = document.getElementById('snap');
    const snapBtnDefaultText = snapBtn.textContent;

    const fileInput = document.getElementById('file_input');
    const pasteCanvas = document.getElementById('paste_canvas');

    const resultAreaEl = document.getElementById('result-area');
    const judgeResultEl = document.getElementById('judgeResult');
    const scrollTopBtn = document.getElementById('scroll-top-btn');
    const modeToggleBtn = document.getElementById('mode-toggle-btn');
    const zoomBtns = document.querySelectorAll('.zoom-btn');

    // =========================================================
    // 状態管理
    // =========================================================
    let savedFeaturesList = [];
    let isCvReady = false;
    let isJsonReady = false;
    let debugflg = true; // true: PAD=40 + 白黒マスクあり
    let currentStream = null;
    let currentMode = detectMobileDevice() ? 'mobile' : 'pc';
    let cameraZoom = 1.0;
    let isJudging = false;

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
        if (currentStream) return;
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
        const isTouchMac = navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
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
            video.style.width = `${100 * cameraZoom}%`;
            video.style.height = `${(stageAspect / videoAspect) * 100 * cameraZoom}%`;
        } else {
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

    async function handleCameraResume() {
        if (currentMode !== 'mobile' || isResumingCamera) return;
        isResumingCamera = true;

        try {
            const track = currentStream?.getVideoTracks?.()[0];

            if (!track || track.readyState !== 'live' || track.muted) {
                stopCamera();
                await startCamera();
            } else {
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
            if (isJudging) return;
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
    // ユーティリティ
    // =========================================================
    function sleep(ms) {
        return new Promise((resolve) => setTimeout(resolve, ms));
    }

    function releaseCanvas(canvas) {
        if (!canvas) return;
        canvas.width = 0;
        canvas.height = 0;
    }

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

    function captureGuideBoxCanvas(videoEl, guideEl) {
        const vw = videoEl.videoWidth;
        const vh = videoEl.videoHeight;
        const videoRect = videoEl.getBoundingClientRect();
        const guideRect = guideEl ? guideEl.getBoundingClientRect() : null;

        if (!guideRect || videoRect.width <= 0 || videoRect.height <= 0 || guideRect.width <= 0) {
            return createResizedCanvas(videoEl, vw, vh);
        }

        const scale = Math.max(videoRect.width / vw, videoRect.height / vh);
        const renderedW = vw * scale;
        const renderedH = vh * scale;
        const videoOriginX = videoRect.left + (videoRect.width - renderedW) / 2;
        const videoOriginY = videoRect.top + (videoRect.height - renderedH) / 2;

        let sx = (guideRect.left - videoOriginX) / scale;
        let sy = (guideRect.top - videoOriginY) / scale;
        let sw = guideRect.width / scale;
        let sh = guideRect.height / scale;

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

    // =========================================================
    // PC入力（1発勝負）
    // =========================================================
    async function handleInputFile(file) {
        if (!file || !file.type.startsWith('image/') || isJudging) return;

        isJudging = true;
        let bitmap = null;
        let resizedCanvas = null;

        try {
            await allReady;
            if (!checkReadyState()) return;

            bitmap = await createImageBitmap(file);
            resizedCanvas = createResizedCanvas(bitmap, bitmap.width, bitmap.height);

            // 入力欄のキャンバスにもプレビュー表示
            pasteCanvas.width = resizedCanvas.width;
            pasteCanvas.height = resizedCanvas.height;
            pasteCanvas.getContext('2d').drawImage(resizedCanvas, 0, 0);

            statusEl.textContent = '画像を解析・マッチング中...';
            await sleep(25);

            const { results, elapsed } = evaluateCanvas(resizedCanvas);
            const judgment = judgeSingleResult(results);

            renderJudgeResult(judgment);
            updateStatusText(judgment, elapsed, 1);
            scrollToResult();
        } catch (err) {
            console.error(err);
            statusEl.textContent = '画像の解析中にエラーが発生しました: ' + (err.message || err);
        } finally {
            releaseCanvas(resizedCanvas);
            if (bitmap && typeof bitmap.close === 'function') {
                bitmap.close();
            }
            isJudging = false;
        }
    }

    // =========================================================
    // カメラ撮影（案A：先に3枚確保 → 順次判定＆早期確定）
    // =========================================================
    snapBtn.addEventListener('click', async () => {
        if (isJudging) return;
        if (!video.videoWidth || !video.videoHeight) {
            alert('カメラ映像がまだ準備できていません');
            return;
        }

        isJudging = true;
        snapBtn.disabled = true;
        const frames = [];

        try {
            await allReady;
            if (!checkReadyState()) return;

            // ① まず約0.3秒で3枚をサクッと切り出しておく（カメラ固定時間を最小限に）
            snapBtn.textContent = '📸 撮影中...';
            for (let i = 0; i < BURST_COUNT; i++) {
                statusEl.textContent = `📸 撮影中 (${i + 1}/${BURST_COUNT})... そのままお待ちください`;
                frames.push(captureGuideBoxCanvas(video, guideBox));
                if (i < BURST_COUNT - 1) {
                    await sleep(BURST_INTERVAL_MS);
                }
            }

            // ② 撮影完了！以降はスマホを動かしてもOK
            snapBtn.textContent = '🔍 解析中...';
            const frameEvaluations = [];
            let totalElapsed = 0;
            let decidedJudgment = null;
            let usedFrames = 0;

            for (let i = 0; i < frames.length; i++) {
                statusEl.textContent = `🔍 解析中 (${i + 1}/${BURST_COUNT})... もうスマホを動かしてOKです！`;
                // 600ms処理で固まる前に1フレーム描画させてUIを更新する
                await sleep(25);

                const { results, elapsed } = evaluateCanvas(frames[i]);
                totalElapsed += elapsed;
                usedFrames = i + 1;
                frameEvaluations.push(results);

                // トリプルスコア圧勝が出たら残りのフレームは解析せず即確定！
                if (isTripleWin(results)) {
                    decidedJudgment = {
                        confidence: 'triple',
                        results
                    };
                    break;
                }
            }

            // 3枚ともトリプルスコアに届かなかった場合は3枚分を統合判定
            if (!decidedJudgment) {
                decidedJudgment = judgeBurstResults(frameEvaluations);
            }

            renderJudgeResult(decidedJudgment);
            updateStatusText(decidedJudgment, totalElapsed, usedFrames);
            scrollToResult();
        } catch (err) {
            console.error(err);
            statusEl.textContent = '解析中にエラーが発生しました: ' + (err.message || err);
        } finally {
            frames.forEach(releaseCanvas);
            snapBtn.textContent = snapBtnDefaultText;
            snapBtn.disabled = !currentStream;
            isJudging = false;
        }
    });

    function checkReadyState() {
        if (!isCvReady) {
            statusEl.textContent = 'OpenCV.js の準備ができていません。';
            return false;
        }
        if (!isJsonReady || savedFeaturesList.length === 0) {
            statusEl.textContent = '地図データが読み込まれていません。';
            return false;
        }
        return true;
    }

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
    // スクロール制御
    // =========================================================
    scrollTopBtn.addEventListener('click', () => {
        window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    function scrollToResult() {
        requestAnimationFrame(() => {
            resultAreaEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
    }

    // =========================================================
    // OpenCV.js 特徴点抽出 & JSONデータとのマッチング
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

    function evaluateCanvas(inputCanvas) {
        const currentPad = debugflg ? PAD : 0;
        let detector = null;
        let src = null, maskSrc = null, mask = null, gray = null;
        let keypoints = null, descriptors = null;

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
            mask = new cv.Mat();
            keypoints = new cv.KeyPointVector();
            descriptors = new cv.Mat();

            if (currentPad > 0) {
                const maskCanvas = createMaskCanvas(inputCanvas.width, inputCanvas.height, currentPad);
                maskSrc = cv.imread(maskCanvas);
                cv.cvtColor(maskSrc, mask, cv.COLOR_RGBA2GRAY);
                releaseCanvas(workCanvas);
                releaseCanvas(maskCanvas);
            }

            cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);
            detector.detectAndCompute(gray, mask, keypoints, descriptors);

            const results = savedFeaturesList.map((saved) =>
                compareDescriptors(saved, descriptors)
            );

            results.sort((a, b) => {
                if (b.matchCount !== a.matchCount) {
                    return b.matchCount - a.matchCount;
                }
                return a.avgDistance - b.avgDistance;
            });

            const elapsed = performance.now() - startTime;
            return { results, elapsed };
        } finally {
            if (detector) detector.delete();
            if (src) src.delete();
            if (maskSrc) maskSrc.delete();
            if (mask) mask.delete();
            if (gray) gray.delete();
            if (keypoints) keypoints.delete();
            if (descriptors) descriptors.delete();
        }
    }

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

    // =========================================================
    // 確信度判定ロジック
    // =========================================================
    function isTripleWin(results) {
        const best = results[0];
        if (!best || best.matchCount < CONFIDENT_MIN_MATCH) return false;
        const secondCount = results[1] ? results[1].matchCount : 0;
        return secondCount === 0 || best.matchCount >= secondCount * TRIPLE_RATIO;
    }

    // PCモード（1発判定）用
    function judgeSingleResult(results) {
        const best = results[0];
        if (!best || best.matchCount < MIN_MATCH_COUNT) {
            return { confidence: 'none', results };
        }
        if (isTripleWin(results)) {
            return { confidence: 'triple', results };
        }
        return { confidence: 'low', results };
    }

    // スマホモード（3枚統合）用
    function judgeBurstResults(frameEvaluations) {
        // 3回連続で同じ地図が1位かつ最低ライン超えか
        const firstWinner = frameEvaluations[0]?.[0];
        const allSameWinner = Boolean(firstWinner) &&
            firstWinner.matchCount >= MIN_MATCH_COUNT &&
            frameEvaluations.every((res) =>
                res[0] &&
                res[0].name === firstWinner.name &&
                res[0].matchCount >= MIN_MATCH_COUNT
            );

        // 地図ごとに3フレーム分を集計（表示用 matchCount は3回中のベスト値を採用）
        const statsMap = new Map();
        frameEvaluations.forEach((results) => {
            results.forEach((r) => {
                if (!statsMap.has(r.name)) {
                    statsMap.set(r.name, {
                        name: r.name,
                        totalMatchCount: 0,
                        bestMatchCount: 0,
                        bestAvgDistance: Infinity,
                        savedKeypointCount: r.savedKeypointCount
                    });
                }
                const entry = statsMap.get(r.name);
                entry.totalMatchCount += r.matchCount;
                if (
                    r.matchCount > entry.bestMatchCount ||
                    (r.matchCount === entry.bestMatchCount && r.avgDistance < entry.bestAvgDistance)
                ) {
                    entry.bestMatchCount = r.matchCount;
                    entry.bestAvgDistance = r.avgDistance;
                }
            });
        });

        const combined = Array.from(statsMap.values()).sort((a, b) => {
            if (b.totalMatchCount !== a.totalMatchCount) {
                return b.totalMatchCount - a.totalMatchCount;
            }
            if (b.bestMatchCount !== a.bestMatchCount) {
                return b.bestMatchCount - a.bestMatchCount;
            }
            return a.bestAvgDistance - b.bestAvgDistance;
        });

        const displayResults = combined.map((c) => ({
            name: c.name,
            matchCount: c.bestMatchCount,
            totalMatchCount: c.totalMatchCount,
            avgDistance: c.bestAvgDistance,
            savedKeypointCount: c.savedKeypointCount
        }));

        const best = displayResults[0];
        const second = displayResults[1];

        if (!best || best.matchCount < MIN_MATCH_COUNT) {
            return { confidence: 'none', results: displayResults };
        }

        // 3回連続1位 ＋ ベストがDOUBLE_MIN_MATCH以上 ＋ 合計で2位の2倍以上なら自信あり
        const secondTotal = second ? second.totalMatchCount : 0;
        const isStreakDoubleWin =
            allSameWinner &&
            best.matchCount >= DOUBLE_MIN_MATCH &&
            (secondTotal === 0 || best.totalMatchCount >= secondTotal * DOUBLE_RATIO);

        if (isStreakDoubleWin) {
            return { confidence: 'streak', results: displayResults };
        }

        return { confidence: 'low', results: displayResults };
    }

    // =========================================================
    // 判定結果の本番UI描画（おちゃらけトーン＋1〜3位）
    // =========================================================
    function updateStatusText(judgment, totalElapsed, usedFrames) {
        const ms = totalElapsed.toFixed(0);
        const frameNote = usedFrames > 1 ? ` / ${usedFrames}枚解析` : '';
        const best = judgment.results[0];

        if (judgment.confidence === 'none' || !best) {
            statusEl.textContent = `判定完了（一致なし / ${ms} ms${frameNote}）`;
        } else {
            statusEl.textContent = `判定完了！ 1位: ${best.name}（一致 ${best.matchCount}点 / ${ms} ms${frameNote}）`;
        }
    }

    function renderJudgeResult(judgment) {
        const { confidence, results } = judgment;
        const best = results[0];
        const subCandidates = results.slice(1, 3);

        if (confidence === 'none' || !best) {
            judgeResultEl.innerHTML = `
                <div class="result-hero is-none">
                    <div class="result-badge">😵 わからん！！</div>
                    <div class="result-comment">
                        どれとも似てなさすぎる……！<br>
                        緑枠いっぱいに地図を収めるか、ズーム（1.5x / 2.0x）で撮り直してみて！
                    </div>
                    <div class="result-hero-meta">
                        最大一致数：${best ? best.matchCount : 0} 点（判定基準：${MIN_MATCH_COUNT} 点以上）
                    </div>
                </div>
            `;
            return;
        }

        let heroClass = 'is-mid';
        let badgeText = '🤔 ……これか？';
        let commentText = 'ちょっと自信ない……！ 念のため下の2位・3位とも見比べてみて！';

        if (confidence === 'triple') {
            heroClass = 'is-high';
            badgeText = '✨ これでしょ？';
            commentText = '2位をぶっちぎりで引き離した！ たぶんこれで間違いないやつ！';
        } else if (confidence === 'streak') {
            heroClass = 'is-high';
            badgeText = '🎯 3連続でコレ！これでしょ？';
            commentText = '3枚撮って全部コイツが1位だったし、まあこれっしょ！';
        }

        const safeBestName = escapeHtml(best.name);
        let html = `
            <div class="result-hero ${heroClass}">
                <div class="result-badge">${badgeText}</div>
                <div class="result-comment">${commentText}</div>
                <img class="result-hero-img" src="${safeBestName}" alt="${safeBestName}" onerror="this.style.display='none'">
                <div class="result-hero-meta">
                    <strong>${safeBestName}</strong>（一致 ${best.matchCount} 点）
                </div>
            </div>
        `;

        if (subCandidates.length > 0) {
            html += `<div class="result-sub-heading">念のため他の候補（2〜3位）</div>`;
            html += `<div class="result-sub-grid">`;
            subCandidates.forEach((r, idx) => {
                const safeName = escapeHtml(r.name);
                html += `
                    <div class="result-sub-card">
                        <img class="result-sub-img" src="${safeName}" alt="${safeName}" onerror="this.style.display='none'">
                        <div class="result-sub-info">
                            <div class="result-sub-rank">${idx + 2}位</div>
                            <div class="result-sub-name">${safeName}</div>
                            <div class="result-sub-score">一致 ${r.matchCount} 点</div>
                        </div>
                    </div>
                `;
            });
            html += `</div>`;
        }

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
