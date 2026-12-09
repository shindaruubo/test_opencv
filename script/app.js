import { initializeApp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import {
    getDatabase,
    ref,
    get,
    set,
    push,
    update,
    remove,
    onValue,
    onDisconnect,
    goOnline,
    serverTimestamp
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-database.js";

(() => {
    // =========================================================
    // Firebase 初期化
    // =========================================================
    const firebaseConfig = {
        apiKey: "AIzaSyCdCo6joScl7AYd9nPkI3FbkugPm7QAudk",
        authDomain: "treasure-map-f110b.firebaseapp.com",
        databaseURL: "https://treasure-map-f110b-default-rtdb.asia-southeast1.firebasedatabase.app",
        projectId: "treasure-map-f110b",
        storageBucket: "treasure-map-f110b.firebasestorage.app",
        messagingSenderId: "655545039490",
        appId: "1:655545039490:web:78323ca2e94ae47710129b"
    };

    const firebaseApp = initializeApp(firebaseConfig);
    const db = getDatabase(firebaseApp);

    // =========================================================
    // 設定パラメータ
    // =========================================================
    const DEFAULT_GRADE = 'g18';
    const MAX_INPUT_SIDE = 450;       // 入力画像（カメラ含む）の長辺上限px
    const INPUT_MAX_FEATURES = 1000;  // 入力側から抽出するORB点数
    const PAD = 40;                   // ORBの端31px無視対策の余白
    const PAD_COLOR = '#000000';
    const RATIO_THRESHOLD = 0.75;     // Lowe's Ratio Test の閾値

    // 確信度判定パラメータ
    const MIN_MATCH_COUNT = 5;        // 最低一致点数（これ未満は一致なし）
    const CONFIDENT_MIN_MATCH = 10;   // トリプルスコアで「自信あり」とみなす最低一致点数
    const TRIPLE_RATIO = 3.0;         // 圧勝倍率（これでしょ？）
    const DOUBLE_MIN_MATCH = 8;       // 3回連続1位で「自信あり」とみなすベスト一致点数
    const DOUBLE_RATIO = 2.0;         // 3回連続1位時の合計倍率

    // スマホ連写（案A）設定
    const BURST_COUNT = 3;            // 先撮り枚数
    const BURST_INTERVAL_MS = 150;    // 撮影間隔（3枚で約0.3秒）

    // 共有ルーム・ルート設定
    const SESSION_STORAGE_KEY = 'ff14_g18_room_session_v1';
    const CAMERA_PAUSED_SESSION_KEY = 'ff14_g18_camera_paused_room_v1';
    const ROOM_TTL_MS = 3 * 60 * 60 * 1000; // 部屋作成から3時間
    const EXACT_SOLVE_LIMIT = 9;      // 9件以下は100%全探索、10件以上は高速近似へ自動切替
    const DEFAULT_TELE_PENALTY = 6.0; // テレポ換算ロスデフォルト値
    const COST_EPS = 1e-9;            // 浮動小数点誤差による端末間ルート差異を防止
    const DEFAULT_WORLD_MAP_BOUNDS = {
        minX: 1.0,
        maxX: 41.9,
        minY: 1.0,
        maxY: 41.9
    };

    function normalizeGrade(raw) {
        const val = String(raw || '').trim().toLowerCase();
        return /^[a-z0-9_-]{1,16}$/.test(val) ? val : '';
    }

    const urlParams = new URLSearchParams(location.search);
    const activeGrade = normalizeGrade(urlParams.get('grade')) || DEFAULT_GRADE;
    const ASSET_BASE_DIR = `./asset/${activeGrade}`;
    const CONFIG_JSON_URL = `${ASSET_BASE_DIR}/config.json`;
    const FEATURES_JSON_URL = `${ASSET_BASE_DIR}/features.json`;

    function getAssetUrl(relPath) {
        const cleaned = String(relPath || '').trim().replace(/^\.?\//, '');
        return `${ASSET_BASE_DIR}/${cleaned}`;
    }

    // =========================================================
    // DOM要素の取得
    // =========================================================
    const pageHeadingEl = document.getElementById('page-heading');
    const statusEl = document.getElementById('status');
    const jsonStatusEl = document.getElementById('json-status');

    // ルームUI
    const roomPanelEl = document.getElementById('room-panel');
    const roomJoinFormEl = document.getElementById('room-join-form');
    const roomCodeInput = document.getElementById('room-code-input');
    const playerNameInput = document.getElementById('player-name-input');
    const roomGenBtn = document.getElementById('room-gen-btn');
    const roomJoinBtn = document.getElementById('room-join-btn');
    const roomErrorMsgEl = document.getElementById('room-error-msg');
    const roomActiveBarEl = document.getElementById('room-active-bar');
    const roomCodeDisplayEl = document.getElementById('room-code-display');
    const roomTtlDisplayEl = document.getElementById('room-ttl-display');
    const roomMembersDisplayEl = document.getElementById('room-members-display');
    const copyRoomUrlBtn = document.getElementById('copy-room-url-btn');
    const copyRoomCodeBtn = document.getElementById('copy-room-code-btn');
    const roomLeaveBtn = document.getElementById('room-leave-btn');

    const cameraPanelEl = document.getElementById('camera-panel');
    const cameraStageEl = cameraPanelEl ? cameraPanelEl.querySelector('.camera-stage') : null;
    let video = document.getElementById('video');
    const guideBox = document.getElementById('guide-box');
    const cameraMsgEl = document.getElementById('camera-msg');
    const snapBtn = document.getElementById('snap');
    const snapBtnDefaultText = snapBtn.textContent;
    const cameraToggleBtn = document.getElementById('camera-toggle-btn');

    const fileInput = document.getElementById('file_input');
    const pasteCanvas = document.getElementById('paste_canvas');

    const resultAreaEl = document.getElementById('result-area');
    const judgeResultEl = document.getElementById('judgeResult');

    const mapPlotPanelEl = document.getElementById('map-plot-panel');
    const mapPanelTitleEl = document.getElementById('map-panel-title');
    const mapAreaTabsEl = document.getElementById('map-area-tabs');
    const worldMapImgEl = document.getElementById('world-map-img');
    const worldMapSvgEl = document.getElementById('world-map-svg');
    const worldMapMarkersEl = document.getElementById('world-map-markers');
    const routeSummaryEl = document.getElementById('route-summary');
    const currentPosDisplayEl = document.getElementById('current-pos-display');
    const clearCurrentBtn = document.getElementById('clear-current-btn');
    const routeListEl = document.getElementById('route-list');
    const copyMacroBtn = document.getElementById('copy-macro-btn');
    const resetRouteBtn = document.getElementById('reset-route-btn');

    const scrollTopBtn = document.getElementById('scroll-top-btn');
    const modeToggleBtn = document.getElementById('mode-toggle-btn');
    const zoomBtns = document.querySelectorAll('.zoom-btn');

    if (roomCodeInput) {
        roomCodeInput.placeholder = `例: ${activeGrade.toUpperCase()}PT`;
    }

    // =========================================================
    // 状態管理
    // =========================================================
    let gradeConfig = null;
    let configAreas = {};
    let configTeleportFees = {};
    let configMapsByFile = new Map();
    let configTelePenalty = DEFAULT_TELE_PENALTY;
    let defaultAreaId = '';
    let selectedMapAreaId = null;
    let keepEmptySelectedArea = false;
    let lastRouteTabsKey = '';
    let lastFirstAreaId = '';

    let savedFeaturesList = [];
    let isCvReady = false;
    let isConfigReady = false;
    let isJsonReady = false;
    let debugflg = true; // true: PAD=40 + 白黒マスクあり
    let currentStream = null;
    let currentMode = detectMobileDevice() ? 'mobile' : 'pc';
    let cameraZoom = 1.0;
    let isCameraPaused = false;
    let isJudging = false;
    let isRoomReconnecting = document.documentElement.classList.contains('is-room-reconnecting');

    // ルート管理用の状態（Firebase同期）
    let addedTreasures = [];    // [{ id, mapNo, label, areaId, x, y, name, owner, addedAt }]
    let currentLocation = null; // { areaId, x, y, label }
    let visitedAreas = {};      // { [areaId]: number }
    let lastCalculatedRoute = { steps: [], totalFee: 0, totalDist: 0 };

    // Firebase ルーム状態
    let activeRoomCode = null;
    let activePlayerName = 'メンバー';
    let roomExpiresAt = 0;
    let onlineMembers = [];
    let unsubRoom = null;
    let unsubConnected = null;
    let ttlTimerId = null;
    let serverTimeOffset = 0;
    let serverOffsetResolved = false;
    let resolveServerOffsetPromise = null;
    const serverOffsetReady = new Promise((resolve) => {
        resolveServerOffsetPromise = resolve;
    });

    onValue(ref(db, '.info/serverTimeOffset'), (snap) => {
        serverTimeOffset = Number(snap.val()) || 0;
        if (!serverOffsetResolved) {
            serverOffsetResolved = true;
            resolveServerOffsetPromise();
        }
    });

    function getServerNow() {
        return Date.now() + serverTimeOffset;
    }

    function setRoomReconnecting(flag) {
        isRoomReconnecting = Boolean(flag);
        document.documentElement.classList.toggle('is-room-reconnecting', isRoomReconnecting);
    }

    // =========================================================
    // 初期化処理（OpenCV.js / config.json / features.json を並列で待機）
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

    const configReady = (async () => {
        try {
            const res = await fetch(`${CONFIG_JSON_URL}?t=${Date.now()}`, {
                cache: 'no-store'
            });
            if (!res.ok) {
                throw new Error(`HTTP ${res.status}`);
            }
            const parsed = await res.json();
            if (!parsed || typeof parsed !== 'object' || !parsed.areas || !Array.isArray(parsed.maps)) {
                throw new Error('config.json の形式が不正です');
            }

            gradeConfig = parsed;
            configAreas = parsed.areas;
            configTeleportFees = (parsed.teleportFees && typeof parsed.teleportFees === 'object')
                ? parsed.teleportFees
                : {};
            configTelePenalty = (typeof parsed.telePenalty === 'number' && parsed.telePenalty >= 0)
                ? parsed.telePenalty
                : DEFAULT_TELE_PENALTY;
            defaultAreaId = parsed.defaultAreaId || Object.keys(configAreas)[0] || '';

            configMapsByFile = new Map();
            parsed.maps.forEach((m) => {
                if (!m || !m.file) return;
                const cleanFile = String(m.file).trim().replace(/^\.?\//, '');
                configMapsByFile.set(cleanFile, { ...m, file: cleanFile });
            });

            if (parsed.title) {
                document.title = `${parsed.title} をやるんだよ`;
                if (pageHeadingEl) {
                    pageHeadingEl.textContent = `${parsed.title} 画像判定`;
                }
            }

            isConfigReady = true;
            if (activeRoomCode && (addedTreasures.length > 0 || currentLocation)) {
                recalculateAndRenderRoute();
            }
        } catch (err) {
            console.error('config.json 読み込みエラー:', err);
        }
    })();

    const featuresReady = (async () => {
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
            console.error('features.json 読み込みエラー:', err);
            if (jsonStatusEl) {
                jsonStatusEl.style.display = 'none';
            }
        }
    })();

    const allReady = Promise.all([cvReady, configReady, featuresReady]).then(() => {
        if (isCvReady && isConfigReady && isJsonReady) {
            statusEl.textContent = getReadyStatusMessage();
        } else if (isCvReady && (!isConfigReady || !isJsonReady)) {
            statusEl.textContent = '設定または地図データの読み込みに失敗しました。ページを再読み込みしてください。';
        }
    }).catch((err) => {
        console.error(err);
        statusEl.textContent = '初期化エラー: ' + (err.message || err);
    });

    function getReadyStatusMessage() {
        if (isRoomReconnecting) {
            return '前回の共有ルームへ再接続しています...';
        }
        if (currentMode === 'mobile') {
            if (!activeRoomCode) {
                return '準備完了！先に共有ルームへ入室してください。';
            }
            return isCameraPaused
                ? 'カメラ一時停止中（必要なときに再開できます）'
                : '準備完了！カメラで地図を撮影してください。';
        }
        return '準備完了  画像を貼り付け（Ctrl+V）または選択してください。';
    }

    // =========================================================
    // ローカルセッション管理（クライアントID・部屋自動復帰・自分の追加ID・カメラ状態）
    // =========================================================
    function getOrCreateClientId() {
        const session = loadLocalSession();
        if (session.clientId && /^[A-Za-z0-9_-]{6,40}$/.test(session.clientId)) {
            return session.clientId;
        }
        const newId = 'c_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
        saveLocalSession({ ...session, clientId: newId });
        return newId;
    }

    function loadLocalSession() {
        try {
            const raw = localStorage.getItem(SESSION_STORAGE_KEY);
            return raw ? JSON.parse(raw) : {};
        } catch (_) {
            return {};
        }
    }

    function saveLocalSession(patch) {
        try {
            const prev = loadLocalSession();
            localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify({ ...prev, ...patch }));
        } catch (err) {
            console.warn('セッション保存をスキップしました:', err);
        }
    }

    function saveCameraPauseSession(roomCode, paused) {
        const keyVal = `${activeGrade}:${roomCode}`;
        try {
            if (paused && roomCode) {
                sessionStorage.setItem(CAMERA_PAUSED_SESSION_KEY, keyVal);
            } else {
                sessionStorage.removeItem(CAMERA_PAUSED_SESSION_KEY);
            }
        } catch (_) {
            // sessionStorage 利用不可時は無視
        }
    }

    function isCameraPausedInSession(roomCode) {
        if (!roomCode) return false;
        try {
            return sessionStorage.getItem(CAMERA_PAUSED_SESSION_KEY) === `${activeGrade}:${roomCode}`;
        } catch (_) {
            return false;
        }
    }

    function clearCameraPauseSession() {
        saveCameraPauseSession('', false);
    }

    function getMyTreasureIdsSet(roomCode) {
        if (!roomCode) return new Set();
        const session = loadLocalSession();
        if (session.myTreasureRoom === roomCode && Array.isArray(session.myTreasureIds)) {
            return new Set(session.myTreasureIds);
        }
        return new Set();
    }

    function addMyTreasureId(roomCode, treasureId) {
        if (!roomCode || !treasureId) return;
        const session = loadLocalSession();
        const list = (session.myTreasureRoom === roomCode && Array.isArray(session.myTreasureIds))
            ? [...session.myTreasureIds]
            : [];
        if (!list.includes(treasureId)) {
            list.push(treasureId);
        }
        if (list.length > 100) {
            list.splice(0, list.length - 100);
        }
        saveLocalSession({
            myTreasureRoom: roomCode,
            myTreasureIds: list
        });
    }

    function removeMyTreasureId(roomCode, treasureId) {
        if (!roomCode || !treasureId) return;
        const session = loadLocalSession();
        if (session.myTreasureRoom !== roomCode || !Array.isArray(session.myTreasureIds)) return;
        const filtered = session.myTreasureIds.filter((id) => id !== treasureId);
        saveLocalSession({
            myTreasureRoom: roomCode,
            myTreasureIds: filtered
        });
    }

    function clearMyTreasureIds() {
        saveLocalSession({
            myTreasureRoom: '',
            myTreasureIds: []
        });
    }

    function isMyTreasure(treasure) {
        if (!treasure || !treasure.id || !activeRoomCode) return false;
        return getMyTreasureIdsSet(activeRoomCode).has(treasure.id);
    }

    const myClientId = getOrCreateClientId();

    // =========================================================
    // Firebase 部屋共有ロジック
    // =========================================================
    function normalizeRoomCode(raw) {
        return String(raw || '').trim().toUpperCase();
    }

    function isValidRoomCode(code) {
        return /^[A-Z0-9_-]{3,16}$/.test(code);
    }

    function generateRandomRoomCode() {
        const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
        let code = '';
        for (let i = 0; i < 6; i++) {
            code += chars[Math.floor(Math.random() * chars.length)];
        }
        return code;
    }

    function showRoomError(msg) {
        if (!roomErrorMsgEl) return;
        if (!msg) {
            roomErrorMsgEl.style.display = 'none';
            roomErrorMsgEl.textContent = '';
            return;
        }
        roomErrorMsgEl.textContent = msg;
        roomErrorMsgEl.style.display = 'block';
    }

    function formatRemainingTtl(expiresAt) {
        const diffMs = Math.max(0, expiresAt - getServerNow());
        const totalMin = Math.ceil(diffMs / 60000);
        const h = Math.floor(totalMin / 60);
        const m = totalMin % 60;
        if (h > 0) {
            return `残り約 ${h}時間${m}分`;
        }
        return `残り約 ${m}分`;
    }

    function updateRoomUI() {
        if (!activeRoomCode) {
            roomJoinFormEl.style.display = 'flex';
            roomActiveBarEl.style.display = 'none';
            return;
        }

        roomJoinFormEl.style.display = 'none';
        roomActiveBarEl.style.display = 'flex';
        roomCodeDisplayEl.textContent = activeRoomCode;
        roomTtlDisplayEl.textContent = roomExpiresAt ? formatRemainingTtl(roomExpiresAt) : '';

        if (onlineMembers.length > 0) {
            const names = onlineMembers.map((m) => m.name).join('、');
            roomMembersDisplayEl.textContent = `参加者 (${onlineMembers.length}人): ${names}`;
        } else {
            roomMembersDisplayEl.textContent = `あなた: ${activePlayerName}`;
        }
    }

    function cleanupRoomListeners() {
        if (unsubRoom) {
            unsubRoom();
            unsubRoom = null;
        }
        if (unsubConnected) {
            unsubConnected();
            unsubConnected = null;
        }
        if (ttlTimerId) {
            clearInterval(ttlTimerId);
            ttlTimerId = null;
        }
    }

    function checkRoomExpirationNow() {
        if (!activeRoomCode || !roomExpiresAt) return false;
        if (getServerNow() > roomExpiresAt) {
            leaveRoom({
                skipMemberRemove: true,
                expiredMessage: `部屋 [${activeRoomCode}] の有効期限（3時間）が切れました。`
            });
            return true;
        }
        return false;
    }

    async function leaveRoom(options = {}) {
        const prevRoom = activeRoomCode;
        cleanupRoomListeners();

        if (prevRoom && !options.skipMemberRemove) {
            try {
                await remove(ref(db, `rooms/${prevRoom}/members/${myClientId}`));
            } catch (_) {
                // 期限切れやオフライン時は無視
            }
        }

        activeRoomCode = null;
        roomExpiresAt = 0;
        onlineMembers = [];
        addedTreasures = [];
        currentLocation = null;
        visitedAreas = {};
        selectedMapAreaId = null;
        keepEmptySelectedArea = false;
        lastRouteTabsKey = '';
        lastFirstAreaId = '';
        isCameraPaused = false;

        stopCamera();
        updateCameraUIState();

        if (!options.keepSession) {
            saveLocalSession({ roomCode: '', roomGrade: activeGrade });
            clearMyTreasureIds();
            clearCameraPauseSession();
            const url = new URL(location.href);
            if (url.searchParams.has('room')) {
                url.searchParams.delete('room');
                history.replaceState(null, '', url.toString());
            }
        }

        updateRoomUI();
        recalculateAndRenderRoute();

        if (isCvReady && isConfigReady && isJsonReady) {
            statusEl.textContent = getReadyStatusMessage();
        }

        if (options.expiredMessage) {
            showRoomError(options.expiredMessage);
        }
    }

    async function joinRoom(rawCode, rawName, options = {}) {
        const createIfMissing = options.createIfMissing !== false;
        const isAutoReconnect = Boolean(options.isAutoReconnect);

        showRoomError('');
        const code = normalizeRoomCode(rawCode);
        if (!isValidRoomCode(code)) {
            setRoomReconnecting(false);
            showRoomError('部屋番号は 3〜16文字の半角英数字（または - _）で入力してください。');
            return false;
        }

        if (!isAutoReconnect && document.activeElement && typeof document.activeElement.blur === 'function') {
            document.activeElement.blur();
        }

        const trimmedInputName = String(rawName || '').trim().slice(0, 15);
        const playerName = trimmedInputName || 'メンバー';
        roomJoinBtn.disabled = true;
        roomJoinBtn.textContent = '接続中...';

        try {
            await Promise.race([serverOffsetReady, sleep(1500)]);

            if (activeRoomCode) {
                await leaveRoom({ keepSession: true });
            }

            const roomRef = ref(db, `rooms/${code}`);
            const snap = await get(roomRef);
            const now = getServerNow();
            const existing = snap.val();
            const isMissingOrExpired = !existing || typeof existing.expiresAt !== 'number' || now > existing.expiresAt;

            if (isMissingOrExpired) {
                if (!createIfMissing) {
                    // 自動復帰時は期限切れ・消滅済みの部屋を新規作成せず未入室フォームへ戻す
                    saveLocalSession({ roomCode: '', roomGrade: activeGrade });
                    clearMyTreasureIds();
                    clearCameraPauseSession();
                    updateRoomUI();
                    updateCameraUIState();
                    showRoomError(`部屋 [${code}] は有効期限（3時間）が切れたか終了しています。新しく部屋を作成してください。`);
                    return false;
                }

                // 新規部屋、または3時間の生存期間切れの場合は初期化して作成
                await set(roomRef, {
                    createdAt: serverTimestamp(),
                    expiresAt: now + ROOM_TTL_MS,
                    currentLocation: null,
                    treasures: null,
                    visitedAreas: null
                });
                roomExpiresAt = now + ROOM_TTL_MS;
                clearMyTreasureIds();
                clearCameraPauseSession();
            } else {
                roomExpiresAt = existing.expiresAt;
                const prevSession = loadLocalSession();
                if (prevSession.myTreasureRoom && prevSession.myTreasureRoom !== code) {
                    clearMyTreasureIds();
                }
            }

            activeRoomCode = code;
            activePlayerName = playerName;
            roomCodeInput.value = code;
            playerNameInput.value = trimmedInputName;

            saveLocalSession({
                roomCode: code,
                roomGrade: activeGrade,
                playerName: trimmedInputName
            });

            // URLに ?room= を反映（gradeがg18以外なら保持）
            const url = new URL(location.href);
            if (activeGrade !== DEFAULT_GRADE) {
                url.searchParams.set('grade', activeGrade);
            }
            url.searchParams.set('room', code);
            history.replaceState(null, '', url.toString());

            // オンラインメンバー表示 & スリープ切断再登録
            const memberRef = ref(db, `rooms/${code}/members/${myClientId}`);
            unsubConnected = onValue(ref(db, '.info/connected'), (connSnap) => {
                if (connSnap.val() === true && activeRoomCode === code) {
                    onDisconnect(memberRef).remove().catch(() => { });
                    set(memberRef, {
                        name: activePlayerName,
                        online: true,
                        lastSeen: serverTimestamp()
                    }).catch(() => { });
                }
            });

            // 部屋データ全体をリアルタイム購読
            unsubRoom = onValue(roomRef, (roomSnap) => {
                const data = roomSnap.val();
                if (!data || typeof data.expiresAt !== 'number' || getServerNow() > data.expiresAt) {
                    leaveRoom({
                        skipMemberRemove: true,
                        expiredMessage: `部屋 [${code}] は作成から3時間が経過したため終了しました。新しく部屋を作成してください。`
                    });
                    return;
                }

                roomExpiresAt = data.expiresAt;

                const treasuresObj = data.treasures || {};
                addedTreasures = Object.entries(treasuresObj)
                    .filter(([, t]) => t && typeof t.x === 'number' && typeof t.y === 'number')
                    .map(([key, t]) => ({ id: key, ...t }))
                    .sort((a, b) => {
                        const diff = (a.addedAt || 0) - (b.addedAt || 0);
                        if (diff !== 0) return diff;
                        return String(a.id).localeCompare(String(b.id));
                    });

                currentLocation = (data.currentLocation && typeof data.currentLocation.x === 'number')
                    ? data.currentLocation
                    : null;

                visitedAreas = (data.visitedAreas && typeof data.visitedAreas === 'object')
                    ? data.visitedAreas
                    : {};

                const membersObj = data.members || {};
                onlineMembers = Object.values(membersObj)
                    .filter((m) => m && m.online)
                    .map((m) => ({ name: m.name || 'メンバー' }));

                updateRoomUI();
                recalculateAndRenderRoute();
            }, (err) => {
                console.error('Firebase購読エラー:', err);
                showRoomError('共有部屋との通信でエラーが発生しました: ' + (err.message || err));
            });

            // 残り時間表示と期限切れ監視タイマー（30秒ごと）
            ttlTimerId = setInterval(() => {
                if (checkRoomExpirationNow()) return;
                if (activeRoomCode && roomExpiresAt) {
                    roomTtlDisplayEl.textContent = formatRemainingTtl(roomExpiresAt);
                }
            }, 30000);

            updateRoomUI();

            // 自動復帰時は一時停止状態をタブ単位で維持し、手動入室時はカメラ起動＋自動スクロール
            isCameraPaused = isAutoReconnect ? isCameraPausedInSession(code) : false;
            if (!isAutoReconnect) {
                clearCameraPauseSession();
            }
            updateCameraUIState();
            if (currentMode === 'mobile' && !isCameraPaused) {
                await startCamera();
                if (!isAutoReconnect) {
                    scrollToCameraStage();
                }
            }

            return true;
        } catch (err) {
            console.error('入室エラー:', err);
            if (isAutoReconnect) {
                showRoomError('前回の共有ルームへの接続に失敗しました。通信環境を確認して再度お試しください。');
            } else if (!options.silent) {
                showRoomError('部屋への接続に失敗しました: ' + (err.message || err));
            }
            return false;
        } finally {
            setRoomReconnecting(false);
            roomJoinBtn.disabled = false;
            roomJoinBtn.textContent = 'この部屋に入る / 作成する';
            if (isCvReady && isConfigReady && isJsonReady) {
                statusEl.textContent = getReadyStatusMessage();
            }
        }
    }

    roomGenBtn.addEventListener('click', () => {
        roomCodeInput.value = generateRandomRoomCode();
        showRoomError('');
    });

    roomJoinBtn.addEventListener('click', () => {
        joinRoom(roomCodeInput.value, playerNameInput.value);
    });

    roomCodeInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            joinRoom(roomCodeInput.value, playerNameInput.value);
        }
    });

    playerNameInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            joinRoom(roomCodeInput.value, playerNameInput.value);
        }
    });

    roomLeaveBtn.addEventListener('click', () => {
        leaveRoom();
    });

    copyRoomUrlBtn.addEventListener('click', async () => {
        if (!activeRoomCode) return;
        const shareUrl = new URL(location.pathname, location.origin);
        if (activeGrade !== DEFAULT_GRADE) {
            shareUrl.searchParams.set('grade', activeGrade);
        }
        shareUrl.searchParams.set('room', activeRoomCode);
        try {
            await navigator.clipboard.writeText(shareUrl.toString());
            const prev = copyRoomUrlBtn.textContent;
            copyRoomUrlBtn.textContent = '✅ コピーしました！';
            setTimeout(() => {
                copyRoomUrlBtn.textContent = prev;
            }, 1400);
        } catch (err) {
            alert('URLコピーに失敗しました: ' + (err.message || err));
        }
    });

    copyRoomCodeBtn.addEventListener('click', async () => {
        if (!activeRoomCode) return;
        try {
            await navigator.clipboard.writeText(activeRoomCode);
            const prev = copyRoomCodeBtn.textContent;
            copyRoomCodeBtn.textContent = '✅ コピーしました！';
            setTimeout(() => {
                copyRoomCodeBtn.textContent = prev;
            }, 1400);
        } catch (err) {
            alert('番号コピーに失敗しました: ' + (err.message || err));
        }
    });

    // =========================================================
    // カメラの起動・一時停止・再開
    // =========================================================
    function waitForVideoReady(videoEl, timeoutMs = 1500) {
        if (videoEl.readyState >= 2 && videoEl.videoWidth > 0) {
            return Promise.resolve();
        }
        return new Promise((resolve) => {
            let done = false;
            const finish = () => {
                if (done) return;
                done = true;
                videoEl.removeEventListener('loadeddata', finish);
                videoEl.removeEventListener('playing', finish);
                clearTimeout(timer);
                resolve();
            };
            const timer = setTimeout(finish, timeoutMs);
            videoEl.addEventListener('loadeddata', finish, { once: true });
            videoEl.addEventListener('playing', finish, { once: true });
        });
    }

    async function attachStreamToVideo(stream) {
        currentStream = stream;
        video.srcObject = stream;
        try {
            await video.play();
        } catch (_) {
            // autoplayで自動再生される場合は無視
        }
        await waitForVideoReady(video);
        fitVideoToStage();
        requestAnimationFrame(fitVideoToStage);
    }

    async function startCamera() {
        if (!activeRoomCode || currentStream || isCameraPaused) return;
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
            await attachStreamToVideo(stream);
        } catch (err) {
            try {
                const stream = await navigator.mediaDevices.getUserMedia({
                    video: {
                        width: { ideal: 1920 },
                        height: { ideal: 1080 }
                    },
                    audio: false
                });
                await attachStreamToVideo(stream);
            } catch (err2) {
                showCameraWarning('カメラを起動できませんでした（' + err2.message + '）。下のボタンで貼り付けモードに切替できます。');
                snapBtn.disabled = true;
            }
        }
    }

    function updateCameraUIState() {
        const isWaiting = !activeRoomCode;
        if (cameraPanelEl) {
            cameraPanelEl.classList.toggle('is-room-waiting', isWaiting);
            cameraPanelEl.classList.toggle('is-camera-paused', !isWaiting && isCameraPaused);
        }
        if (cameraToggleBtn) {
            cameraToggleBtn.textContent = isCameraPaused
                ? '▶ カメラを再開する'
                : '⏸ カメラを一時停止';
        }
    }

    function scrollToCameraStage() {
        if (currentMode !== 'mobile' || !activeRoomCode || isCameraPaused || !cameraStageEl) return;
        setTimeout(() => {
            if (currentMode !== 'mobile' || !activeRoomCode || isCameraPaused || !cameraStageEl) return;
            fitVideoToStage();
            cameraStageEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
            setTimeout(fitVideoToStage, 450);
        }, 180);
    }

    function pauseCamera(options = {}) {
        if (!options.force && (isJudging || isCameraPaused)) return;
        isCameraPaused = true;
        saveCameraPauseSession(activeRoomCode, true);
        stopCamera();
        updateCameraUIState();
        if (!options.silentStatus && isCvReady && isConfigReady && isJsonReady) {
            statusEl.textContent = getReadyStatusMessage();
        }
    }

    async function resumeCamera() {
        if (isJudging || !isCameraPaused || !activeRoomCode) return;
        isCameraPaused = false;
        saveCameraPauseSession(activeRoomCode, false);
        updateCameraUIState();
        if (cameraToggleBtn) cameraToggleBtn.disabled = true;

        try {
            await new Promise((resolve) => requestAnimationFrame(resolve));
            await startCamera();
            scrollToCameraStage();
            if (isCvReady && isConfigReady && isJsonReady) {
                statusEl.textContent = getReadyStatusMessage();
            }
        } finally {
            if (cameraToggleBtn) cameraToggleBtn.disabled = false;
        }
    }

    if (cameraToggleBtn) {
        cameraToggleBtn.addEventListener('click', () => {
            if (isJudging) return;
            if (isCameraPaused) {
                resumeCamera();
            } else {
                pauseCamera();
            }
        });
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

    function bindVideoEvents(videoEl) {
        if (!videoEl) return;
        videoEl.addEventListener('loadedmetadata', fitVideoToStage);
        videoEl.addEventListener('resize', fitVideoToStage);
    }

    function resetVideoElement() {
        if (!video || !video.parentElement) return video;
        const fresh = document.createElement('video');
        fresh.id = 'video';
        fresh.autoplay = true;
        fresh.playsInline = true;
        fresh.muted = true;
        fresh.setAttribute('autoplay', '');
        fresh.setAttribute('playsinline', '');
        fresh.setAttribute('muted', '');
        video.srcObject = null;
        video.replaceWith(fresh);
        video = fresh;
        bindVideoEvents(video);
        return video;
    }

    function stopCamera() {
        if (currentStream) {
            currentStream.getTracks().forEach((track) => track.stop());
            currentStream = null;
        }
        resetVideoElement();
    }

    function fitVideoToStage() {
        if (!video) return;
        video.style.width = '';
        video.style.height = '';
        video.style.transform = cameraZoom === 1
            ? 'translate(-50%, -50%)'
            : `translate(-50%, -50%) scale(${cameraZoom})`;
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

    bindVideoEvents(video);
    window.addEventListener('resize', () => {
        fitVideoToStage();
        if (activeRoomCode && isConfigReady && (addedTreasures.length > 0 || currentLocation)) {
            drawWorldMapOverlay(lastCalculatedRoute);
        }
    });

    let isResumingCamera = false;

    async function handleCameraResume() {
        if (currentMode !== 'mobile' || !activeRoomCode || isCameraPaused || isResumingCamera) return;
        isResumingCamera = true;

        try {
            let track = currentStream?.getVideoTracks?.()[0];

            // スリープ復帰直後の一時的な muted 状態に備え、少し待ってから再判定
            if (track && track.readyState === 'live' && track.muted) {
                await sleep(350);
                if (!activeRoomCode || isCameraPaused || currentMode !== 'mobile') return;
                track = currentStream?.getVideoTracks?.()[0];
            }

            if (!track || track.readyState !== 'live' || track.muted) {
                stopCamera();
                await startCamera();
            } else {
                if (video.srcObject !== currentStream) {
                    video.srcObject = currentStream;
                }
                if (video.paused || video.ended) {
                    try {
                        await video.play();
                    } catch (_) {
                        // autoplayで自動再生される場合は無視
                    }
                }
            }

            fitVideoToStage();
            setTimeout(fitVideoToStage, 300);
        } finally {
            isResumingCamera = false;
        }
    }

    function handleAppResume() {
        if (activeRoomCode) {
            if (checkRoomExpirationNow()) {
                return;
            }
            if (roomTtlDisplayEl && roomExpiresAt) {
                roomTtlDisplayEl.textContent = formatRemainingTtl(roomExpiresAt);
            }
            goOnline(db);
        }
        handleCameraResume();
    }

    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
            handleAppResume();
        }
    });

    window.addEventListener('pageshow', (e) => {
        if (e.persisted) {
            handleAppResume();
        }
    });

    async function applyMode(mode) {
        currentMode = mode;
        document.body.classList.remove('mode-mobile', 'mode-pc');
        document.body.classList.add(mode === 'mobile' ? 'mode-mobile' : 'mode-pc');

        if (mode === 'mobile') {
            isCameraPaused = false;
            clearCameraPauseSession();
            updateCameraUIState();
            if (modeToggleBtn) modeToggleBtn.textContent = '📋 PC用（貼り付け）に切替';
            if (activeRoomCode) {
                await startCamera();
                scrollToCameraStage();
            } else {
                stopCamera();
            }
            if (isCvReady && isConfigReady && isJsonReady) {
                statusEl.textContent = getReadyStatusMessage();
            }
        } else {
            if (modeToggleBtn) modeToggleBtn.textContent = '📷 スマホ用（カメラ）に切替';
            stopCamera();
            if (isCvReady && isConfigReady && isJsonReady) {
                statusEl.textContent = getReadyStatusMessage();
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

            pasteCanvas.width = resizedCanvas.width;
            pasteCanvas.height = resizedCanvas.height;
            pasteCanvas.getContext('2d').drawImage(resizedCanvas, 0, 0);

            statusEl.textContent = '画像を解析・マッチング中...';
            await sleep(25);

            const { results, elapsed } = evaluateCanvas(resizedCanvas);
            const judgment = judgeSingleResult(results);

            renderJudgeResult(judgment);
            updateStatusText(judgment, elapsed);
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
        if (isJudging || isCameraPaused || !activeRoomCode) return;
        if (!video.videoWidth || !video.videoHeight) {
            alert('カメラ映像がまだ準備できていません');
            return;
        }

        isJudging = true;
        snapBtn.disabled = true;
        if (cameraToggleBtn) cameraToggleBtn.disabled = true;
        const frames = [];

        try {
            await allReady;
            if (!checkReadyState()) return;

            snapBtn.textContent = '📸 撮影中...';
            for (let i = 0; i < BURST_COUNT; i++) {
                statusEl.textContent = `📸 撮影中 (${i + 1}/${BURST_COUNT})... そのままお待ちください`;
                frames.push(captureGuideBoxCanvas(video, guideBox));
                if (i < BURST_COUNT - 1) {
                    await sleep(BURST_INTERVAL_MS);
                }
            }

            snapBtn.textContent = '🔍 解析中...';
            const frameEvaluations = [];
            let totalElapsed = 0;
            let decidedJudgment = null;

            for (let i = 0; i < frames.length; i++) {
                statusEl.textContent = `🔍 解析中... もうスマホを動かしてOKです！`;
                await sleep(25);

                const { results, elapsed } = evaluateCanvas(frames[i]);
                totalElapsed += elapsed;
                frameEvaluations.push(results);

                if (isTripleWin(results)) {
                    decidedJudgment = {
                        confidence: 'triple',
                        results
                    };
                    break;
                }
            }

            if (!decidedJudgment) {
                decidedJudgment = judgeBurstResults(frameEvaluations);
            }

            renderJudgeResult(decidedJudgment);
            updateStatusText(decidedJudgment, totalElapsed);
            pauseCamera({ force: true, silentStatus: true });
            scrollToResult();
        } catch (err) {
            console.error(err);
            statusEl.textContent = '解析中にエラーが発生しました: ' + (err.message || err);
        } finally {
            frames.forEach(releaseCanvas);
            snapBtn.textContent = snapBtnDefaultText;
            snapBtn.disabled = !currentStream;
            if (cameraToggleBtn) cameraToggleBtn.disabled = false;
            isJudging = false;
        }
    });

    function checkReadyState() {
        if (!isCvReady) {
            statusEl.textContent = 'OpenCV.js の準備ができていません。';
            return false;
        }
        if (!isConfigReady) {
            statusEl.textContent = 'エリア設定（config.json）が読み込まれていません。';
            return false;
        }
        if (!isJsonReady || savedFeaturesList.length === 0) {
            statusEl.textContent = '地図データ（features.json）が読み込まれていません。';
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

    function judgeBurstResults(frameEvaluations) {
        const firstWinner = frameEvaluations[0]?.[0];
        const allSameWinner = Boolean(firstWinner) &&
            firstWinner.matchCount >= MIN_MATCH_COUNT &&
            frameEvaluations.every((res) =>
                res[0] &&
                res[0].name === firstWinner.name &&
                res[0].matchCount >= MIN_MATCH_COUNT
            );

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
    // 判定結果の本番UI描画
    // =========================================================
    function getCoordInfo(name) {
        const cleanFile = String(name || '').trim().replace(/^\.?\//, '');
        const fromConfig = configMapsByFile.get(cleanFile);
        if (fromConfig && typeof fromConfig.x === 'number' && typeof fromConfig.y === 'number') {
            return {
                areaId: fromConfig.areaId || defaultAreaId,
                mapNo: fromConfig.mapNo,
                x: fromConfig.x,
                y: fromConfig.y,
                file: fromConfig.file
            };
        }
        return null;
    }

    function updateStatusText(judgment, totalElapsed) {
        const ms = totalElapsed.toFixed(0);

        if (judgment.confidence === 'none' || !judgment.results[0]) {
            statusEl.textContent = `判定完了（一致なし / ${ms} ms）`;
        } else {
            statusEl.textContent = `判定完了！（${ms} ms）`;
        }
    }

    function renderJudgeResult(judgment) {
        const { confidence, results } = judgment;
        const best = results[0];
        const subCandidates = results.slice(1, 3);

        if (confidence === 'none' || !best) {
            judgeResultEl.innerHTML = `
                <div class="result-hero is-none">
                    <div class="result-badge">わからんが？</div>
                    <div class="result-comment">
                        適当な写真撮ってない？<br>
                        あるいはノイズが多いか、撮り直してみて
                    </div>
                </div>
            `;
            return;
        }

        let heroClass = 'is-mid';
        let badgeText = '……これか？';
        let commentText = '他の候補とも見比べてみて';

        if (confidence === 'triple') {
            heroClass = 'is-high';
            badgeText = 'これでしょ？';
            commentText = 'これだべ？';
        } else if (confidence === 'streak') {
            heroClass = 'is-high';
            badgeText = 'これ？';
            commentText = '合ってるよな？';
        }

        const safeBestName = escapeHtml(best.name);
        const safeBestImgSrc = escapeHtml(getAssetUrl(best.name));

        let html = `
            <div class="result-hero ${heroClass}" data-candidate-card>
                <div class="result-badge">${badgeText}</div>
                <div class="result-comment">${commentText}</div>
                <img class="result-hero-img" src="${safeBestImgSrc}" alt="第1候補" onerror="this.style.display='none'">
                <button type="button" class="decide-btn decide-btn-main" data-name="${safeBestName}">
                    📍 ルートに追加
                </button>
            </div>
        `;

        if (subCandidates.length > 0) {
            html += `<div class="result-sub-heading">他の候補</div>`;
            html += `<div class="result-sub-grid">`;
            subCandidates.forEach((r, idx) => {
                const safeName = escapeHtml(r.name);
                const safeImgSrc = escapeHtml(getAssetUrl(r.name));

                html += `
                    <div class="result-sub-card" data-candidate-card>
                        <img class="result-sub-img" src="${safeImgSrc}" alt="候補${idx + 2}" onerror="this.style.display='none'">
                        <div class="result-sub-info">
                            <div class="result-sub-rank">候補 ${idx + 2}</div>
                            <button type="button" class="decide-btn decide-btn-sub" data-name="${safeName}">
                                📍 ルートに追加
                            </button>
                        </div>
                    </div>
                `;
            });
            html += `</div>`;
        }

        judgeResultEl.innerHTML = html;
    }

    // 「ルートに追加」ボタンのクリック処理（1〜3位共通）
    judgeResultEl.addEventListener('click', async (e) => {
        const btn = e.target.closest('.decide-btn');
        if (!btn) return;

        const name = btn.dataset.name;
        if (!name) return;

        btn.disabled = true;
        try {
            const added = await addTreasureToRoute(name);
            if (!added) {
                btn.disabled = false;
                return;
            }

            const coord = getCoordInfo(name);
            const isMultiArea = Object.keys(configAreas).length > 1;
            const areaDisplay = coord ? (configAreas[coord.areaId]?.displayName || coord.areaId) : '';
            const label = coord
                ? (isMultiArea && areaDisplay ? `${areaDisplay} 地図#${coord.mapNo}` : `地図#${coord.mapNo}`)
                : '地図';

            judgeResultEl.innerHTML = `
                <div class="result-added-notice">
                    ✅ ${escapeHtml(label)} を共有ルートに追加しました！（現在 ${addedTreasures.length}枚）
                </div>
            `;
        } catch (err) {
            btn.disabled = false;
            alert('追加に失敗しました: ' + (err.message || err));
        }
    });

    // =========================================================
    // 巡回ルート最適化（第1層：エリア内 / 第2層：エリア横断）
    // =========================================================
    function calcDist(p1, p2) {
        return Math.hypot(p1.x - p2.x, p1.y - p2.y);
    }

    function getIntraMove(fromPos, toPos, aetherytes, telePenalty) {
        const directDist = calcDist(fromPos, toPos);
        let bestTele = null;
        let minTeleDist = Infinity;

        for (const [name, aPos] of Object.entries(aetherytes)) {
            const d = calcDist(aPos, toPos);
            if (d + COST_EPS < minTeleDist) {
                minTeleDist = d;
                bestTele = name;
            }
        }

        const viaTeleCost = telePenalty + minTeleDist;
        if (viaTeleCost + COST_EPS < directDist) {
            return { cost: viaTeleCost, method: 'teleport', aetheryte: bestTele, fee: 100 };
        }
        return { cost: directDist, method: 'fly', aetheryte: null, fee: 0 };
    }

    function getPermutations(arr) {
        if (arr.length <= 1) return [arr];
        const result = [];
        for (let i = 0; i < arr.length; i++) {
            const rest = arr.slice(0, i).concat(arr.slice(i + 1));
            for (const p of getPermutations(rest)) {
                result.push([arr[i], ...p]);
            }
        }
        return result;
    }

    function evaluateOrder(order, startCandidate, aetherytes, telePenalty) {
        let cost = 0;
        let intraFee = 0;
        const steps = [];

        let firstMove;
        if (startCandidate.type === 'current') {
            firstMove = getIntraMove(startCandidate.pos, order[0], aetherytes, telePenalty);
        } else {
            firstMove = { cost: calcDist(startCandidate.pos, order[0]), method: 'area_entry', aetheryte: startCandidate.name, fee: 0 };
        }
        cost += firstMove.cost;
        intraFee += firstMove.fee;
        steps.push({ treasure: order[0], move: firstMove });

        for (let i = 0; i < order.length - 1; i++) {
            const mv = getIntraMove(order[i], order[i + 1], aetherytes, telePenalty);
            cost += mv.cost;
            intraFee += mv.fee;
            steps.push({ treasure: order[i + 1], move: mv });
        }

        return { cost, intraFee, steps };
    }

    function getRouteSignature(res) {
        return res.steps
            .map((s) => `${String(s.treasure.mapNo ?? 999).padStart(4, '0')}:${String(s.treasure.id || '')}`)
            .join('|');
    }

    // 浮動小数点誤差を無視し、全端末で決定論的に同一ルートを選ぶ比較関数
    function isBetterRouteResult(cand, best, candEntryName, bestEntryName) {
        if (!best) return true;
        if (cand.cost + COST_EPS < best.cost) return true;
        if (best.cost + COST_EPS < cand.cost) return false;
        if (cand.intraFee !== best.intraFee) return cand.intraFee < best.intraFee;

        const sigA = getRouteSignature(cand);
        const sigB = getRouteSignature(best);
        if (sigA !== sigB) return sigA < sigB;

        return String(candEntryName || '') < String(bestEntryName || '');
    }

    // 10件以上の安全用：貪欲法 + 2-opt近似
    function buildGreedyOrder(targets, startPos, aetherytes, telePenalty) {
        const remaining = [...targets];
        const order = [];
        let cur = startPos;

        while (remaining.length > 0) {
            let bestIdx = 0;
            let bestCost = Infinity;
            for (let i = 0; i < remaining.length; i++) {
                const mv = getIntraMove(cur, remaining[i], aetherytes, telePenalty);
                if (mv.cost + COST_EPS < bestCost) {
                    bestCost = mv.cost;
                    bestIdx = i;
                }
            }
            const picked = remaining.splice(bestIdx, 1)[0];
            order.push(picked);
            cur = picked;
        }
        return order;
    }

    function solveArea(areaId, targets, startPos, telePenalty) {
        if (targets.length === 0) {
            return { areaId, entryAetheryte: null, steps: [], moveCost: 0, intraFee: 0 };
        }

        const area = configAreas[areaId];
        const aetherytes = area?.aetherytes;
        if (!aetherytes || Object.keys(aetherytes).length === 0) {
            const steps = targets.map((t) => ({
                treasure: t,
                move: { cost: 0, method: 'fly', aetheryte: null, fee: 0 }
            }));
            return { areaId, entryAetheryte: null, steps, moveCost: 0, intraFee: 0 };
        }

        const startCandidates = startPos
            ? [{ type: 'current', name: '現在地', pos: startPos }]
            : Object.entries(aetherytes).map(([name, pos]) => ({ type: 'aetheryte', name, pos }));

        let bestResult = null;
        let bestEntryName = '';

        if (targets.length <= EXACT_SOLVE_LIMIT) {
            const perms = getPermutations(targets);
            for (const sc of startCandidates) {
                for (const perm of perms) {
                    const res = evaluateOrder(perm, sc, aetherytes, telePenalty);
                    if (isBetterRouteResult(res, bestResult, sc.name, bestEntryName)) {
                        bestResult = res;
                        bestEntryName = sc.name;
                    }
                }
            }
        } else {
            for (const sc of startCandidates) {
                let order = buildGreedyOrder(targets, sc.pos, aetherytes, telePenalty);
                let bestRes = evaluateOrder(order, sc, aetherytes, telePenalty);
                let improved = true;

                while (improved) {
                    improved = false;
                    for (let i = 0; i < order.length - 1; i++) {
                        for (let j = i + 1; j < order.length; j++) {
                            const candidate = [
                                ...order.slice(0, i),
                                ...order.slice(i, j + 1).reverse(),
                                ...order.slice(j + 1)
                            ];
                            const candRes = evaluateOrder(candidate, sc, aetherytes, telePenalty);
                            if (candRes.cost + COST_EPS < bestRes.cost) {
                                order = candidate;
                                bestRes = candRes;
                                improved = true;
                            }
                        }
                    }
                }

                if (isBetterRouteResult(bestRes, bestResult, sc.name, bestEntryName)) {
                    bestResult = bestRes;
                    bestEntryName = sc.name;
                }
            }
        }

        return {
            areaId,
            entryAetheryte: startPos ? null : bestResult.steps[0].move.aetheryte,
            steps: bestResult.steps,
            moveCost: bestResult.cost,
            intraFee: bestResult.intraFee
        };
    }

    function getAreaFee(fromId, toId) {
        if (fromId === toId) return 100;
        const fee = configTeleportFees?.[fromId]?.[toId];
        return (typeof fee === 'number' && Number.isFinite(fee)) ? fee : 9999;
    }

    function solveAreaOrder(startAreaId, areaIds) {
        if (areaIds.length === 0) return { order: [], interFee: 0 };
        if (areaIds.length === 1) {
            const fee = startAreaId ? getAreaFee(startAreaId, areaIds[0]) : 0;
            return { order: [...areaIds], interFee: fee };
        }

        // 万が一7エリア以上の設定が来た場合は貪欲法へフォールバック
        if (areaIds.length > 7) {
            const remaining = [...areaIds].sort();
            const order = [];
            let cur = startAreaId;
            let interFee = 0;
            while (remaining.length > 0) {
                let bestIdx = 0;
                let bestStepFee = Infinity;
                for (let i = 0; i < remaining.length; i++) {
                    const f = cur ? getAreaFee(cur, remaining[i]) : 0;
                    if (f < bestStepFee) {
                        bestStepFee = f;
                        bestIdx = i;
                    }
                }
                const picked = remaining.splice(bestIdx, 1)[0];
                interFee += cur ? bestStepFee : 0;
                order.push(picked);
                cur = picked;
            }
            return { order, interFee };
        }

        const perms = getPermutations([...areaIds].sort());
        let bestFee = Infinity;
        let bestOrder = perms[0];

        for (const perm of perms) {
            let fee = startAreaId ? getAreaFee(startAreaId, perm[0]) : 0;
            for (let i = 0; i < perm.length - 1; i++) {
                fee += getAreaFee(perm[i], perm[i + 1]);
            }
            if (fee < bestFee || (fee === bestFee && perm.join('|') < bestOrder.join('|'))) {
                bestFee = fee;
                bestOrder = perm;
            }
        }

        return { order: bestOrder, interFee: bestFee };
    }

    function getAreaVisitedCount(areaId) {
        const val = Number(visitedAreas?.[areaId]);
        return Number.isFinite(val) && val > 0 ? Math.floor(val) : 0;
    }

    function planCurrentAreaRoute() {
        if (addedTreasures.length === 0) {
            return { steps: [], totalFee: 0, totalDist: 0 };
        }

        const groups = {};
        for (const t of addedTreasures) {
            const areaKey = t.areaId || defaultAreaId;
            if (!groups[areaKey]) groups[areaKey] = [];
            groups[areaKey].push(t);
        }

        const finalSteps = [];
        let totalFee = 0;
        let totalDist = 0;

        let remainingAreas = Object.keys(groups).sort();
        let prevAreaId = currentLocation ? (currentLocation.areaId || defaultAreaId) : null;

        if (currentLocation && groups[prevAreaId]) {
            const curRes = solveArea(prevAreaId, groups[prevAreaId], currentLocation, configTelePenalty);
            curRes.steps.forEach((s) => finalSteps.push({ ...s, interAreaFee: 0 }));
            totalFee += curRes.intraFee;
            totalDist += curRes.moveCost;
            remainingAreas = remainingAreas.filter((id) => id !== prevAreaId);
        }

        if (remainingAreas.length > 0) {
            // 巡回済み回数が少ないエリアグループから順に消化する
            const tiersMap = new Map();
            for (const aId of remainingAreas) {
                const vCount = getAreaVisitedCount(aId);
                if (!tiersMap.has(vCount)) tiersMap.set(vCount, []);
                tiersMap.get(vCount).push(aId);
            }

            const sortedTiers = Array.from(tiersMap.keys()).sort((a, b) => a - b);
            for (const tier of sortedTiers) {
                const tierAreas = tiersMap.get(tier);
                const { order, interFee } = solveAreaOrder(prevAreaId, tierAreas);
                totalFee += interFee;

                for (const aId of order) {
                    const areaRes = solveArea(aId, groups[aId], null, configTelePenalty);
                    const areaEnterFee = prevAreaId ? getAreaFee(prevAreaId, aId) : 0;

                    areaRes.steps.forEach((s, idx) => {
                        finalSteps.push({ ...s, interAreaFee: idx === 0 ? areaEnterFee : 0 });
                    });
                    totalFee += areaRes.intraFee;
                    totalDist += areaRes.moveCost;
                    prevAreaId = aId;
                }
            }
        }

        return { steps: finalSteps, totalFee, totalDist };
    }

    // =========================================================
    // Firebase リスト管理（追加・削除・消化）
    // =========================================================
    function ensureRoomJoined() {
        if (activeRoomCode) return true;
        alert('先に上部の「PT共有ルーム」から部屋に入るか作成してください。');
        roomPanelEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        roomCodeInput.focus();
        return false;
    }

    async function addTreasureToRoute(name) {
        if (!ensureRoomJoined()) return false;

        const coord = getCoordInfo(name);
        if (!coord) {
            alert(`地図に対応する座標設定が見つかりませんでした（${name}）`);
            return false;
        }

        const item = {
            mapNo: coord.mapNo,
            label: `地図#${coord.mapNo}`,
            areaId: coord.areaId,
            x: coord.x,
            y: coord.y,
            name: coord.file,
            owner: activePlayerName,
            addedAt: getServerNow()
        };

        // ローカル即時反映(onValue)より先に自分の追加IDを記録しておく
        const treasuresRef = ref(db, `rooms/${activeRoomCode}/treasures`);
        const newTreasureRef = push(treasuresRef);
        const newKey = newTreasureRef.key;
        if (newKey) {
            addMyTreasureId(activeRoomCode, newKey);
        }

        try {
            await set(newTreasureRef, item);
        } catch (err) {
            if (newKey) {
                removeMyTreasureId(activeRoomCode, newKey);
            }
            throw err;
        }

        requestAnimationFrame(() => {
            mapPlotPanelEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        });
        return true;
    }

    async function removeTreasureById(treasureId) {
        if (!activeRoomCode || !treasureId) return;
        try {
            await remove(ref(db, `rooms/${activeRoomCode}/treasures/${treasureId}`));
        } catch (err) {
            alert('削除に失敗しました: ' + (err.message || err));
        }
    }

    async function markTreasureDoneById(treasureId) {
        if (!activeRoomCode || !treasureId) return;
        const done = addedTreasures.find((t) => t.id === treasureId);
        if (!done) return;

        const prevAreaId = currentLocation ? (currentLocation.areaId || defaultAreaId) : null;
        const nextAreaId = done.areaId || defaultAreaId;

        const newCurrent = {
            areaId: nextAreaId,
            x: done.x,
            y: done.y,
            label: `${done.label} (${done.x.toFixed(1)}, ${done.y.toFixed(1)})`
        };

        const patch = {
            [`treasures/${treasureId}`]: null,
            currentLocation: newCurrent
        };

        // 現在地が別エリアへ移動したタイミングで、移動前のエリアを巡回済みにする
        if (prevAreaId && nextAreaId && prevAreaId !== nextAreaId) {
            const nextVisitedCount = Math.min(100, getAreaVisitedCount(prevAreaId) + 1);
            patch[`visitedAreas/${prevAreaId}`] = nextVisitedCount;
        }

        try {
            await update(ref(db, `rooms/${activeRoomCode}`), patch);
        } catch (err) {
            alert('消化の更新に失敗しました: ' + (err.message || err));
        }
    }

    async function clearCurrentLocation() {
        if (!activeRoomCode) return;
        try {
            await remove(ref(db, `rooms/${activeRoomCode}/currentLocation`));
        } catch (err) {
            alert('現在地のリセットに失敗しました: ' + (err.message || err));
        }
    }

    async function resetAllRoute() {
        if (!activeRoomCode) return;
        if (addedTreasures.length === 0 && !currentLocation && Object.keys(visitedAreas).length === 0) return;
        if (!confirm('この共有部屋の地図リストと現在地をすべて消去しますか？（PT全員の画面から消えます）')) return;

        try {
            await update(ref(db, `rooms/${activeRoomCode}`), {
                treasures: null,
                currentLocation: null,
                visitedAreas: null
            });
            clearMyTreasureIds();
        } catch (err) {
            alert('全消去に失敗しました: ' + (err.message || err));
        }
    }

    // =========================================================
    // マップ描画 & リスト描画
    // =========================================================
    function coordToPercent(x, y, bounds = DEFAULT_WORLD_MAP_BOUNDS) {
        const spanX = bounds.maxX - bounds.minX || 1;
        const spanY = bounds.maxY - bounds.minY || 1;
        const xPct = ((x - bounds.minX) / spanX) * 100;
        const yPct = ((y - bounds.minY) / spanY) * 100;
        return {
            xPct: Math.max(0, Math.min(100, xPct)),
            yPct: Math.max(0, Math.min(100, yPct))
        };
    }

    // 同一座標の地図が複数ある場合に少しオフセットして重なりを防ぐ
    function computePinPositions(areaEntries, bounds) {
        const keyMap = new Map();
        areaEntries.forEach((entry, idx) => {
            const t = entry.step.treasure;
            const key = `${t.x.toFixed(2)},${t.y.toFixed(2)}`;
            if (!keyMap.has(key)) keyMap.set(key, []);
            keyMap.get(key).push(idx);
        });

        return areaEntries.map((entry, idx) => {
            const t = entry.step.treasure;
            const base = coordToPercent(t.x, t.y, bounds);
            const key = `${t.x.toFixed(2)},${t.y.toFixed(2)}`;
            const group = keyMap.get(key);
            if (!group || group.length <= 1) {
                return base;
            }
            const posInGroup = group.indexOf(idx);
            const angle = (Math.PI * 2 * posInGroup) / group.length - Math.PI / 2;
            const radiusPct = 1.6;
            return {
                xPct: Math.max(0, Math.min(100, base.xPct + Math.cos(angle) * radiusPct)),
                yPct: Math.max(0, Math.min(100, base.yPct + Math.sin(angle) * radiusPct))
            };
        });
    }

    // 白縁付きの矢じりポリゴンを描画（ピンに隠れないよう先端位置・向きを厳密に指定）
    function buildArrowHeadSvg(tipX, tipY, dirX, dirY, len, halfWidth, fillColor, outlineW) {
        const norm = Math.hypot(dirX, dirY);
        if (norm < 1e-6) return '';
        const ux = dirX / norm;
        const uy = dirY / norm;
        const nx = -uy;
        const ny = ux;

        const baseX = tipX - ux * len;
        const baseY = tipY - uy * len;
        const notchX = tipX - ux * (len * 0.78);
        const notchY = tipY - uy * (len * 0.78);

        const lx = baseX + nx * halfWidth;
        const ly = baseY + ny * halfWidth;
        const rx = baseX - nx * halfWidth;
        const ry = baseY - ny * halfWidth;

        const pts = `${tipX.toFixed(1)},${tipY.toFixed(1)} ${lx.toFixed(1)},${ly.toFixed(1)} ${notchX.toFixed(1)},${notchY.toFixed(1)} ${rx.toFixed(1)},${ry.toFixed(1)}`;
        return `
            <polygon points="${pts}" fill="${fillColor}" stroke="rgba(255,255,255,0.95)" stroke-width="${outlineW.toFixed(1)}" stroke-linejoin="round" />
        `;
    }

    // 直線矢印（マウント移動）
    function buildStraightArrowSvg(p1, p2, startTrim, endTrim, pxScale) {
        const dx = p2.x - p1.x;
        const dy = p2.y - p1.y;
        const dist = Math.hypot(dx, dy);
        if (dist <= startTrim + endTrim + 4 * pxScale) return '';

        const ux = dx / dist;
        const uy = dy / dist;

        const lineW = 3.2 * pxScale;
        const outlineW = 5.6 * pxScale;
        const arrowLen = 11 * pxScale;
        const arrowHalfW = 5.5 * pxScale;

        const sx = p1.x + ux * startTrim;
        const sy = p1.y + uy * startTrim;
        const tipX = p2.x - ux * endTrim;
        const tipY = p2.y - uy * endTrim;
        const lineEndX = tipX - ux * (arrowLen * 0.65);
        const lineEndY = tipY - uy * (arrowLen * 0.65);

        let html = '';
        html += `<line x1="${sx.toFixed(1)}" y1="${sy.toFixed(1)}" x2="${lineEndX.toFixed(1)}" y2="${lineEndY.toFixed(1)}"
            stroke="rgba(255,255,255,0.88)" stroke-width="${outlineW.toFixed(1)}" stroke-linecap="round" />`;
        html += `<line x1="${sx.toFixed(1)}" y1="${sy.toFixed(1)}" x2="${lineEndX.toFixed(1)}" y2="${lineEndY.toFixed(1)}"
            stroke="#2563eb" stroke-width="${lineW.toFixed(1)}" stroke-linecap="round" />`;

        // 長めの移動線には中間にも小さな進行方向矢印を配置
        if (dist > 85 * pxScale) {
            const midX = (sx + lineEndX) / 2 + ux * (3.5 * pxScale);
            const midY = (sy + lineEndY) / 2 + uy * (3.5 * pxScale);
            html += buildArrowHeadSvg(midX, midY, ux, uy, 8.5 * pxScale, 4.4 * pxScale, '#2563eb', 2.0 * pxScale);
        }

        html += buildArrowHeadSvg(tipX, tipY, ux, uy, arrowLen, arrowHalfW, '#2563eb', 2.2 * pxScale);
        return html;
    }

    // アーチ状曲線点線矢印（テレポ跳躍）
    function buildCurvedTeleportArrowSvg(p1, p2, startTrim, endTrim, pxScale, svgW, svgH) {
        const dx = p2.x - p1.x;
        const dy = p2.y - p1.y;
        const dist = Math.hypot(dx, dy);
        if (dist <= startTrim + endTrim + 6 * pxScale) return '';

        const mx = (p1.x + p2.x) / 2;
        const my = (p1.y + p2.y) / 2;

        // 単位法線を求め、原則「上向き（-Y）」にアーチが膨らむよう調整
        let nx = -dy / dist;
        let ny = dx / dist;
        if (Math.abs(ny) >= 0.18) {
            if (ny > 0) {
                nx = -nx;
                ny = -ny;
            }
        } else {
            // ほぼ垂直移動のときはマップ中央側へ膨らませる
            const towardCenterX = svgW / 2 - mx;
            if (nx * towardCenterX < 0) {
                nx = -nx;
                ny = -ny;
            }
        }

        const arcHeight = Math.min(dist * 0.36, 95 * pxScale);
        let cx = mx + nx * arcHeight;
        let cy = my + ny * arcHeight;

        // 上端からはみ出す場合は反転して下向きアーチにする
        const margin = 12 * pxScale;
        if (cy < margin || cy > svgH - margin || cx < margin || cx > svgW - margin) {
            const altCx = mx - nx * arcHeight;
            const altCy = my - ny * arcHeight;
            if (altCy >= margin && altCy <= svgH - margin && altCx >= margin && altCx <= svgW - margin) {
                cx = altCx;
                cy = altCy;
            } else {
                cx = Math.max(margin, Math.min(svgW - margin, cx));
                cy = Math.max(margin, Math.min(svgH - margin, cy));
            }
        }

        // 始点側接線ベクトル (C - P1) と終点側接線ベクトル (P2 - C)
        const sDx = cx - p1.x;
        const sDy = cy - p1.y;
        const sLen = Math.hypot(sDx, sDy) || 1;
        const sx = p1.x + (sDx / sLen) * startTrim;
        const sy = p1.y + (sDy / sLen) * startTrim;

        const eDx = p2.x - cx;
        const eDy = p2.y - cy;
        const eLen = Math.hypot(eDx, eDy) || 1;
        const eUx = eDx / eLen;
        const eUy = eDy / eLen;

        const arrowLen = 11 * pxScale;
        const arrowHalfW = 5.5 * pxScale;

        const tipX = p2.x - eUx * endTrim;
        const tipY = p2.y - eUy * endTrim;
        const curveEndX = tipX - eUx * (arrowLen * 0.65);
        const curveEndY = tipY - eUy * (arrowLen * 0.65);

        const lineW = 3.0 * pxScale;
        const outlineW = 5.4 * pxScale;
        const dashStr = `${6.5 * pxScale} ${4.8 * pxScale}`;
        const pathD = `M ${sx.toFixed(1)} ${sy.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${curveEndX.toFixed(1)} ${curveEndY.toFixed(1)}`;

        let html = '';
        html += `<path d="${pathD}" fill="none" stroke="rgba(255,255,255,0.9)"
            stroke-width="${outlineW.toFixed(1)}" stroke-linecap="round" stroke-dasharray="${dashStr}" />`;
        html += `<path d="${pathD}" fill="none" stroke="#9333ea"
            stroke-width="${lineW.toFixed(1)}" stroke-linecap="round" stroke-dasharray="${dashStr}" />`;

        // アーチ頂点（t=0.5）付近にも進行方向矢印を配置
        if (dist > 75 * pxScale) {
            const topX = 0.25 * sx + 0.5 * cx + 0.25 * curveEndX;
            const topY = 0.25 * sy + 0.5 * cy + 0.25 * curveEndY;
            const tDx = curveEndX - sx;
            const tDy = curveEndY - sy;
            const tLen = Math.hypot(tDx, tDy) || 1;
            const tUx = tDx / tLen;
            const tUy = tDy / tLen;
            html += buildArrowHeadSvg(
                topX + tUx * (4 * pxScale),
                topY + tUy * (4 * pxScale),
                tUx,
                tUy,
                8.5 * pxScale,
                4.4 * pxScale,
                '#9333ea',
                2.0 * pxScale
            );
        }

        html += buildArrowHeadSvg(tipX, tipY, eUx, eUy, arrowLen, arrowHalfW, '#9333ea', 2.2 * pxScale);
        return html;
    }

    function getDisplayAreaList(route) {
        const ordered = [];
        const counts = new Map();

        route.steps.forEach((s) => {
            const aId = s.treasure.areaId || defaultAreaId;
            if (!counts.has(aId)) {
                ordered.push(aId);
                counts.set(aId, 0);
            }
            counts.set(aId, counts.get(aId) + 1);
        });

        if (currentLocation) {
            const curArea = currentLocation.areaId || defaultAreaId;
            if (!counts.has(curArea)) {
                ordered.push(curArea);
                counts.set(curArea, 0);
            }
        }

        if (ordered.length === 0 && defaultAreaId) {
            ordered.push(defaultAreaId);
            counts.set(defaultAreaId, 0);
        }

        return { ordered, counts };
    }

    function renderMapAreaTabs(route) {
        const { ordered, counts } = getDisplayAreaList(route);
        const routeTabsKey = route.steps.map((s) => String(s.treasure.id || '')).join(',');
        if (routeTabsKey !== lastRouteTabsKey) {
            keepEmptySelectedArea = false;
            lastRouteTabsKey = routeTabsKey;
        }

        const nextFirstAreaId = ordered[0] || defaultAreaId;
        const firstAreaChanged = Boolean(nextFirstAreaId) && nextFirstAreaId !== lastFirstAreaId;
        lastFirstAreaId = nextFirstAreaId;

        const selectedCount = selectedMapAreaId ? (counts.get(selectedMapAreaId) || 0) : 0;
        if (
            !selectedMapAreaId ||
            !ordered.includes(selectedMapAreaId) ||
            firstAreaChanged ||
            (!keepEmptySelectedArea && route.steps.length > 0 && selectedCount === 0)
        ) {
            selectedMapAreaId = nextFirstAreaId;
        }

        const areaDisplay = configAreas[selectedMapAreaId]?.displayName || selectedMapAreaId || '';
        if (mapPanelTitleEl) {
            mapPanelTitleEl.textContent = areaDisplay
                ? `全体マップ＆最適巡回ルート（${areaDisplay}）`
                : '全体マップ＆最適巡回ルート';
        }

        if (!mapAreaTabsEl) return;
        if (ordered.length <= 1) {
            mapAreaTabsEl.style.display = 'none';
            mapAreaTabsEl.innerHTML = '';
            return;
        }

        mapAreaTabsEl.style.display = 'flex';
        mapAreaTabsEl.innerHTML = ordered.map((aId) => {
            const name = configAreas[aId]?.displayName || aId;
            const cnt = counts.get(aId) || 0;
            const isActive = aId === selectedMapAreaId;
            return `<button type="button" class="map-area-tab ${isActive ? 'is-active' : ''}" data-area-id="${escapeHtml(aId)}">${escapeHtml(name)} (${cnt})</button>`;
        }).join('');
    }

    if (mapAreaTabsEl) {
        mapAreaTabsEl.addEventListener('click', (e) => {
            const btn = e.target.closest('.map-area-tab');
            if (!btn) return;
            const areaId = btn.dataset.areaId;
            if (!areaId || areaId === selectedMapAreaId) return;
            const { counts } = getDisplayAreaList(lastCalculatedRoute);
            selectedMapAreaId = areaId;
            keepEmptySelectedArea = (counts.get(areaId) || 0) === 0;
            renderMapAreaTabs(lastCalculatedRoute);
            drawWorldMapOverlay(lastCalculatedRoute);
        });
    }

    function drawWorldMapOverlay(route) {
        const targetAreaId = selectedMapAreaId || route.steps[0]?.treasure?.areaId || currentLocation?.areaId || defaultAreaId;
        const area = configAreas[targetAreaId];
        if (!area) {
            worldMapSvgEl.innerHTML = '';
            worldMapMarkersEl.innerHTML = '';
            return;
        }

        const relImg = area.worldMapImage || '';
        if (relImg && worldMapImgEl.dataset.relSrc !== relImg) {
            worldMapImgEl.dataset.relSrc = relImg;
            worldMapImgEl.src = getAssetUrl(relImg);
        }

        const bounds = area.worldMapBounds || DEFAULT_WORLD_MAP_BOUNDS;
        const svgW = worldMapImgEl.naturalWidth || 1000;
        const svgH = worldMapImgEl.naturalHeight || 1000;

        worldMapSvgEl.setAttribute('viewBox', `0 0 ${svgW} ${svgH}`);

        const renderedW = worldMapImgEl.clientWidth || 560;
        const pxScale = svgW / renderedW;

        const pinTrim = 13.5 * pxScale;
        const nextPinTrim = 15 * pxScale;
        const aetheryteTrim = 14 * pxScale;
        const currentPinTrim = 11 * pxScale;

        const pctToPoint = (pct) => ({
            x: (pct.xPct / 100) * svgW,
            y: (pct.yPct / 100) * svgH
        });

        let svgHtml = '';
        const areaEntries = route.steps
            .map((step, globalIdx) => ({ step, globalIdx }))
            .filter((entry) => (entry.step.treasure.areaId || defaultAreaId) === targetAreaId);

        const pinPositions = computePinPositions(areaEntries, bounds);
        const usedAetherytes = new Set();

        const hasCurrentInArea = Boolean(currentLocation) && (currentLocation.areaId || defaultAreaId) === targetAreaId;
        let prevPct = hasCurrentInArea ? coordToPercent(currentLocation.x, currentLocation.y, bounds) : null;
        let prevTrim = hasCurrentInArea ? currentPinTrim : 0;

        areaEntries.forEach((entry, localIdx) => {
            const mv = entry.step.move;
            const isGlobalFirst = entry.globalIdx === 0;
            const toPct = pinPositions[localIdx];
            const toPoint = pctToPoint(toPct);
            const endPinTrim = isGlobalFirst ? nextPinTrim : pinTrim;

            if (mv.aetheryte && area.aetherytes && area.aetherytes[mv.aetheryte]) {
                usedAetherytes.add(mv.aetheryte);
                const aPct = coordToPercent(area.aetherytes[mv.aetheryte].x, area.aetherytes[mv.aetheryte].y, bounds);
                const aPoint = pctToPoint(aPct);

                // テレポ（前地点 → エーテライト）：紫アーチ点線矢印
                if (mv.method === 'teleport' && prevPct) {
                    const fromPoint = pctToPoint(prevPct);
                    svgHtml += buildCurvedTeleportArrowSvg(
                        fromPoint,
                        aPoint,
                        prevTrim,
                        aetheryteTrim,
                        pxScale,
                        svgW,
                        svgH
                    );
                }

                // エーテライト → 次の地図：青実線矢印
                svgHtml += buildStraightArrowSvg(aPoint, toPoint, aetheryteTrim, endPinTrim, pxScale);
            } else if (prevPct) {
                // マウント直行：青実線矢印
                const fromPoint = pctToPoint(prevPct);
                svgHtml += buildStraightArrowSvg(fromPoint, toPoint, prevTrim, endPinTrim, pxScale);
            }

            prevPct = toPct;
            prevTrim = isGlobalFirst ? nextPinTrim : pinTrim;
        });

        worldMapSvgEl.innerHTML = svgHtml;

        const aetheryteCrystalSvg = `
            <svg viewBox="0 0 24 28" aria-hidden="true">
                <polygon points="12,1 22,14 12,27 2,14" fill="#38bdf8" stroke="#ffffff" stroke-width="1.8" stroke-linejoin="round"/>
                <polygon points="12,1 12,14 2,14" fill="#e0f2fe"/>
                <polygon points="12,1 22,14 12,14" fill="#7dd3fc"/>
                <polygon points="12,14 22,14 12,27" fill="#0284c7"/>
                <polygon points="12,9 15.5,14 12,19 8.5,14" fill="#ffffff" opacity="0.65"/>
            </svg>
        `;

        let markersHtml = '';

        if (area.aetherytes) {
            for (const [aName, aPos] of Object.entries(area.aetherytes)) {
                const pct = coordToPercent(aPos.x, aPos.y, bounds);
                const isTarget = usedAetherytes.has(aName);
                markersHtml += `
                    <div class="map-aetheryte ${isTarget ? 'is-tele-target' : ''}"
                        title="${escapeHtml(aName)}"
                        style="left:${pct.xPct}%; top:${pct.yPct}%;">${aetheryteCrystalSvg}</div>
                `;
            }
        }

        if (hasCurrentInArea) {
            const curPct = coordToPercent(currentLocation.x, currentLocation.y, bounds);
            markersHtml += `<div class="map-current-pin" title="現在地" style="left:${curPct.xPct}%; top:${curPct.yPct}%;">★</div>`;
        }

        areaEntries.forEach((entry, localIdx) => {
            const pct = pinPositions[localIdx];
            const isNext = entry.globalIdx === 0;
            const t = entry.step.treasure;
            const ownerLabel = isMyTreasure(t) ? 'あなた' : t.owner;
            const ownerSuffix = ownerLabel ? ` [${ownerLabel}]` : '';
            markersHtml += `
                <div class="map-pin-numbered ${isNext ? 'is-next' : ''}"
                    title="${entry.globalIdx + 1}. ${escapeHtml(t.label + ownerSuffix)} (${t.x.toFixed(1)}, ${t.y.toFixed(1)})"
                    style="left:${pct.xPct}%; top:${pct.yPct}%;">${entry.globalIdx + 1}</div>
            `;
        });

        worldMapMarkersEl.innerHTML = markersHtml;
    }

    function renderRouteList(route) {
        const steps = route.steps;
        const isMultiArea = Object.keys(configAreas).length > 1;

        if (currentLocation) {
            const curAreaName = configAreas[currentLocation.areaId]?.displayName || currentLocation.areaId;
            currentPosDisplayEl.textContent = isMultiArea && curAreaName
                ? `現在地: ${curAreaName} - ${currentLocation.label}`
                : `現在地: ${currentLocation.label}`;
        } else {
            currentPosDisplayEl.textContent = '現在地: 未設定（最短の始点を自動計算）';
        }
        clearCurrentBtn.style.display = currentLocation ? 'inline-block' : 'none';

        if (steps.length === 0) {
            routeSummaryEl.textContent = currentLocation
                ? '未消化の地図はありません（上の判定から次の地図を追加できます）'
                : '地図がまだ追加されていません';
            routeListEl.innerHTML = `<div class="route-empty">上の判定結果から「📍 ルートに追加」を押すと、ここに最短順のリストが表示されます。</div>`;
            copyMacroBtn.disabled = true;
            return;
        }

        copyMacroBtn.disabled = false;
        routeSummaryEl.textContent = `残り ${steps.length}箇所 | 推定テレポ代: ${route.totalFee} ギル | 移動コスト指標: ${route.totalDist.toFixed(1)}`;

        let listHtml = '';
        steps.forEach((step, idx) => {
            const t = step.treasure;
            const mv = step.move;
            const isTele = mv.method === 'teleport' || mv.method === 'area_entry';
            const isNext = idx === 0;
            const isMine = isMyTreasure(t);
            const areaDisplay = configAreas[t.areaId]?.displayName || t.areaId;

            let moveBadgeHtml = `<span class="route-move-badge is-fly">マウント直行</span>`;
            if (mv.method === 'area_entry') {
                if (step.interAreaFee > 0) {
                    moveBadgeHtml = `<span class="route-move-badge is-tele">エリア移動▶ ${escapeHtml(mv.aetheryte)} (${step.interAreaFee}G)</span>`;
                } else {
                    moveBadgeHtml = `<span class="route-move-badge is-tele">スタート▶ ${escapeHtml(mv.aetheryte)}</span>`;
                }
            } else if (mv.method === 'teleport') {
                moveBadgeHtml = `<span class="route-move-badge is-tele">テレポ▶ ${escapeHtml(mv.aetheryte)} (100G)</span>`;
            }

            const areaBadgeHtml = isMultiArea && areaDisplay
                ? `<span class="route-area-badge">${escapeHtml(areaDisplay)}</span>`
                : '';

            let ownerHtml = '';
            if (isMine) {
                ownerHtml = `<span class="route-owner-badge is-mine">⭐ あなた</span>`;
            } else if (t.owner) {
                ownerHtml = `<span class="route-owner-badge">👤 ${escapeHtml(t.owner)}</span>`;
            }

            listHtml += `
                <div class="route-card ${isNext ? 'is-next' : ''} ${isTele ? 'is-teleport' : ''} ${isMine ? 'is-mine' : ''}">
                    <div class="route-card-info">
                        <div class="route-card-top">
                            <span class="route-order-badge">${idx + 1}</span>
                            ${areaBadgeHtml}
                            <strong>${escapeHtml(t.label)}</strong>
                            ${ownerHtml}
                            <span class="route-coord">(X:${t.x.toFixed(1)}, Y:${t.y.toFixed(1)})</span>
                        </div>
                        <div>${moveBadgeHtml}</div>
                    </div>
                    <div class="route-card-actions">
                        <button type="button" class="route-btn route-btn-done" data-action="done" data-id="${escapeHtml(t.id)}" title="掘り終わった（ここを現在地にして次へ）">✅ 消化</button>
                        <button type="button" class="route-btn route-btn-del" data-action="delete" data-id="${escapeHtml(t.id)}" title="この地図をリストから消す">🗑 削除</button>
                    </div>
                </div>
            `;
        });

        routeListEl.innerHTML = listHtml;
    }

    function recalculateAndRenderRoute() {
        const shouldShowPanel = Boolean(activeRoomCode) && isConfigReady && (addedTreasures.length > 0 || Boolean(currentLocation));
        if (!shouldShowPanel) {
            mapPlotPanelEl.style.display = 'none';
            selectedMapAreaId = null;
            keepEmptySelectedArea = false;
            lastRouteTabsKey = '';
            lastFirstAreaId = '';
            lastCalculatedRoute = { steps: [], totalFee: 0, totalDist: 0 };
            return;
        }

        lastCalculatedRoute = planCurrentAreaRoute();
        mapPlotPanelEl.style.display = 'flex';

        renderMapAreaTabs(lastCalculatedRoute);
        renderRouteList(lastCalculatedRoute);
        drawWorldMapOverlay(lastCalculatedRoute);
    }

    // リスト内の個別ボタン（消化 / 削除）イベント
    routeListEl.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-action]');
        if (!btn) return;
        const id = btn.dataset.id;
        if (!id) return;

        if (btn.dataset.action === 'done') {
            markTreasureDoneById(id);
        } else if (btn.dataset.action === 'delete') {
            removeTreasureById(id);
        }
    });

    // 現在地リセット
    clearCurrentBtn.addEventListener('click', clearCurrentLocation);

    // 全消去
    resetRouteBtn.addEventListener('click', resetAllRoute);

    // PTマクロコピー
    copyMacroBtn.addEventListener('click', async () => {
        if (!lastCalculatedRoute.steps.length) return;
        const lines = lastCalculatedRoute.steps.map((s, i) => {
            const t = s.treasure;
            const areaName = configAreas[t.areaId]?.displayName || t.areaId || '';
            const owner = t.owner ? ` [${t.owner}]` : '';
            const tele = s.move.aetheryte ? ` [${s.move.aetheryte}]` : '';
            return `/p ${i + 1}. ${t.label}${owner} ${areaName}(${t.x.toFixed(1)}, ${t.y.toFixed(1)})${tele}`;
        });
        try {
            await navigator.clipboard.writeText(lines.join('\n'));
            const prev = copyMacroBtn.textContent;
            copyMacroBtn.textContent = 'コピーしました！';
            setTimeout(() => {
                copyMacroBtn.textContent = prev;
            }, 1400);
        } catch (err) {
            alert('クリップボードへのコピーに失敗しました: ' + (err.message || err));
        }
    });

    // 画像読み込み完了時に正確なアスペクト比でSVGを再描画
    worldMapImgEl.addEventListener('load', () => {
        if (isConfigReady && (addedTreasures.length > 0 || currentLocation)) {
            drawWorldMapOverlay(lastCalculatedRoute);
        }
    });

    // 起動時の設定復元・URLパラメータ(?room=...)または前回ルームへ自動復帰
    (() => {
        const session = loadLocalSession();
        if (session.playerName) {
            playerNameInput.value = session.playerName;
        }

        const urlRoomRaw = urlParams.get('room');
        const urlRoom = urlRoomRaw ? normalizeRoomCode(urlRoomRaw) : '';
        const savedRoom = session.roomCode ? normalizeRoomCode(session.roomCode) : '';
        const savedGrade = normalizeGrade(session.roomGrade) || DEFAULT_GRADE;

        if (urlRoom && isValidRoomCode(urlRoom)) {
            roomCodeInput.value = urlRoom;
            // すでに入室中だった部屋のリロード時（同グレード）のみ自動復帰し、招待URLからの新規参加時は入力欄にセットして待機
            if (savedRoom && savedRoom === urlRoom && savedGrade === activeGrade) {
                joinRoom(urlRoom, playerNameInput.value, {
                    silent: false,
                    createIfMissing: false,
                    isAutoReconnect: true
                });
            } else {
                setRoomReconnecting(false);
                updateRoomUI();
                updateCameraUIState();
                if (!playerNameInput.value.trim()) {
                    playerNameInput.focus();
                }
            }
        } else if (savedRoom && isValidRoomCode(savedRoom) && savedGrade === activeGrade) {
            roomCodeInput.value = savedRoom;
            joinRoom(savedRoom, playerNameInput.value, {
                silent: true,
                createIfMissing: false,
                isAutoReconnect: true
            });
        } else {
            setRoomReconnecting(false);
            updateRoomUI();
            updateCameraUIState();
        }
    })();

    function escapeHtml(str) {
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }
})();
