// --- DOM要素の取得 ---
const statusEl = document.getElementById('status');
const video = document.getElementById('video');
const snapBtn = document.getElementById('snap');

const pasteCanvas = document.getElementById('paste_canvas');
const srcKpCanvas = document.getElementById('src_kp_canvas');
const camCanvas = document.getElementById('cam_canvas');
const camKpCanvas = document.getElementById('cam_kp_canvas');
const matchCanvas = document.getElementById('match_canvas');
const alignedCanvas = document.getElementById('aligned_canvas');
const diffCanvas = document.getElementById('diff_canvas');

const fileInput = document.getElementById('file_input');
const dhashResultEl = document.getElementById('dhash-result');
const scrollTopBtn = document.getElementById('scroll-top-btn');

const debugBtn = document.getElementById('debug-btn');

// それぞれの画像がセット済みかどうか
let hasSourceImage = false;
let hasCameraImage = false;
let debugflg = true;
let lastSourceFile = null;

// --- OpenCVの準備完了を管理 ---
const cvReady = (async () => {
    if (cv instanceof Promise) {
        cv = await cv;
    }
    statusEl.textContent = '準備完了！ソース画像を貼り付けるか、カメラで撮影してください。';
})();

// --- カメラの起動（スマホは強制的に背面、PCは通常カメラ） ---
async function startCamera() {
    try {
        // 1. まずスマホ向けに「絶対に背面カメラ」を指定して起動
        const stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { exact: 'environment' } },
            audio: false
        });
        video.srcObject = stream;
    } catch (err) {
        // 2. 背面カメラがないPC等で失敗したら、通常のカメラで起動
        try {
            const stream = await navigator.mediaDevices.getUserMedia({
                video: true,
                audio: false
            });
            video.srcObject = stream;
        } catch (err2) {
            alert('カメラの起動に失敗しました: ' + err2.message);
        }
    }
}
startCamera();

// --- ソース側キャンバスの初期案内文 ---
function drawPlaceholder() {
    const ctx = pasteCanvas.getContext('2d');
    ctx.clearRect(0, 0, pasteCanvas.width, pasteCanvas.height);
    ctx.fillStyle = '#888';
    ctx.font = '16px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const centerX = pasteCanvas.width / 2;
    const centerY = pasteCanvas.height / 2;
    ctx.fillText('ここをクリックして Ctrl+V', centerX, centerY - 14);
    ctx.fillText('または画像をドラッグ＆ドロップ', centerX, centerY + 14);
}
drawPlaceholder();

// --- 画像Fileを pasteCanvas に描画する共通関数 ---
async function setSourceImageFromFile(file) {
    if (!file || !file.type.startsWith('image/')) return;

    lastSourceFile = file;

    const bitmap = await createImageBitmap(file);

    // スマホの高画質写真で固まらないよう、長辺を最大800pxに抑える
    const maxSide = 800;
    let drawW = bitmap.width;
    let drawH = bitmap.height;
    if (Math.max(drawW, drawH) > maxSide) {
        const scale = maxSide / Math.max(drawW, drawH);
        drawW = Math.round(drawW * scale);
        drawH = Math.round(drawH * scale);
    }


    if (!debugflg) {
        // 通常モード
        pasteCanvas.width = drawW;
        pasteCanvas.height = drawH;
        const ctx = pasteCanvas.getContext('2d');
        ctx.drawImage(bitmap, 0, 0, drawW, drawH);
        bitmap.close();
    } else {
        // デバッグ余白追加
        const pad = 40; // 上下左右に40pxの余白を足す
        pasteCanvas.width = drawW + pad * 2;
        pasteCanvas.height = drawH + pad * 2;
        const ctx = pasteCanvas.getContext('2d');
        ctx.fillStyle = '#e5e7eb'; // 薄いグレーで塗りつぶす
        ctx.fillRect(0, 0, pasteCanvas.width, pasteCanvas.height);
        ctx.drawImage(bitmap, pad, pad, drawW, drawH);
        bitmap.close();
    }

    hasSourceImage = true;
    await updateProcessing();
}

// --- 1. ペースト（Ctrl+V）処理 ---
pasteCanvas.addEventListener('paste', async (e) => {
    const items = e.clipboardData?.items;
    if (!items) return;

    for (const item of items) {
        if (item.type.startsWith('image/')) {
            await setSourceImageFromFile(item.getAsFile());
            break;
        }
    }

    // ソース・カメラ両方揃っていて比較が終わったら、結果エリア（ページ最下部）へ自動移動
    scrollBottom();
});

// --- 2. ドラッグ＆ドロップ処理 ---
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
            await setSourceImageFromFile(file);
            break;
        }
    }

    // ソース・カメラ両方揃っていて比較が終わったら、結果エリア（ページ最下部）へ自動移動
    scrollBottom();
});

// --- ファイル選択（スマホのストレージ等）処理 ---
fileInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (file) {
        await setSourceImageFromFile(file);
    }
    e.target.value = ''; // 同じ画像をもう一度選び直せるようにリセット

    // ソース・カメラ両方揃っていて比較が終わったら、結果エリア（ページ最下部）へ自動移動
    scrollBottom();
});

// --- 3. カメラ撮影ボタン処理 ---
snapBtn.addEventListener('click', async () => {
    if (!video.videoWidth) {
        alert('カメラ映像がまだ準備できていません');
        return;
    }

    camCanvas.width = video.videoWidth;
    camCanvas.height = video.videoHeight;
    const ctx = camCanvas.getContext('2d');
    ctx.drawImage(video, 0, 0, camCanvas.width, camCanvas.height);

    hasCameraImage = true;
    await updateProcessing();

    // ソース・カメラ両方揃っていて比較が終わったら、結果エリア（ページ最下部）へ自動移動
    scrollBottom();
});

// --- デバッグボタンの見た目（ON/OFF）を更新する関数 ---
function updateDebugBtnUI() {
    if (!debugBtn) return;
    if (debugflg) {
        debugBtn.textContent = '🛠 外枠の余白デバッグ：ON（40px余白あり）';
        debugBtn.classList.add('is-on');
    } else {
        debugBtn.textContent = '🛠 外枠の余白デバッグ：OFF（余白なし）';
        debugBtn.classList.remove('is-on');
    }
}
updateDebugBtnUI();

// --- デバッグの ON/OFF ボタン ---
if (debugBtn) {
    debugBtn.addEventListener('click', async () => {
        debugflg = !debugflg; // ONとOFFを反転（タイプミスも解消）
        updateDebugBtnUI();

        // すでにソース画像があれば、そのまま余白あり/なしを再描画して比較し直す
        if (lastSourceFile) {
            await setSourceImageFromFile(lastSourceFile);
        }
    });
}

// --- ページ最上部に戻るボタン処理 ---
if (scrollTopBtn) {
    scrollTopBtn.addEventListener('click', () => {
        window.scrollTo({
            top: 0,
            behavior: 'smooth'
        });
    });
}

function scrollBottom() {
    // ソース画像も揃っていて比較が終わったら、結果エリア（ページ最下部）へ自動移動
    if (hasSourceImage && hasCameraImage) {
        requestAnimationFrame(() => {
            window.scrollTo({
                top: document.documentElement.scrollHeight,
                behavior: 'smooth'
            });
        });
    }
}
// =========================================================
// OpenCVを使った画像処理（特徴点抽出・比較・位置合わせ）
// =========================================================

// 1枚のキャンバスから特徴点を抽出して描画する関数
function detectAndDrawSingle(inputCanvas, outputKpCanvas) {
    let rgba = null, rgb = null, gray = null, mask = null;
    let kp = null, des = null, kpMat = null, orb = null;

    try {
        rgba = cv.imread(inputCanvas);
        rgb = new cv.Mat();
        gray = new cv.Mat();
        mask = new cv.Mat();
        kp = new cv.KeyPointVector();
        des = new cv.Mat();
        kpMat = new cv.Mat();

        // drawKeypointsはRGB(3ch)が必要なため変換する
        cv.cvtColor(rgba, rgb, cv.COLOR_RGBA2RGB);
        cv.cvtColor(rgba, gray, cv.COLOR_RGBA2GRAY);

        orb = new cv.ORB();
        if (typeof orb.setMaxFeatures === 'function') {
            orb.setMaxFeatures(1500); // 特徴点の上限数を増やす
        }
        orb.detectAndCompute(gray, mask, kp, des);

        cv.drawKeypoints(rgb, kp, kpMat, new cv.Scalar(0, 255, 0, 255));
        cv.imshow(outputKpCanvas, kpMat);

        return kp.size();
    } finally {
        if (rgba) rgba.delete();
        if (rgb) rgb.delete();
        if (gray) gray.delete();
        if (mask) mask.delete();
        if (kp) kp.delete();
        if (des) des.delete();
        if (kpMat) kpMat.delete();
        if (orb) orb.delete();
    }
}

// 状況に応じて特徴点抽出や比較を実行するメイン処理
async function updateProcessing() {
    await cvReady;

    // 計算前にいったん表示をリセットしておく
    dhashResultEl.textContent = 'dHash一致率: -- %';

    // 片方しか画像がない場合は、ある方の特徴点だけ描画する
    if (hasSourceImage && !hasCameraImage) {
        const count = detectAndDrawSingle(pasteCanvas, srcKpCanvas);
        statusEl.textContent = `ソース画像の特徴点を ${count}個 抽出しました。次はカメラで撮影してください。`;
        return;
    }
    if (!hasSourceImage && hasCameraImage) {
        const count = detectAndDrawSingle(camCanvas, camKpCanvas);
        statusEl.textContent = `カメラ画像の特徴点を ${count}個 抽出しました。次はソース画像を貼り付けてください。`;
        return;
    }
    if (!hasSourceImage && !hasCameraImage) return;

    // 両方揃っている場合は、抽出・線つなぎ・位置合わせを一気に実行！
    let srcRgba = null, srcRgb = null, srcGray = null, srcPadded = null;;
    let camRgba = null, camRgb = null, camGray = null;
    let mask = null, orb = null;
    let srcKp = null, srcDes = null, srcKpMat = null;
    let camKp = null, camDes = null, camKpMat = null;
    let bf = null, matches = null, goodMatches = null, matchMat = null;
    let matCamPts = null, matSrcPts = null, H = null, alignedMat = null;
    let alignedGray = null, diffMat = null;

    try {
        // 1. 両画像の読み込み＆変換
        srcRgba = cv.imread(pasteCanvas);
        camRgba = cv.imread(camCanvas);

        srcRgb = new cv.Mat();
        srcGray = new cv.Mat();
        camRgb = new cv.Mat();
        camGray = new cv.Mat();

        cv.cvtColor(srcRgba, srcRgb, cv.COLOR_RGBA2RGB);
        cv.cvtColor(srcRgba, srcGray, cv.COLOR_RGBA2GRAY);
        cv.cvtColor(camRgba, camRgb, cv.COLOR_RGBA2RGB);
        cv.cvtColor(camRgba, camGray, cv.COLOR_RGBA2GRAY);

        // 2. 特徴点抽出（ORB）
        orb = new cv.ORB();
        if (typeof orb.setMaxFeatures === 'function') {
            orb.setMaxFeatures(1500);
        }
        mask = new cv.Mat();
        srcKp = new cv.KeyPointVector();
        srcDes = new cv.Mat();
        camKp = new cv.KeyPointVector();
        camDes = new cv.Mat();

        orb.detectAndCompute(srcGray, mask, srcKp, srcDes);
        orb.detectAndCompute(camGray, mask, camKp, camDes);

        // それぞれの特徴点画像を描画
        srcKpMat = new cv.Mat();
        camKpMat = new cv.Mat();
        const green = new cv.Scalar(0, 255, 0, 255);
        cv.drawKeypoints(srcRgb, srcKp, srcKpMat, green);
        cv.drawKeypoints(camRgb, camKp, camKpMat, green);
        cv.imshow(srcKpCanvas, srcKpMat);
        cv.imshow(camKpCanvas, camKpMat);

        if (srcDes.rows === 0 || camDes.rows === 0) {
            statusEl.textContent = '特徴点が十分に見つかりませんでした（もう少し模様のある画像でお試しください）。';
            return;
        }

        // 3. 特徴点の比較（BFMatcher）
        bf = new cv.BFMatcher(cv.NORM_HAMMING, true);
        matches = new cv.DMatchVector();
        bf.match(srcDes, camDes, matches);

        // スコア（距離が小さい＝似ている順）に並び替えて上位だけ使う
        const matchList = [];
        for (let i = 0; i < matches.size(); i++) {
            matchList.push(matches.get(i));
        }
        matchList.sort((a, b) => a.distance - b.distance);

        const maxDrawCount = Math.min(40, matchList.length);
        goodMatches = new cv.DMatchVector();
        const ptsSrc = [];
        const ptsCam = [];

        for (let i = 0; i < maxDrawCount; i++) {
            const m = matchList[i];
            goodMatches.push_back(m);

            const pSrc = srcKp.get(m.queryIdx).pt;
            const pCam = camKp.get(m.trainIdx).pt;
            ptsSrc.push(pSrc.x, pSrc.y);
            ptsCam.push(pCam.x, pCam.y);
        }

        // 線つなぎ画像を描画（2枚の間に隙間を空ける）
        const gap = 50; // ★ 隙間の幅（ピクセル）。好みで調整してください
        const bottomPad = Math.max(0, camRgb.rows - srcRgb.rows);
        srcPadded = new cv.Mat();
        cv.copyMakeBorder(
            srcRgb,
            srcPadded,
            0, bottomPad, 0, gap, // 上, 下, 左, 右 の余白
            cv.BORDER_CONSTANT,
            new cv.Scalar(240, 240, 240, 255) // 隙間の色（薄いグレー。白なら 255,255,255）
        );
        matchMat = new cv.Mat();
        cv.drawMatches(srcPadded, srcKp, camRgb, camKp, goodMatches, matchMat, green);
        cv.imshow(matchCanvas, matchMat);

        // 4. 位置・回転・縮尺合わせ（ホモグラフィ変換）
        if (maxDrawCount < 4) {
            statusEl.textContent = `一致する点が少なすぎます（${maxDrawCount}点 / 最低4点必要）。`;
            return;
        }

        // 「カメラの点 → ソースの点」へ合わせる変換行列を計算
        matCamPts = cv.matFromArray(maxDrawCount, 1, cv.CV_32FC2, ptsCam);
        matSrcPts = cv.matFromArray(maxDrawCount, 1, cv.CV_32FC2, ptsSrc);
        H = cv.findHomography(matCamPts, matSrcPts, cv.RANSAC, 5.0);

        if (H.empty()) {
            statusEl.textContent = '特徴点は見つかりましたが、位置合わせの計算に失敗しました。';
            return;
        }

        // カメラ画像をソース画像のサイズ・向き・縮尺に合わせて変形
        alignedMat = new cv.Mat();
        cv.warpPerspective(
            camRgba,
            alignedMat,
            H,
            new cv.Size(srcRgba.cols, srcRgba.rows)
        );
        cv.imshow(alignedCanvas, alignedMat);

        // ★ 5. 一致度比較（差分画像：一致するほど黒、違うほど白くなる）
        alignedGray = new cv.Mat();
        diffMat = new cv.Mat();
        cv.cvtColor(alignedMat, alignedGray, cv.COLOR_RGBA2GRAY);
        cv.absdiff(srcGray, alignedGray, diffMat);
        cv.imshow(diffCanvas, diffMat);

        // ★ 6. dHash一致率の計算＆表示
        const cropPad = debugflg ? 40 : 0;
        const dhashRes = calcDHashSimilarity(pasteCanvas, alignedCanvas, cropPad);
        dhashResultEl.textContent =
            `dHash一致率: ${dhashRes.similarity}% (ハミング距離: ${dhashRes.hammingDistance}/64)`;

        statusEl.textContent = `完了！ 特徴点(ソース:${srcKp.size()} / カメラ:${camKp.size()}) → 上位${maxDrawCount}点で位置合わせしました。`;

    } catch (err) {
        console.error(err);
        statusEl.textContent = '画像処理中にエラーが発生しました（コンソールを確認してください）。';
    } finally {
        // メモリ解放（使ったOpenCVオブジェクトをすべて破棄）
        if (srcRgba) srcRgba.delete();
        if (srcRgb) srcRgb.delete();
        if (srcPadded) srcPadded.delete();
        if (srcGray) srcGray.delete();
        if (camRgba) camRgba.delete();
        if (camRgb) camRgb.delete();
        if (camGray) camGray.delete();
        if (mask) mask.delete();
        if (orb) orb.delete();
        if (srcKp) srcKp.delete();
        if (srcDes) srcDes.delete();
        if (srcKpMat) srcKpMat.delete();
        if (camKp) camKp.delete();
        if (camDes) camDes.delete();
        if (camKpMat) camKpMat.delete();
        if (bf) bf.delete();
        if (matches) matches.delete();
        if (goodMatches) goodMatches.delete();
        if (matchMat) matchMat.delete();
        if (matCamPts) matCamPts.delete();
        if (matSrcPts) matSrcPts.delete();
        if (H) H.delete();
        if (alignedMat) alignedMat.delete();
        if (alignedGray) alignedGray.delete();
        if (diffMat) diffMat.delete();
    }
}

// Canvasから64bitのdHash（0と1の64文字の文字列）を生成する関数
function computeDHash(canvas, cropPad = 0) {
    const width = 9;
    const height = 8;

    const sx = cropPad;
    const sy = cropPad;
    const sw = canvas.width - cropPad * 2;
    const sh = canvas.height - cropPad * 2;

    // 9x8 に縮小してピクセルを取得（余白がある場合は内側だけ切り抜く）
    const tempCanvas = document.createElement('canvas');
    tempCanvas.width = width;
    tempCanvas.height = height;
    const ctx = tempCanvas.getContext('2d', { willReadFrequently: true });

    if (sw > 0 && sh > 0) {
        ctx.drawImage(canvas, sx, sy, sw, sh, 0, 0, width, height);
    } else {
        ctx.drawImage(canvas, 0, 0, width, height);
    }

    const imgData = ctx.getImageData(0, 0, width, height).data;

    // 各ピクセルをグレースケール値に変換
    const gray = [];
    for (let i = 0; i < imgData.length; i += 4) {
        // 輝度計算 (0.299R + 0.587G + 0.114B)
        const lum = 0.299 * imgData[i] + 0.587 * imgData[i + 1] + 0.114 * imgData[i + 2];
        gray.push(lum);
    }

    // 横に隣り合うピクセルを比較して64bitハッシュを作成
    let hash = '';
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width - 1; x++) {
            const left = gray[y * width + x];
            const right = gray[y * width + (x + 1)];
            hash += left > right ? '1' : '0';
        }
    }
    return hash;
}

// 2つのCanvasのdHash一致率（%）を計算して返す関数
function calcDHashSimilarity(canvas1, canvas2, cropPad = 0) {
    const hash1 = computeDHash(canvas1, cropPad);
    const hash2 = computeDHash(canvas2, cropPad);

    let diffCount = 0;
    for (let i = 0; i < hash1.length; i++) {
        if (hash1[i] !== hash2[i]) {
            diffCount++;
        }
    }

    const similarity = ((64 - diffCount) / 64) * 100;
    return {
        similarity: similarity.toFixed(1), // 例: "92.2"
        hammingDistance: diffCount         // 異なるビット数 (0〜64)
    };
}
