/**
 * 语调叠影精听复读工坊：v0.2 主应用协调层（四导航、首页五状态、双预设、FSRS 盲听复习、资料库与完整备份）
 * 严格遵循：
 * - 所有动态文本采用 textContent / DOM API，避免未转义 HTML 注入
 * - 收藏、跟读表现、FSRS 回忆调度彻底分离
 * - 未知声调保持 null（声调待确认），绝不伪造 0 型平板
 * - 未核对假名绝不通过删汉字伪造，局部核对不自动确认整句
 */
(function () {
  'use strict';

  const JP = window.ShadowJpCore;
  const Demo = window.ShadowDemoSynth;
  const Core = window.ShadowPitchCore;
  const AudioStore = window.ShadowAudioStore;
  const StudyCore = window.ShadowStudyCore;
  const StudyStore = window.ShadowStudyStore;
  if (!JP || !StudyCore || !StudyStore) return;

  const V02_PREF_KEY = 'shadow_pitch_lab_v02_prefs';
  const MISS_KEY = 'shadow_pitch_lab_kana_miss_v1';
  const CUSTOM_PACK_KEY = 'shadow_pitch_lab_jp_custom_pack_v1';
  const SUBS_KEY = 'shadow_pitch_lab_jp_subs_v1';
  const AUTO_SYNC_KEY = 'shadow_pitch_lab_jp_autosync_v1';
  const REMOTE_URL_KEY = 'shadow_pitch_lab_jp_remote_url_v1';
  const LEGACY_NOTES_KEY = 'shadow_pitch_lab_notes_v1';

  const st = {
    mainView: 'home', // 'home' | 'listen' | 'review' | 'library'
    libSubTab: 'collection', // 'collection' | 'explore' | 'tools' | 'backup'
    toolSubTab: 'pitch', // 'pitch' | 'verb' | 'kana'

    v02Prefs: loadV02Prefs(),
    env: {
      online: typeof navigator !== 'undefined' ? navigator.onLine !== false : true,
      micPermission: 'unknown',
    },

    studyState: StudyCore.createEmptyStudyState(),
    clipMetaMap: new Map(),

    // 首页三态与原地试听状态
    homeExampleIdx: 0,
    homeBrowseExample: false,
    homeDetailsOpen: false,
    homeBlindRevealed: false,
    homeAssistOpen: false,
    homePlaying: false,

    // 新版精听句集页状态（带我学一句 / 自己精听 双线并存）
    studyLevel: 'all', // 'all' | 'beginner' | 'intermediate' | 'advanced' | 'supplement'
    studySelectedId: '',
    studyBlind: false,
    studyBlindRevealed: false,
    studyLoop: false,
    studyRate: 1.0,
    studyPlaying: false,
    guidedPlaying: false,
    guidedPeekOpen: false,
    guidedAudioError: null, // { materialId, message, httpStatus }
    guidedOralUi: {}, // { [sessionId:taskId]: { revealLevel: 0|1|2, skipped: boolean } }
    guidedSummaryReplayOpen: {}, // { [sessionId]: boolean }
    freeExposedHint: false, // 从引导切去自由精听期间是否展示过原文/译文/提示
    kanaSpeakingHira: '',
    kanaFallbackStatus: '',
    cardSubmitting: false,
    postCardBanner: null, // { cardId, targetText }
    labLoadedSourceId: '',
    labReturnContext: null, // { view, studyMode, setId, index, step, level, materialId, libSubTab, label }
    libraryCuratedLevel: 'all',

    // 复习会话状态
    reviewSession: {
      activeQueueIds: [],
      batchLimit: StudyCore.DEFAULT_BATCH_SIZE,
      batchDone: 0,
      skippedCount: 0,
      flipped: false,
      submitting: false,
      currentRequestId: '',
      pendingError: null,
      retryPayload: null,
      missingAudioCardId: '',
      feedback: null, // { headline, subline }
    },

    // 建卡弹窗上下文
    cardDraft: null,
    // 备份恢复预览上下文
    pendingBackupPayload: null,
    // 音频绑定目标
    pendingBindTarget: null, // { type: 'scene'|'review_card', key, clipId, cardId }

    // 既有查阅工具状态
    kanaGroup: 'seion',
    kanaScript: 'hira',
    kanaQuizMode: false,
    kanaQuizTarget: null,
    kanaQuizOptions: [],
    kanaQuizHintShown: false,
    kanaQuizScore: 0,
    kanaQuizTotal: 0,
    kanaMissMap: loadJson(MISS_KEY, {}),

    pitchText: 'はし',
    pitchKana: 'はし',
    pitchAccent: 2,
    pitchAccentSource: 'verified_dict', // 'verified_dict' | 'manual_sim' | 'unconfirmed'
    pitchKanji: '橋',
    pitchMeaning: '桥梁',
    pitchCandidates: [],
    pitchStatus: 'kana_ready', // 'empty' | 'kana_ready' | 'kanji_candidates' | 'kanji_unresolved'
    pitchOpenPairKana: 'はし',
    pitchSearch: '',

    verbText: 'のむ',
    verbGroup: 'auto',
    verbQuizMode: false,
    verbQuizQ: null,
    verbQuizScore: 0,
    verbQuizTotal: 0,

    sceneCat: '全部',
    sceneQuery: '',

    customPack: loadCustomPack(),
    subscriptions: JP.normalizeSubscriptionList(loadJson(SUBS_KEY, [])),
    autoSync: loadJson(AUTO_SYNC_KEY, true),
    jaVoice: null,
  };

  let activeAudioPlayer = null;
  let activeAudioUrl = null;
  let activeKanaAudioSrc = '';
  let kanaPlaySeq = 0;
  let kanaFeedbackSeq = 0;
  let speakWatchdogTimer = null;
  let speakDelayTimer = null;
  let speakSeqId = 0;
  let guidedPlaySeq = 0;
  let guidedPeekSeq = 0;
  const exampleBlobCache = new Map();

  async function resolveExampleAudioBlob(ex, opts) {
    if (!ex) {
      return StudyCore.classifyExampleAudioResolution(null, {}, opts);
    }
    const o = opts || {};
    const requireReal = !!o.requireReal;
    const isDeclaredReal = ex.audioType === 'real_human' || (!!ex.audioUrl && ex.audioType !== 'synthetic_temp');

    let cachedRealBlob = null;
    if (isDeclaredReal && AudioStore && ex.clipId) {
      const rec = await AudioStore.getClip(ex.clipId);
      if (rec && rec.blob && (!rec.meta || rec.meta.audioType !== 'synthetic_temp')) {
        cachedRealBlob = rec.blob;
      }
    }
    if (!cachedRealBlob && isDeclaredReal && ex.audioUrl && exampleBlobCache.has(ex.audioUrl)) {
      cachedRealBlob = exampleBlobCache.get(ex.audioUrl);
    }
    if (cachedRealBlob) {
      return StudyCore.classifyExampleAudioResolution(ex, { cachedRealBlob }, o);
    }

    if (isDeclaredReal && ex.audioUrl) {
      let httpStatus = 0;
      let fetchReason = 'real_audio_unavailable';
      try {
        const res = await fetch(ex.audioUrl);
        httpStatus = Number(res.status) || 0;
        if (res.ok) {
          const b = await res.blob();
          if (b && b.size > 0) {
            exampleBlobCache.set(ex.audioUrl, b);
            return StudyCore.classifyExampleAudioResolution(ex, { fetchedRealBlob: b, httpStatus }, o);
          }
          fetchReason = 'empty_audio_blob';
        } else {
          fetchReason = 'http_error';
        }
      } catch (_) {
        fetchReason = 'network_error';
      }
      // 真人原声获取失败时严禁回退到合成示范音
      return StudyCore.classifyExampleAudioResolution(ex, { httpStatus, fetchReason }, o);
    }

    const synth = !requireReal ? synthesizeExampleWavBlob(ex) : null;
    return StudyCore.classifyExampleAudioResolution(ex, { syntheticBlob: synth }, o);
  }

  function loadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (raw == null) return fallback;
      return JSON.parse(raw);
    } catch (_) {
      return fallback;
    }
  }

  function loadV02Prefs() {
    const raw = loadJson(V02_PREF_KEY, {});
    const todayKey = StudyCore.getLocalDayKey(new Date());
    const rawDaily = raw.dailyProgress && typeof raw.dailyProgress === 'object' ? raw.dailyProgress : null;
    const dailyProgress = rawDaily && rawDaily.dayKey === todayKey
      ? {
          dayKey: todayKey,
          practicedIds: Array.isArray(rawDaily.practicedIds) ? rawDaily.practicedIds.slice(0, 200) : [],
          breakthroughIds: Array.isArray(rawDaily.breakthroughIds) ? rawDaily.breakthroughIds.slice(0, 200) : [],
          assistedIds: Array.isArray(rawDaily.assistedIds) ? rawDaily.assistedIds.slice(0, 200) : [],
          addedCardIds: Array.isArray(rawDaily.addedCardIds) ? rawDaily.addedCardIds.slice(0, 200) : [],
        }
      : { dayKey: todayKey, practicedIds: [], breakthroughIds: [], assistedIds: [], addedCardIds: [] };

    const rawGuided = raw.guidedSession && typeof raw.guidedSession === 'object' ? raw.guidedSession : null;
    let guidedSession = rawGuided && rawGuided.setId
      ? {
          sessionId: String(rawGuided.sessionId || StudyCore.createStableId('gs')),
          setId: String(rawGuided.setId),
          index: Math.max(0, Math.trunc(Number(rawGuided.index) || 0)),
          materialId: String(rawGuided.materialId || ''),
          orderIds: Array.isArray(rawGuided.orderIds) && rawGuided.orderIds.length > 0
            ? rawGuided.orderIds.map((id) => String(id))
            : undefined,
          step: ['listen', 'check', 'relisten', 'decide', 'summary'].includes(rawGuided.step) ? rawGuided.step : 'listen',
          firstRating: ['understood', 'partial', 'missed'].includes(rawGuided.firstRating) ? rawGuided.firstRating : null,
          relistenRating: ['got_it', 'with_hint', 'still_fuzzy'].includes(rawGuided.relistenRating) ? rawGuided.relistenRating : null,
          listenPlayed: !!rawGuided.listenPlayed,
          relistenPlayedClean: !!rawGuided.relistenPlayedClean,
          usedHint: !!rawGuided.usedHint,
          cardAddedId: String(rawGuided.cardAddedId || ''),
          cardAddedTarget: String(rawGuided.cardAddedTarget || ''),
          inProgress: !!rawGuided.inProgress,
          results: rawGuided.results && typeof rawGuided.results === 'object' ? rawGuided.results : {},
          updatedAt: String(rawGuided.updatedAt || ''),
        }
      : null;

    let guidedNeedsPersist = false;
    if (guidedSession && Array.isArray(JP.GUIDED_SETS)) {
      const targetSet = JP.GUIDED_SETS.find((s) => s && s.id === guidedSession.setId);
      if (targetSet) {
        const hadOrderIds = Array.isArray(guidedSession.orderIds) && guidedSession.orderIds.length > 0;
        const rec = StudyCore.reconcileGuidedSession(targetSet, guidedSession);
        guidedSession = rec.session;
        if (rec.repaired || !hadOrderIds) guidedNeedsPersist = true;
      }
    }

    const rawFree = raw.freeStudyState && typeof raw.freeStudyState === 'object' ? raw.freeStudyState : null;
    const freeStudyState = rawFree
      ? {
          level: ['all', 'beginner', 'intermediate', 'advanced', 'supplement'].includes(rawFree.level) ? rawFree.level : 'all',
          selectedId: String(rawFree.selectedId || ''),
          blind: !!rawFree.blind,
          loop: !!rawFree.loop,
          rate: Number(rawFree.rate) > 0 && Number(rawFree.rate) < 1 ? 0.75 : 1.0,
        }
      : null;

    const rawCompleted = raw.completedGuidedSets && typeof raw.completedGuidedSets === 'object' ? raw.completedGuidedSets : {};
    const completedGuidedSets = {};
    Object.keys(rawCompleted).forEach((k) => {
      const entry = rawCompleted[k];
      if (!k || !entry || typeof entry !== 'object') return;
      completedGuidedSets[String(k)] = {
        completedAt: String(entry.completedAt || ''),
        count: Math.max(1, Math.trunc(Number(entry.count) || 1)),
      };
    });

    const rawOral = raw.oralAttempts && typeof raw.oralAttempts === 'object' ? raw.oralAttempts : {};
    const oralAttempts = {};
    const validOralStatuses = ['spoken', 'with_ref', 'not_yet', 'skipped'];
    Object.keys(rawOral).forEach((k) => {
      const entry = rawOral[k];
      if (!k || !entry || typeof entry !== 'object') return;
      const status = validOralStatuses.includes(entry.status) ? entry.status : '';
      if (!status) return;
      oralAttempts[String(k)] = {
        status,
        setId: String(entry.setId || ''),
        sessionId: String(entry.sessionId || ''),
        lastSkippedSessionId: String(entry.lastSkippedSessionId || ''),
        updatedAt: String(entry.updatedAt || ''),
        count: Math.max(0, Math.trunc(Number(entry.count) || 0)),
      };
    });

    const prefsOut = {
      preset: raw.preset === 'experienced' ? 'experienced' : 'beginner',
      dailyNewLimit: Number.isFinite(Number(raw.dailyNewLimit))
        ? Math.max(0, Math.min(50, Math.trunc(Number(raw.dailyNewLimit))))
        : StudyCore.DEFAULT_DAILY_NEW_LIMIT,
      lastSession: raw.lastSession || null,
      onboarded: !!raw.onboarded,
      studyMode: raw.studyMode === 'free' ? 'free' : 'guided',
      guidedSession,
      freeStudyState,
      dailyProgress,
      completedGuidedSets,
      oralAttempts,
    };
    if (guidedNeedsPersist) {
      try { localStorage.setItem(V02_PREF_KEY, JSON.stringify(prefsOut)); } catch (_) {}
    }
    return prefsOut;
  }

  function ensureTodayDailyProgress() {
    const todayKey = StudyCore.getLocalDayKey(new Date());
    if (!st.v02Prefs.dailyProgress || st.v02Prefs.dailyProgress.dayKey !== todayKey) {
      st.v02Prefs.dailyProgress = { dayKey: todayKey, practicedIds: [], breakthroughIds: [], assistedIds: [], addedCardIds: [] };
    }
    if (!Array.isArray(st.v02Prefs.dailyProgress.assistedIds)) {
      st.v02Prefs.dailyProgress.assistedIds = [];
    }
    return st.v02Prefs.dailyProgress;
  }

  function recordDailyPracticed(materialId) {
    if (!materialId) return;
    const dp = ensureTodayDailyProgress();
    if (!dp.practicedIds.includes(materialId)) dp.practicedIds.push(materialId);
    saveV02Prefs();
  }

  function recordDailyBreakthrough(materialId) {
    if (!materialId) return;
    const dp = ensureTodayDailyProgress();
    if (!dp.practicedIds.includes(materialId)) dp.practicedIds.push(materialId);
    if (!dp.breakthroughIds.includes(materialId)) dp.breakthroughIds.push(materialId);
    dp.assistedIds = dp.assistedIds.filter((id) => id !== materialId);
    saveV02Prefs();
  }

  function recordDailyAssisted(materialId) {
    if (!materialId) return;
    const dp = ensureTodayDailyProgress();
    if (!dp.practicedIds.includes(materialId)) dp.practicedIds.push(materialId);
    if (!dp.breakthroughIds.includes(materialId) && !dp.assistedIds.includes(materialId)) {
      dp.assistedIds.push(materialId);
    }
    saveV02Prefs();
  }

  function recordDailyCardAdded(cardId) {
    if (!cardId) return;
    const dp = ensureTodayDailyProgress();
    if (!dp.addedCardIds.includes(cardId)) dp.addedCardIds.push(cardId);
    saveV02Prefs();
  }

  function removeDailyCardAdded(cardId) {
    if (!cardId) return;
    const dp = ensureTodayDailyProgress();
    dp.addedCardIds = dp.addedCardIds.filter((id) => id !== cardId);
    saveV02Prefs();
  }

  function saveV02Prefs() {
    try { localStorage.setItem(V02_PREF_KEY, JSON.stringify(st.v02Prefs)); } catch (_) {}
  }

  function loadCustomPack() {
    const raw = loadJson(CUSTOM_PACK_KEY, null);
    if (!raw || typeof raw !== 'object') return { pitch: [], verbs: [], scenes: [] };
    return {
      pitch: Array.isArray(raw.pitch) ? raw.pitch : [],
      verbs: Array.isArray(raw.verbs) ? raw.verbs : [],
      scenes: Array.isArray(raw.scenes) ? raw.scenes : [],
    };
  }

  function saveCustomPack() {
    try { localStorage.setItem(CUSTOM_PACK_KEY, JSON.stringify(st.customPack)); } catch (_) {}
  }

  function saveSubscriptions() {
    try { localStorage.setItem(SUBS_KEY, JSON.stringify(st.subscriptions)); } catch (_) {}
  }

  function saveAutoSyncPref() {
    try { localStorage.setItem(AUTO_SYNC_KEY, JSON.stringify(!!st.autoSync)); } catch (_) {}
  }

  function saveMissMap() {
    try { localStorage.setItem(MISS_KEY, JSON.stringify(st.kanaMissMap)); } catch (_) {}
  }

  function toast(msg, action) {
    if (window.ShadowAppBridge && window.ShadowAppBridge.showToast) {
      window.ShadowAppBridge.showToast(msg, action);
    }
  }

  function clearGuidedCardRefs(cardId) {
    if (!cardId) return;
    const gs = st.v02Prefs.guidedSession;
    if (!gs) return;
    let dirty = false;
    if (gs.cardAddedId === cardId) {
      gs.cardAddedId = '';
      gs.cardAddedTarget = '';
      dirty = true;
    }
    if (gs.results && typeof gs.results === 'object') {
      Object.keys(gs.results).forEach((matId) => {
        if (gs.results[matId] && gs.results[matId].cardAddedId === cardId) {
          gs.results[matId].cardAddedId = '';
          dirty = true;
        }
      });
    }
    if (dirty) persistGuidedSession();
  }

  function stopLocalPlayer() {
    guidedPlaySeq += 1;
    kanaPlaySeq += 1;
    activeKanaAudioSrc = '';
    if (activeAudioPlayer) {
      try { activeAudioPlayer.pause(); } catch (_) {}
      activeAudioPlayer = null;
    }
    if (activeAudioUrl) {
      URL.revokeObjectURL(activeAudioUrl);
      activeAudioUrl = null;
    }
  }

  function isKanaViewActive() {
    return st.mainView === 'library' && st.libSubTab === 'tools' && st.toolSubTab === 'kana';
  }

  function cancelActiveSpeech() {
    speakSeqId += 1;
    clearTimeout(speakWatchdogTimer);
    clearTimeout(speakDelayTimer);
    try {
      if (window.speechSynthesis && (window.speechSynthesis.speaking || window.speechSynthesis.pending)) {
        window.speechSynthesis.cancel();
      }
    } catch (_) {}
  }

  let kanaQuizNextTimer = null;

  function clearKanaFallbackState(stopSpeech) {
    kanaFeedbackSeq += 1;
    clearTimeout(kanaQuizNextTimer);
    kanaQuizNextTimer = null;
    if (stopSpeech) {
      cancelActiveSpeech();
    }
    updateKanaFallbackFeedback('', 'idle');
  }

  function updateKanaFallbackFeedback(hira, mode, customMsg) {
    st.kanaSpeakingHira = mode === 'playing' ? String(hira || '') : '';
    if (mode === 'playing') {
      st.kanaFallbackStatus = customMsg || `正在用系统朗读「${hira}」…`;
    } else if (mode === 'unavailable') {
      st.kanaFallbackStatus = customMsg || '暂时无法播放此读音，仍可查看假名与读音说明';
    } else {
      st.kanaFallbackStatus = '';
    }
    if (el.kanaGridWrap) {
      el.kanaGridWrap.querySelectorAll('.kana-cell.is-speaking').forEach((n) => n.classList.remove('is-speaking'));
      if (st.kanaSpeakingHira) {
        el.kanaGridWrap.querySelectorAll('.kana-cell').forEach((n) => {
          if (n.dataset && n.dataset.kanaHira === st.kanaSpeakingHira) {
            n.classList.add('is-speaking');
          }
        });
      }
    }
    const statusNode = el.kanaFallbackStatus || (el.kanaGridWrap ? el.kanaGridWrap.querySelector('#kana-fallback-status') : null);
    if (statusNode) {
      statusNode.textContent = st.kanaFallbackStatus;
      statusNode.hidden = !st.kanaFallbackStatus;
      statusNode.classList.toggle('is-unavailable', mode === 'unavailable');
    }
  }

  function speakKanaWithFeedback(hira, fromAudioError) {
    if (!hira || !isKanaViewActive()) return;
    const fbSeq = ++kanaFeedbackSeq;
    const playingMsg = fromAudioError
      ? `本地录音暂不可用，已改用系统朗读「${hira}」…`
      : `正在用系统朗读「${hira}」…`;
    const unavailableMsg = st.kanaQuizMode
      ? '暂时无法播放此读音，可点下方「查看读音提示」继续作答'
      : '暂时无法播放此读音，仍可查看假名与读音说明';
    speakJp(hira, 0.85, {
      onStateChange: (state) => {
        if (fbSeq !== kanaFeedbackSeq || !isKanaViewActive()) return;
        if (state === 'playing') {
          updateKanaFallbackFeedback(hira, 'playing', playingMsg);
        } else if (st.kanaSpeakingHira === hira) {
          updateKanaFallbackFeedback('', 'idle');
        }
      },
      onUnavailable: () => {
        if (fbSeq !== kanaFeedbackSeq || !isKanaViewActive()) return;
        // 仅保留独立页内温和提示，不弹重复全局 Toast，避免跨页面残留
        updateKanaFallbackFeedback(hira, 'unavailable', unavailableMsg);
      },
    });
  }

  /**
   * 五十音点读：按需播放本地真人 MP3（复用 activeAudioPlayer / stopLocalPlayer，不预加载全包到内存），
   * 仅当音频缺失或异常加载失败时降级走系统朗读 speakJp（带独立页内播报态与无语音提示）
   */
  function playKanaAudio(cell) {
    if (!cell) return;
    const hira = typeof cell === 'string' ? cell : (cell.hira || '');
    const resolved = JP && typeof JP.resolveKanaAudio === 'function' && typeof cell === 'object'
      ? JP.resolveKanaAudio(cell)
      : { available: false, url: '', hira };

    if (!resolved.available || !resolved.url) {
      stopLocalPlayer();
      speakKanaWithFeedback(hira, false);
      return;
    }

    // 停掉可能仍在排队的系统 TTS，避免新旧声音重叠，同时保持正常真人播放时状态栏隐藏零打扰
    kanaFeedbackSeq += 1;
    cancelActiveSpeech();
    updateKanaFallbackFeedback('', 'idle');

    // 同一假名连点直接重播（currentTime 归零），响应无延迟
    if (activeAudioPlayer && activeKanaAudioSrc === resolved.url && !activeAudioUrl) {
      const seq = ++kanaPlaySeq;
      try {
        activeAudioPlayer.pause();
        activeAudioPlayer.currentTime = 0;
        activeAudioPlayer.play().catch(() => {
          if (seq === kanaPlaySeq && isKanaViewActive()) speakKanaWithFeedback(hira, true);
        });
        return;
      } catch (_) {}
    }

    stopLocalPlayer();
    const seq = ++kanaPlaySeq;
    const a = new Audio(resolved.url);
    a.preload = 'auto';
    activeAudioPlayer = a;
    activeKanaAudioSrc = resolved.url;

    let fellBack = false;
    const cleanupIfCurrent = () => {
      if (activeAudioPlayer === a) {
        activeAudioPlayer = null;
        activeKanaAudioSrc = '';
      }
    };
    const triggerErrorFallback = () => {
      if (fellBack) return;
      fellBack = true;
      cleanupIfCurrent();
      if (seq === kanaPlaySeq && hira && isKanaViewActive()) {
        speakKanaWithFeedback(hira, true);
      }
    };

    a.onended = cleanupIfCurrent;
    a.onerror = triggerErrorFallback;
    a.play().catch(triggerErrorFallback);
  }

  function playRealClipBlob(blob, rate) {
    if (!blob) return;
    stopLocalPlayer();
    const url = URL.createObjectURL(blob);
    const a = new Audio(url);
    a.playbackRate = rate || 1.0;
    if ('preservesPitch' in a) a.preservesPitch = true;
    if ('webkitPreservesPitch' in a) a.webkitPreservesPitch = true;
    if ('mozPreservesPitch' in a) a.mozPreservesPitch = true;
    activeAudioPlayer = a;
    activeAudioUrl = url;
    a.onended = () => {
      if (activeAudioUrl === url) {
        URL.revokeObjectURL(url);
        activeAudioUrl = null;
        activeAudioPlayer = null;
      }
    };
    a.play().catch(() => toast('音频播放被浏览器拦截，请再点击一次播放'));
  }

  function getAllPitchLexicon() { return [...st.customPack.pitch, ...JP.PITCH_LEXICON]; }
  function getAllVerbs() { return [...st.customPack.verbs, ...JP.BUILTIN_VERBS]; }
  function getAllScenes() { return [...st.customPack.scenes, ...JP.JP_SCENES]; }

  const failedVoiceKeys = new Set();

  function getRankedJaVoices() {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return [];
    const voices = window.speechSynthesis.getVoices ? (window.speechSynthesis.getVoices() || []) : [];
    if (JP && typeof JP.rankJaVoices === 'function') {
      return JP.rankJaVoices(voices, failedVoiceKeys);
    }
    return voices.filter((v) => v && v.lang && v.lang.toLowerCase().startsWith('ja'));
  }

  function refreshJaVoice() {
    const ranked = getRankedJaVoices();
    st.jaVoice = ranked[0] || null;
  }

  function cleanDisplaySourceTitle(str) {
    return String(str || '')
      .replace(/[（(]\s*(?:Tatoeba|录音)[^）)]*[）)]/gi, '')
      .replace(/\s*\/\s*Tatoeba.*$/i, '')
      .trim();
  }

  function speakJp(text, rate, opts) {
    const o = opts || {};
    const onState = typeof o.onStateChange === 'function' ? o.onStateChange : null;
    const onFallback = typeof o.onUnavailable === 'function' ? o.onUnavailable : null;
    if (!text) return;
    const reqSeq = ++speakSeqId;
    clearTimeout(speakWatchdogTimer);
    clearTimeout(speakDelayTimer);

    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      if (onState) onState('idle');
      if (onFallback) onFallback('当前设备不支持浏览器朗读');
      else toast('当前浏览器不支持朗读，可直接听句集原声');
      return;
    }

    const synth = window.speechSynthesis;
    try {
      const allVoices = synth.getVoices ? (synth.getVoices() || []) : [];
      const rankedJa = getRankedJaVoices();
      st.jaVoice = rankedJa[0] || null;

      // 系统语音列表已就绪但完全不含任何日语语音包时，直接诚实反馈
      if (allVoices.length > 0 && rankedJa.length === 0) {
        if (onState) onState('idle');
        if (onFallback) onFallback('当前设备未检测到日语系统语音');
        else toast('当前设备未检测到日语系统语音，请在系统设置中安装日语语音包');
        return;
      }

      // 构建自动降级候选队列：离线语音优先 -> 国内可达在线语音 -> 其他语音 -> 系统默认兜底
      const candidates = rankedJa.slice(0, 4);
      if (candidates.length === 0) {
        candidates.push(null);
      } else if (rankedJa.every((v) => v && v.localService === false)) {
        candidates.push(null);
      }

      const needCancel = !!(synth.speaking || synth.pending);
      if (needCancel) {
        try { synth.cancel(); } catch (_) {}
      }
      if (synth.paused) {
        try { synth.resume(); } catch (_) {}
      }

      let finished = false;
      const done = (failed, reasonMsg) => {
        if (finished || reqSeq !== speakSeqId) return;
        finished = true;
        clearTimeout(speakWatchdogTimer);
        clearTimeout(speakDelayTimer);
        if (onState) onState('idle');
        if (failed) {
          const msg = reasonMsg || '当前设备未能播报日语语音';
          if (onFallback) onFallback(msg);
          else toast(`${msg}，可在系统设置安装离线日语语音包或改用 Edge`);
        }
      };

      const tryCandidate = (idx) => {
        if (finished || reqSeq !== speakSeqId) return;
        if (idx >= candidates.length) {
          const onlyRemote = rankedJa.length > 0 && rankedJa.every((v) => v && v.localService === false);
          done(true, onlyRemote
            ? '云端日语语音连接超时，且本机未安装离线日语语音包'
            : '当前设备未能播报日语语音');
          return;
        }

        const voice = candidates[idx];
        const voiceKey = voice && JP && JP.getVoiceStableKey ? JP.getVoiceStableKey(voice) : '';
        const isLocal = !voice || voice.localService === true;
        const startTimeoutMs = isLocal ? 1600 : 2800;

        let started = false;
        let attemptSettled = false;

        const u = new SpeechSynthesisUtterance(text);
        u.lang = 'ja-JP';
        u.rate = rate || 0.92;
        if (voice) {
          try { u.voice = voice; } catch (_) {}
        }

        const failAttempt = (errCode) => {
          if (attemptSettled || finished || reqSeq !== speakSeqId) return;
          attemptSettled = true;
          clearTimeout(speakWatchdogTimer);
          // 若是被新的用户点击打断，静默结束不报错
          if (errCode === 'canceled' || errCode === 'interrupted') {
            if (reqSeq === speakSeqId && idx + 1 < candidates.length && !started) {
              tryCandidate(idx + 1);
            } else {
              done(false);
            }
            return;
          }
          if (voiceKey) failedVoiceKeys.add(voiceKey);
          try { synth.cancel(); } catch (_) {}
          if (idx + 1 < candidates.length) {
            speakDelayTimer = setTimeout(() => tryCandidate(idx + 1), 40);
          } else {
            const onlyRemote = rankedJa.length > 0 && rankedJa.every((v) => v && v.localService === false);
            done(true, errCode === 'network' || onlyRemote
              ? '在线日语语音暂不可达，建议在系统设置安装离线日语语音包'
              : '当前设备未能播报日语语音');
          }
        };

        u.onstart = () => {
          if (finished || reqSeq !== speakSeqId) return;
          started = true;
          if (voice) st.jaVoice = voice;
          clearTimeout(speakWatchdogTimer);
          speakWatchdogTimer = setTimeout(() => {
            attemptSettled = true;
            done(false);
          }, 6000);
        };
        u.onend = () => {
          if (attemptSettled || finished || reqSeq !== speakSeqId) return;
          attemptSettled = true;
          done(false);
        };
        u.onerror = (ev) => {
          failAttempt(ev && ev.error ? String(ev.error) : 'error');
        };

        if (idx === 0 && onState) onState('playing');
        if (synth.paused) {
          try { synth.resume(); } catch (_) {}
        }
        synth.speak(u);

        speakWatchdogTimer = setTimeout(() => {
          if (!started && !attemptSettled && reqSeq === speakSeqId && !synth.speaking) {
            failAttempt('timeout');
          }
        }, startTimeoutMs);
      };

      // Chromium 同步 cancel() 后立即 speak() 易吞音，留 45ms 缓冲
      if (needCancel) {
        speakDelayTimer = setTimeout(() => tryCandidate(0), 45);
      } else {
        tryCandidate(0);
      }
    } catch (_) {
      if (onState) onState('idle');
      if (onFallback) onFallback('语音播报暂不可用');
      else toast('语音播报暂不可用');
    }
  }

  function playSynthesizedPitch(label, morae, levels, particleLevel) {
    if (!Demo || !Core || !morae || morae.length === 0) return;
    const pack = Demo.buildCustomPitchPractice(label, morae, levels, particleLevel, '');
    const wav = Core.encodeWav16(pack.samples, pack.sampleRate);
    playRealClipBlob(new Blob([wav], { type: 'audio/wav' }), 1.0);
  }

  function synthesizeExampleWavBlob(ex) {
    if (!Demo || !Core || !ex) return null;
    const kanaStr = (ex.pitchKana || ex.kana || '').replace(/[、。！？!?\s]/g, '').slice(0, 14);
    const morae = JP.splitMorae(kanaStr);
    if (morae.length === 0) return null;
    const levels = morae.map((_, i) => (i === 0 ? 'L' : (i < Math.max(2, Math.floor(morae.length * 0.65)) ? 'H' : 'L')));
    const pack = Demo.buildCustomPitchPractice(ex.title || '示例', morae, levels, null, ex.tip || '');
    const wav = Core.encodeWav16(pack.samples, pack.sampleRate);
    return new Blob([wav], { type: 'audio/wav' });
  }

  function copyText(txt, okMsg) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).then(() => toast(okMsg), () => fallbackCopy(txt, okMsg));
    } else {
      fallbackCopy(txt, okMsg);
    }
  }

  function fallbackCopy(txt, okMsg) {
    const ta = document.createElement('textarea');
    ta.value = txt;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); toast(okMsg); } catch (_) { toast('复制失败，请手动复制'); }
    document.body.removeChild(ta);
  }

  function downloadJson(obj, filename) {
    const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const res = String(reader.result || '');
        const idx = res.indexOf(',');
        resolve(idx >= 0 ? res.slice(idx + 1) : res);
      };
      reader.onerror = () => reject(new Error('音频编码失败'));
      reader.readAsDataURL(blob);
    });
  }

  function base64ToBlob(b64, mimeType) {
    const bin = atob(b64);
    const len = bin.length;
    const arr = new Uint8Array(len);
    for (let i = 0; i < len; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: mimeType || 'audio/wav' });
  }

  // ==================== DOM 引用 ====================
  const el = {
    desktopMainNav: document.getElementById('desktop-main-nav'),
    mobileBottomNav: document.getElementById('mobile-bottom-nav'),
    navDueDesktop: document.getElementById('nav-due-badge-desktop'),
    navDueMobile: document.getElementById('nav-due-badge-mobile'),

    viewHome: document.getElementById('view-home'),
    viewStudy: document.getElementById('view-study'),
    viewListen: document.getElementById('theater-stage'),
    viewReview: document.getElementById('view-review'),
    viewLibrary: document.getElementById('jp-workshop'),

    // 首页（西窗烛式极简三态）
    homeEnvNotices: document.getElementById('home-env-notices'),
    btnHomeResumeGuided: document.getElementById('btn-home-resume-guided'),
    homeResumeGuidedText: document.getElementById('home-resume-guided-text'),
    btnHomeDueBanner: document.getElementById('btn-home-due-banner'),
    homeDueBannerText: document.getElementById('home-due-banner-text'),
    homeDueBannerCta: document.getElementById('home-due-banner-cta'),
    homeContextTag: document.getElementById('home-context-tag'),
    homeContextIndex: document.getElementById('home-context-index'),
    homeSourceLink: document.getElementById('home-source-link'),
    btnHomeAssistToggle: document.getElementById('btn-home-assist-toggle'),
    homeAssistLabel: document.getElementById('home-assist-label'),
    homeAssistDrawer: document.getElementById('home-assist-drawer'),
    presetSelector: document.getElementById('preset-selector'),
    homeJaWrap: document.getElementById('home-ja-wrap'),
    homeJaSentence: document.getElementById('home-ja-sentence'),
    btnHomeRevealJa: document.getElementById('btn-home-reveal-ja'),
    homeDueWrap: document.getElementById('home-due-wrap'),
    homeDueTitle: document.getElementById('home-due-title'),
    homeDueSub: document.getElementById('home-due-sub'),
    homeDetailsArea: document.getElementById('home-details-area'),
    btnHomeToggleDetails: document.getElementById('btn-home-toggle-details'),
    homeDetailsPanel: document.getElementById('home-details-panel'),
    homeZhText: document.getElementById('home-zh-text'),
    homeChunksExplain: document.getElementById('home-chunks-explain'),
    btnHomePrimary: document.getElementById('btn-home-primary'),
    homePrimaryIcon: document.getElementById('home-primary-icon'),
    homePrimaryLabel: document.getElementById('home-primary-label'),
    btnHomeGoListen: document.getElementById('btn-home-go-listen'),
    homeSecondaryIcon: document.getElementById('home-secondary-icon'),
    homeSecondaryLabel: document.getElementById('home-secondary-label'),
    btnHomeFreeStudy: document.getElementById('btn-home-free-study'),
    btnHomeNextExample: document.getElementById('btn-home-next-example'),
    btnHomeResume: document.getElementById('btn-home-resume'),
    btnHomeImport: document.getElementById('btn-home-import'),

    // 精听页（带我学一句 / 自己精听 双线与跟读返回键）
    studyModeSeg: document.getElementById('study-mode-seg'),
    btnGuidedExitHome: document.getElementById('btn-guided-exit-home'),
    studyGuidedStage: document.getElementById('study-guided-stage'),
    studyFreeStage: document.getElementById('study-free-stage'),
    guidedSetTabs: document.getElementById('guided-set-tabs'),
    guidedProgressLabel: document.getElementById('guided-progress-label'),
    guidedCard: document.getElementById('guided-card'),
    studyLevelTabs: document.getElementById('study-level-tabs'),
    btnStudyOpenLab: document.getElementById('btn-study-open-lab'),
    btnStudyPrev: document.getElementById('btn-study-prev'),
    studyPosLabel: document.getElementById('study-pos-label'),
    btnStudyNext: document.getElementById('btn-study-next'),
    studyOriginTag: document.getElementById('study-origin-tag'),
    studyIntentTag: document.getElementById('study-intent-tag'),
    studySourceLink: document.getElementById('study-source-link'),
    btnStudyToggleBlind: document.getElementById('btn-study-toggle-blind'),
    studyJaSentence: document.getElementById('study-ja-sentence'),
    btnStudyRevealJa: document.getElementById('btn-study-reveal-ja'),
    studyZhText: document.getElementById('study-zh-text'),
    btnStudyPlay: document.getElementById('btn-study-play'),
    studyPlayIcon: document.getElementById('study-play-icon'),
    studyPlayLabel: document.getElementById('study-play-label'),
    btnStudySlow: document.getElementById('btn-study-slow'),
    btnStudyLoop: document.getElementById('btn-study-loop'),
    studyPostCardBar: document.getElementById('study-post-card-bar'),
    studyPostCardMsg: document.getElementById('study-post-card-msg'),
    btnPostCardDismiss: document.getElementById('btn-post-card-dismiss'),
    btnPostCardReplay: document.getElementById('btn-post-card-replay'),
    btnPostCardNext: document.getElementById('btn-post-card-next'),
    btnPostCardReview: document.getElementById('btn-post-card-review'),
    btnPostCardUndo: document.getElementById('btn-post-card-undo'),
    studyChunksSection: document.getElementById('study-chunks-section'),
    studyChunksList: document.getElementById('study-chunks-list'),
    studyTipText: document.getElementById('study-tip-text'),
    btnStudyBookmark: document.getElementById('btn-study-bookmark'),
    btnStudyEnroll: document.getElementById('btn-study-enroll'),
    btnStudySendLab: document.getElementById('btn-study-send-lab'),
    btnStudyImportMedia: document.getElementById('btn-study-import-media'),
    studyCatalogWrap: document.getElementById('study-catalog-wrap'),
    studyCatalogList: document.getElementById('study-catalog-list'),
    btnLabBackStudy: document.getElementById('btn-lab-back-study'),
    btnToolsOpenLab: document.getElementById('btn-tools-open-lab'),
    btnQuickLookup: document.getElementById('btn-quick-lookup'),

    // 复习视图
    reviewQueuePill: document.getElementById('review-queue-pill'),
    inputDailyNewLimit: document.getElementById('input-daily-new-limit'),
    btnReviewUndo: document.getElementById('btn-review-undo'),
    reviewErrorBanner: document.getElementById('review-error-banner'),
    reviewStageBody: document.getElementById('review-stage-body'),

    // 资料库子导航与各分区
    subTabs: document.getElementById('jp-sub-tabs'),
    panes: {
      collection: document.getElementById('jp-pane-collection'),
      explore: document.getElementById('jp-pane-explore'),
      tools: document.getElementById('jp-pane-tools'),
      backup: document.getElementById('jp-pane-backup'),
    },
    collectionSummaryBanner: document.getElementById('collection-summary-banner'),
    collectionScenesList: document.getElementById('collection-scenes-list'),
    collectionCardsMeta: document.getElementById('collection-cards-meta'),
    collectionCardsList: document.getElementById('collection-cards-list'),

    libraryCuratedTabs: document.getElementById('library-curated-tabs'),
    libraryCuratedList: document.getElementById('library-curated-list'),
    packStats: document.getElementById('jp-pack-stats'),
    dictQuery: document.getElementById('jp-dict-query'),
    btnDictLookup: document.getElementById('btn-dict-lookup'),
    dictResults: document.getElementById('jp-dict-results'),

    sceneCatBar: document.getElementById('jp-scene-cats'),
    sceneSearch: document.getElementById('jp-scene-search'),
    sceneListWrap: document.getElementById('jp-scene-list'),
    btnExportJpCsv: document.getElementById('btn-export-jp-csv'),

    packJsonInput: document.getElementById('jp-pack-json-input'),
    btnCopyAiPrompt: document.getElementById('btn-copy-ai-prompt'),
    btnImportPackFile: document.getElementById('btn-import-pack-file'),
    fileImportPack: document.getElementById('file-import-pack'),
    fileSceneAudio: document.getElementById('file-scene-audio'),
    fileImportBackup: document.getElementById('file-import-backup'),
    btnMergePackText: document.getElementById('btn-merge-pack-text'),
    btnExportCustomPack: document.getElementById('btn-export-custom-pack'),
    btnClearCustomPack: document.getElementById('btn-clear-custom-pack'),
    builtinPacksRow: document.getElementById('jp-builtin-packs'),
    remoteUrlInput: document.getElementById('jp-remote-url'),
    btnFetchRemote: document.getElementById('btn-fetch-remote-pack'),
    btnSyncAllSubs: document.getElementById('btn-sync-all-subs'),
    btnToggleAutoSync: document.getElementById('btn-toggle-auto-sync'),
    subList: document.getElementById('jp-sub-list'),

    // 查阅工具
    toolsSubTabs: document.getElementById('tools-sub-tabs'),
    toolPanes: {
      pitch: document.getElementById('tool-pane-pitch'),
      verb: document.getElementById('tool-pane-verb'),
      kana: document.getElementById('tool-pane-kana'),
    },
    kanaGroupSeg: document.getElementById('kana-group-seg'),
    kanaScriptSeg: document.getElementById('kana-script-seg'),
    btnKanaQuiz: document.getElementById('btn-kana-quiz-toggle'),
    kanaInfo: document.getElementById('kana-info-banner'),
    kanaFallbackStatus: document.getElementById('kana-fallback-status'),
    kanaGridWrap: document.getElementById('kana-grid-wrap'),
    kanaQuizWrap: document.getElementById('kana-quiz-wrap'),

    pitchInput: document.getElementById('jp-pitch-input'),
    pitchWordHead: document.getElementById('jp-pitch-word-head'),
    pitchWordMeaning: document.getElementById('jp-pitch-word-meaning'),
    pitchAudioOrigin: document.getElementById('jp-pitch-audio-origin'),
    pitchAccentBar: document.getElementById('jp-pitch-accent-bar'),
    pitchTypeTitle: document.getElementById('jp-pitch-type-title'),
    pitchSvgBox: document.getElementById('jp-pitch-svg-box'),
    pitchNote: document.getElementById('jp-pitch-note'),
    btnPitchSynth: document.getElementById('btn-pitch-play-synth'),
    btnPitchSpeak: document.getElementById('btn-pitch-speak'),
    pitchSpeakIcon: document.getElementById('pitch-speak-icon'),
    pitchSpeakLabel: document.getElementById('pitch-speak-label'),
    btnPitchSendStage: document.getElementById('btn-pitch-send-stage'),
    pitchSearch: document.getElementById('jp-pitch-search'),
    pitchLexiconWrap: document.getElementById('jp-pitch-lexicon'),

    verbInput: document.getElementById('jp-verb-input'),
    verbGroupSelect: document.getElementById('jp-verb-group'),
    btnVerbQuiz: document.getElementById('btn-verb-quiz-toggle'),
    verbStudyWrap: document.getElementById('jp-verb-study-wrap'),
    verbMeta: document.getElementById('jp-verb-meta'),
    verbFormsGrid: document.getElementById('jp-verb-forms'),
    verbPresetsWrap: document.getElementById('jp-verb-presets'),
    verbQuizWrap: document.getElementById('jp-verb-quiz'),

    // 备份与迁移
    backupStatusSummary: document.getElementById('backup-status-summary'),
    btnExportFullBackup: document.getElementById('btn-export-full-backup'),
    btnImportFullBackup: document.getElementById('btn-import-full-backup'),
    migrationStatusBox: document.getElementById('migration-status-box'),
    btnRunMigrationCheck: document.getElementById('btn-run-migration-check'),
    btnVerifyStorageHealth: document.getElementById('btn-verify-storage-health'),
    aboutCreditsList: document.getElementById('about-credits-list'),

    // 建卡模态框
    cardModal: document.getElementById('card-modal'),
    btnCloseCardModal: document.getElementById('btn-close-card-modal'),
    btnCmCancel: document.getElementById('btn-cm-cancel'),
    cmSourceInfo: document.getElementById('cm-source-info'),
    cmCandidatesWrap: document.getElementById('cm-candidates-wrap'),
    cmCandidatesList: document.getElementById('cm-candidates-list'),
    cmDupAlert: document.getElementById('cm-dup-alert'),
    formCreateCard: document.getElementById('form-create-card'),
    btnCmSubmit: document.getElementById('btn-cm-submit'),
    cmTarget: document.getElementById('cm-target'),
    cmPrompt: document.getElementById('cm-prompt'),
    cmAnswer: document.getElementById('cm-answer'),
    cmContrast: document.getElementById('cm-contrast'),
    cmPreviewFront: document.getElementById('cm-preview-front'),

    // 备份预览模态框
    backupModal: document.getElementById('backup-modal'),
    btnCloseBackupModal: document.getElementById('btn-close-backup-modal'),
    backupPreviewContent: document.getElementById('backup-preview-content'),
    btnConfirmRestoreBackup: document.getElementById('btn-confirm-restore-backup'),
    btnCancelRestoreBackup: document.getElementById('btn-cancel-restore-backup'),

    // 导入本地素材说明弹窗
    importGuideModal: document.getElementById('import-guide-modal'),
    btnCloseImportGuide: document.getElementById('btn-close-import-guide'),
    btnImportGuideChoose: document.getElementById('btn-import-guide-choose'),
    btnImportGuideCancel: document.getElementById('btn-import-guide-cancel'),
  };

  // ==================== 导航与角标 ====================
  function updateDueBadges() {
    const q = StudyCore.buildReviewQueue(st.studyState, new Date(), {
      dailyNewLimit: st.v02Prefs.dailyNewLimit,
      batchSize: StudyCore.DEFAULT_BATCH_SIZE,
    });
    // 角标只数真正已到期的复习卡，避免与“到期 0 / 新卡待首学”口径冲突
    const count = q.dueCount;
    [el.navDueDesktop, el.navDueMobile].forEach((b) => {
      if (!b) return;
      if (count > 0) {
        b.hidden = false;
        b.textContent = String(count);
      } else {
        b.hidden = true;
      }
    });
  }

  function setMainView(view, opts) {
    const o = opts || {};
    const nextView = ['home', 'listen', 'lab', 'review', 'library'].includes(view) ? view : 'home';
    if (st.mainView === 'lab' && nextView !== 'lab') {
      if (window.ShadowAppBridge && window.ShadowAppBridge.stopAllActivity) {
        window.ShadowAppBridge.stopAllActivity();
      }
    }
    if (st.mainView !== nextView) {
      if (isKanaViewActive()) {
        clearKanaFallbackState(true);
      }
      stopLocalPlayer();
      st.homePlaying = false;
      st.studyPlaying = false;
      st.guidedPlaying = false;
      st.guidedAudioError = null;
      if (nextView !== 'review') {
        clearTimeout(reviewFeedbackTimer);
        st.reviewSession.feedback = null;
      }
      if (nextView !== 'listen') {
        clearTimeout(postCardBannerTimer);
        st.postCardBanner = null;
      }
    }

    st.mainView = nextView;
    el.viewHome.hidden = nextView !== 'home';
    if (el.viewStudy) el.viewStudy.hidden = nextView !== 'listen';
    el.viewListen.hidden = nextView !== 'lab';
    el.viewReview.hidden = nextView !== 'review';
    el.viewLibrary.hidden = nextView !== 'library';

    document.querySelectorAll('.listen-only-ctl').forEach((node) => {
      node.hidden = nextView !== 'lab';
    });

    const navHighlight = nextView;
    [el.desktopMainNav, el.mobileBottomNav].forEach((nav) => {
      if (!nav) return;
      nav.querySelectorAll('[data-nav]').forEach((btn) => {
        btn.classList.toggle('is-active', btn.getAttribute('data-nav') === navHighlight);
      });
    });

    if (nextView === 'home') {
      renderHome();
    } else if (nextView === 'listen') {
      renderStudyView();
    } else if (nextView === 'lab') {
      updateLabReturnButtonLabel();
      if (!o.skipLabDefault) ensureLabHasDefaultSentence();
      if (window.ShadowAppBridge && window.ShadowAppBridge.redraw) {
        requestAnimationFrame(() => window.ShadowAppBridge.redraw());
      }
    } else if (nextView === 'review') {
      if (st.reviewSession.activeQueueIds.length === 0 && st.reviewSession.skippedCount > 0) {
        st.reviewSession.skippedCount = 0;
      }
      prepareReviewSession(false);
      renderReview();
    } else if (nextView === 'library') {
      refreshLibraryViews();
    }
    updateDueBadges();
  }

  function setLibSubTab(sub) {
    if (st.libSubTab !== sub && isKanaViewActive()) {
      clearKanaFallbackState(true);
      stopLocalPlayer();
    }
    st.libSubTab = sub;
    Object.keys(el.panes).forEach((k) => {
      if (el.panes[k]) el.panes[k].hidden = k !== sub;
    });
    el.subTabs.querySelectorAll('[data-jp-sub]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.getAttribute('data-jp-sub') === sub);
    });
    refreshLibraryViews();
  }

  function setToolSubTab(sub) {
    if (st.toolSubTab !== sub && st.toolSubTab === 'kana') {
      clearKanaFallbackState(true);
      stopLocalPlayer();
    }
    st.toolSubTab = sub;
    Object.keys(el.toolPanes).forEach((k) => {
      if (el.toolPanes[k]) el.toolPanes[k].hidden = k !== sub;
    });
    el.toolsSubTabs.querySelectorAll('[data-tool-sub]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.getAttribute('data-tool-sub') === sub);
    });
    if (sub === 'pitch') renderPitchSection();
    if (sub === 'verb') renderVerbSection();
    if (sub === 'kana') renderKanaSection();
  }

  // ==================== 首页渲染（极简三态 + 横排词块注音 + 原地播放） ====================
  const ICON_PLAY_SVG = '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="6 4 20 12 6 20 6 4"/></svg>';
  const ICON_PAUSE_SVG = '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>';
  const ICON_HEADPHONE_SVG = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 18v-6a9 9 0 0 1 18 0v6"/><path d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3Z"/><path d="M3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3Z"/></svg>';
  const ICON_GUIDED_SVG = '<svg width="16" height="16" viewBox="0 0 120 120" fill="none" aria-hidden="true"><circle cx="60" cy="23.5" r="7.4" fill="currentColor"/><path d="M 21 48.5 C 37 38, 56 37.5, 69.5 45.5 C 80.5 51.5, 89.5 49.5, 99 42" stroke="currentColor" stroke-width="10" stroke-linecap="round"/><path d="M 37 93 L 37 62 L 64 62" stroke="currentColor" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/><path d="M 83 68 L 83 98 L 56 98" stroke="currentColor" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  function getCurrentHomeExample() {
    const list = JP.CURATED_V02_EXAMPLES || [];
    if (list.length === 0) return null;
    const idx = ((st.homeExampleIdx % list.length) + list.length) % list.length;
    return list[idx];
  }

  function renderRubySentence(container, exampleObj, plainText, showRuby) {
    container.textContent = '';
    if (exampleObj && Array.isArray(exampleObj.rubyPhrases) && exampleObj.rubyPhrases.length > 0) {
      exampleObj.rubyPhrases.forEach((phrase) => {
        const phraseSpan = document.createElement('span');
        phraseSpan.className = 'ja-phrase';
        phrase.forEach((seg) => {
          if (seg.b && seg.r && showRuby) {
            const ruby = document.createElement('ruby');
            ruby.appendChild(document.createTextNode(seg.b));
            const rt = document.createElement('rt');
            rt.textContent = seg.r;
            ruby.appendChild(rt);
            phraseSpan.appendChild(ruby);
          } else {
            phraseSpan.appendChild(document.createTextNode(seg.b || seg.t || ''));
          }
        });
        container.appendChild(phraseSpan);
      });
      return;
    }
    container.textContent = String(plainText || '');
  }

  function resolveRecentHomeTarget(last, examples) {
    if (!last) return null;
    const list = examples || [];
    let matchedEx = null;
    if (last.exampleId) {
      matchedEx = list.find((e) => e.materialId === last.exampleId) || null;
    }
    if (!matchedEx && last.previewText) {
      matchedEx = list.find((e) => e.jp === last.previewText) || null;
    }
    let matchedScene = null;
    if (!matchedEx && last.sceneId) {
      matchedScene = (st.studyState.scenes || []).find((s) => s.sceneId === last.sceneId) || null;
    }
    // 升级前遗留的已下线合成示范记录（无对应句集也非用户自导音频）不再占住首页
    if (!matchedEx && !matchedScene && last.audioType !== 'user_import') {
      return null;
    }
    return { last, matchedEx, matchedScene };
  }

  function playHomeBlob(blob) {
    stopLocalPlayer();
    const url = URL.createObjectURL(blob);
    const a = new Audio(url);
    activeAudioPlayer = a;
    activeAudioUrl = url;
    st.homePlaying = true;
    renderHome();
    a.onended = () => {
      st.homePlaying = false;
      if (activeAudioUrl === url) {
        URL.revokeObjectURL(url);
        activeAudioUrl = null;
        activeAudioPlayer = null;
      }
      if (st.mainView === 'home') renderHome();
    };
    a.play().catch(() => {
      st.homePlaying = false;
      if (st.mainView === 'home') renderHome();
      toast('音频播放被浏览器拦截，请再点击一次');
    });
  }

  async function toggleHomeExamplePlayback() {
    if (st.homePlaying && activeAudioPlayer && !activeAudioPlayer.paused) {
      stopLocalPlayer();
      st.homePlaying = false;
      renderHome();
      return;
    }
    const ex = getCurrentHomeExample();
    if (!ex) return;
    const resolved = await resolveExampleAudioBlob(ex);
    if (!resolved || !resolved.ok || !resolved.blob) {
      toast('真人原声加载失败，请检查网络连接后重试或换一句');
      return;
    }
    playHomeBlob(resolved.blob);
  }

  async function toggleHomeRecentPlayback() {
    if (st.homePlaying && activeAudioPlayer && !activeAudioPlayer.paused) {
      stopLocalPlayer();
      st.homePlaying = false;
      renderHome();
      return;
    }
    const recent = resolveRecentHomeTarget(st.v02Prefs.lastSession, JP.CURATED_V02_EXAMPLES || []);
    if (!recent) {
      await toggleHomeExamplePlayback();
      return;
    }
    if (recent.matchedEx) {
      const resolved = await resolveExampleAudioBlob(recent.matchedEx);
      if (resolved && resolved.ok && resolved.blob) {
        playHomeBlob(resolved.blob);
        return;
      }
    }
    const clipId = (recent.matchedScene && recent.matchedScene.clipId) || (recent.last && recent.last.clipId) || '';
    if (AudioStore && clipId) {
      const rec = await AudioStore.getClip(clipId, []);
      if (rec && rec.blob) {
        playHomeBlob(rec.blob);
        return;
      }
    }
    toast('未找到该句本机音频，可点击「进入精听」重新载入');
  }

  function renderHomeDetails(zhText, chunks, exampleObj) {
    const hasZh = !!(zhText && String(zhText).trim());
    const hasChunks = Array.isArray(chunks) && chunks.length > 0;
    if (!hasZh && !hasChunks) {
      el.homeDetailsArea.hidden = true;
      return;
    }
    el.homeDetailsArea.hidden = false;
    el.btnHomeToggleDetails.setAttribute('aria-expanded', st.homeDetailsOpen ? 'true' : 'false');
    el.btnHomeToggleDetails.textContent = st.homeDetailsOpen
      ? (hasChunks ? '收起译文与词解' : '收起译文')
      : (hasChunks ? '看译文与词解' : '看译文');
    el.homeDetailsPanel.hidden = !st.homeDetailsOpen;
    if (st.homeDetailsOpen) {
      el.homeZhText.textContent = zhText || '';
      el.homeChunksExplain.textContent = '';
      if (hasChunks) {
        chunks.forEach((ck) => {
          const item = document.createElement('div');
          item.className = 'home-chunk-row';
          const headLine = document.createElement('div');
          headLine.className = 'home-chunk-head-line';
          const title = document.createElement('strong');
          title.textContent = `${ck.text}（${ck.reading}）`;
          const speakBtn = document.createElement('button');
          speakBtn.type = 'button';
          speakBtn.className = 'chunk-speak-mini';
          speakBtn.textContent = '听词音';
          speakBtn.addEventListener('click', () => speakJp(ck.reading || ck.text, 0.88));
          headLine.append(title, speakBtn);
          if (exampleObj) {
            const addBtn = document.createElement('button');
            addBtn.type = 'button';
            addBtn.className = 'chunk-speak-mini';
            if (exampleObj.audioType === 'synthetic_temp') {
              addBtn.disabled = true;
              addBtn.textContent = '合成示范暂不建卡';
            } else {
              addBtn.textContent = '+ 加入复习';
              addBtn.addEventListener('click', () => enrollFromCuratedExample(exampleObj, ck));
            }
            headLine.appendChild(addBtn);
          }
          const desc = document.createElement('span');
          desc.textContent = `${ck.meaning}${ck.contrast ? `。${ck.contrast}` : ''}`;
          item.append(headLine, desc);
          el.homeChunksExplain.appendChild(item);
        });
      }
    }
  }

  function renderHome() {
    const model = StudyCore.computeHomeModel(st.studyState, st.v02Prefs, st.env, new Date());
    const examples = JP.CURATED_V02_EXAMPLES || [];
    const curEx = getCurrentHomeExample();
    const isBeginner = st.v02Prefs.preset === 'beginner';

    // 环境受限轻提示
    el.homeEnvNotices.textContent = '';
    if (model.notices.length > 0) {
      el.homeEnvNotices.hidden = false;
      model.notices.forEach((msg) => {
        const div = document.createElement('div');
        div.className = 'env-notice-item';
        div.textContent = msg;
        el.homeEnvNotices.appendChild(div);
      });
    } else {
      el.homeEnvNotices.hidden = true;
    }

    // 阅读辅助折叠抽屉与激活状态
    el.btnHomeAssistToggle.setAttribute('aria-expanded', st.homeAssistOpen ? 'true' : 'false');
    el.homeAssistDrawer.hidden = !st.homeAssistOpen;
    el.homeAssistLabel.textContent = isBeginner ? '阅读辅助：注音' : '阅读辅助：盲听';
    el.presetSelector.querySelectorAll('[data-preset]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.getAttribute('data-preset') === st.v02Prefs.preset);
    });

    // 首页入口层级：保证任意状态下只有一个实心主按钮，顶部提示条退为无重框轻细线，不与主按钮竞争
    const gs = st.v02Prefs.guidedSession;
    const hasUnfinishedGuided = !!(gs && gs.inProgress && gs.step !== 'summary' && getGuidedSetById(gs.setId));
    const hasRealDue = model.queueInfo.dueCount > 0;
    const hasNewPending = model.queueInfo.dueCount === 0 && model.queueInfo.newAvailableCount > 0;
    const showDue = hasRealDue && !st.homeBrowseExample;
    const recentTarget = !showDue && model.hasRecent && !st.homeBrowseExample
      ? resolveRecentHomeTarget(model.lastSession, examples)
      : null;
    const showRecent = !!recentTarget;

    // 未完成引导条：仅在主按钮被到期盲听占据时以轻细线呈现；无到期卡时主按钮本身即「继续带我学」，不重复堆叠
    if (el.btnHomeResumeGuided) {
      if (hasUnfinishedGuided && showDue) {
        const gSet = getGuidedSetById(gs.setId);
        const total = (gSet && gSet.materialIds ? gSet.materialIds.length : 3);
        const stepNames = { listen: '盲听自评', check: '核对词块', relisten: '遮住再听', decide: '决定下一步' };
        el.btnHomeResumeGuided.hidden = false;
        if (el.homeResumeGuidedText) {
          el.homeResumeGuidedText.textContent = `未完成的引导练习：${gSet.shortTitle}，第 ${Math.min(gs.index + 1, total)} / ${total} 句（${stepNames[gs.step] || '继续'}）`;
        }
      } else {
        el.btnHomeResumeGuided.hidden = true;
      }
    }

    // 次级盲听提示条：轻细线单行文字条，绝不与唯一实心主按钮竞争
    if (el.btnHomeDueBanner) {
      if (hasRealDue && !showDue) {
        el.btnHomeDueBanner.hidden = false;
        if (el.homeDueBannerText) {
          el.homeDueBannerText.textContent = `今日到期盲听：${model.queueInfo.dueCount} 张待复习`;
        }
        if (el.homeDueBannerCta) el.homeDueBannerCta.textContent = '去盲听';
      } else if (hasNewPending) {
        el.btnHomeDueBanner.hidden = false;
        if (el.homeDueBannerText) {
          el.homeDueBannerText.textContent = `新卡待首学：已加入 ${model.queueInfo.newAvailableCount} 张盲听卡片`;
        }
        if (el.homeDueBannerCta) el.homeDueBannerCta.textContent = '试练一下';
      } else {
        el.btnHomeDueBanner.hidden = true;
      }
    }

    const guidedPrimaryText = (() => {
      if (!hasUnfinishedGuided) return '带我学一句';
      const gSet = getGuidedSetById(gs.setId);
      const total = (gSet && gSet.materialIds ? gSet.materialIds.length : 3);
      return `继续带我学（第 ${Math.min(gs.index + 1, total)} / ${total} 句）`;
    })();

    const setHomeSecondaryBtn = (action, iconHtml, labelText) => {
      el.btnHomeGoListen.hidden = false;
      el.btnHomeGoListen.dataset.action = action;
      if (el.homeSecondaryIcon) el.homeSecondaryIcon.innerHTML = iconHtml || '';
      if (el.homeSecondaryLabel) el.homeSecondaryLabel.textContent = labelText;
      else el.btnHomeGoListen.textContent = labelText;
    };

    if (showDue) {
      const batchN = model.queueInfo.batchCards.length;
      el.homeContextTag.textContent = '今日到期盲听';
      el.homeContextIndex.textContent = model.queueInfo.newAvailableCount > 0
        ? `到期 ${model.queueInfo.dueCount} 张 / 待首学 ${model.queueInfo.newAvailableCount}`
        : `到期 ${model.queueInfo.dueCount} 张`;
      if (el.homeSourceLink) el.homeSourceLink.hidden = true;

      el.homeJaWrap.hidden = true;
      el.homeDetailsArea.hidden = true;
      el.homeDueWrap.hidden = false;
      el.homeDueTitle.textContent = `今日到期 ${model.queueInfo.dueCount} 句，先练 ${batchN} 句`;
      el.homeDueSub.textContent = '约 3 分钟即可完成一组，不要求一次清空；想学新句也可以直接点右侧「带我学一句」。';

      el.btnHomePrimary.dataset.action = 'start_review';
      el.homePrimaryIcon.innerHTML = ICON_HEADPHONE_SVG;
      el.homePrimaryLabel.textContent = '开始三分钟盲听';

      setHomeSecondaryBtn('start_guided', ICON_GUIDED_SVG, hasUnfinishedGuided ? '继续带我学' : '带我学一句');
      el.btnHomeNextExample.hidden = false;
      el.btnHomeNextExample.textContent = '先看一句例句';
      el.btnHomeResume.hidden = !resolveRecentHomeTarget(model.lastSession, examples);
      el.btnHomeImport.hidden = false;
    } else if (showRecent) {
      const { last, matchedEx, matchedScene } = recentTarget;
      el.homeContextTag.textContent = '上次精听';
      el.homeContextIndex.textContent = cleanDisplaySourceTitle((matchedEx && matchedEx.title) || last.title || '');
      if (el.homeSourceLink) el.homeSourceLink.hidden = true;

      el.homeDueWrap.hidden = true;
      el.homeJaWrap.hidden = false;

      const hiddenByBlind = !isBeginner && !st.homeBlindRevealed;
      el.homeJaSentence.hidden = hiddenByBlind;
      el.btnHomeRevealJa.hidden = !hiddenByBlind;
      if (!hiddenByBlind) {
        const displayJp = (matchedEx && matchedEx.jp) || (matchedScene && matchedScene.jp) || last.previewText || last.title || '继续上次片段';
        renderRubySentence(el.homeJaSentence, matchedEx, displayJp, isBeginner);
      }

      // 译文与词解按需展开（默认收起）
      const recentZh = (matchedEx && matchedEx.zh) || (matchedScene && matchedScene.zh) || '';
      const recentChunks = (matchedEx && matchedEx.chunks) || [];
      renderHomeDetails(recentZh, recentChunks, matchedEx);

      // 无到期卡时以「带我学一句」为主按钮，右侧保留原地播放键（不跳页即可听声）
      el.btnHomePrimary.dataset.action = 'start_guided';
      el.homePrimaryIcon.innerHTML = ICON_GUIDED_SVG;
      el.homePrimaryLabel.textContent = guidedPrimaryText;

      setHomeSecondaryBtn('play_home_recent', st.homePlaying ? ICON_PAUSE_SVG : ICON_PLAY_SVG, st.homePlaying ? '暂停播放' : '播放这句');
      el.btnHomeNextExample.hidden = false;
      el.btnHomeNextExample.textContent = '换一句';
      el.btnHomeResume.hidden = true;
      el.btnHomeImport.hidden = false;
    } else if (curEx) {
      const idx = ((st.homeExampleIdx % examples.length) + examples.length) % examples.length;
      el.homeContextTag.textContent = curEx.levelLabel || '精选例句';
      el.homeContextIndex.textContent = `${idx + 1} / ${examples.length}`;
      if (el.homeSourceLink) el.homeSourceLink.hidden = true;

      el.homeDueWrap.hidden = true;
      el.homeJaWrap.hidden = false;

      const hiddenByBlind = !isBeginner && !st.homeBlindRevealed;
      el.homeJaSentence.hidden = hiddenByBlind;
      el.btnHomeRevealJa.hidden = !hiddenByBlind;
      if (!hiddenByBlind) {
        renderRubySentence(el.homeJaSentence, curEx, curEx.jp, isBeginner);
      }

      // 译文与词解按需展开（默认收起）
      renderHomeDetails(curEx.zh, curEx.chunks || [], curEx);

      // 首次打开或无到期卡时，「带我学一句」做主按钮，右侧原地播放这句
      el.btnHomePrimary.dataset.action = 'start_guided';
      el.homePrimaryIcon.innerHTML = ICON_GUIDED_SVG;
      el.homePrimaryLabel.textContent = guidedPrimaryText;

      setHomeSecondaryBtn('play_home_example', st.homePlaying ? ICON_PAUSE_SVG : ICON_PLAY_SVG, st.homePlaying ? '暂停播放' : '播放这句');
      el.btnHomeNextExample.hidden = false;
      el.btnHomeNextExample.textContent = '换一句';
      el.btnHomeResume.hidden = !resolveRecentHomeTarget(model.lastSession, examples);
      el.btnHomeImport.hidden = false;
    }

    updateDueBadges();
  }

  function renderCuratedExampleList(container, limit) {
    if (!container) return;
    container.textContent = '';
    if (el.libraryCuratedTabs) {
      el.libraryCuratedTabs.querySelectorAll('[data-lib-level]').forEach((btn) => {
        btn.classList.toggle('is-active', btn.getAttribute('data-lib-level') === st.libraryCuratedLevel);
      });
    }
    const all = JP.CURATED_V02_EXAMPLES || [];
    const filtered = st.libraryCuratedLevel === 'all'
      ? all
      : all.filter((e) => e.level === st.libraryCuratedLevel);
    const list = filtered.slice(0, limit || 99);
    list.forEach((ex) => {
      const row = document.createElement('div');
      row.className = 'v02-example-row';

      const main = document.createElement('div');
      main.className = 'v02-example-main';

      const top = document.createElement('div');
      top.className = 'v02-example-top';
      if (ex.levelLabel) {
        const lvlTag = document.createElement('span');
        lvlTag.className = 'storage-badge';
        lvlTag.textContent = ex.levelLabel;
        top.appendChild(lvlTag);
      }
      const intentTag = document.createElement('span');
      intentTag.className = 'scene-cat-tag';
      intentTag.textContent = ex.intent;
      top.append(intentTag);

      const jpLine = document.createElement('div');
      jpLine.className = 'v02-example-jp';
      jpLine.setAttribute('lang', 'ja');
      jpLine.textContent = ex.jp;

      const zhLine = document.createElement('div');
      zhLine.className = 'v02-example-zh';
      zhLine.textContent = ex.zh;

      main.append(top, jpLine, zhLine);

      const act = document.createElement('div');
      act.className = 'sub-group';
      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'pill-btn is-coral';
      openBtn.textContent = '进入精听';
      openBtn.addEventListener('click', () => openCuratedExampleInStage(ex, true));

      act.appendChild(openBtn);
      row.append(main, act);
      container.appendChild(row);
    });
  }

  // ==================== 引导练习（带我学一句）同页微闭环与双线切换 ====================
  function getGuidedSets() {
    return Array.isArray(JP.GUIDED_SETS) ? JP.GUIDED_SETS : [];
  }

  function getGuidedSetById(setId) {
    const sets = getGuidedSets();
    if (sets.length === 0) return null;
    return sets.find((s) => s.id === setId) || sets[0];
  }

  function getGuidedExample(setObj, idx, orderIdsOverride) {
    const ids = Array.isArray(orderIdsOverride) && orderIdsOverride.length > 0
      ? orderIdsOverride
      : (setObj && Array.isArray(setObj.materialIds) ? setObj.materialIds : []);
    if (ids.length === 0) return null;
    const clamped = Math.max(0, Math.min(ids.length - 1, idx));
    const matId = ids[clamped];
    return (JP.CURATED_V02_EXAMPLES || []).find((e) => e.materialId === matId) || null;
  }

  function getGuidedFocusChunk(setObj, ex) {
    if (!ex || !Array.isArray(ex.chunks) || ex.chunks.length === 0) return null;
    const targetId = setObj && setObj.focusChunkIds && setObj.focusChunkIds[ex.materialId];
    if (targetId) {
      const hit = ex.chunks.find((c) => c.id === targetId);
      if (hit) return hit;
    }
    return ex.chunks.find((c) => c.beginnerPick) || ex.chunks[0];
  }

  function createFreshGuidedSession(setId, index, preserveResults, preserveSessionId, preserveOrderIds) {
    const setObj = getGuidedSetById(setId);
    const canonical = setObj && Array.isArray(setObj.materialIds) ? setObj.materialIds.slice() : [];
    const orderIds = Array.isArray(preserveOrderIds) && preserveOrderIds.length === canonical.length
      ? preserveOrderIds.slice()
      : canonical;
    const total = orderIds.length;
    const clamped = total > 0 ? Math.max(0, Math.min(total - 1, Number(index) || 0)) : 0;
    const ex = getGuidedExample(setObj, clamped, orderIds);
    return {
      sessionId: preserveSessionId || StudyCore.createStableId('gs'),
      setId: setObj ? setObj.id : 'guided_teru_3',
      index: clamped,
      materialId: ex ? ex.materialId : '',
      orderIds,
      step: 'listen',
      firstRating: null,
      relistenRating: null,
      listenPlayed: false,
      relistenPlayedClean: false,
      usedHint: false,
      cardAddedId: '',
      cardAddedTarget: '',
      inProgress: true,
      results: preserveResults && typeof preserveResults === 'object' ? JSON.parse(JSON.stringify(preserveResults)) : {},
      updatedAt: new Date().toISOString(),
    };
  }

  function ensureActiveGuidedSession() {
    const sets = getGuidedSets();
    if (sets.length === 0) return null;
    let gs = st.v02Prefs.guidedSession;
    if (!gs || !getGuidedSetById(gs.setId)) {
      gs = createFreshGuidedSession(sets[0].id, 0);
      st.v02Prefs.guidedSession = gs;
      saveV02Prefs();
      return gs;
    }
    if (!gs.sessionId) gs.sessionId = StudyCore.createStableId('gs');
    const setObj = getGuidedSetById(gs.setId);
    const hadOrderIds = Array.isArray(gs.orderIds) && gs.orderIds.length > 0;
    const reconciled = StudyCore.reconcileGuidedSession(setObj, gs);
    st.v02Prefs.guidedSession = reconciled.session;
    if (reconciled.repaired || !hadOrderIds) {
      saveV02Prefs();
    }
    return reconciled.session;
  }

  function persistGuidedSession() {
    if (st.v02Prefs.guidedSession) {
      st.v02Prefs.guidedSession.updatedAt = new Date().toISOString();
    }
    saveV02Prefs();
  }

  function persistFreeStudyState() {
    st.v02Prefs.freeStudyState = {
      level: st.studyLevel,
      selectedId: st.studySelectedId,
      blind: !!st.studyBlind,
      loop: !!st.studyLoop,
      rate: st.studyRate < 1 ? 0.75 : 1.0,
    };
    saveV02Prefs();
  }

  function markGuidedSetCompleted(setId) {
    if (!setId) return;
    if (!st.v02Prefs.completedGuidedSets || typeof st.v02Prefs.completedGuidedSets !== 'object') {
      st.v02Prefs.completedGuidedSets = {};
    }
    const prev = st.v02Prefs.completedGuidedSets[setId];
    st.v02Prefs.completedGuidedSets[setId] = {
      completedAt: new Date().toISOString(),
      count: (prev && Number(prev.count) ? Number(prev.count) : 0) + 1,
    };
  }

  function recordOralAttempt(taskId, status, setId, sessionId) {
    if (!taskId || !status) return;
    if (!st.v02Prefs.oralAttempts || typeof st.v02Prefs.oralAttempts !== 'object') {
      st.v02Prefs.oralAttempts = {};
    }
    const prev = st.v02Prefs.oralAttempts[taskId] || null;
    const next = StudyCore.applyOralAttemptRecord(prev, {
      status,
      setId,
      sessionId,
      updatedAt: new Date().toISOString(),
    });
    if (next) {
      st.v02Prefs.oralAttempts[taskId] = next;
      saveV02Prefs();
    }
  }

  function moveGuidedToIndex(nextIndex) {
    const gs = ensureActiveGuidedSession();
    if (!gs) return;
    const setObj = getGuidedSetById(gs.setId);
    const orderIds = StudyCore.getGuidedSessionOrderIds(setObj, gs);
    const total = orderIds.length;
    stopLocalPlayer();
    st.guidedPlaying = false;
    st.guidedPeekOpen = false;
    st.guidedAudioError = null;
    if (nextIndex >= total) {
      gs.step = 'summary';
      gs.inProgress = false;
      st.v02Prefs.onboarded = true;
      markGuidedSetCompleted(gs.setId);
      persistGuidedSession();
      renderStudyView();
      return;
    }
    const ex = getGuidedExample(setObj, nextIndex, orderIds);
    gs.index = Math.max(0, nextIndex);
    gs.materialId = ex ? ex.materialId : '';
    gs.orderIds = orderIds;
    gs.step = 'listen';
    gs.firstRating = null;
    gs.relistenRating = null;
    gs.listenPlayed = false;
    gs.relistenPlayedClean = false;
    gs.usedHint = false;
    gs.cardAddedId = '';
    gs.cardAddedTarget = '';
    gs.inProgress = true;
    persistGuidedSession();
    renderStudyView();
  }

  function startGuidedPractice(setId, index, opts) {
    const o = opts || {};
    stopLocalPlayer();
    st.guidedPlaying = false;
    st.guidedPeekOpen = false;
    st.guidedAudioError = null;
    st.v02Prefs.studyMode = 'guided';
    if (o.reset || !st.v02Prefs.guidedSession || (setId && st.v02Prefs.guidedSession.setId !== setId) || st.v02Prefs.guidedSession.step === 'summary') {
      st.v02Prefs.guidedSession = createFreshGuidedSession(setId || 'guided_teru_3', index || 0);
    } else {
      st.v02Prefs.guidedSession.inProgress = true;
    }
    if (o.markOnboarded) st.v02Prefs.onboarded = true;
    saveV02Prefs();
    setMainView('listen');
  }

  function setStudyMode(mode, opts) {
    const o = opts || {};
    const nextMode = mode === 'free' ? 'free' : 'guided';
    stopLocalPlayer();
    st.studyPlaying = false;
    st.guidedPlaying = false;
    st.guidedPeekOpen = false;
    st.guidedAudioError = null;

    const prevMode = st.v02Prefs.studyMode;
    st.v02Prefs.studyMode = nextMode;
    if (o.markOnboarded !== false) st.v02Prefs.onboarded = true;

    if (nextMode === 'free' && prevMode === 'guided') {
      st.freeExposedHint = false;
      const gs = st.v02Prefs.guidedSession;
      if (gs && gs.materialId) {
        st.studyLevel = 'all';
        st.studySelectedId = gs.materialId;
        st.studyBlindRevealed = false;
        persistFreeStudyState();
      }
    } else if (nextMode === 'guided') {
      // 同一句支持从「自己精听」切入「带我学一句」：跨组共享句保留原组与步骤，但若自由精听期间暴露过原文/译文，必须失效独立再听资格
      let prevGs = st.v02Prefs.guidedSession;
      if (prevGs && prevGs.setId) {
        const prevSet = getGuidedSetById(prevGs.setId);
        if (prevSet) {
          prevGs = StudyCore.reconcileGuidedSession(prevSet, prevGs).session;
          st.v02Prefs.guidedSession = prevGs;
        }
      }
      const curFreeId = prevMode === 'free' ? st.studySelectedId : '';
      const exposedHintDuringFree = prevMode === 'free' && !!st.freeExposedHint;
      const decision = StudyCore.applyGuidedReturnTransition(getGuidedSets(), prevGs, curFreeId, {
        exposedHintDuringFree,
      });
      st.freeExposedHint = false;

      if (decision.action === 'preserve' && decision.session) {
        st.v02Prefs.guidedSession = decision.session;
        if (decision.relistenInvalidated) {
          guidedPeekSeq += 1;
        }
      } else if (decision.action === 'switch_in_set' && prevGs) {
        st.v02Prefs.guidedSession = createFreshGuidedSession(
          decision.setId,
          decision.index,
          prevGs.results,
          prevGs.sessionId,
          prevGs.orderIds
        );
      } else if (decision.action === 'start_matched' && decision.setId) {
        st.v02Prefs.guidedSession = createFreshGuidedSession(decision.setId, decision.index);
      } else {
        const gs = ensureActiveGuidedSession();
        if (gs && gs.step === 'summary') {
          st.v02Prefs.guidedSession = createFreshGuidedSession(gs.setId, 0);
        } else if (gs) {
          gs.inProgress = true;
        }
      }
    }
    saveV02Prefs();
    renderStudyView();
  }

  function exitGuidedToHome() {
    stopLocalPlayer();
    st.guidedPlaying = false;
    st.guidedPeekOpen = false;
    st.guidedAudioError = null;
    st.v02Prefs.onboarded = true;
    const gs = st.v02Prefs.guidedSession;
    if (gs) {
      const hasAnyProgress = gs.index > 0 || gs.step !== 'listen' || Object.keys(gs.results || {}).length > 0;
      if (!hasAnyProgress || gs.step === 'summary') {
        gs.inProgress = false;
      }
    }
    saveV02Prefs();
    setMainView('home');
  }

  async function playGuidedAudio(ex, customRate) {
    if (!ex) return;
    if (customRate === undefined && st.guidedPlaying && activeAudioPlayer && !activeAudioPlayer.paused) {
      stopLocalPlayer();
      st.guidedPlaying = false;
      renderGuidedStage();
      return;
    }
    st.guidedAudioError = null;
    const gs0 = st.v02Prefs.guidedSession;
    const snap = {
      reqId: ++guidedPlaySeq,
      sessionId: gs0 ? gs0.sessionId : '',
      materialId: ex.materialId,
      step: gs0 ? gs0.step : '',
      peekOpen: !!st.guidedPeekOpen,
      peekSeq: guidedPeekSeq,
      audioKind: 'unavailable',
    };

    const rate = customRate != null ? customRate : 1.0;
    const resolved = await resolveExampleAudioBlob(ex, { requireReal: true });
    // 异步拉取音频期间若已换句、切组、离开或触发新播放请求，立即放弃旧回调
    if (snap.reqId !== guidedPlaySeq) return;
    if (!resolved || !resolved.ok || !resolved.blob || !StudyCore.canAudioKindUnlockGuidedComprehension(resolved.audioKind)) {
      st.guidedPlaying = false;
      const statusSuffix = resolved && resolved.httpStatus ? `（HTTP ${resolved.httpStatus}）` : '';
      const errMsg = resolved && resolved.reason === 'real_audio_required'
        ? '这句目前仅有合成示范音，不参与原声听懂统计或建卡，请换一句真人原声练习。'
        : `真人原声加载失败${statusSuffix}，未解锁听懂自评，也不会用合成示范音替代统计。请重试加载或先换下一句。`;
      st.guidedAudioError = {
        materialId: ex.materialId,
        httpStatus: (resolved && resolved.httpStatus) || 0,
        message: errMsg,
      };
      if (st.mainView === 'listen' && st.v02Prefs.studyMode === 'guided') renderGuidedStage();
      toast('真人原声加载失败，请重试或换下一句');
      return;
    }

    snap.audioKind = resolved.audioKind;

    // 停掉旧音频但保留当前 reqId 作为最新有效播放请求
    if (activeAudioPlayer) {
      try { activeAudioPlayer.pause(); } catch (_) {}
      activeAudioPlayer = null;
    }
    if (activeAudioUrl) {
      URL.revokeObjectURL(activeAudioUrl);
      activeAudioUrl = null;
    }

    const url = URL.createObjectURL(resolved.blob);
    const a = new Audio(url);
    a.playbackRate = rate;
    if ('preservesPitch' in a) a.preservesPitch = true;
    if ('webkitPreservesPitch' in a) a.webkitPreservesPitch = true;
    if ('mozPreservesPitch' in a) a.mozPreservesPitch = true;
    activeAudioPlayer = a;
    activeAudioUrl = url;
    recordStudySession(ex);

    a.onended = () => {
      if (activeAudioPlayer !== a) return;
      st.guidedPlaying = false;
      if (activeAudioUrl === url) {
        URL.revokeObjectURL(url);
        activeAudioUrl = null;
        activeAudioPlayer = null;
      }
      if (st.mainView === 'listen' && st.v02Prefs.studyMode === 'guided') renderGuidedStage();
    };

    a.play().then(() => {
      if (snap.reqId !== guidedPlaySeq || activeAudioPlayer !== a) {
        try { a.pause(); } catch (_) {}
        return;
      }
      st.guidedAudioError = null;
      st.guidedPlaying = true;
      const curGs = st.v02Prefs.guidedSession;
      const verdict = StudyCore.evaluateGuidedPlaySuccess(curGs, snap, {
        currentReqId: guidedPlaySeq,
        currentPeekOpen: !!st.guidedPeekOpen,
        currentPeekSeq: guidedPeekSeq,
      });
      if (verdict.accepted && verdict.field && curGs) {
        curGs[verdict.field] = true;
        persistGuidedSession();
      }
      if (st.mainView === 'listen' && st.v02Prefs.studyMode === 'guided') renderGuidedStage();
    }).catch(() => {
      if (activeAudioPlayer === a) {
        st.guidedPlaying = false;
        if (activeAudioUrl === url) {
          URL.revokeObjectURL(url);
          activeAudioUrl = null;
          activeAudioPlayer = null;
        }
      }
      st.guidedAudioError = {
        materialId: ex.materialId,
        httpStatus: 0,
        message: '原声播放未能启动，未解锁听懂自评。请点击重试加载原声，或先换下一句。',
      };
      if (st.mainView === 'listen' && st.v02Prefs.studyMode === 'guided') renderGuidedStage();
      toast('音频播放未能启动，请再点击一次播放');
    });
  }

  async function enrollGuidedFocusChunk(ex, focusChunk) {
    if (!ex || !focusChunk || st.cardSubmitting) return;
    const dups = StudyCore.findDuplicateCards(st.studyState, focusChunk.text, 'audio_recall');
    if (dups.length > 0) {
      toast(`「${focusChunk.text}」已在复习队列中，未重复建卡`);
      renderGuidedStage();
      return;
    }

    st.cardSubmitting = true;
    const snapSessionId = st.v02Prefs.guidedSession ? st.v02Prefs.guidedSession.sessionId : '';
    renderGuidedStage();
    try {
      const resolved = await resolveExampleAudioBlob(ex, { requireReal: true });
      if (!resolved || !resolved.ok || !resolved.blob || !StudyCore.canAudioKindCreateRecallCard(resolved.audioKind)) {
        const statusSuffix = resolved && resolved.httpStatus ? `（HTTP ${resolved.httpStatus}）` : '';
        st.guidedAudioError = {
          materialId: ex.materialId,
          httpStatus: (resolved && resolved.httpStatus) || 0,
          message: `未获取到真人原声${statusSuffix}，暂无法建立盲听复习卡（不允许用合成示范音替代原声建卡）。请重试或换下一句。`,
        };
        toast('未获取到真人原声，暂无法建立盲听复习卡');
        return;
      }
      const clipId = StudyCore.createStableId('clip');
      const saveRes = await AudioStore.saveClip(clipId, resolved.blob, {
        fileName: `${ex.title || 'guided'}.wav`,
        durationSec: 0,
        mimeType: resolved.blob.type || 'audio/mpeg',
        audioType: 'real_human',
      });
      if (saveRes.meta) st.clipMetaMap.set(clipId, saveRes.meta);
      if (saveRes.status === 'failed') {
        toast('音频切片保存失败，未能建立盲听卡');
        return;
      }

      const addRes = StudyCore.addCollectionScene(st.studyState, {
        materialId: StudyCore.createStableId('mat'),
        clipId,
        title: ex.title || '引导精听素材',
        sourceType: 'curated_demo',
        audioType: 'real_human',
        sourceCredit: ex.sourceCredit || '',
        license: ex.license || '',
        startSec: 0,
        endSec: 0,
        durationSec: 0,
        storageStatus: saveRes.status,
        jp: ex.jp,
        kana: ex.kana || '',
        kanaStatus: ex.kanaStatus || 'verified',
        zh: ex.zh || '',
        notes: ex.tip || '',
        category: ex.levelLabel || '带我学一句',
        bookmarked: false,
      });

      const createRes = StudyCore.createReviewCard(addRes.state, {
        sceneId: addRes.scene.sceneId,
        clipId,
        materialId: addRes.material.materialId,
        direction: 'audio_recall',
        targetText: focusChunk.text,
        reading: focusChunk.reading || '',
        accent: focusChunk.accent !== undefined ? focusChunk.accent : null,
        prompt: focusChunk.prompt || '听原声，说出这句话里这个表达的意思。',
        answer: focusChunk.answer || focusChunk.meaning || ex.zh || '',
        explanation: focusChunk.meaning || '',
        contrastTip: focusChunk.contrast || ex.tip || '',
        sentenceJp: ex.jp,
        sentenceKana: ex.kana || '',
        sentenceKanaStatus: ex.kanaStatus || 'verified',
        sentenceZh: ex.zh || '',
        sourceTitle: ex.title || '',
        audioType: 'real_human',
        audioKind: resolved.audioKind,
      }, new Date());

      if (!createRes.ok) {
        toast(createRes.reason === 'synthetic_audio_not_allowed' ? '合成示范音不能作为原声建立盲听复习卡' : '建卡失败，请稍后重试');
        return;
      }

      const commitRes = await StudyStore.commitState(createRes.state);
      if (!commitRes.ok) {
        toast('写入学习进度失败，卡片未保存，请重试');
        return;
      }

      st.studyState = createRes.state;
      const gs = st.v02Prefs.guidedSession;
      if (gs && gs.sessionId === snapSessionId) {
        if (gs.materialId === ex.materialId) {
          gs.cardAddedId = createRes.card.cardId;
          gs.cardAddedTarget = focusChunk.text;
        }
        gs.results[ex.materialId] = Object.assign({}, gs.results[ex.materialId], {
          cardAddedId: createRes.card.cardId,
        });
        persistGuidedSession();
      }
      recordDailyCardAdded(createRes.card.cardId);
      updateDueBadges();
      toast('已加入复习，等待首次练习（可随时撤销）');
    } finally {
      st.cardSubmitting = false;
      if (st.mainView === 'listen' && st.v02Prefs.studyMode === 'guided') {
        renderGuidedStage();
      }
    }
  }

  async function undoGuidedCardAdded(cardId, materialId) {
    if (!cardId) return;
    const undoRes = StudyCore.undoCreateCard(st.studyState, cardId);
    if (!undoRes.ok) {
      toast('未能撤销该卡片');
      return;
    }
    const cr = await StudyStore.commitState(undoRes.state);
    if (!cr.ok) {
      toast('撤销提交失败，请重试');
      return;
    }
    st.studyState = undoRes.state;
    removeDailyCardAdded(cardId);
    clearGuidedCardRefs(cardId);
    updateDueBadges();
    renderHome();
    if (st.mainView === 'listen' && st.v02Prefs.studyMode === 'guided') renderGuidedStage();
    toast('已撤销本次建卡，不影响原句与学习记录');
  }

  function renderGuidedStepTrack(activeStep) {
    const track = document.createElement('div');
    track.className = 'guided-step-track';
    const order = ['listen', 'check', 'relisten', 'decide'];
    const curPos = order.indexOf(activeStep);
    [
      { key: 'listen', label: '1 盲听' },
      { key: 'check', label: '2 核对' },
      { key: 'relisten', label: '3 再听' },
    ].forEach((item, idx) => {
      const span = document.createElement('span');
      const isDone = curPos > idx;
      const isActive = curPos === idx;
      span.className = 'guided-step-item' + (isActive ? ' is-active' : (isDone ? ' is-done' : ''));
      span.textContent = item.label;
      track.appendChild(span);
    });
    return track;
  }

  function openLabFromOrigin(targetEx, originContext) {
    st.labReturnContext = originContext || { view: 'listen', studyMode: st.v02Prefs.studyMode, label: '回到刚才那一句' };
    updateLabReturnButtonLabel();
    if (targetEx) {
      if (st.labLoadedSourceId === targetEx.materialId) {
        setMainView('lab');
        return;
      }
      openCuratedExampleInLab(targetEx, false);
      return;
    }
    setMainView('lab');
  }

  function updateLabReturnButtonLabel() {
    if (!el.btnLabBackStudy) return;
    if (st.labReturnContext && st.labReturnContext.label) {
      el.btnLabBackStudy.textContent = st.labReturnContext.label;
    } else {
      el.btnLabBackStudy.textContent = '回到精听';
    }
  }

  function returnFromLab() {
    const ctx = st.labReturnContext;
    if (!ctx) {
      setMainView('listen');
      return;
    }
    if (ctx.view === 'listen') {
      st.v02Prefs.studyMode = ctx.studyMode === 'free' ? 'free' : 'guided';
      if (ctx.studyMode === 'guided' && ctx.setId) {
        const gs = ensureActiveGuidedSession();
        if (gs) {
          gs.setId = ctx.setId;
          gs.index = Number.isFinite(ctx.index) ? ctx.index : gs.index;
          if (ctx.step) gs.step = ctx.step;
          if (ctx.materialId) gs.materialId = ctx.materialId;
          gs.inProgress = gs.step !== 'summary';
          persistGuidedSession();
        }
      } else if (ctx.studyMode === 'free') {
        if (ctx.level) st.studyLevel = ctx.level;
        if (ctx.materialId) st.studySelectedId = ctx.materialId;
        persistFreeStudyState();
      }
      saveV02Prefs();
      setMainView('listen');
      return;
    }
    if (ctx.view === 'review') {
      setMainView('review');
      return;
    }
    if (ctx.view === 'library') {
      setMainView('library');
      if (ctx.libSubTab) setLibSubTab(ctx.libSubTab);
      return;
    }
    setMainView('listen');
  }

  function renderGuidedStage() {
    if (!el.guidedCard) return;
    const sets = getGuidedSets();
    const gs = ensureActiveGuidedSession();
    if (!gs || sets.length === 0) {
      el.guidedCard.textContent = '';
      const empty = document.createElement('p');
      empty.className = 'guided-sub-copy';
      empty.textContent = '暂未找到引导句集，请切换到「自己精听」浏览全部句子。';
      el.guidedCard.appendChild(empty);
      return;
    }

    const setObj = getGuidedSetById(gs.setId);
    const orderIds = StudyCore.getGuidedSessionOrderIds(setObj, gs);
    const total = orderIds.length;
    const isLegacyOrder = orderIds.some((id, idx) => id !== (setObj.materialIds || [])[idx]);
    const ex = getGuidedExample(setObj, gs.index, orderIds);
    const focusChunk = getGuidedFocusChunk(setObj, ex);

    // 渲染组合切换标签
    if (el.guidedSetTabs) {
      el.guidedSetTabs.textContent = '';
      const completedMap = st.v02Prefs.completedGuidedSets || {};
      sets.forEach((s) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        const isDone = !!completedMap[s.id];
        btn.className = 'study-level-pill' + (s.id === setObj.id ? ' is-active' : '') + (isDone ? ' is-completed' : '');
        btn.dataset.setId = s.id;
        btn.textContent = s.shortTitle || s.title;
        if (isDone) {
          btn.title = `${s.shortTitle || s.title}（已走完过）`;
        }
        btn.addEventListener('click', () => {
          if (s.id === gs.setId && gs.step !== 'summary') return;
          stopLocalPlayer();
          st.guidedPlaying = false;
          st.guidedPeekOpen = false;
          st.guidedAudioError = null;
          st.v02Prefs.onboarded = true;
          st.v02Prefs.guidedSession = createFreshGuidedSession(s.id, 0);
          saveV02Prefs();
          renderGuidedStage();
        });
        el.guidedSetTabs.appendChild(btn);
      });
    }

    if (el.guidedProgressLabel) {
      el.guidedProgressLabel.hidden = true;
    }

    el.guidedCard.textContent = '';

    // ===== 步骤 5：本组本轮小结（主区严格限定当前组，下方另行呈现今日跨组累计） =====
    if (gs.step === 'summary') {
      const dp = ensureTodayDailyProgress();
      const fsrsToday = StudyCore.countTodayEffectiveReviews(st.studyState.reviewLogs, new Date());
      const qDue = StudyCore.buildReviewQueue(st.studyState, new Date(), {
        dailyNewLimit: st.v02Prefs.dailyNewLimit,
        batchSize: StudyCore.DEFAULT_BATCH_SIZE,
      });

      const activeCardList = (st.studyState.cards || []).filter((c) => !c.archived);
      const activeCardIdSet = new Set(activeCardList.map((c) => c.cardId));

      // 严格按当前组、当前会话实际走过的 orderIds 与 results 汇总，绝不把历史已有复习卡串入本轮新增
      const roundSummary = StudyCore.computeGuidedRoundSummary(orderIds, gs.results, activeCardIdSet);
      const roundPracticed = roundSummary.practiced;
      const roundBreakthrough = roundSummary.breakthrough;
      const roundAssisted = roundSummary.assisted;
      const roundAdded = roundSummary.added;

      const replayList = document.createElement('div');
      replayList.className = 'guided-replay-list';
      roundSummary.items.forEach((itemRes, idx) => {
        const itemEx = (JP.CURATED_V02_EXAMPLES || []).find((e) => e.materialId === itemRes.materialId);
        if (!itemEx) return;
        const row = document.createElement('div');
        row.className = 'guided-replay-row';
        const copy = document.createElement('div');
        copy.className = 'guided-replay-copy';
        const jp = document.createElement('div');
        jp.className = 'guided-replay-jp';
        jp.setAttribute('lang', 'ja');
        jp.textContent = `${idx + 1}. ${itemEx.jp}`;
        const meta = document.createElement('div');
        meta.className = 'guided-replay-meta';
        meta.textContent = `${itemEx.zh}（${itemRes.statusText}）`;
        copy.append(jp, meta);

        const playBtn = document.createElement('button');
        playBtn.type = 'button';
        playBtn.className = 'home-assist-btn';
        playBtn.textContent = '回听';
        playBtn.addEventListener('click', () => playGuidedAudio(itemEx, 1.0));
        row.append(copy, playBtn);
        replayList.appendChild(row);
      });

      const head = document.createElement('div');
      head.className = 'guided-step-row';
      const kicker = document.createElement('h2');
      kicker.className = 'guided-summary-title';
      kicker.textContent = '本组本轮小结';
      const subTag = document.createElement('span');
      subTag.className = 'home-index-label';
      subTag.textContent = setObj.shortTitle;
      head.append(kicker, subTag);

      // 先展示这组 3 句的共同规律与学过的日语原句，统计数字作为辅助信息放下方
      const ruleLead = document.createElement('p');
      ruleLead.className = 'guided-summary-rule';
      ruleLead.textContent = setObj.description || setObj.groupTheme || '下面回顾这一组学过的原句与理解变化。';

      const grid = document.createElement('div');
      grid.className = 'guided-summary-stats';
      [
        { label: '本组已练', val: `${roundPracticed} / ${total} 句` },
        { label: '本组撤提示听懂', val: `${roundBreakthrough} 句` },
        { label: '本组借助提示理解', val: `${roundAssisted} 句` },
        { label: '本组加入复习', val: `${roundAdded} 张` },
      ].forEach((m) => {
        const cell = document.createElement('div');
        cell.className = 'guided-stat-cell';
        const l = document.createElement('span');
        l.className = 'guided-stat-label';
        l.textContent = m.label;
        const v = document.createElement('strong');
        v.className = 'guided-stat-value';
        v.textContent = m.val;
        cell.append(l, v);
        grid.appendChild(cell);
      });

      const replayTitle = document.createElement('div');
      replayTitle.className = 'study-section-label';
      replayTitle.textContent = `本组 ${total} 句原句与理解变化`;

      // 今日跨组累计单独收在下方轻条，与本组本轮彻底区分（且只计仍有效的今日新增卡片）
      const dailyAddedActive = (dp.addedCardIds || []).filter((id) => activeCardIdSet.has(id)).length;
      const dailyStrip = document.createElement('div');
      dailyStrip.className = 'guided-daily-strip';
      const dailyTitle = document.createElement('strong');
      dailyTitle.textContent = '今日累计（跨组汇总）：';
      const dailyText = document.createTextNode(
        `练过 ${dp.practicedIds.length} 句 / 撤提示听懂 ${dp.breakthroughIds.length} 句 / 借助提示 ${(dp.assistedIds || []).length} 句 / 盲听回忆 ${fsrsToday} 次 / 加入复习 ${dailyAddedActive} 张`
      );
      dailyStrip.append(dailyTitle, dailyText);

      const auxWrap = document.createElement('div');
      auxWrap.className = 'guided-summary-aux';
      auxWrap.append(grid, dailyStrip);

      // 可选口头题卡（独立于听力统计与 FSRS，不接麦克风、不自动判分，两层参考分别展开，跳过不计入尝试次数）
      let oralCardEl = null;
      let oralIsActive = false;
      if (setObj.oralTask && setObj.oralTask.id) {
        const task = setObj.oralTask;
        const uiKey = `${gs.sessionId}:${task.id}`;
        const uiState = st.guidedOralUi[uiKey] || { revealLevel: 0, skipped: false };
        const savedAttempt = st.v02Prefs.oralAttempts && st.v02Prefs.oralAttempts[task.id]
          ? st.v02Prefs.oralAttempts[task.id]
          : null;
        const roundRated = savedAttempt
          && savedAttempt.sessionId === gs.sessionId
          && ['spoken', 'with_ref', 'not_yet'].includes(savedAttempt.status)
          ? savedAttempt
          : null;
        const isSkipped = uiState.skipped || !!(
          savedAttempt
          && savedAttempt.lastSkippedSessionId === gs.sessionId
          && !roundRated
        );
        const revealLevel = Math.max(0, Math.min(2, Number(uiState.revealLevel) || 0));
        oralIsActive = !isSkipped;

        oralCardEl = document.createElement('section');
        oralCardEl.id = 'guided-oral-card';
        oralCardEl.className = 'guided-oral-card' + (isSkipped ? ' is-skipped' : '');
        oralCardEl.setAttribute('aria-label', '换你来说一句');

        if (isSkipped) {
          const skipBar = document.createElement('div');
          skipBar.className = 'guided-oral-skip-bar';
          const skipTxt = document.createElement('span');
          skipTxt.className = 'guided-oral-skip-text';
          skipTxt.textContent = '已跳过本次「换你来说一句」（不计入尝试次数）';
          const restoreBtn = document.createElement('button');
          restoreBtn.id = 'btn-oral-restore';
          restoreBtn.type = 'button';
          restoreBtn.className = 'home-link-btn';
          restoreBtn.textContent = '再试试';
          restoreBtn.addEventListener('click', () => {
            st.guidedOralUi[uiKey] = { revealLevel: 0, skipped: false };
            st.guidedSummaryReplayOpen[gs.sessionId] = false;
            if (st.v02Prefs.oralAttempts && st.v02Prefs.oralAttempts[task.id] && st.v02Prefs.oralAttempts[task.id].lastSkippedSessionId === gs.sessionId) {
              st.v02Prefs.oralAttempts[task.id].lastSkippedSessionId = '';
              saveV02Prefs();
            }
            renderGuidedStage();
          });
          skipBar.append(skipTxt, restoreBtn);
          oralCardEl.appendChild(skipBar);
        } else {
          const oralHead = document.createElement('div');
          oralHead.className = 'guided-oral-head';
          const oralTitleWrap = document.createElement('div');
          oralTitleWrap.className = 'guided-oral-title-wrap';
          const oralTitle = document.createElement('h3');
          oralTitle.className = 'guided-oral-title';
          oralTitle.textContent = task.title || '换你来说一句';
          const oralOpt = document.createElement('span');
          oralOpt.className = 'guided-oral-opt';
          oralOpt.textContent = '可选';
          oralTitleWrap.append(oralTitle, oralOpt);

          const skipBtn = document.createElement('button');
          skipBtn.id = 'btn-oral-skip';
          skipBtn.type = 'button';
          skipBtn.className = 'home-link-btn';
          skipBtn.textContent = '跳过';
          skipBtn.addEventListener('click', () => {
            st.guidedOralUi[uiKey] = { revealLevel: 0, skipped: true };
            st.guidedSummaryReplayOpen[gs.sessionId] = true;
            recordOralAttempt(task.id, 'skipped', setObj.id, gs.sessionId);
            renderGuidedStage();
          });
          oralHead.append(oralTitleWrap, skipBtn);

          const promptEl = document.createElement('p');
          promptEl.className = 'guided-oral-prompt';
          promptEl.textContent = task.prompt;

          const hintEl = document.createElement('p');
          hintEl.className = 'guided-oral-hint';
          hintEl.textContent = task.hint || '先不看参考，试着自己开口说一句；其他自然表达也可以。';

          oralCardEl.append(oralHead, promptEl, hintEl);

          if (revealLevel === 0) {
            const revealRow = document.createElement('div');
            revealRow.className = 'guided-oral-actions';
            const revealBtn = document.createElement('button');
            revealBtn.id = 'btn-oral-reveal';
            revealBtn.type = 'button';
            revealBtn.className = 'home-outline-btn';
            revealBtn.textContent = '展开参考说法';
            revealBtn.addEventListener('click', () => {
              st.guidedOralUi[uiKey] = { revealLevel: 1, skipped: false };
              renderGuidedStage();
            });
            revealRow.appendChild(revealBtn);
            oralCardEl.appendChild(revealRow);
          } else {
            const refBox = document.createElement('div');
            refBox.className = 'guided-oral-refs';

            if (task.primaryRef) {
              const pRow = document.createElement('div');
              pRow.className = 'guided-oral-ref-item is-primary';
              const pMain = document.createElement('div');
              pMain.className = 'guided-oral-ref-main';
              const pJp = document.createElement('span');
              pJp.className = 'guided-oral-ref-jp';
              pJp.setAttribute('lang', 'ja');
              pJp.textContent = task.primaryRef.jp;
              const pKana = document.createElement('span');
              pKana.className = 'guided-oral-ref-kana';
              pKana.setAttribute('lang', 'ja');
              pKana.textContent = task.primaryRef.kana || '';
              pMain.append(pJp, pKana);
              const pNote = document.createElement('div');
              pNote.className = 'guided-oral-ref-note';
              pNote.textContent = task.primaryRef.note || '';
              pRow.append(pMain, pNote);
              refBox.appendChild(pRow);
            }

            if (task.secondaryRef) {
              if (revealLevel < 2) {
                const moreRow = document.createElement('div');
                moreRow.className = 'guided-oral-more-row';
                const moreBtn = document.createElement('button');
                moreBtn.id = 'btn-oral-reveal-more';
                moreBtn.type = 'button';
                moreBtn.className = 'home-link-btn guided-oral-more-btn';
                moreBtn.textContent = task.moreButtonLabel || '还有其他说法吗？';
                moreBtn.addEventListener('click', () => {
                  st.guidedOralUi[uiKey] = { revealLevel: 2, skipped: false };
                  renderGuidedStage();
                });
                moreRow.appendChild(moreBtn);
                refBox.appendChild(moreRow);
              } else {
                const sRow = document.createElement('div');
                sRow.className = 'guided-oral-ref-item is-secondary';
                const sMain = document.createElement('div');
                sMain.className = 'guided-oral-ref-main';
                const sJp = document.createElement('span');
                sJp.className = 'guided-oral-ref-jp';
                sJp.setAttribute('lang', 'ja');
                sJp.textContent = task.secondaryRef.jp;
                const sKana = document.createElement('span');
                sKana.className = 'guided-oral-ref-kana';
                sKana.setAttribute('lang', 'ja');
                sKana.textContent = task.secondaryRef.kana || '';
                sMain.append(sJp, sKana);
                const sNote = document.createElement('div');
                sNote.className = 'guided-oral-ref-note';
                sNote.textContent = task.secondaryRef.note || '';
                sRow.append(sMain, sNote);
                if (task.secondaryRef.politeLine) {
                  const pLine = document.createElement('div');
                  pLine.className = 'guided-oral-ref-subline';
                  pLine.setAttribute('lang', 'ja');
                  pLine.textContent = task.secondaryRef.politeLine;
                  sRow.appendChild(pLine);
                }
                if (task.secondaryRef.altLine) {
                  const aLine = document.createElement('div');
                  aLine.className = 'guided-oral-ref-subline';
                  aLine.setAttribute('lang', 'ja');
                  aLine.textContent = task.secondaryRef.altLine;
                  sRow.appendChild(aLine);
                }
                refBox.appendChild(sRow);
              }
            }

            oralCardEl.appendChild(refBox);
          }

          // 自评三选项（独立说出来了 / 看过提示才会 / 暂时说不出），展开参考后呈现，或者已自评时常显
          if (revealLevel > 0 || roundRated) {
            const rateRow = document.createElement('div');
            rateRow.className = 'guided-oral-rate-row';
            const currentStatus = roundRated ? roundRated.status : '';
            [
              { key: 'spoken', label: '独立说出来了' },
              { key: 'with_ref', label: '看过提示才会' },
              { key: 'not_yet', label: '暂时说不出' },
            ].forEach((opt) => {
              const rBtn = document.createElement('button');
              rBtn.type = 'button';
              rBtn.className = 'guided-oral-rate-btn' + (currentStatus === opt.key ? ' is-selected' : '');
              rBtn.dataset.oralStatus = opt.key;
              rBtn.textContent = opt.label;
              rBtn.addEventListener('click', () => {
                st.guidedOralUi[uiKey] = { revealLevel: Math.max(1, revealLevel), skipped: false };
                recordOralAttempt(task.id, opt.key, setObj.id, gs.sessionId);
                renderGuidedStage();
              });
              rateRow.appendChild(rBtn);
            });
            oralCardEl.appendChild(rateRow);

            const footRow = document.createElement('div');
            footRow.className = 'guided-oral-foot';
            const statusHint = document.createElement('span');
            statusHint.className = 'guided-oral-status';
            if (currentStatus === 'spoken') {
              statusHint.textContent = '已记下：独立说出来了（单独记录，不影响听力统计与复习排期）';
            } else if (currentStatus === 'with_ref') {
              statusHint.textContent = '已记下：看过提示才会（单独记录，不影响听力统计与复习排期）';
            } else if (currentStatus === 'not_yet') {
              statusHint.textContent = '已记下：暂时说不出，明天换个情景再开口试试';
            } else {
              statusHint.textContent = '其他自然、意思对的说法同样算说出来了。';
            }
            const hideBtn = document.createElement('button');
            hideBtn.id = 'btn-oral-hide';
            hideBtn.type = 'button';
            hideBtn.className = 'home-link-btn';
            hideBtn.textContent = '收起参考';
            hideBtn.addEventListener('click', () => {
              st.guidedOralUi[uiKey] = { revealLevel: 0, skipped: false };
              renderGuidedStage();
            });
            footRow.append(statusHint, hideBtn);
            oralCardEl.appendChild(footRow);
          }
        }
      }

      // 进入口头题时临时收起本组 3 句原文回顾，保留「回看刚才的句子」入口防照原文拼答案
      const replayExpanded = oralIsActive ? !!st.guidedSummaryReplayOpen[gs.sessionId] : true;
      const replaySection = document.createElement('div');
      replaySection.className = 'guided-replay-section';
      if (oralIsActive) {
        const toggleRow = document.createElement('div');
        toggleRow.className = 'guided-replay-toggle-row';
        const toggleHint = document.createElement('span');
        toggleHint.className = 'guided-replay-toggle-hint';
        toggleHint.textContent = replayExpanded
          ? `本组 ${total} 句原句与理解变化`
          : `为方便独立开口，已临时收起刚才的 ${total} 句原文`;
        const toggleBtn = document.createElement('button');
        toggleBtn.id = 'btn-summary-toggle-replay';
        toggleBtn.type = 'button';
        toggleBtn.className = 'home-link-btn';
        toggleBtn.textContent = replayExpanded ? '收起句子' : '回看刚才的句子';
        toggleBtn.addEventListener('click', () => {
          st.guidedSummaryReplayOpen[gs.sessionId] = !replayExpanded;
          renderGuidedStage();
        });
        toggleRow.append(toggleHint, toggleBtn);
        replaySection.appendChild(toggleRow);
        replayList.hidden = !replayExpanded;
        replaySection.appendChild(replayList);
      } else {
        replaySection.append(replayTitle, replayList);
      }

      const note = document.createElement('p');
      note.className = 'guided-sub-copy';
      note.textContent = '即时听懂只反映刚学完时的听辨变化，隔天能否独立想起仍交给盲听复习检验。';

      const primaryRow = document.createElement('div');
      primaryRow.className = 'guided-actions-primary';
      const nextSet = StudyCore.getNextGuidedSet(sets, setObj.id) || setObj;
      const nextSetBtn = document.createElement('button');
      nextSetBtn.id = 'btn-guided-next-set';
      nextSetBtn.type = 'button';
      nextSetBtn.className = 'home-primary-btn';
      nextSetBtn.textContent = nextSet.id !== setObj.id
        ? `继续试 ${nextSet.shortTitle}`
        : `再练一遍 ${setObj.shortTitle}`;
      nextSetBtn.addEventListener('click', () => startGuidedPractice(nextSet.id, 0, { reset: true, markOnboarded: true }));
      primaryRow.appendChild(nextSetBtn);

      if (qDue.dueCount > 0) {
        const revBtn = document.createElement('button');
        revBtn.type = 'button';
        revBtn.className = 'home-outline-btn';
        revBtn.textContent = `去盲听复习（到期 ${qDue.dueCount} 张）`;
        revBtn.addEventListener('click', () => setMainView('review'));
        primaryRow.appendChild(revBtn);
      } else if (qDue.newAvailableCount > 0) {
        const revNewBtn = document.createElement('button');
        revNewBtn.type = 'button';
        revNewBtn.className = 'home-outline-btn';
        revNewBtn.textContent = `试练新卡（${qDue.newAvailableCount} 张）`;
        revNewBtn.addEventListener('click', () => setMainView('review'));
        primaryRow.appendChild(revNewBtn);
      }

      const secRow = document.createElement('div');
      secRow.className = 'guided-actions-secondary';
      const freeBtn = document.createElement('button');
      freeBtn.type = 'button';
      freeBtn.className = 'home-link-btn';
      freeBtn.textContent = '切换到自己精听';
      freeBtn.addEventListener('click', () => setStudyMode('free'));
      const homeBtn = document.createElement('button');
      homeBtn.type = 'button';
      homeBtn.className = 'home-link-btn';
      homeBtn.textContent = '回首页';
      homeBtn.addEventListener('click', exitGuidedToHome);
      secRow.append(freeBtn, homeBtn);

      if (oralCardEl) {
        el.guidedCard.append(head, ruleLead, oralCardEl, replaySection, auxWrap, note, primaryRow, secRow);
      } else {
        el.guidedCard.append(head, ruleLead, replaySection, auxWrap, note, primaryRow, secRow);
      }
      return;
    }

    if (!ex) return;

    function renderGuidedAudioErrorBox() {
      if (!st.guidedAudioError || st.guidedAudioError.materialId !== ex.materialId) return null;
      const errBox = document.createElement('div');
      errBox.className = 'guided-audio-error';
      errBox.setAttribute('role', 'alert');
      const errText = document.createElement('p');
      errText.className = 'guided-audio-error-text';
      errText.textContent = st.guidedAudioError.message;
      const errActions = document.createElement('div');
      errActions.className = 'guided-audio-error-actions';
      const retryBtn = document.createElement('button');
      retryBtn.id = 'btn-guided-audio-retry';
      retryBtn.type = 'button';
      retryBtn.className = 'home-outline-btn';
      retryBtn.textContent = '重试加载原声';
      retryBtn.addEventListener('click', () => playGuidedAudio(ex, 1.0));
      const nextBtn = document.createElement('button');
      nextBtn.id = 'btn-guided-audio-next';
      nextBtn.type = 'button';
      nextBtn.className = 'home-link-btn';
      nextBtn.textContent = gs.index < total - 1 ? '换下一句' : '查看本组小结';
      nextBtn.addEventListener('click', () => {
        gs.results[ex.materialId] = StudyCore.applyGuidedOutcomeTransition(gs.results[ex.materialId], { type: 'skip' });
        moveGuidedToIndex(gs.index + 1);
      });
      errActions.append(retryBtn, nextBtn);
      errBox.append(errText, errActions);
      return errBox;
    }

    const topRow = document.createElement('div');
    topRow.className = 'guided-step-row';
    const kicker = document.createElement('span');
    kicker.className = 'home-origin-label guided-progress-label';
    kicker.textContent = `第 ${gs.index + 1} / ${total} 句`;
    topRow.append(kicker, renderGuidedStepTrack(gs.step));

    // ===== 步骤 1：盲听 + 初次自评 =====
    if (gs.step === 'listen') {
      const listenStage = document.createElement('div');
      listenStage.className = 'guided-listen-stage';

      const lead = document.createElement('p');
      lead.className = 'guided-lead-copy';
      lead.textContent = '先不看字听一遍原声，凭耳朵判断听懂了多少。';

      const audioRow = document.createElement('div');
      audioRow.className = 'guided-listen-controls';

      const playBtn = document.createElement('button');
      playBtn.id = 'btn-guided-play';
      playBtn.type = 'button';
      playBtn.className = 'home-primary-btn';
      const playIcon = document.createElement('span');
      playIcon.className = 'home-primary-icon';
      playIcon.innerHTML = st.guidedPlaying ? ICON_PAUSE_SVG : ICON_PLAY_SVG;
      const playLbl = document.createElement('span');
      playLbl.textContent = st.guidedPlaying ? '暂停播放' : '播放原声';
      playBtn.append(playIcon, playLbl);
      playBtn.addEventListener('click', () => playGuidedAudio(ex));

      const slowBtn = document.createElement('button');
      slowBtn.id = 'btn-guided-slow';
      slowBtn.type = 'button';
      slowBtn.className = 'home-outline-btn';
      slowBtn.textContent = '0.75× 慢播';
      slowBtn.addEventListener('click', () => playGuidedAudio(ex, 0.75));
      audioRow.append(playBtn, slowBtn);
      listenStage.append(lead, audioRow);

      if (st.guidedPlaying) {
        const wave = document.createElement('div');
        wave.className = 'guided-wave-status';
        wave.innerHTML = '<span class="guided-play-dot" aria-hidden="true"></span><span class="guided-wave-bars" aria-hidden="true"><i></i><i></i><i></i></span><span>正在播放原声</span>';
        listenStage.appendChild(wave);
      }

      const listenErr = renderGuidedAudioErrorBox();
      if (listenErr) listenStage.appendChild(listenErr);

      if (setObj.groupTheme) {
        const grpNote = document.createElement('p');
        grpNote.className = 'guided-group-banner';
        grpNote.textContent = setObj.groupTheme;
        el.guidedCard.append(topRow, grpNote, listenStage);
      } else {
        el.guidedCard.append(topRow, listenStage);
      }

      const qBlock = document.createElement('div');
      qBlock.className = 'guided-question-block';
      const hasListened = StudyCore.canCommitGuidedFirstRating(gs);
      const qTitle = document.createElement('p');
      qTitle.className = 'guided-question-title';
      qTitle.textContent = hasListened
        ? '刚才这句听懂了吗？'
        : '听完原声后即可选择';

      const rateGrid = document.createElement('div');
      rateGrid.className = 'guided-rating-grid';
      [
        { key: 'understood', label: '听懂了', sub: '意思清楚' },
        { key: 'partial', label: '懂一点', sub: '听出几个词' },
        { key: 'missed', label: '没听懂', sub: '基本没听清' },
      ].forEach((opt) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'guided-rate-btn';
        b.dataset.guidedFirstRate = opt.key;
        b.disabled = !hasListened;
        b.appendChild(document.createTextNode(opt.label));
        const sp = document.createElement('span');
        sp.textContent = hasListened ? opt.sub : '先听原声';
        b.appendChild(sp);
        b.addEventListener('click', () => {
          if (!StudyCore.canCommitGuidedFirstRating(gs)) {
            toast('请先播放一遍原声后再自评');
            return;
          }
          stopLocalPlayer();
          st.guidedPlaying = false;
          gs.firstRating = opt.key;
          gs.relistenRating = null;
          gs.step = 'check';
          gs.inProgress = true;
          gs.results[ex.materialId] = StudyCore.applyGuidedOutcomeTransition(gs.results[ex.materialId], {
            type: 'first_rate',
            rating: opt.key,
          });
          st.v02Prefs.onboarded = true;
          recordDailyPracticed(ex.materialId);
          recordStudySession(ex);
          persistGuidedSession();
          renderGuidedStage();
        });
        rateGrid.appendChild(b);
      });
      qBlock.append(qTitle, rateGrid);

      const secRow = document.createElement('div');
      secRow.className = 'guided-actions-secondary';
      const skipBtn = document.createElement('button');
      skipBtn.type = 'button';
      skipBtn.className = 'home-link-btn';
      skipBtn.textContent = gs.index < total - 1 ? '先跳过这句' : '查看本组小结';
      skipBtn.addEventListener('click', () => {
        // 直接跳过不产生任何听懂/辅助/已练记录
        gs.results[ex.materialId] = StudyCore.applyGuidedOutcomeTransition(gs.results[ex.materialId], { type: 'skip' });
        moveGuidedToIndex(gs.index + 1);
      });
      const finishBtn = document.createElement('button');
      finishBtn.type = 'button';
      finishBtn.className = 'home-link-btn';
      finishBtn.textContent = '今天到这里';
      finishBtn.addEventListener('click', () => {
        if (Object.keys(gs.results || {}).length > 0 || ensureTodayDailyProgress().practicedIds.length > 0) {
          gs.step = 'summary';
          gs.inProgress = false;
          st.v02Prefs.onboarded = true;
          persistGuidedSession();
          renderGuidedStage();
        } else {
          exitGuidedToHome();
        }
      });
      secRow.append(skipBtn, finishBtn);

      el.guidedCard.append(qBlock, secRow);
      return;
    }

    // ===== 步骤 2：核对原文、译文与 1 个核心学习点 =====
    if (gs.step === 'check') {
      const lead = document.createElement('p');
      lead.className = 'guided-sub-copy';
      lead.textContent = gs.firstRating === 'understood'
        ? '对照一下原文和译文，看看是不是和刚才听懂的意思一样。'
        : '先看懂句意和下面这 1 个表达，等会儿遮住提示再听一次。';

      const readWrap = document.createElement('div');
      readWrap.className = 'study-reading-body';
      const jaEl = document.createElement('div');
      jaEl.className = 'home-ja-sentence';
      jaEl.setAttribute('lang', 'ja');
      renderRubySentence(jaEl, ex, ex.jp, true);
      const zhEl = document.createElement('p');
      zhEl.className = 'home-zh-text';
      zhEl.textContent = ex.zh || '';
      readWrap.append(jaEl, zhEl);

      const audioRow = document.createElement('div');
      audioRow.className = 'guided-audio-row';
      const replayBtn = document.createElement('button');
      replayBtn.type = 'button';
      replayBtn.className = 'home-outline-btn';
      replayBtn.textContent = st.guidedPlaying ? '暂停播放' : '对照再听一遍';
      replayBtn.addEventListener('click', () => playGuidedAudio(ex));
      const slowBtn = document.createElement('button');
      slowBtn.type = 'button';
      slowBtn.className = 'home-assist-btn';
      slowBtn.textContent = '0.75× 慢播';
      slowBtn.addEventListener('click', () => playGuidedAudio(ex, 0.75));
      audioRow.append(replayBtn, slowBtn);

      el.guidedCard.append(topRow, lead, readWrap, audioRow);
      const checkErr = renderGuidedAudioErrorBox();
      if (checkErr) el.guidedCard.appendChild(checkErr);

      // 默认只解释 1 个目标学习点
      if (focusChunk) {
        const focusBox = document.createElement('div');
        focusBox.className = 'guided-focus-box';

        const focusHead = document.createElement('div');
        focusHead.className = 'guided-focus-head';
        const left = document.createElement('div');
        const term = document.createElement('div');
        term.className = 'guided-focus-term';
        term.setAttribute('lang', 'ja');
        term.textContent = focusChunk.text;
        const meta = document.createElement('div');
        meta.className = 'guided-focus-meta';
        meta.textContent = `${focusChunk.reading || ''}${focusChunk.role ? ` / ${focusChunk.role}` : ''}`;
        left.append(term, meta);

        const spkBtn = document.createElement('button');
        spkBtn.type = 'button';
        spkBtn.className = 'home-assist-btn';
        spkBtn.textContent = '听词音';
        spkBtn.addEventListener('click', () => speakJp(focusChunk.reading || focusChunk.text, 0.88));
        focusHead.append(left, spkBtn);

        const meaning = document.createElement('div');
        meaning.className = 'guided-focus-meaning';
        meaning.textContent = focusChunk.meaning || '';
        focusBox.append(focusHead, meaning);

        const inlineGlossList = setObj.inlineGlosses && Array.isArray(setObj.inlineGlosses[ex.materialId])
          ? setObj.inlineGlosses[ex.materialId]
          : [];
        if (inlineGlossList.length > 0) {
          const glossEl = document.createElement('div');
          glossEl.className = 'guided-inline-gloss';
          glossEl.textContent = `关键词义：${inlineGlossList.join(' / ')}`;
          focusBox.appendChild(glossEl);
        }

        const bridgeTxt = !isLegacyOrder && setObj.stepBridges ? setObj.stepBridges[ex.materialId] : '';
        if (bridgeTxt) {
          const bridgeEl = document.createElement('p');
          bridgeEl.className = 'guided-bridge-note';
          const lbl = document.createElement('strong');
          lbl.textContent = '同组联系：';
          bridgeEl.append(lbl, document.createTextNode(bridgeTxt));
          focusBox.appendChild(bridgeEl);
        }

        // 结构与易混点沿用折叠区，默认不打断整句与必要词义阅读
        if (focusChunk.contrast) {
          const detContrast = document.createElement('details');
          detContrast.className = 'guided-extra-details';
          const sumContrast = document.createElement('summary');
          sumContrast.textContent = '查看结构与易混对照';
          const pContrast = document.createElement('p');
          pContrast.textContent = focusChunk.contrast;
          detContrast.append(sumContrast, pContrast);
          focusBox.appendChild(detContrast);
        }

        const otherChunks = (ex.chunks || []).filter((c) => c.id !== focusChunk.id);
        if (otherChunks.length > 0) {
          const detOther = document.createElement('details');
          detOther.className = 'guided-extra-details';
          const sumOther = document.createElement('summary');
          sumOther.textContent = `查看本句其他词块（${otherChunks.length} 个）`;
          detOther.appendChild(sumOther);
          otherChunks.forEach((oc) => {
            const p = document.createElement('p');
            p.textContent = `${oc.text}（${oc.reading || ''}）：${oc.meaning || ''}`;
            detOther.appendChild(p);
          });
          focusBox.appendChild(detOther);
        }

        el.guidedCard.appendChild(focusBox);
      }

      const primaryRow = document.createElement('div');
      primaryRow.className = 'guided-actions-primary';
      const secRow = document.createElement('div');
      secRow.className = 'guided-actions-secondary';

      if (gs.firstRating === 'understood') {
        const okNextBtn = document.createElement('button');
        okNextBtn.type = 'button';
        okNextBtn.className = 'home-primary-btn';
        okNextBtn.textContent = '意思对上了，继续';
        okNextBtn.addEventListener('click', () => {
          gs.step = 'decide';
          persistGuidedSession();
          renderGuidedStage();
        });

        const verifyBtn = document.createElement('button');
        verifyBtn.type = 'button';
        verifyBtn.className = 'home-outline-btn';
        verifyBtn.textContent = '遮住提示再听一次';
        verifyBtn.addEventListener('click', () => {
          stopLocalPlayer();
          st.guidedPlaying = false;
          st.guidedPeekOpen = false;
          gs.relistenPlayedClean = false;
          gs.step = 'relisten';
          persistGuidedSession();
          renderGuidedStage();
        });
        primaryRow.append(okNextBtn, verifyBtn);

        // 允许核对后改口（清空此前可能残留的再听/辅助字段）
        const reviseBtn = document.createElement('button');
        reviseBtn.type = 'button';
        reviseBtn.className = 'home-link-btn';
        reviseBtn.textContent = '其实刚才听偏了（改为没听懂）';
        reviseBtn.addEventListener('click', () => {
          gs.firstRating = 'missed';
          gs.relistenRating = null;
          gs.results[ex.materialId] = StudyCore.applyGuidedOutcomeTransition(gs.results[ex.materialId], {
            type: 'revise_first',
            rating: 'missed',
          });
          persistGuidedSession();
          renderGuidedStage();
        });
        secRow.appendChild(reviseBtn);
      } else {
        const relistenBtn = document.createElement('button');
        relistenBtn.id = 'btn-guided-go-relisten';
        relistenBtn.type = 'button';
        relistenBtn.className = 'home-primary-btn';
        relistenBtn.textContent = '遮住提示，再听一遍';
        relistenBtn.addEventListener('click', () => {
          stopLocalPlayer();
          st.guidedPlaying = false;
          st.guidedPeekOpen = false;
          gs.relistenPlayedClean = false;
          gs.step = 'relisten';
          persistGuidedSession();
          renderGuidedStage();
        });
        primaryRow.appendChild(relistenBtn);

        const reviseOkBtn = document.createElement('button');
        reviseOkBtn.type = 'button';
        reviseOkBtn.className = 'home-link-btn';
        reviseOkBtn.textContent = '核对后发现本来就懂';
        reviseOkBtn.addEventListener('click', () => {
          gs.firstRating = 'understood';
          gs.relistenRating = null;
          gs.step = 'decide';
          gs.results[ex.materialId] = StudyCore.applyGuidedOutcomeTransition(gs.results[ex.materialId], {
            type: 'revise_first',
            rating: 'understood',
          });
          persistGuidedSession();
          renderGuidedStage();
        });
        secRow.appendChild(reviseOkBtn);
      }

      const shadowBtn = document.createElement('button');
      shadowBtn.type = 'button';
      shadowBtn.className = 'home-outline-btn';
      shadowBtn.textContent = '去跟读这句';
      shadowBtn.addEventListener('click', () => openLabFromOrigin(ex, {
        view: 'listen',
        studyMode: 'guided',
        setId: gs.setId,
        index: gs.index,
        step: gs.step,
        materialId: ex.materialId,
        label: '回到刚才那一句',
      }));
      primaryRow.appendChild(shadowBtn);

      const dropBtn = document.createElement('button');
      dropBtn.type = 'button';
      dropBtn.className = 'home-link-btn';
      dropBtn.textContent = gs.index < total - 1 ? '先放下，换下一句' : '先放下，看本组小结';
      dropBtn.addEventListener('click', () => {
        gs.results[ex.materialId] = StudyCore.applyGuidedOutcomeTransition(gs.results[ex.materialId], { type: 'drop' });
        moveGuidedToIndex(gs.index + 1);
      });
      secRow.appendChild(dropBtn);

      el.guidedCard.append(primaryRow, secRow);
      return;
    }

    // ===== 步骤 3：遮住全部提示，再听一次验证耳朵是否抓住了 =====
    if (gs.step === 'relisten') {
      const listenStage = document.createElement('div');
      listenStage.className = 'guided-listen-stage';

      const lead = document.createElement('p');
      lead.className = 'guided-lead-copy';
      lead.textContent = '现在已遮住原文、译文和词解，再听一遍原声。';

      const audioRow = document.createElement('div');
      audioRow.className = 'guided-listen-controls';

      const playBtn = document.createElement('button');
      playBtn.id = 'btn-guided-play';
      playBtn.type = 'button';
      playBtn.className = 'home-primary-btn';
      const playIcon = document.createElement('span');
      playIcon.className = 'home-primary-icon';
      playIcon.innerHTML = st.guidedPlaying ? ICON_PAUSE_SVG : ICON_PLAY_SVG;
      const playLbl = document.createElement('span');
      playLbl.textContent = st.guidedPlaying ? '暂停播放' : '再听一遍原声';
      playBtn.append(playIcon, playLbl);
      playBtn.addEventListener('click', () => playGuidedAudio(ex));

      const slowBtn = document.createElement('button');
      slowBtn.type = 'button';
      slowBtn.className = 'home-outline-btn';
      slowBtn.textContent = '0.75× 慢播';
      slowBtn.addEventListener('click', () => playGuidedAudio(ex, 0.75));
      audioRow.append(playBtn, slowBtn);
      listenStage.append(lead, audioRow);

      if (st.guidedPlaying) {
        const wave = document.createElement('div');
        wave.className = 'guided-wave-status';
        wave.innerHTML = '<span class="guided-play-dot" aria-hidden="true"></span><span class="guided-wave-bars" aria-hidden="true"><i></i><i></i><i></i></span><span>正在播放原声</span>';
        listenStage.appendChild(wave);
      }

      const relistenErr = renderGuidedAudioErrorBox();
      if (relistenErr) listenStage.appendChild(relistenErr);

      const peekRow = document.createElement('div');
      peekRow.className = 'guided-peek-row';
      const peekBtn = document.createElement('button');
      peekBtn.id = 'btn-guided-peek';
      peekBtn.type = 'button';
      peekBtn.className = 'home-link-btn';
      peekBtn.textContent = st.guidedPeekOpen ? '重新遮住原文' : '实在没听清？偷看一眼';
      peekBtn.addEventListener('click', () => {
        st.guidedPeekOpen = !st.guidedPeekOpen;
        if (st.guidedPeekOpen) {
          // 每次展开提示均递增 peekSeq 并立即失效此前（含在途异步）的独立播放资格
          guidedPeekSeq += 1;
          gs.usedHint = true;
          gs.relistenPlayedClean = false;
          persistGuidedSession();
        }
        renderGuidedStage();
      });
      peekRow.appendChild(peekBtn);

      el.guidedCard.append(topRow, listenStage, peekRow);

      if (st.guidedPeekOpen) {
        const peekBox = document.createElement('div');
        peekBox.className = 'guided-peek-box';
        const jp = document.createElement('div');
        jp.className = 'guided-replay-jp';
        jp.setAttribute('lang', 'ja');
        jp.textContent = ex.jp;
        const zh = document.createElement('div');
        zh.className = 'guided-replay-meta';
        zh.textContent = ex.zh;
        peekBox.append(jp, zh);
        el.guidedCard.appendChild(peekBox);
      }

      const canClaimBlindGotIt = StudyCore.canCommitGuidedBlindRelisten(gs, st.guidedPeekOpen);
      const showAssistedOption = !!(st.guidedPeekOpen || gs.usedHint);

      const qBlock = document.createElement('div');
      qBlock.className = 'guided-question-block';
      const qTitle = document.createElement('p');
      qTitle.className = 'guided-question-title';
      if (st.guidedPeekOpen) {
        qTitle.textContent = '原文当前可见：请先「重新遮住原文」并独立再听一遍才能记为撤提示听懂，也可直接选「借助提示懂了」';
      } else if (!gs.relistenPlayedClean) {
        qTitle.textContent = gs.usedHint
          ? '原文已重新遮住，请独立再播一遍原声，确认耳朵抓住了再选「现在听懂了」'
          : '请先点上方「再听一遍原声」遮字独立听一遍，播放后解锁「现在听懂了」';
      } else {
        qTitle.textContent = '刚才没听清的地方，现在撤掉提示能听出来了吗？';
      }

      const rateGrid = document.createElement('div');
      rateGrid.className = showAssistedOption ? 'guided-rating-grid' : 'guided-rating-grid cols-2';

      const gotBtn = document.createElement('button');
      gotBtn.type = 'button';
      gotBtn.className = 'guided-rate-btn' + (canClaimBlindGotIt ? ' is-primary-choice' : '');
      gotBtn.dataset.guidedRelistenRate = 'got_it';
      gotBtn.disabled = !canClaimBlindGotIt;
      gotBtn.appendChild(document.createTextNode('现在听懂了'));
      const gotSub = document.createElement('span');
      gotSub.textContent = canClaimBlindGotIt
        ? '撤掉提示已能听清'
        : (st.guidedPeekOpen ? '需先遮住并再听一遍' : '先独立播放原声');
      gotBtn.appendChild(gotSub);
      gotBtn.addEventListener('click', () => {
        if (!StudyCore.canCommitGuidedBlindRelisten(gs, st.guidedPeekOpen)) {
          toast('请先遮住原文并独立播放一遍原声，再确认撤提示听懂');
          return;
        }
        stopLocalPlayer();
        st.guidedPlaying = false;
        st.guidedPeekOpen = false;
        gs.relistenRating = 'got_it';
        gs.step = 'decide';
        const nextRec = StudyCore.applyGuidedOutcomeTransition(gs.results[ex.materialId], {
          type: 'relisten_got_it',
          firstRating: gs.firstRating,
        });
        gs.results[ex.materialId] = nextRec;
        if (nextRec.breakthrough) recordDailyBreakthrough(ex.materialId);
        persistGuidedSession();
        renderGuidedStage();
      });

      rateGrid.appendChild(gotBtn);

      if (showAssistedOption) {
        const assistBtn = document.createElement('button');
        assistBtn.type = 'button';
        assistBtn.className = 'guided-rate-btn';
        assistBtn.dataset.guidedRelistenRate = 'with_hint';
        assistBtn.appendChild(document.createTextNode('借助提示懂了'));
        const assistSub = document.createElement('span');
        assistSub.textContent = '对照原文看懂（单独记录）';
        assistBtn.appendChild(assistSub);
        assistBtn.addEventListener('click', () => {
          stopLocalPlayer();
          st.guidedPlaying = false;
          st.guidedPeekOpen = false;
          gs.relistenRating = 'with_hint';
          gs.step = 'decide';
          recordDailyAssisted(ex.materialId);
          gs.results[ex.materialId] = StudyCore.applyGuidedOutcomeTransition(gs.results[ex.materialId], {
            type: 'relisten_with_hint',
            firstRating: gs.firstRating,
          });
          persistGuidedSession();
          renderGuidedStage();
        });
        rateGrid.appendChild(assistBtn);
      }

      const fuzzyBtn = document.createElement('button');
      fuzzyBtn.type = 'button';
      fuzzyBtn.className = 'guided-rate-btn';
      fuzzyBtn.dataset.guidedRelistenRate = 'still_fuzzy';
      fuzzyBtn.appendChild(document.createTextNode('还是有点模糊'));
      const fuzzySub = document.createElement('span');
      fuzzySub.textContent = '没关系，可收复习或先放下';
      fuzzyBtn.appendChild(fuzzySub);
      fuzzyBtn.addEventListener('click', () => {
        stopLocalPlayer();
        st.guidedPlaying = false;
        st.guidedPeekOpen = false;
        gs.relistenRating = 'still_fuzzy';
        gs.step = 'decide';
        gs.results[ex.materialId] = StudyCore.applyGuidedOutcomeTransition(gs.results[ex.materialId], {
          type: 'relisten_fuzzy',
          firstRating: gs.firstRating,
        });
        persistGuidedSession();
        renderGuidedStage();
      });

      rateGrid.appendChild(fuzzyBtn);
      qBlock.append(qTitle, rateGrid);

      const secRow = document.createElement('div');
      secRow.className = 'guided-actions-secondary';
      const backCheck = document.createElement('button');
      backCheck.type = 'button';
      backCheck.className = 'home-link-btn';
      backCheck.textContent = '回去再看一眼词解';
      backCheck.addEventListener('click', () => {
        st.guidedPeekOpen = false;
        gs.step = 'check';
        persistGuidedSession();
        renderGuidedStage();
      });
      const dropBtn = document.createElement('button');
      dropBtn.type = 'button';
      dropBtn.className = 'home-link-btn';
      dropBtn.textContent = gs.index < total - 1 ? '先放下，换下一句' : '查看本组小结';
      dropBtn.addEventListener('click', () => {
        gs.results[ex.materialId] = StudyCore.applyGuidedOutcomeTransition(gs.results[ex.materialId], { type: 'drop' });
        moveGuidedToIndex(gs.index + 1);
      });
      secRow.append(backCheck, dropBtn);

      el.guidedCard.append(qBlock, secRow);
      return;
    }

    // ===== 步骤 4：诚实反馈 + 可选加入盲听复习 + 明确下一步（与 StudyCore 统一判定） =====
    const curRec = gs.results[ex.materialId] || {
      firstRating: gs.firstRating,
      relistenRating: gs.relistenRating,
    };
    const activeCardForDecide = gs.cardAddedId
      ? (st.studyState.cards || []).find((c) => !c.archived && c.cardId === gs.cardAddedId)
      : null;
    const outcome = StudyCore.resolveGuidedSentenceOutcome(curRec, !!activeCardForDecide);

    const headline = document.createElement('p');
    headline.className = 'guided-lead-copy';
    headline.textContent = outcome.feedbackHeadline || '暂时还有点模糊也没关系';
    const subline = document.createElement('p');
    subline.className = 'guided-sub-copy';
    subline.textContent = outcome.feedbackSubline || '可以把卡住的这个词块收进盲听复习隔天再听，也可以直接先放下换下一句。';

    const recap = document.createElement('div');
    recap.className = 'guided-replay-row';
    const recapCopy = document.createElement('div');
    recapCopy.className = 'guided-replay-copy';
    const recapJp = document.createElement('div');
    recapJp.className = 'guided-replay-jp';
    recapJp.setAttribute('lang', 'ja');
    recapJp.textContent = ex.jp;
    const recapZh = document.createElement('div');
    recapZh.className = 'guided-replay-meta';
    recapZh.textContent = ex.zh;
    recapCopy.append(recapJp, recapZh);
    const recapPlay = document.createElement('button');
    recapPlay.type = 'button';
    recapPlay.className = 'home-assist-btn';
    recapPlay.textContent = '再听一遍';
    recapPlay.addEventListener('click', () => playGuidedAudio(ex, 1.0));
    recap.append(recapCopy, recapPlay);

    el.guidedCard.append(topRow, headline, subline, recap);
    const decideErr = renderGuidedAudioErrorBox();
    if (decideErr) el.guidedCard.appendChild(decideErr);

    // 可选加入盲听复习（建卡与不建卡两条路都畅通）
    if (focusChunk) {
      const enrollBox = document.createElement('div');
      enrollBox.className = 'guided-enroll-box';

      const activeCard = activeCardForDecide;
      const existingDups = StudyCore.findDuplicateCards(st.studyState, focusChunk.text, 'audio_recall');

      if (activeCard) {
        const statusEl = document.createElement('div');
        statusEl.className = 'guided-enroll-status';
        statusEl.textContent = `「${gs.cardAddedTarget || focusChunk.text}」已加入复习，等待首次练习`;
        const row = document.createElement('div');
        row.className = 'guided-actions-secondary';
        const undoBtn = document.createElement('button');
        undoBtn.id = 'btn-guided-undo-card';
        undoBtn.type = 'button';
        undoBtn.className = 'home-link-btn';
        undoBtn.textContent = '撤销建卡';
        undoBtn.addEventListener('click', () => undoGuidedCardAdded(activeCard.cardId, ex.materialId));
        row.appendChild(undoBtn);
        enrollBox.append(statusEl, row);
      } else if (existingDups.length > 0) {
        const statusEl = document.createElement('div');
        statusEl.className = 'guided-sub-copy';
        statusEl.textContent = `「${focusChunk.text}」已经在你的盲听复习里了。`;
        const row = document.createElement('div');
        row.className = 'guided-actions-secondary';
        const customBtn = document.createElement('button');
        customBtn.type = 'button';
        customBtn.className = 'home-link-btn';
        customBtn.textContent = '想选本句其他表达建卡';
        customBtn.addEventListener('click', () => enrollFromCuratedExample(ex, null));
        row.appendChild(customBtn);
        enrollBox.append(statusEl, row);
      } else {
        const ask = document.createElement('div');
        ask.className = 'guided-sub-copy';
        ask.textContent = `要过几天再盲听检查一次「${focusChunk.text}」吗？（可选，不加也能直接继续）`;
        const row = document.createElement('div');
        row.className = 'guided-actions-primary';
        const addBtn = document.createElement('button');
        addBtn.id = 'btn-guided-add-card';
        addBtn.type = 'button';
        addBtn.className = 'home-outline-btn';
        addBtn.disabled = !!st.cardSubmitting;
        addBtn.textContent = st.cardSubmitting ? '正在加入复习...' : '加入盲听复习（1 张）';
        addBtn.addEventListener('click', () => enrollGuidedFocusChunk(ex, focusChunk));

        const otherBtn = document.createElement('button');
        otherBtn.type = 'button';
        otherBtn.className = 'home-link-btn';
        otherBtn.textContent = '改选其他词块';
        otherBtn.addEventListener('click', () => enrollFromCuratedExample(ex, focusChunk));
        row.append(addBtn, otherBtn);
        enrollBox.append(ask, row);
      }

      el.guidedCard.appendChild(enrollBox);
    }

    const primaryRow = document.createElement('div');
    primaryRow.className = 'guided-actions-primary';

    const nextBtn = document.createElement('button');
    nextBtn.id = 'btn-guided-next';
    nextBtn.type = 'button';
    nextBtn.className = 'home-primary-btn';
    nextBtn.textContent = gs.index < total - 1
      ? `学下一句（第 ${gs.index + 2} / ${total} 句）`
      : '查看本组 3 句小结';
    nextBtn.addEventListener('click', () => moveGuidedToIndex(gs.index + 1));

    const shadowBtn = document.createElement('button');
    shadowBtn.type = 'button';
    shadowBtn.className = 'home-outline-btn';
    shadowBtn.textContent = '去跟读这句';
    shadowBtn.addEventListener('click', () => openLabFromOrigin(ex, {
      view: 'listen',
      studyMode: 'guided',
      setId: gs.setId,
      index: gs.index,
      step: 'decide',
      materialId: ex.materialId,
      label: '回到刚才那一句',
    }));
    primaryRow.append(nextBtn, shadowBtn);

    const secRow = document.createElement('div');
    secRow.className = 'guided-actions-secondary';
    if (outcome.canRetryBlind) {
      const retryBlindBtn = document.createElement('button');
      retryBlindBtn.type = 'button';
      retryBlindBtn.className = 'home-link-btn';
      retryBlindBtn.textContent = '重新遮住再听一次';
      retryBlindBtn.addEventListener('click', () => {
        stopLocalPlayer();
        st.guidedPlaying = false;
        st.guidedPeekOpen = false;
        gs.relistenPlayedClean = false;
        gs.step = 'relisten';
        persistGuidedSession();
        renderGuidedStage();
      });
      secRow.appendChild(retryBlindBtn);
    }
    const doneBtn = document.createElement('button');
    doneBtn.type = 'button';
    doneBtn.className = 'home-link-btn';
    doneBtn.textContent = '今天到这里';
    doneBtn.addEventListener('click', () => {
      gs.step = 'summary';
      gs.inProgress = false;
      st.v02Prefs.onboarded = true;
      persistGuidedSession();
      renderGuidedStage();
    });
    secRow.appendChild(doneBtn);

    el.guidedCard.append(primaryRow, secRow);
  }

  // ==================== 自由精听句集页控制器 ====================
  function getFilteredStudyExamples() {
    const all = JP.CURATED_V02_EXAMPLES || [];
    if (st.studyLevel === 'all') return all;
    return all.filter((e) => e.level === st.studyLevel);
  }

  function getActiveStudyExample() {
    const list = getFilteredStudyExamples();
    if (list.length === 0) return (JP.CURATED_V02_EXAMPLES || [])[0] || null;
    const hit = list.find((e) => e.materialId === st.studySelectedId);
    if (hit) return hit;
    st.studySelectedId = list[0].materialId;
    return list[0];
  }

  function recordStudySession(ex) {
    if (!ex) return;
    st.v02Prefs.lastSession = {
      sourceId: ex.materialId,
      title: ex.title,
      audioType: ex.audioType,
      exampleId: ex.materialId,
      sceneId: ex.sceneId,
      clipId: ex.clipId,
      previewText: ex.jp,
      updatedAt: new Date().toISOString(),
    };
    saveV02Prefs();
  }

  function renderStudyView() {
    if (!el.viewStudy) return;
    const isGuided = st.v02Prefs.studyMode === 'guided';
    if (el.studyModeSeg) {
      el.studyModeSeg.querySelectorAll('[data-study-mode]').forEach((btn) => {
        btn.classList.toggle('is-active', btn.getAttribute('data-study-mode') === (isGuided ? 'guided' : 'free'));
      });
    }
    if (el.btnGuidedExitHome) {
      el.btnGuidedExitHome.hidden = !isGuided;
    }
    if (el.studyGuidedStage) el.studyGuidedStage.hidden = !isGuided;
    if (el.studyFreeStage) el.studyFreeStage.hidden = isGuided;

    if (isGuided) {
      renderGuidedStage();
      return;
    }

    const list = getFilteredStudyExamples();
    const ex = getActiveStudyExample();
    const idx = ex ? list.findIndex((x) => x.materialId === ex.materialId) : -1;
    const isBeginner = st.v02Prefs.preset === 'beginner';

    if (el.studyLevelTabs) {
      el.studyLevelTabs.querySelectorAll('[data-level]').forEach((btn) => {
        btn.classList.toggle('is-active', btn.getAttribute('data-level') === st.studyLevel);
      });
    }

    if (!ex) return;

    el.studyPosLabel.textContent = `${idx + 1} / ${list.length}`;
    el.btnStudyPrev.disabled = list.length <= 1;
    el.btnStudyNext.disabled = list.length <= 1;

    el.studyOriginTag.textContent = ex.levelLabel || '精选例句';
    el.studyIntentTag.textContent = ex.intent || '';

    if (el.studySourceLink) el.studySourceLink.hidden = true;

    const maskOn = st.studyBlind && !st.studyBlindRevealed;
    if (!maskOn) {
      st.freeExposedHint = true;
    }
    el.btnStudyToggleBlind.textContent = st.studyBlind ? '取消盲听遮罩' : '盲听遮罩';
    el.studyJaSentence.hidden = maskOn;
    el.btnStudyRevealJa.hidden = !maskOn;
    if (!maskOn) {
      renderRubySentence(el.studyJaSentence, ex, ex.jp, isBeginner);
    }

    el.studyZhText.hidden = maskOn;
    el.studyZhText.textContent = ex.zh || '';
    if (el.studyChunksSection) el.studyChunksSection.hidden = maskOn;
    if (el.studyCatalogWrap) el.studyCatalogWrap.hidden = maskOn;

    el.studyPlayIcon.innerHTML = st.studyPlaying ? ICON_PAUSE_SVG : ICON_PLAY_SVG;
    el.studyPlayLabel.textContent = st.studyPlaying ? '暂停播放' : '播放这句';
    el.btnStudySlow.classList.toggle('is-active', st.studyRate < 1);
    el.btnStudySlow.textContent = st.studyRate < 1 ? '0.75× 慢播（开）' : '0.75× 慢播';
    el.btnStudyLoop.classList.toggle('is-active', st.studyLoop);
    el.btnStudyLoop.textContent = st.studyLoop ? '循环：开' : '循环：关';

    // 建卡后的下一步引导条（留在学习流里）
    if (el.studyPostCardBar) {
      if (st.postCardBanner) {
        el.studyPostCardBar.hidden = false;
        if (el.studyPostCardMsg) {
          el.studyPostCardMsg.textContent = `已加入盲听复习：「${st.postCardBanner.targetText}」（1 张）`;
        }
      } else {
        el.studyPostCardBar.hidden = true;
      }
    }

    // 重点词块拆解 + 点听单字读音（标注系统合成）+ 一键加进盲听复习
    el.studyChunksList.textContent = '';
    (ex.chunks || []).forEach((ck) => {
      const card = document.createElement('div');
      card.className = 'study-chunk-item';

      const copy = document.createElement('div');
      copy.className = 'study-chunk-copy';

      const head = document.createElement('div');
      head.className = 'study-chunk-head';
      const wordBtn = document.createElement('button');
      wordBtn.type = 'button';
      wordBtn.className = 'study-chunk-word-btn';
      wordBtn.setAttribute('lang', 'ja');
      wordBtn.title = '点听读音';
      wordBtn.textContent = ck.text;
      wordBtn.addEventListener('click', () => speakJp(ck.reading || ck.text, 0.88));
      const read = document.createElement('span');
      read.className = 'study-chunk-reading';
      const accTxt = ck.accent != null ? ` / ${ck.accent}型` : '';
      read.textContent = `${ck.reading || ''}${ck.role ? ` / ${ck.role}` : ''}${accTxt}`;
      head.append(wordBtn, read);

      const mean = document.createElement('div');
      mean.className = 'study-chunk-meaning';
      mean.textContent = ck.meaning || '';

      copy.append(head, mean);
      if (ck.contrast) {
        const cont = document.createElement('div');
        cont.className = 'study-chunk-contrast';
        cont.textContent = ck.contrast;
        copy.appendChild(cont);
      }

      const actions = document.createElement('div');
      actions.className = 'study-chunk-actions';

      const speakBtn = document.createElement('button');
      speakBtn.type = 'button';
      speakBtn.className = 'home-assist-btn';
      speakBtn.textContent = '听词音';
      speakBtn.title = '点听该词读音';
      speakBtn.addEventListener('click', () => speakJp(ck.reading || ck.text, 0.88));

      const addBtn = document.createElement('button');
      addBtn.type = 'button';
      addBtn.className = 'home-assist-btn';
      if (ex.audioType === 'synthetic_temp') {
        addBtn.disabled = true;
        addBtn.textContent = '合成示范暂不建卡';
      } else {
        addBtn.textContent = '+ 加入盲听复习';
        addBtn.addEventListener('click', () => enrollFromCuratedExample(ex, ck));
      }

      actions.append(speakBtn, addBtn);
      card.append(copy, actions);
      el.studyChunksList.appendChild(card);
    });

    el.studyTipText.textContent = ex.tip || '';

    // 句集目录速览
    el.studyCatalogList.textContent = '';
    list.forEach((item, i) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'study-catalog-row' + (item.materialId === ex.materialId ? ' is-active' : '');
      const jpSpan = document.createElement('span');
      jpSpan.className = 'study-catalog-jp';
      jpSpan.setAttribute('lang', 'ja');
      jpSpan.textContent = `${i + 1}. ${item.jp}`;
      const metaSpan = document.createElement('span');
      metaSpan.className = 'study-catalog-meta';
      metaSpan.textContent = item.levelLabel || '';
      btn.append(jpSpan, metaSpan);
      btn.addEventListener('click', () => {
        stopLocalPlayer();
        st.studyPlaying = false;
        st.studySelectedId = item.materialId;
        st.studyBlindRevealed = false;
        persistFreeStudyState();
        recordStudySession(item);
        renderStudyView();
      });
      el.studyCatalogList.appendChild(btn);
    });
  }

  async function playStudyExampleAudio(customRate) {
    const ex = getActiveStudyExample();
    if (!ex) return;
    if (customRate === undefined && st.studyPlaying && activeAudioPlayer && !activeAudioPlayer.paused) {
      stopLocalPlayer();
      st.studyPlaying = false;
      renderStudyView();
      return;
    }
    const rate = customRate != null ? customRate : st.studyRate;
    const resolved = await resolveExampleAudioBlob(ex);
    if (!resolved || !resolved.ok || !resolved.blob) {
      toast('真人原声加载失败，请重试或换一句');
      return;
    }
    stopLocalPlayer();
    const url = URL.createObjectURL(resolved.blob);
    const a = new Audio(url);
    a.playbackRate = rate;
    a.loop = !!st.studyLoop;
    if ('preservesPitch' in a) a.preservesPitch = true;
    if ('webkitPreservesPitch' in a) a.webkitPreservesPitch = true;
    if ('mozPreservesPitch' in a) a.mozPreservesPitch = true;
    activeAudioPlayer = a;
    activeAudioUrl = url;
    st.studyPlaying = true;
    recordStudySession(ex);
    renderStudyView();
    a.onended = () => {
      if (a.loop) return;
      st.studyPlaying = false;
      if (activeAudioUrl === url) {
        URL.revokeObjectURL(url);
        activeAudioUrl = null;
        activeAudioPlayer = null;
      }
      if (st.mainView === 'listen') renderStudyView();
    };
    a.play().catch(() => {
      st.studyPlaying = false;
      if (st.mainView === 'listen') renderStudyView();
      toast('音频播放被浏览器拦截，请再点击一次');
    });
  }

  async function bookmarkFromCuratedExample(ex) {
    if (!ex) return;
    const requireReal = ex.audioType !== 'synthetic_temp';
    const resolved = await resolveExampleAudioBlob(ex, { requireReal });
    if (!resolved || !resolved.ok || !resolved.blob) {
      toast('真人原声加载失败，暂无法保存本机收藏，请重试');
      return;
    }
    await bookmarkStageClip({
      note: `${ex.jp}\n${ex.zh}`,
      hint: ex.tip || '',
      sourceTitle: ex.title,
      audioType: resolved.isReal ? 'real_human' : 'synthetic_temp',
      audioKind: resolved.audioKind,
      sourceCredit: ex.sourceCredit || '',
      license: ex.license || '',
      startSec: 0,
      endSec: 0,
      durationSec: 0,
      wavBlob: resolved.blob,
      example: ex,
    });
  }

  async function enrollFromCuratedExample(ex, chunk) {
    if (!ex) return;
    if (ex.audioType === 'synthetic_temp') {
      toast('这句目前是合成语调示范，不支持建立原声盲听复习卡');
      return;
    }
    const resolved = await resolveExampleAudioBlob(ex, { requireReal: true });
    if (!resolved || !resolved.ok || !resolved.blob || !StudyCore.canAudioKindCreateRecallCard(resolved.audioKind)) {
      toast('真人原声加载失败，暂无法建立盲听复习卡（请重试或换一句）');
      return;
    }
    openCreateCardFromStage({
      note: `${ex.jp}\n${ex.zh}`,
      hint: ex.tip || '',
      sourceTitle: ex.title,
      audioType: 'real_human',
      audioKind: resolved.audioKind,
      sourceCredit: ex.sourceCredit || '',
      license: ex.license || '',
      startSec: 0,
      endSec: 0,
      durationSec: 0,
      wavBlob: resolved.blob,
      example: ex,
      prefillChunk: chunk || null,
    });
  }

  async function openExampleInStudy(ex, autoPlay) {
    st.v02Prefs.studyMode = 'free';
    st.v02Prefs.onboarded = true;
    if (!ex) {
      saveV02Prefs();
      setMainView('listen');
      return;
    }
    st.studyLevel = 'all';
    st.studySelectedId = ex.materialId;
    st.studyBlind = st.v02Prefs.preset === 'experienced';
    st.studyBlindRevealed = false;
    persistFreeStudyState();
    recordStudySession(ex);
    setMainView('listen');
    if (autoPlay) await playStudyExampleAudio(1.0);
  }

  async function openCuratedExampleInLab(ex, autoPlay) {
    if (!ex || !window.ShadowAppBridge || !window.ShadowAppBridge.loadCuratedExample) return;
    st.labLoadedSourceId = ex.materialId;
    recordStudySession(ex);
    const resolved = await resolveExampleAudioBlob(ex);
    setMainView('lab', { skipLabDefault: true });
    await window.ShadowAppBridge.loadCuratedExample(ex, {
      autoPlay: !!autoPlay,
      realBlob: resolved && resolved.isReal ? resolved.blob : null,
    });
  }

  function ensureLabHasDefaultSentence() {
    const recent = resolveRecentHomeTarget(st.v02Prefs.lastSession, JP.CURATED_V02_EXAMPLES || []);
    if (recent && recent.matchedEx) {
      if (st.labLoadedSourceId !== recent.matchedEx.materialId) {
        openCuratedExampleInLab(recent.matchedEx, false);
      }
      return;
    }
    if (recent && recent.matchedScene) {
      if (st.labLoadedSourceId !== recent.matchedScene.sceneId) {
        st.labLoadedSourceId = recent.matchedScene.sceneId;
        openSceneInListenStage(recent.matchedScene, false);
      }
      return;
    }
    if (!st.labLoadedSourceId) {
      const fallbackEx = getActiveStudyExample() || (JP.CURATED_V02_EXAMPLES && JP.CURATED_V02_EXAMPLES[0]);
      if (fallbackEx) openCuratedExampleInLab(fallbackEx, false);
    }
  }

  async function openCuratedExampleInStage(ex, autoPlay) {
    await openExampleInStudy(ex, autoPlay);
  }

  async function resumeLastListenSession() {
    const last = st.v02Prefs.lastSession;
    if (!last) {
      await openExampleInStudy(JP.CURATED_V02_EXAMPLES[0], false);
      return;
    }
    if (last.exampleId) {
      const ex = (JP.CURATED_V02_EXAMPLES || []).find((e) => e.materialId === last.exampleId);
      if (ex) {
        await openExampleInStudy(ex, false);
        return;
      }
    }
    if (last.sceneId) {
      const sc = (st.studyState.scenes || []).find((s) => s.sceneId === last.sceneId);
      if (sc) {
        await openSceneInListenStage(sc, false);
        return;
      }
    }
    setMainView('listen');
  }

  async function openSceneInListenStage(scene, autoPlay) {
    if (!scene) return;
    const clip = (st.studyState.clips || []).find((c) => c.clipId === scene.clipId);
    const fallbacks = [];
    if (clip && clip.legacyClipKey) fallbacks.push(clip.legacyClipKey);
    const oldKey = JP.makeSceneClipKey(scene);
    if (oldKey) fallbacks.push(oldKey);

    let blob = null;
    if (AudioStore && (scene.clipId || fallbacks.length > 0)) {
      const rec = await AudioStore.getClip(scene.clipId, fallbacks);
      if (rec && rec.blob) blob = rec.blob;
    }
    if (!blob) {
      const curEx = (JP.CURATED_V02_EXAMPLES || []).find((e) => e.sceneId === scene.sceneId || e.jp === scene.jp);
      if (curEx) {
        await openCuratedExampleInLab(curEx, autoPlay);
        return;
      }
      toast('未找到该片段的本机音频，请先重新关联音频文件');
      return;
    }
    const mat = (st.studyState.materials || []).find((m) => m.materialId === scene.materialId);
    st.labLoadedSourceId = scene.sceneId;
    setMainView('lab', { skipLabDefault: true });
    await window.ShadowAppBridge.loadRealAudioClip({
      clipId: scene.clipId,
      sceneId: scene.sceneId,
      materialId: scene.materialId,
      title: (mat && mat.title) || scene.category || '本机原声片段',
      audioType: (clip && clip.audioType) || 'user_import',
      sourceCredit: (mat && mat.sourceCredit) || '本机保存的原声切片',
      note: `${scene.jp}${scene.zh ? `\n${scene.zh}` : ''}`,
      hint: scene.notes || '已载入本机原声切片',
      blob,
      autoPlay: !!autoPlay,
    });
  }

  // ==================== P0-2 仅收藏原声片段（真实落盘反馈，不自动建复习卡） ====================
  async function bookmarkStageClip(payload) {
    if (!payload || !payload.wavBlob) {
      toast('仅存在文字、缺少有效音频，无法保存音频切片');
      return null;
    }
    const parsed = JP.splitStageNoteToScene(payload.note, payload.hint, payload.sourceTitle);
    const clipId = StudyCore.createStableId('clip');
    const saveRes = await AudioStore.saveClip(clipId, payload.wavBlob, {
      fileName: `${payload.sourceTitle || 'clip'}.wav`,
      durationSec: payload.durationSec || 0,
      mimeType: 'audio/wav',
      audioType: payload.audioType || 'user_import',
    });

    if (saveRes.meta) st.clipMetaMap.set(clipId, saveRes.meta);

    const ex = payload.example || null;
    const addRes = StudyCore.addCollectionScene(st.studyState, {
      materialId: StudyCore.createStableId('mat'),
      clipId,
      title: payload.sourceTitle || '个人精听素材',
      sourceType: ex ? 'curated_demo' : 'user_import',
      audioType: payload.audioType || 'user_import',
      sourceCredit: payload.sourceCredit || '',
      license: payload.license || '',
      startSec: payload.startSec || 0,
      endSec: payload.endSec || payload.durationSec || 0,
      durationSec: payload.durationSec || 0,
      storageStatus: saveRes.status,
      jp: parsed.jp,
      kana: ex && ex.jp === parsed.jp ? ex.kana : parsed.kana,
      kanaStatus: ex && ex.jp === parsed.jp ? ex.kanaStatus : 'unverified',
      romaji: ex && ex.jp === parsed.jp ? ex.romaji : '',
      zh: parsed.zh,
      notes: payload.hint || '',
      category: payload.sourceTitle || '我的收藏',
      chunks: ex && ex.jp === parsed.jp ? ex.chunks : [],
      bookmarked: true,
    });

    const commitRes = await StudyStore.commitState(addRes.state);
    if (commitRes.ok) {
      st.studyState = addRes.state;
      renderHome();
      if (st.mainView === 'library') renderCollectionPane();
    }

    if (saveRes.status === 'persisted' && commitRes.persisted) {
      toast('已保存到本机收藏（未自动加入复习队列）');
    } else if (saveRes.status === 'uncertain' || commitRes.status === 'uncertain') {
      toast('保存待确认（写入超时），请核对后再重试', {
        label: '核对本机状态',
        onClick: async () => {
          const check = await AudioStore.verifyClipPersisted(clipId);
          toast(check.persisted ? '核对结果：音频已落盘到本机' : '核对结果：尚未确认落盘，可重新收藏或导出 WAV');
        },
      });
    } else {
      const why = saveRes.reason === 'quota_exceeded' ? '本机存储空间不足' : '本机数据库不可用';
      toast(`仅本次可用（${why}），请重试或先导出 WAV`);
    }

    return {
      sceneId: addRes.scene.sceneId,
      clipId,
      materialId: addRes.material.materialId,
      saveRes,
      commitRes,
    };
  }

  // ==================== 选点加入复习抽屉（预览、查重、默认建 1 张、可撤销） ====================
  function openCreateCardFromStage(payload) {
    if (!payload) return;
    if (
      payload.audioType === 'synthetic_temp'
      || payload.audioKind === 'synthetic_demo'
      || payload.audioKind === 'unavailable'
    ) {
      toast('合成示范音不能以原声身份建立盲听复习卡');
      return;
    }
    const parsed = JP.splitStageNoteToScene(payload.note, payload.hint, payload.sourceTitle);
    const ex = payload.example || null;
    st.cardDraft = {
      payload,
      parsed,
      example: ex,
      sceneId: payload.existingSceneId || '',
      clipId: payload.existingClipId || '',
      materialId: payload.existingMaterialId || '',
      allowDuplicateNewSense: false,
    };

    el.cmSourceInfo.textContent = `出处：${cleanDisplaySourceTitle(payload.sourceTitle) || '当前精听'} / 原句：${parsed.jp}`;

    // 合并示例词块与自动探测候选表达（全部预填四项，且回忆问题不泄露原文；去重时忽略标点差异）
    const normCandKey = (s) => String(s || '').replace(/[。！？!?、,\s「」『』]/g, '').trim();
    const candidates = [];
    const seenText = new Set();
    if (ex && Array.isArray(ex.chunks)) {
      ex.chunks.forEach((ck) => {
        const key = normCandKey(ck.text);
        if (key && !seenText.has(key)) {
          seenText.add(key);
          candidates.push({
            text: ck.text,
            role: ck.role || '重点词块',
            prompt: ck.prompt || '听原声，说出这句话里这个表达的意思。',
            answer: ck.answer || ck.meaning || '',
            contrast: ck.contrast || ex.tip || '',
            reading: ck.reading || '',
            accent: ck.accent,
          });
        }
      });
    }
    const autoHits = StudyCore.detectCandidateExpressions(parsed.jp);
    autoHits.forEach((h) => {
      const key = normCandKey(h.text);
      if (key && !seenText.has(key)) {
        seenText.add(key);
        candidates.push({
          text: h.text,
          role: h.role,
          prompt: `听原声，说出这句话里这个${h.role || '表达'}的意思或语气。`,
          answer: `${h.text}：${h.note}${parsed.zh ? `（整句：${parsed.zh}）` : ''}`,
          contrast: '留意原声里的连读与语气变化，回听时对照它在整句中的作用。',
          reading: '',
          accent: null,
        });
      }
    });

    el.cmCandidatesList.textContent = '';
    if (candidates.length > 0) {
      el.cmCandidatesWrap.hidden = false;
      candidates.forEach((c) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'mini-pill';
        btn.dataset.candidateText = c.text;
        btn.setAttribute('aria-pressed', 'false');
        btn.textContent = `${c.text}（${c.role}）`;
        btn.addEventListener('click', () => fillCardModalFields(c));
        el.cmCandidatesList.appendChild(btn);
      });
    } else {
      el.cmCandidatesWrap.hidden = true;
    }

    if (payload.prefillChunk) {
      const ck = payload.prefillChunk;
      const matchedCand = candidates.find((c) => c.text === ck.text);
      fillCardModalFields(matchedCand || {
        text: ck.text,
        prompt: ck.prompt || '听原声，说出这句话里这个表达的意思。',
        answer: ck.answer || ck.meaning || '',
        contrast: ck.contrast || (ex && ex.tip) || '',
        reading: ck.reading || '',
        accent: ck.accent,
      });
    } else if (payload.selectedText) {
      fillCardModalFields({
        text: payload.selectedText,
        prompt: '听原声，说出这句话里这个片段的意思或作用。',
        answer: `${payload.selectedText}${parsed.zh ? `：${parsed.zh}` : ''}`,
        contrast: (ex && ex.tip) || '回听原声，确认这个片段前后接续的助词与语气。',
      });
    } else if (candidates.length > 0) {
      fillCardModalFields(candidates[0]);
    } else {
      fillCardModalFields({
        text: parsed.jp || '',
        prompt: '听原声，说出这句话里最关键的意思或转折。',
        answer: parsed.zh || parsed.jp || '',
        contrast: (ex && ex.tip) || '',
      });
    }

    updateCardModalPreviewAndDup();
    el.cardModal.hidden = false;
    requestAnimationFrame(autoResizeCardTextareas);
  }

  function autoResizeCardTextareas() {
    [el.cmPrompt, el.cmAnswer, el.cmContrast].forEach((ta) => {
      if (!ta || ta.tagName !== 'TEXTAREA') return;
      ta.style.height = 'auto';
      ta.style.height = `${Math.max(46, ta.scrollHeight + 2)}px`;
    });
  }

  function syncActiveCandidatePill(targetText) {
    if (!el.cmCandidatesList) return;
    el.cmCandidatesList.querySelectorAll('[data-candidate-text]').forEach((btn) => {
      const active = !!targetText && btn.dataset.candidateText === targetText;
      btn.classList.toggle('is-active-toggle', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }

  function fillCardModalFields(c) {
    const text = c.text || '';
    el.cmTarget.value = text;
    el.cmPrompt.value = c.prompt || '听原声，说出这句话里这个表达的意思。';
    el.cmAnswer.value = c.answer || c.meaning || '';
    el.cmContrast.value = c.contrast || '';
    if (st.cardDraft) {
      st.cardDraft.reading = c.reading || '';
      st.cardDraft.accent = c.accent !== undefined ? c.accent : null;
      st.cardDraft.allowDuplicateNewSense = false;
    }
    syncActiveCandidatePill(text);
    updateCardModalPreviewAndDup();
    if (!el.cardModal.hidden) autoResizeCardTextareas();
  }

  function updateCardModalPreviewAndDup() {
    const target = el.cmTarget.value.trim();
    const prompt = el.cmPrompt.value.trim();
    el.cmPreviewFront.textContent = prompt
      ? `正面仅播放原声与问题「${prompt}」，隐藏日文原句、来源标题与中文翻译。`
      : '请填写正面回忆问题。';

    const dups = StudyCore.findDuplicateCards(st.studyState, target, 'audio_recall');
    el.cmDupAlert.textContent = '';
    if (dups.length > 0 && !(st.cardDraft && st.cardDraft.allowDuplicateNewSense)) {
      el.cmDupAlert.hidden = false;
      const tip = document.createElement('div');
      tip.textContent = `已有 ${dups.length} 张同目标「${target}」的盲听复习卡，可补充例句、打开已有卡或按不同义项另建：`;
      const row = document.createElement('div');
      row.className = 'sub-group';

      const appendBtn = document.createElement('button');
      appendBtn.type = 'button';
      appendBtn.className = 'mini-pill is-active-toggle';
      appendBtn.textContent = '补充本句为例句';
      appendBtn.addEventListener('click', async () => {
        const res = StudyCore.appendExampleToPoint(st.studyState, dups[0].pointId, {
          sceneId: st.cardDraft.sceneId || '',
          clipId: st.cardDraft.clipId || '',
          materialId: st.cardDraft.materialId || '',
          jp: st.cardDraft.parsed.jp,
          zh: st.cardDraft.parsed.zh,
          startSec: st.cardDraft.payload.startSec || 0,
          endSec: st.cardDraft.payload.endSec || 0,
        });
        const cr = await StudyStore.commitState(res.state);
        if (cr.ok) {
          st.studyState = res.state;
          el.cardModal.hidden = true;
          toast('已将本句补充为已有知识点的例句，未重复建卡');
        }
      });

      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'mini-pill';
      openBtn.textContent = '去资料库查看已有卡';
      openBtn.addEventListener('click', () => {
        el.cardModal.hidden = true;
        setMainView('library');
        setLibSubTab('collection');
      });

      const newSenseBtn = document.createElement('button');
      newSenseBtn.type = 'button';
      newSenseBtn.className = 'mini-pill';
      newSenseBtn.textContent = '按不同义项另建';
      newSenseBtn.addEventListener('click', () => {
        if (st.cardDraft) st.cardDraft.allowDuplicateNewSense = true;
        updateCardModalPreviewAndDup();
      });

      row.append(appendBtn, openBtn, newSenseBtn);
      el.cmDupAlert.append(tip, row);
    } else {
      el.cmDupAlert.hidden = true;
    }
  }

  async function submitCreateCardForm(e) {
    e.preventDefault();
    if (!st.cardDraft || st.cardSubmitting) return;
    const targetText = el.cmTarget.value.trim();
    const prompt = el.cmPrompt.value.trim();
    const answer = el.cmAnswer.value.trim();
    const contrast = el.cmContrast.value.trim();
    if (!targetText || !prompt || !answer) {
      toast('请填写目标词块、回忆问题与答案');
      return;
    }

    st.cardSubmitting = true;
    const snapSessionId = st.v02Prefs.guidedSession ? st.v02Prefs.guidedSession.sessionId : '';
    if (el.btnCmSubmit) {
      el.btnCmSubmit.disabled = true;
      el.btnCmSubmit.textContent = '正在加入复习...';
    }
    try {
      const draft = st.cardDraft;
      let workingState = st.studyState;
      let clipId = draft.clipId;
      let sceneId = draft.sceneId;
      let materialId = draft.materialId;

      // 直接从精听建卡时，保存必要音频切片但不强制把句卡标记为收藏
      if (!clipId) {
        if (!draft.payload || !draft.payload.wavBlob) {
          toast('缺少可播放的原声音频，暂不能生成盲听卡');
          return;
        }
        clipId = StudyCore.createStableId('clip');
        const saveRes = await AudioStore.saveClip(clipId, draft.payload.wavBlob, {
          fileName: `${draft.payload.sourceTitle || 'review'}.wav`,
          durationSec: draft.payload.durationSec || 0,
          mimeType: 'audio/wav',
          audioType: draft.payload.audioType || 'user_import',
        });
        if (saveRes.meta) st.clipMetaMap.set(clipId, saveRes.meta);
        if (saveRes.status === 'failed') {
          toast('音频切片保存失败，未能建立盲听卡');
          return;
        }
        const ex = draft.example;
        const addRes = StudyCore.addCollectionScene(workingState, {
          materialId: StudyCore.createStableId('mat'),
          clipId,
          title: draft.payload.sourceTitle || '精听建卡素材',
          sourceType: ex ? 'curated_demo' : 'user_import',
          audioType: draft.payload.audioType || 'user_import',
          sourceCredit: draft.payload.sourceCredit || '',
          license: draft.payload.license || '',
          startSec: draft.payload.startSec || 0,
          endSec: draft.payload.endSec || draft.payload.durationSec || 0,
          durationSec: draft.payload.durationSec || 0,
          storageStatus: saveRes.status,
          jp: draft.parsed.jp,
          kana: ex && ex.jp === draft.parsed.jp ? ex.kana : draft.parsed.kana,
          kanaStatus: ex && ex.jp === draft.parsed.jp ? ex.kanaStatus : 'unverified',
          zh: draft.parsed.zh,
          notes: draft.payload.hint || '',
          category: draft.payload.sourceTitle || '来自精听',
          bookmarked: false, // 不强制收藏
        });
        workingState = addRes.state;
        sceneId = addRes.scene.sceneId;
        materialId = addRes.material.materialId;
      }

      const ex = draft.example;
      const createRes = StudyCore.createReviewCard(workingState, {
        sceneId,
        clipId,
        materialId,
        direction: 'audio_recall',
        targetText,
        reading: draft.reading || '',
        accent: draft.accent !== undefined ? draft.accent : null,
        prompt,
        answer,
        explanation: answer,
        contrastTip: contrast,
        sentenceJp: draft.parsed.jp,
        sentenceKana: ex && ex.jp === draft.parsed.jp ? ex.kana : draft.parsed.kana,
        sentenceKanaStatus: ex && ex.jp === draft.parsed.jp ? ex.kanaStatus : 'unverified',
        sentenceZh: draft.parsed.zh,
        sourceTitle: draft.payload.sourceTitle || '',
        audioType: draft.payload.audioType || 'user_import',
        audioKind: draft.payload.audioKind || '',
      }, new Date());

      if (!createRes.ok) {
        if (createRes.reason === 'synthetic_audio_not_allowed') {
          toast('合成示范音不能作为原声建立盲听复习卡');
        } else {
          toast(createRes.reason === 'missing_audio' ? '缺少音频，无法建立盲听卡' : '建卡失败，请重试');
        }
        return;
      }

      const commitRes = await StudyStore.commitState(createRes.state);
      if (!commitRes.ok) {
        toast('写入学习进度失败，卡片未保存，请重试');
        return;
      }

      st.studyState = createRes.state;
      const newCardId = createRes.card.cardId;
      recordDailyCardAdded(newCardId);
      el.cardModal.hidden = true;
      st.cardDraft = null;
      updateDueBadges();
      renderHome();
      if (st.mainView === 'library') renderCollectionPane();

      if (st.mainView === 'listen' && st.v02Prefs.studyMode === 'guided') {
        const gs = st.v02Prefs.guidedSession;
        if (gs && ex && gs.sessionId === snapSessionId && gs.materialId === ex.materialId) {
          gs.cardAddedId = newCardId;
          gs.cardAddedTarget = targetText;
          gs.results[ex.materialId] = Object.assign({}, gs.results[ex.materialId], { cardAddedId: newCardId });
          persistGuidedSession();
        }
        renderGuidedStage();
        toast('已加入复习，等待首次练习（可随时撤销）');
      } else if (st.mainView === 'listen') {
        st.postCardBanner = { cardId: newCardId, targetText };
        renderStudyView();
        clearTimeout(postCardBannerTimer);
        postCardBannerTimer = setTimeout(() => {
          if (st.postCardBanner && st.postCardBanner.cardId === newCardId) {
            st.postCardBanner = null;
            if (st.mainView === 'listen') renderStudyView();
          }
        }, 6500);
      } else {
        toast('已加入复习，等待首次练习（1 张）', {
          label: '撤销建卡',
          onClick: async () => {
            const undoRes = StudyCore.undoCreateCard(st.studyState, newCardId);
            if (!undoRes.ok) return;
            const c2 = await StudyStore.commitState(undoRes.state);
            if (c2.ok) {
              st.studyState = undoRes.state;
              removeDailyCardAdded(newCardId);
              clearGuidedCardRefs(newCardId);
              updateDueBadges();
              renderHome();
              if (st.mainView === 'library') renderCollectionPane();
              toast('已撤销本次建卡，原收藏未受影响');
            }
          },
        });
      }
    } finally {
      st.cardSubmitting = false;
      if (el.btnCmSubmit) {
        el.btnCmSubmit.disabled = false;
        el.btnCmSubmit.textContent = '确认加入复习（1 张）';
      }
    }
  }

  // ==================== 盲听复习视图（FSRS、零泄题、撤销、提交失败重试） ====================
  function prepareReviewSession(forceNextBatch) {
    const q = StudyCore.buildReviewQueue(st.studyState, new Date(), {
      dailyNewLimit: st.v02Prefs.dailyNewLimit,
      batchSize: StudyCore.DEFAULT_BATCH_SIZE,
    });
    if (forceNextBatch) {
      st.reviewSession.batchDone = 0;
      st.reviewSession.skippedCount = 0;
      st.reviewSession.activeQueueIds = q.batchCards.map((c) => c.cardId);
    } else {
      // 仅保留仍在可练队列中的卡片，空则拉取新一批（最多 3 张，不提前拉未到期卡）
      const eligibleSet = new Set(q.queue.map((c) => c.cardId));
      st.reviewSession.activeQueueIds = st.reviewSession.activeQueueIds.filter((id) => eligibleSet.has(id));
      if (st.reviewSession.activeQueueIds.length === 0 && st.reviewSession.batchDone === 0 && st.reviewSession.skippedCount === 0) {
        st.reviewSession.activeQueueIds = q.batchCards.map((c) => c.cardId);
      }
    }
    st.reviewSession.flipped = false;
    st.reviewSession.submitting = false;
    st.reviewSession.currentRequestId = StudyCore.createStableId('req');
    st.reviewSession.pendingError = null;
    st.reviewSession.retryPayload = null;
  }

  function getLastUndoableLog() {
    const logs = st.studyState.reviewLogs || [];
    for (let i = logs.length - 1; i >= 0; i--) {
      if (!logs[i].undone) return logs[i];
    }
    return null;
  }

  async function resolveCardAudioBlob(card) {
    if (!card) return null;
    const clip = (st.studyState.clips || []).find((c) => c.clipId === card.clipId);
    const fallbacks = [];
    if (clip && clip.legacyClipKey) fallbacks.push(clip.legacyClipKey);
    if (card.sentenceJp) fallbacks.push(`sc:${card.sentenceJp}`);
    if (AudioStore) {
      const rec = await AudioStore.getClip(card.clipId, fallbacks);
      if (rec && rec.blob) return { blob: rec.blob, isTempSynth: card.audioType === 'synthetic_temp' };
    }
    const ex = (JP.CURATED_V02_EXAMPLES || []).find((e) => e.sceneId === card.sceneId || e.clipId === card.clipId || e.jp === card.sentenceJp);
    if (ex) {
      const requireReal = card.audioType !== 'synthetic_temp';
      const r = await resolveExampleAudioBlob(ex, { requireReal });
      if (r && r.ok && r.blob && (!requireReal || r.isReal)) {
        return { blob: r.blob, isTempSynth: !r.isReal };
      }
    }
    return null;
  }

  function renderHighlightedSentence(container, fullJp, target) {
    container.textContent = '';
    const text = String(fullJp || '');
    const t = String(target || '').trim();
    if (!t || !text.includes(t)) {
      container.textContent = text;
      return;
    }
    const idx = text.indexOf(t);
    if (idx > 0) container.appendChild(document.createTextNode(text.slice(0, idx)));
    const mark = document.createElement('mark');
    mark.className = 'review-highlight';
    mark.textContent = t;
    container.appendChild(mark);
    if (idx + t.length < text.length) {
      container.appendChild(document.createTextNode(text.slice(idx + t.length)));
    }
  }

  function formatRealNextDue(isoStr, nowDate) {
    if (!isoStr) return '';
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return '';
    const now = nowDate instanceof Date ? nowDate : new Date();
    const pad2 = (n) => String(n).padStart(2, '0');
    const hhmm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
    const todayKey = StudyCore.getLocalDayKey(now);
    const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const tomorrowKey = StudyCore.getLocalDayKey(tomorrow);
    const targetKey = StudyCore.getLocalDayKey(d);
    if (targetKey === todayKey) return `今天 ${hhmm}`;
    if (targetKey === tomorrowKey) return `明天 ${hhmm}`;
    return `${d.getMonth() + 1}月${d.getDate()}日 ${hhmm}`;
  }

  function pickNextFreshExample() {
    const practiced = new Set((ensureTodayDailyProgress().practicedIds) || []);
    const all = JP.CURATED_V02_EXAMPLES || [];
    return all.find((e) => !practiced.has(e.materialId)) || all[0] || null;
  }

  async function renderReview() {
    const now = new Date();
    const q = StudyCore.buildReviewQueue(st.studyState, now, {
      dailyNewLimit: st.v02Prefs.dailyNewLimit,
      batchSize: StudyCore.DEFAULT_BATCH_SIZE,
    });

    el.inputDailyNewLimit.value = String(st.v02Prefs.dailyNewLimit);
    el.reviewQueuePill.textContent = `到期 ${q.dueCount} 张 / 待首学新卡 ${q.newAvailableCount} 张`;

    const undoable = getLastUndoableLog();
    el.btnReviewUndo.disabled = !undoable;

    // 写入失败重试提示条（A11）
    if (st.reviewSession.pendingError) {
      el.reviewErrorBanner.hidden = false;
      el.reviewErrorBanner.textContent = '';
      const msg = document.createElement('span');
      msg.textContent = st.reviewSession.pendingError;
      el.reviewErrorBanner.appendChild(msg);
      if (st.reviewSession.retryPayload) {
        const retryBtn = document.createElement('button');
        retryBtn.type = 'button';
        retryBtn.className = 'mini-pill';
        retryBtn.style.marginLeft = '10px';
        retryBtn.textContent = '重试提交评分';
        retryBtn.addEventListener('click', () => {
          const rp = st.reviewSession.retryPayload;
          submitReviewRating(rp.cardId, rp.ratingKey, rp.requestId);
        });
        el.reviewErrorBanner.appendChild(retryBtn);
      }
    } else {
      el.reviewErrorBanner.hidden = true;
    }

    el.reviewStageBody.textContent = '';

    // 自评后的短暂正反馈确认态（明确告知下次间隔，支持立即下一张或撤销）
    if (st.reviewSession.feedback) {
      const fb = st.reviewSession.feedback;
      const shell = document.createElement('div');
      shell.className = 'review-card-shell review-feedback-panel';
      const h = document.createElement('div');
      h.className = 'review-feedback-headline';
      h.textContent = fb.headline;
      const sub = document.createElement('div');
      sub.className = 'review-feedback-subline';
      sub.textContent = fb.subline;
      const row = document.createElement('div');
      row.className = 'study-post-card-actions';
      const nextBtn = document.createElement('button');
      nextBtn.type = 'button';
      nextBtn.className = 'home-primary-btn';
      nextBtn.textContent = st.reviewSession.activeQueueIds.length > 0 ? '下一张' : '查看本组小结';
      nextBtn.addEventListener('click', () => {
        clearTimeout(reviewFeedbackTimer);
        st.reviewSession.feedback = null;
        renderReview();
      });
      const undoBtn = document.createElement('button');
      undoBtn.type = 'button';
      undoBtn.className = 'home-outline-btn';
      undoBtn.textContent = '撤销本次评分';
      undoBtn.addEventListener('click', () => {
        clearTimeout(reviewFeedbackTimer);
        st.reviewSession.feedback = null;
        undoLastReviewAction();
      });
      row.append(nextBtn, undoBtn);
      shell.append(h, sub, row);
      el.reviewStageBody.appendChild(shell);
      updateDueBadges();
      return;
    }

    // 组内完成与空态收口（每一种空状态都有真实依据和明确去处，绝不伪造“明天复习”）
    if (st.reviewSession.activeQueueIds.length === 0) {
      const cardBox = document.createElement('div');
      cardBox.className = 'review-card-shell';

      const title = document.createElement('div');
      title.className = 'review-prompt-box';
      const desc = document.createElement('div');
      desc.className = 'review-hint-sub';
      const act = document.createElement('div');
      act.className = 'v02-hero-actions';

      const activeCardsCount = (st.studyState.cards || []).filter((c) => !c.archived).length;
      const realDueLabel = q.nextDueAt ? formatRealNextDue(q.nextDueAt, now) : '';
      const skippedN = st.reviewSession.skippedCount || 0;

      if (skippedN > 0 && st.reviewSession.batchDone === 0) {
        title.textContent = `本轮已结束（跳过 ${skippedN} 张）`;
        desc.textContent = '跳过的卡片未评分、保持原到期状态，本轮不再重复出现。你可以先去精听，或重来这一轮。';
        const listenBtn = document.createElement('button');
        listenBtn.type = 'button';
        listenBtn.className = 'pill-btn is-coral';
        listenBtn.textContent = '继续精听';
        listenBtn.addEventListener('click', () => {
          st.reviewSession.skippedCount = 0;
          setMainView('listen');
        });
        const retryBtn = document.createElement('button');
        retryBtn.type = 'button';
        retryBtn.className = 'pill-btn';
        retryBtn.textContent = '重来本轮';
        retryBtn.addEventListener('click', () => {
          prepareReviewSession(true);
          renderReview();
        });
        const homeBtn = document.createElement('button');
        homeBtn.type = 'button';
        homeBtn.className = 'pill-btn';
        homeBtn.textContent = '今天到这里';
        homeBtn.addEventListener('click', () => {
          st.reviewSession.skippedCount = 0;
          setMainView('home');
        });
        act.append(listenBtn, retryBtn, homeBtn);
      } else if (st.reviewSession.batchDone > 0 && skippedN > 0) {
        title.textContent = `本轮已完成 ${st.reviewSession.batchDone} 张，跳过 ${skippedN} 张`;
        desc.textContent = `跳过的卡片保持原到期状态，本轮不再重复出现。${realDueLabel ? `下一张到期时间为 ${realDueLabel}。` : ''}`;
        const listenBtn = document.createElement('button');
        listenBtn.type = 'button';
        listenBtn.className = 'pill-btn is-coral';
        listenBtn.textContent = '继续精听';
        listenBtn.addEventListener('click', () => {
          st.reviewSession.batchDone = 0;
          st.reviewSession.skippedCount = 0;
          setMainView('listen');
        });
        const contBtn = document.createElement('button');
        contBtn.type = 'button';
        contBtn.className = 'pill-btn';
        contBtn.textContent = '重练跳过卡片';
        contBtn.addEventListener('click', () => {
          prepareReviewSession(true);
          renderReview();
        });
        const homeBtn = document.createElement('button');
        homeBtn.type = 'button';
        homeBtn.className = 'pill-btn';
        homeBtn.textContent = '今天到这里';
        homeBtn.addEventListener('click', () => {
          st.reviewSession.batchDone = 0;
          st.reviewSession.skippedCount = 0;
          setMainView('home');
        });
        act.append(listenBtn, contBtn, homeBtn);
      } else if (st.reviewSession.batchDone > 0 && q.totalEligible > 0) {
        title.textContent = `本轮已完成 ${st.reviewSession.batchDone} 张`;
        desc.textContent = `目前还有 ${q.totalEligible} 张可练卡片（保持原到期状态，不要求一次清空）。`;
        const contBtn = document.createElement('button');
        contBtn.type = 'button';
        contBtn.className = 'pill-btn is-coral';
        contBtn.textContent = `继续下一组（最多 ${Math.min(StudyCore.DEFAULT_BATCH_SIZE, q.totalEligible)} 张）`;
        contBtn.addEventListener('click', () => {
          prepareReviewSession(true);
          renderReview();
        });
        const listenBtn = document.createElement('button');
        listenBtn.type = 'button';
        listenBtn.className = 'pill-btn';
        listenBtn.textContent = '继续精听';
        listenBtn.addEventListener('click', () => {
          st.reviewSession.batchDone = 0;
          setMainView('listen');
        });
        const homeBtn = document.createElement('button');
        homeBtn.type = 'button';
        homeBtn.className = 'pill-btn';
        homeBtn.textContent = '今天到这里';
        homeBtn.addEventListener('click', () => {
          st.reviewSession.batchDone = 0;
          setMainView('home');
        });
        act.append(contBtn, listenBtn, homeBtn);
      } else if (st.reviewSession.batchDone > 0 && q.totalEligible === 0) {
        title.textContent = `本轮 ${st.reviewSession.batchDone} 张盲听已完成`;
        if (realDueLabel) {
          desc.textContent = `下一张到期时间为 ${realDueLabel}（共 ${q.futureCardsCount} 张排在后续时间）。${q.newTotalCount > 0 ? `另有 ${q.newTotalCount} 张已加入复习、等待首次练习。` : ''}`;
        } else if (q.newTotalCount > 0) {
          desc.textContent = `今日新卡配额已达上限（${q.todayNewLearned}/${q.dailyNewLimit}），还有 ${q.newTotalCount} 张已加入复习、等待首次练习。`;
        } else {
          desc.textContent = '当前待练卡片都已处理完毕，可以继续去精听新句，或今天先到这里。';
        }
        const listenBtn = document.createElement('button');
        listenBtn.type = 'button';
        listenBtn.className = 'pill-btn is-coral';
        listenBtn.textContent = '继续精听';
        listenBtn.addEventListener('click', () => {
          st.reviewSession.batchDone = 0;
          setMainView('listen');
        });
        const homeBtn = document.createElement('button');
        homeBtn.type = 'button';
        homeBtn.className = 'pill-btn';
        homeBtn.textContent = '今天到这里';
        homeBtn.addEventListener('click', () => {
          st.reviewSession.batchDone = 0;
          setMainView('home');
        });
        act.append(listenBtn, homeBtn);
      } else if (q.totalEligible === 0) {
        if (activeCardsCount === 0) {
          title.textContent = '还没有盲听复习卡';
          desc.textContent = '先听一句原声、弄懂卡住你的表达，再决定要不要收进盲听复习。';
          const tryOneBtn = document.createElement('button');
          tryOneBtn.id = 'btn-review-empty-guided';
          tryOneBtn.type = 'button';
          tryOneBtn.className = 'pill-btn is-coral';
          tryOneBtn.textContent = '试着学一句';
          tryOneBtn.addEventListener('click', () => startGuidedPractice('guided_teru_3', 0, { markOnboarded: true }));
          const freeBtn = document.createElement('button');
          freeBtn.type = 'button';
          freeBtn.className = 'pill-btn';
          freeBtn.textContent = '去自己精听';
          freeBtn.addEventListener('click', () => {
            st.v02Prefs.studyMode = 'free';
            saveV02Prefs();
            setMainView('listen');
          });
          act.append(tryOneBtn, freeBtn);
        } else {
          title.textContent = '当前没有到期卡片';
          if (realDueLabel) {
            desc.textContent = `下一张到期时间为 ${realDueLabel}（共 ${q.futureCardsCount} 张未到期卡片按 FSRS 排在后续时间）。${q.newTotalCount > 0 ? `另有 ${q.newTotalCount} 张新卡等待后续练习（今日配额 ${q.todayNewLearned}/${q.dailyNewLimit}）。` : ''}`;
          } else if (q.newTotalCount > 0) {
            desc.textContent = `今日新卡配额已用完（${q.todayNewLearned}/${q.dailyNewLimit}），还有 ${q.newTotalCount} 张已加入复习、等待首次练习的卡片。`;
          } else {
            desc.textContent = '当前没有可练卡片，可以去学一句新的原声。';
          }
          const learnNewBtn = document.createElement('button');
          learnNewBtn.type = 'button';
          learnNewBtn.className = 'pill-btn is-coral';
          learnNewBtn.textContent = '学一句新的';
          learnNewBtn.addEventListener('click', () => {
            const fresh = pickNextFreshExample();
            if (fresh) openExampleInStudy(fresh, false);
            else startGuidedPractice('guided_teru_3', 0, { markOnboarded: true });
          });
          const goHome = document.createElement('button');
          goHome.type = 'button';
          goHome.className = 'pill-btn';
          goHome.textContent = '返回首页';
          goHome.addEventListener('click', () => setMainView('home'));
          act.append(learnNewBtn, goHome);
        }
      } else {
        prepareReviewSession(true);
        renderReview();
        return;
      }

      cardBox.append(title, desc, act);
      el.reviewStageBody.appendChild(cardBox);
      updateDueBadges();
      return;
    }

    const curCardId = st.reviewSession.activeQueueIds[0];
    const card = (st.studyState.cards || []).find((c) => c.cardId === curCardId);
    if (!card) {
      st.reviewSession.activeQueueIds.shift();
      renderReview();
      return;
    }

    const audioResolved = await resolveCardAudioBlob(card);

    const shell = document.createElement('article');
    shell.className = 'review-card-shell';

    // 卡片头部（严禁泄露来源标题与原文）
    const head = document.createElement('div');
    head.className = 'review-card-head';
    const progressSpan = document.createElement('span');
    progressSpan.className = 'mono-tag';
    const handledCount = st.reviewSession.batchDone + (st.reviewSession.skippedCount || 0);
    const batchTotal = handledCount + st.reviewSession.activeQueueIds.length;
    progressSpan.textContent = `本轮第 ${handledCount + 1} / ${batchTotal} 张`;
    const typeSpan = document.createElement('span');
    typeSpan.className = 'origin-tag ' + (audioResolved ? 'is-human' : 'is-synth');
    typeSpan.textContent = audioResolved ? '盲听回忆' : '缺少音频';
    head.append(progressSpan, typeSpan);

    // 正面播放区
    const audioBox = document.createElement('div');
    audioBox.className = 'review-audio-stage';

    if (audioResolved && audioResolved.blob) {
      const playNormal = document.createElement('button');
      playNormal.type = 'button';
      playNormal.className = 'pill-btn is-coral review-play-btn';
      playNormal.textContent = '播放原声（1.0x）';
      playNormal.addEventListener('click', () => playRealClipBlob(audioResolved.blob, 1.0));

      const playSlow = document.createElement('button');
      playSlow.type = 'button';
      playSlow.className = 'pill-btn';
      playSlow.textContent = '慢速重听（0.75x）';
      playSlow.addEventListener('click', () => playRealClipBlob(audioResolved.blob, 0.75));

      const noteSub = document.createElement('span');
      noteSub.className = 'v02-sub-hint';
      noteSub.textContent = '可反复重听，心里回答或口头说出即可，无需开麦或打字';

      audioBox.append(playNormal, playSlow, noteSub);
    } else {
      const missBox = document.createElement('div');
      missBox.className = 'review-missing-audio';
      const missTxt = document.createElement('span');
      missTxt.textContent = '未找到这张卡片的原声音频切片，原到期状态已保留。请重新关联音频后再盲听评分。';
      const rebindBtn = document.createElement('button');
      rebindBtn.type = 'button';
      rebindBtn.className = 'pill-btn is-coral';
      rebindBtn.textContent = '重新关联原声';
      rebindBtn.addEventListener('click', () => {
        st.pendingBindTarget = { type: 'review_card', clipId: card.clipId || StudyCore.createStableId('clip'), cardId: card.cardId };
        el.fileSceneAudio.click();
      });
      missBox.append(missTxt, rebindBtn);
      audioBox.appendChild(missBox);
    }

    // 正面问题（严禁出现原文/翻译/来源）
    const promptBox = document.createElement('div');
    promptBox.className = 'review-prompt-box';
    promptBox.textContent = card.prompt || '听原声，回忆目标表达在这句话中的含义。';

    shell.append(head, audioBox, promptBox);

    if (!st.reviewSession.flipped) {
      const frontActions = document.createElement('div');
      frontActions.className = 'v02-hero-actions';

      const revealBtn = document.createElement('button');
      revealBtn.type = 'button';
      revealBtn.className = 'pill-btn is-coral v02-primary-btn';
      revealBtn.textContent = '显示答案';
      revealBtn.disabled = !audioResolved;
      revealBtn.addEventListener('click', () => {
        st.reviewSession.flipped = true;
        renderReview();
      });

      const skipBtn = document.createElement('button');
      skipBtn.type = 'button';
      skipBtn.className = 'pill-btn';
      skipBtn.textContent = '跳过本张（不计分）';
      skipBtn.addEventListener('click', () => {
        st.reviewSession.activeQueueIds.shift();
        st.reviewSession.skippedCount = (st.reviewSession.skippedCount || 0) + 1;
        st.reviewSession.flipped = false;
        st.reviewSession.currentRequestId = StudyCore.createStableId('req');
        toast('已跳过本张（本轮不再出现，不改变复习排期）');
        renderReview();
      });

      frontActions.append(revealBtn, skipBtn);
      shell.appendChild(frontActions);
    } else {
      // 卡片背面：原文高亮、核对读音、解释、对比、回到原素材跟读 + 四档 FSRS 自评
      const back = document.createElement('div');
      back.className = 'review-back-box';

      const sentEl = document.createElement('div');
      sentEl.className = 'review-sentence-jp';
      renderHighlightedSentence(sentEl, card.sentenceJp, card.highlightText);
      back.appendChild(sentEl);

      if (card.sentenceKanaStatus === 'verified' && card.sentenceKana) {
        const kanaEl = document.createElement('div');
        kanaEl.className = 'scene-kana';
        kanaEl.textContent = card.sentenceKana;
        back.appendChild(kanaEl);
      }

      if (card.sentenceZh) {
        const zhEl = document.createElement('div');
        zhEl.className = 'scene-zh';
        zhEl.textContent = card.sentenceZh;
        back.appendChild(zhEl);
      }

      const ansBlock = document.createElement('div');
      ansBlock.className = 'review-answer-block';
      const ansLabel = document.createElement('strong');
      ansLabel.textContent = `目标「${card.highlightText}」：`;
      ansBlock.append(ansLabel, document.createTextNode(card.answer || card.explanation || ''));
      back.appendChild(ansBlock);

      if (card.contrastTip) {
        const contrastEl = document.createElement('div');
        contrastEl.className = 'review-contrast-block';
        contrastEl.textContent = `对比与提醒：${card.contrastTip}`;
        back.appendChild(contrastEl);
      }

      const metaRow = document.createElement('div');
      metaRow.className = 'review-card-head';
      const srcSpan = document.createElement('span');
      srcSpan.className = 'v02-sub-hint';
      srcSpan.textContent = `出处：${cleanDisplaySourceTitle(card.sourceTitle) || '本机素材'}`;
      const backToStageBtn = document.createElement('button');
      backToStageBtn.type = 'button';
      backToStageBtn.className = 'mini-pill';
      backToStageBtn.textContent = '回到原素材精听跟读';
      backToStageBtn.addEventListener('click', () => {
        st.labReturnContext = { view: 'review', label: '回到盲听复习' };
        const sc = (st.studyState.scenes || []).find((s) => s.sceneId === card.sceneId);
        if (sc) openSceneInListenStage(sc, false);
        else {
          const ex = (JP.CURATED_V02_EXAMPLES || []).find((e) => e.sceneId === card.sceneId);
          if (ex) openLabFromOrigin(ex, { view: 'review', label: '回到盲听复习' });
          else toast('原素材已移除，但卡片仍保留在复习中');
        }
      });
      metaRow.append(srcSpan, backToStageBtn);
      back.appendChild(metaRow);

      // 四档 FSRS 自评（仅反映本次独立回忆）
      const preview = StudyCore.previewRatingIntervals(card, now);
      const guideTxt = document.createElement('div');
      guideTxt.className = 'v02-sub-hint';
      guideTxt.textContent = '自评仅记录本次回忆（看提示才认出选忘记；独立想起但费力选困难；顺利选记得；秒答选轻松）';
      back.appendChild(guideTxt);

      const ratingGrid = document.createElement('div');
      ratingGrid.className = 'rating-grid';
      [
        { key: 'again', cls: 'is-again' },
        { key: 'hard', cls: 'is-hard' },
        { key: 'good', cls: 'is-good' },
        { key: 'easy', cls: 'is-easy' },
      ].forEach((item) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `rating-btn ${item.cls}`;
        btn.disabled = st.reviewSession.submitting;
        const strong = document.createElement('strong');
        strong.textContent = preview[item.key].label;
        const sub = document.createElement('span');
        sub.textContent = preview[item.key].intervalText;
        btn.append(strong, sub);
        btn.addEventListener('click', () => {
          submitReviewRating(card.cardId, item.key, st.reviewSession.currentRequestId);
        });
        ratingGrid.appendChild(btn);
      });
      back.appendChild(ratingGrid);
      shell.appendChild(back);
    }

    el.reviewStageBody.appendChild(shell);
    updateDueBadges();
  }

  let postCardBannerTimer = null;
  let reviewFeedbackTimer = null;

  function buildRatingFeedbackCopy(ratingKey, intervalText) {
    const t = String(intervalText || '').trim();
    if (ratingKey === 'again') {
      return {
        headline: `没关系，约 ${t}后再听一遍`,
        subline: '这条已经排回近期队列，多听一次自然就会熟。',
      };
    }
    if (ratingKey === 'hard') {
      return {
        headline: `有印象了，${t}后巩固一次`,
        subline: '系统缩短了复习间隔，帮你把卡住的地方钉牢。',
      };
    }
    if (ratingKey === 'easy') {
      return {
        headline: `很稳，${t}后再回顾`,
        subline: '一听就会的表达已为你拉长复习间隔。',
      };
    }
    return {
      headline: `记住了，${t}后见`,
      subline: '本张已按记忆曲线排好下次盲听时间。',
    };
  }

  async function submitReviewRating(cardId, ratingKey, requestId) {
    if (st.reviewSession.submitting) return;
    st.reviewSession.submitting = true;
    st.reviewSession.pendingError = null;
    st.reviewSession.retryPayload = null;

    const rateRes = StudyCore.rateReviewCard(st.studyState, cardId, ratingKey, new Date(), requestId);
    if (!rateRes.ok) {
      st.reviewSession.submitting = false;
      toast('评分失败：未找到对应卡片');
      return;
    }

    if (rateRes.duplicate) {
      st.reviewSession.submitting = false;
      return;
    }

    const commitRes = await StudyStore.commitState(rateRes.state);
    if (!commitRes.ok) {
      // A11：写入失败时不前进、不显示已完成，允许安全重试
      st.reviewSession.submitting = false;
      st.reviewSession.pendingError = '评分保存失败，进度尚未更新。请检查存储后点击重试。';
      st.reviewSession.retryPayload = { cardId, ratingKey, requestId };
      renderReview();
      return;
    }

    const intervalText = StudyCore.formatIntervalHuman(rateRes.log.reviewedAt, rateRes.card.fsrsState.due);
    const fbCopy = buildRatingFeedbackCopy(ratingKey, intervalText);

    st.studyState = rateRes.state;
    st.reviewSession.activeQueueIds.shift();
    st.reviewSession.batchDone += 1;
    st.reviewSession.flipped = false;
    st.reviewSession.submitting = false;
    st.reviewSession.currentRequestId = StudyCore.createStableId('req');
    st.reviewSession.feedback = fbCopy;
    stopLocalPlayer();

    updateDueBadges();
    renderReview();
    clearTimeout(reviewFeedbackTimer);
    reviewFeedbackTimer = setTimeout(() => {
      if (st.reviewSession.feedback) {
        st.reviewSession.feedback = null;
        if (st.mainView === 'review') renderReview();
      }
    }, 1200);
  }

  async function undoLastReviewAction() {
    clearTimeout(reviewFeedbackTimer);
    st.reviewSession.feedback = null;
    const undoRes = StudyCore.undoReviewLog(st.studyState);
    if (!undoRes.ok) {
      toast('当前没有可撤销的评分记录');
      return;
    }
    const commitRes = await StudyStore.commitState(undoRes.state);
    if (!commitRes.ok) {
      toast('撤销提交失败，请重试');
      return;
    }
    st.studyState = undoRes.state;
    const restoredId = undoRes.card.cardId;
    st.reviewSession.activeQueueIds = [restoredId, ...st.reviewSession.activeQueueIds.filter((id) => id !== restoredId)];
    st.reviewSession.batchDone = Math.max(0, st.reviewSession.batchDone - 1);
    st.reviewSession.flipped = false;
    st.reviewSession.currentRequestId = StudyCore.createStableId('req');
    updateDueBadges();
    renderHome();
    if (st.mainView === 'review') renderReview();
    toast('已撤销上次评分，卡片到期时间、队列与当日计数均已恢复');
  }

  // ==================== 资料库：收藏与复习卡、局部核对、示例与查词、查阅工具、备份 ====================
  function refreshLibraryViews() {
    if (st.libSubTab === 'collection') renderCollectionPane();
    else if (st.libSubTab === 'explore') {
      renderPackStats();
      renderCuratedExampleList(el.libraryCuratedList);
      renderScenesSection();
      renderSubscriptions();
    } else if (st.libSubTab === 'tools') {
      if (st.toolSubTab === 'pitch') renderPitchSection();
      else if (st.toolSubTab === 'verb') renderVerbSection();
      else renderKanaSection();
    } else if (st.libSubTab === 'backup') {
      renderBackupPane();
    }
  }

  function renderCollectionPane() {
    const bookmarkedScenes = (st.studyState.scenes || []).filter((s) => s.bookmarked);
    const activeCards = (st.studyState.cards || []).filter((c) => !c.archived);
    const clipsById = new Map((st.studyState.clips || []).map((c) => [c.clipId, c]));
    const matsById = new Map((st.studyState.materials || []).map((m) => [m.materialId, m]));

    el.collectionSummaryBanner.textContent =
      `已收藏原声片段 ${bookmarkedScenes.length} 条 / 已建复习卡 ${activeCards.length} 张 / 跟读记录 ${(st.studyState.shadowRecords || []).length} 次（三项独立记账）`;

    el.collectionScenesList.textContent = '';
    if (bookmarkedScenes.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-tip';
      empty.textContent = '暂无已收藏原声。在「精听」页面点「收藏此片段」即可保留原声与笔记。';
      el.collectionScenesList.appendChild(empty);
    } else {
      bookmarkedScenes.forEach((sc) => {
        const clip = clipsById.get(sc.clipId);
        const mat = matsById.get(sc.materialId);
        const impact = StudyCore.getClipDeletionImpact(st.studyState, sc.clipId);

        const row = document.createElement('article');
        row.className = 'scene-row';

        const head = document.createElement('div');
        head.className = 'scene-head';

        const tagWrap = document.createElement('div');
        tagWrap.className = 'lyric-meta-left';
        const catSpan = document.createElement('span');
        catSpan.className = 'scene-cat-tag';
        catSpan.textContent = cleanDisplaySourceTitle((mat && mat.title) || sc.category) || '我的收藏';

        const stBadge = document.createElement('span');
        const stVal = clip ? clip.storageStatus : 'none';
        stBadge.className = 'storage-badge ' + (stVal === 'persisted' ? 'is-ok' : (stVal === 'none' ? 'is-unknown' : 'is-warn'));
        stBadge.textContent = stVal === 'persisted'
          ? `本机已存${clip && clip.durationSec ? ` ${clip.durationSec}s` : ''}`
          : (stVal === 'uncertain' ? '保存待确认' : (stVal === 'memory_only' ? '仅本次可用' : '无音频'));

        const kanaBadge = document.createElement('span');
        kanaBadge.className = 'storage-badge ' + (sc.kanaStatus === 'verified' ? 'is-ok' : 'is-unknown');
        kanaBadge.textContent = sc.kanaStatus === 'verified'
          ? '读音已核对'
          : (sc.verifiedSpans && sc.verifiedSpans.length > 0 ? `局部已核对 ${sc.verifiedSpans.length} 处` : '读音待核对');

        tagWrap.append(catSpan, stBadge, kanaBadge);

        const btns = document.createElement('div');
        btns.className = 'scene-btns';

        const playBtn = document.createElement('button');
        playBtn.type = 'button';
        playBtn.className = 'mini-pill is-active-toggle';
        playBtn.textContent = '播原声';
        playBtn.addEventListener('click', async () => {
          const rec = await AudioStore.getClip(sc.clipId, clip && clip.legacyClipKey ? [clip.legacyClipKey] : []);
          if (rec && rec.blob) playRealClipBlob(rec.blob, 1.0);
          else toast('未读取到本机音频，可点击「重绑音频」恢复');
        });

        const slowBtn = document.createElement('button');
        slowBtn.type = 'button';
        slowBtn.className = 'mini-pill';
        slowBtn.textContent = '0.75×';
        slowBtn.addEventListener('click', async () => {
          const rec = await AudioStore.getClip(sc.clipId, clip && clip.legacyClipKey ? [clip.legacyClipKey] : []);
          if (rec && rec.blob) playRealClipBlob(rec.blob, 0.75);
          else toast('未读取到本机音频');
        });

        const stageBtn = document.createElement('button');
        stageBtn.type = 'button';
        stageBtn.className = 'mini-pill';
        stageBtn.textContent = '送回跟读';
        stageBtn.addEventListener('click', () => {
          st.labReturnContext = { view: 'library', libSubTab: 'collection', label: '回到我的收藏' };
          openSceneInListenStage(sc, false);
        });

        const enrollBtn = document.createElement('button');
        enrollBtn.type = 'button';
        enrollBtn.className = 'mini-pill';
        enrollBtn.textContent = '选点建卡';
        enrollBtn.addEventListener('click', async () => {
          const rec = await AudioStore.getClip(sc.clipId, clip && clip.legacyClipKey ? [clip.legacyClipKey] : []);
          openCreateCardFromStage({
            note: `${sc.jp}${sc.zh ? `\n${sc.zh}` : ''}`,
            hint: sc.notes || '',
            sourceTitle: (mat && mat.title) || sc.category || '我的收藏',
            audioType: (clip && clip.audioType) || 'user_import',
            durationSec: (clip && clip.durationSec) || 0,
            wavBlob: rec ? rec.blob : null,
            existingSceneId: sc.sceneId,
            existingClipId: rec ? sc.clipId : '',
            existingMaterialId: sc.materialId,
          });
        });

        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'mini-pill';
        editBtn.textContent = '改字幕/核对';
        editBtn.addEventListener('click', async () => {
          const nextJp = window.prompt('修改原句字幕（修改后受影响读音将重置为待核对）：', sc.jp);
          if (nextJp === null) return;
          const nextZh = window.prompt('修改中文释义或笔记：', sc.zh || '');
          if (nextZh === null) return;
          const spanText = window.prompt('可选：输入要单独核对读音的一个词块（留空跳过，不会自动确认整句）：', '');
          let nextSpans = sc.verifiedSpans || [];
          if (spanText && spanText.trim()) {
            const spanReading = window.prompt(`输入「${spanText.trim()}」的经核对假名读音：`, '');
            if (spanReading && spanReading.trim()) {
              const updated = JP.verifySceneSpan({ verifiedSpans: nextSpans }, spanText.trim(), spanReading.trim());
              nextSpans = updated.verifiedSpans;
            }
          }
          const uRes = StudyCore.updateSceneItem(st.studyState, sc.sceneId, {
            jp: nextJp,
            zh: nextZh,
            verifiedSpans: nextSpans,
          });
          const cr = await StudyStore.commitState(uRes.state);
          if (cr.ok) {
            st.studyState = uRes.state;
            renderCollectionPane();
            toast('已更新本条片段，不影响同文其它来源片段');
          }
        });

        const unbmBtn = document.createElement('button');
        unbmBtn.type = 'button';
        unbmBtn.className = 'mini-pill';
        unbmBtn.textContent = '取消收藏';
        unbmBtn.addEventListener('click', async () => {
          const r = StudyCore.unbookmarkScene(st.studyState, sc.sceneId);
          const cr = await StudyStore.commitState(r.state);
          if (cr.ok) {
            st.studyState = r.state;
            renderCollectionPane();
            renderHome();
            toast(impact.cards.length > 0
              ? `已取消收藏；原声切片仍被 ${impact.cards.length} 张复习卡引用，已保留未删`
              : '已取消收藏');
          }
        });

        const delAudioBtn = document.createElement('button');
        delAudioBtn.type = 'button';
        delAudioBtn.className = 'mini-pill';
        delAudioBtn.textContent = '删音频';
        delAudioBtn.addEventListener('click', async () => {
          const msg = impact.cards.length > 0
            ? `该音频正被 ${impact.cards.length} 张盲听复习卡引用。删除后这些卡片将提示缺少音频并暂停评分，确定删除吗？`
            : '确定仅删除此片段对应的本机音频切片吗？文字记录会保留。';
          if (!window.confirm(msg)) return;
          if (sc.clipId) await AudioStore.deleteClip(sc.clipId);
          const next = JSON.parse(JSON.stringify(st.studyState));
          next.clips = (next.clips || []).filter((c) => c.clipId !== sc.clipId);
          const cr = await StudyStore.commitState(next);
          if (cr.ok) {
            st.studyState = next;
            st.clipMetaMap.delete(sc.clipId);
            renderCollectionPane();
            toast('已删除该条音频切片');
          }
        });

        btns.append(playBtn, slowBtn, stageBtn, enrollBtn, editBtn, unbmBtn, delAudioBtn);
        head.append(tagWrap, btns);

        const jpDiv = document.createElement('div');
        jpDiv.className = 'scene-jp';
        jpDiv.textContent = sc.jp;

        const zhDiv = document.createElement('div');
        zhDiv.className = 'scene-zh';
        zhDiv.textContent = sc.zh || '';

        row.append(head, jpDiv);
        if (sc.kana) {
          const kDiv = document.createElement('div');
          kDiv.className = 'scene-kana';
          kDiv.textContent = sc.kanaStatus === 'verified' ? sc.kana : `${sc.kana}（待核对，暂不用于自动听写）`;
          row.appendChild(kDiv);
        }
        if (sc.zh) row.appendChild(zhDiv);
        if (sc.verifiedSpans && sc.verifiedSpans.length > 0) {
          const spDiv = document.createElement('div');
          spDiv.className = 'v02-sub-hint';
          spDiv.textContent = '已核对局部范围：' + sc.verifiedSpans.map((x) => `${x.text}（${x.reading}）`).join(' / ');
          row.appendChild(spDiv);
        }

        el.collectionScenesList.appendChild(row);
      });
    }

    // 已建复习卡列表
    el.collectionCardsList.textContent = '';
    if (activeCards.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-tip';
      empty.textContent = '暂无已加入复习的盲听卡片。';
      el.collectionCardsList.appendChild(empty);
    } else {
      const nowMs = Date.now();
      activeCards.forEach((c) => {
        const row = document.createElement('article');
        row.className = 'scene-row';

        const head = document.createElement('div');
        head.className = 'scene-head';

        const left = document.createElement('div');
        left.className = 'lyric-meta-left';
        const targetTag = document.createElement('span');
        targetTag.className = 'scene-cat-tag';
        targetTag.textContent = c.highlightText;

        const dueBadge = document.createElement('span');
        const isNew = Number(c.fsrsState && c.fsrsState.state) === 0;
        const dueDate = new Date((c.fsrsState && c.fsrsState.due) || nowMs);
        const isDue = !isNew && dueDate.getTime() <= nowMs;
        dueBadge.className = 'storage-badge ' + (isDue ? 'is-warn' : 'is-ok');
        dueBadge.textContent = isNew
          ? '已加入复习，等待首次练习'
          : (isDue ? '已到期' : `下次复习：${dueDate.toLocaleDateString()} ${dueDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`);
        left.append(targetTag, dueBadge);

        const acts = document.createElement('div');
        acts.className = 'scene-btns';
        const rmBtn = document.createElement('button');
        rmBtn.type = 'button';
        rmBtn.className = 'mini-pill';
        rmBtn.textContent = '移出复习';
        rmBtn.addEventListener('click', async () => {
          const u = StudyCore.undoCreateCard(st.studyState, c.cardId);
          if (!u.ok) return;
          const cr = await StudyStore.commitState(u.state);
          if (cr.ok) {
            st.studyState = u.state;
            removeDailyCardAdded(c.cardId);
            clearGuidedCardRefs(c.cardId);
            updateDueBadges();
            renderCollectionPane();
            renderHome();
            toast('已移出复习队列，原收藏不受影响');
          }
        });
        acts.appendChild(rmBtn);
        head.append(left, acts);

        const qLine = document.createElement('div');
        qLine.className = 'scene-jp';
        qLine.textContent = c.prompt;

        const aLine = document.createElement('div');
        aLine.className = 'scene-zh';
        const cleanCardSrc = cleanDisplaySourceTitle(c.sourceTitle);
        aLine.textContent = cleanCardSrc ? `${c.answer}（出处：${cleanCardSrc}）` : c.answer;

        row.append(head, qLine, aLine);
        el.collectionCardsList.appendChild(row);
      });
    }
  }

  // ==================== 备份与迁移视图 ====================
  function renderBackupPane() {
    const s = st.studyState;
    const effLogs = (s.reviewLogs || []).filter((l) => !l.undone).length;
    const undoneLogs = (s.reviewLogs || []).filter((l) => l.undone).length;
    el.backupStatusSummary.textContent =
      `当前本机数据：素材 ${(s.materials || []).length} / 片段 ${(s.scenes || []).length} / 知识点 ${(s.points || []).length} / 复习卡 ${(s.cards || []).length} / 有效复习 ${effLogs} 次（已撤销 ${undoneLogs} 次） / 音频切片 ${st.clipMetaMap.size} 条`;

    const mig = s.migrations || {};
    el.migrationStatusBox.textContent =
      `调度算法锁定：${StudyCore.FSRS_LIB_VERSION}（目标保持率 90%，每日新卡默认 5 张） / 数据结构版本 v${StudyCore.SCHEMA_VERSION} / 旧版数据迁移：${mig.legacyV1Done ? `已完成（${mig.migratedAt || ''}）` : '尚未执行'}`;

    if (el.aboutCreditsList) {
      el.aboutCreditsList.textContent = '';
      (JP.CURATED_V02_EXAMPLES || []).forEach((ex) => {
        if (!ex.sourceUrl) return;
        const a = document.createElement('a');
        a.href = ex.sourceUrl;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.textContent = `#${ex.tatoebaId || ex.materialId} (${ex.speaker || 'Tatoeba'})`;
        el.aboutCreditsList.appendChild(a);
      });
    }
  }

  async function exportFullBackupAction() {
    try {
      toast('正在打包本机学习数据与个人音频切片...');
      const entries = AudioStore ? await AudioStore.listAllEntries() : [];
      const encodedAudio = [];
      for (const item of entries) {
        const b64 = await blobToBase64(item.blob);
        encodedAudio.push({
          key: item.key,
          meta: item.meta,
          mimeType: (item.meta && item.meta.mimeType) || item.blob.type || 'audio/wav',
          base64: b64,
        });
      }
      const payload = StudyCore.buildFullBackupPayload(st.studyState, encodedAudio, st.v02Prefs, st.customPack);
      const dayStr = StudyCore.getLocalDayKey(new Date());
      downloadJson(payload, `Hitokoto_个人学习数据备份_${dayStr}.json`);
      toast(`已导出完整备份（含 ${encodedAudio.length} 条音频与 ${st.studyState.cards.length} 张复习卡）`);
    } catch (err) {
      toast(`备份导出失败：${err && err.message ? err.message : '未知错误'}`);
    }
  }

  async function handleImportBackupFile(file) {
    if (!file) return;
    try {
      const txt = await file.text();
      const check = StudyCore.validateAndPreviewBackup(txt, st.studyState);
      if (!check.ok) {
        toast(check.error);
        return;
      }
      st.pendingBackupPayload = check.payload;
      const p = check.preview;
      el.backupPreviewContent.textContent =
        `导出时间：${p.exportedAt || '未知'} / 算法版本：${p.algorithmVersion}。` +
        `将恢复：片段 ${p.scenes} 条、知识点 ${p.points} 个、复习卡 ${p.cards} 张、有效复习记录 ${p.effectiveLogs} 条（含已撤销 ${p.undoneLogs} 条）、个人音频 ${p.audioFiles} 条。` +
        `与当前本机重合：片段 ${p.conflictScenes} 条、复习卡 ${p.conflictCards} 张。确认后将替换当前本机学习进度。`;
      el.backupModal.hidden = false;
    } catch (_) {
      toast('读取备份文件失败，原库未改动');
    }
  }

  async function confirmRestoreBackupAction() {
    const payload = st.pendingBackupPayload;
    if (!payload) return;
    try {
      let restoredAudio = 0;
      for (const af of (payload.audioFiles || [])) {
        const blob = base64ToBlob(af.base64, af.mimeType);
        const r = await AudioStore.saveClip(af.key, blob, af.meta || { mimeType: af.mimeType });
        if (r.meta) st.clipMetaMap.set(af.key, r.meta);
        if (r.status === 'persisted' || r.status === 'memory_only') restoredAudio++;
      }
      const commitRes = await StudyStore.commitState(payload.state);
      if (!commitRes.ok) {
        toast('恢复学习状态写入失败，原库保持不变');
        return;
      }
      st.studyState = payload.state;
      if (payload.prefs) {
        st.v02Prefs = Object.assign(st.v02Prefs, payload.prefs);
        saveV02Prefs();
      }
      if (payload.customPack) {
        st.customPack = payload.customPack;
        saveCustomPack();
      }
      st.pendingBackupPayload = null;
      el.backupModal.hidden = true;
      updateDueBadges();
      renderHome();
      refreshLibraryViews();
      toast(`已恢复完整学习数据（含 ${restoredAudio} 条音频与 ${st.studyState.cards.length} 张卡片）`);
    } catch (err) {
      toast(`恢复失败：${err && err.message ? err.message : '未知错误'}`);
    }
  }

  // ==================== 查阅工具：五十音、拍调（P0-3 未知态不画图）、动词 ====================
  function renderKanaSection() {
    el.kanaGroupSeg.querySelectorAll('[data-kg]').forEach((b) => b.classList.toggle('is-active', b.getAttribute('data-kg') === st.kanaGroup));
    el.kanaScriptSeg.querySelectorAll('[data-ks]').forEach((b) => b.classList.toggle('is-active', b.getAttribute('data-ks') === st.kanaScript));
    el.btnKanaQuiz.textContent = st.kanaQuizMode ? '返回五十音表' : '闪电听辨测验';
    el.btnKanaQuiz.classList.toggle('is-coral', st.kanaQuizMode);
    el.kanaInfo.hidden = st.kanaQuizMode;
    el.kanaGridWrap.hidden = st.kanaQuizMode;
    el.kanaQuizWrap.hidden = !st.kanaQuizMode;

    if (st.kanaQuizMode) {
      renderKanaQuiz();
      return;
    }

    const rows = st.kanaGroup === 'seion' ? JP.KANA_SEION_ROWS
      : (st.kanaGroup === 'dakuon' ? JP.KANA_DAKUON_ROWS : JP.KANA_YOON_ROWS);
    const cols = st.kanaGroup === 'yoon' ? 3 : 5;

    el.kanaGridWrap.textContent = '';

    // 仅在拗音页且仍存在缺失真人录音的拗音时，展示一行低视觉权重说明；补齐清空后自动隐藏
    // 异常降级状态由独立的 #kana-fallback-status 承载，与缺失清单解耦
    const missingYoonCount = JP && JP.MISSING_KANA_AUDIO ? JP.MISSING_KANA_AUDIO.size : 0;
    if (st.kanaGroup === 'yoon' && missingYoonCount > 0) {
      const noticeRow = document.createElement('div');
      noticeRow.id = 'kana-fallback-notice';
      noticeRow.className = 'kana-fallback-notice';
      const noticeText = document.createElement('span');
      noticeText.textContent = '部分拗音暂用系统朗读';
      noticeRow.appendChild(noticeText);
      el.kanaGridWrap.appendChild(noticeRow);
    }

    const table = document.createElement('div');
    table.className = 'kana-table';

    rows.forEach((row) => {
      const rowEl = document.createElement('div');
      rowEl.className = 'kana-row';
      rowEl.style.gridTemplateColumns = `42px repeat(${cols}, minmax(0, 1fr))`;

      const tag = document.createElement('div');
      tag.className = 'kana-row-tag';
      tag.textContent = row.row || row.rowName || '';
      rowEl.appendChild(tag);

      (row.items || row.cells || []).forEach((cell) => {
        if (!cell) {
          const empty = document.createElement('div');
          empty.className = 'kana-cell is-empty';
          rowEl.appendChild(empty);
          return;
        }
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'kana-cell';
        btn.dataset.kanaHira = cell.hira;
        const miss = st.kanaMissMap[cell.hira] || 0;
        if (miss > 0) btn.classList.add('has-miss');
        if (st.kanaSpeakingHira === cell.hira) btn.classList.add('is-speaking');

        const mainGlyph = document.createElement('span');
        mainGlyph.className = 'kana-glyph';
        mainGlyph.textContent = st.kanaScript === 'kata' ? cell.kata : cell.hira;
        btn.appendChild(mainGlyph);

        if (st.kanaScript === 'both') {
          const subGlyph = document.createElement('span');
          subGlyph.className = 'kana-sub-glyph';
          subGlyph.textContent = cell.kata;
          btn.appendChild(subGlyph);
        }
        const rom = document.createElement('span');
        rom.className = 'kana-romaji';
        rom.textContent = cell.romaji;
        btn.appendChild(rom);

        btn.addEventListener('click', () => {
          playKanaAudio(cell);
          el.kanaInfo.textContent = `${cell.hira} / ${cell.kata} [${cell.romaji}]：${cell.origin}。${cell.tip}`;
          table.querySelectorAll('.kana-cell.is-selected').forEach((n) => n.classList.remove('is-selected'));
          btn.classList.add('is-selected');
        });
        rowEl.appendChild(btn);
      });
      table.appendChild(rowEl);
    });
    el.kanaGridWrap.appendChild(table);
  }

  function pickWeightedKana(pool) {
    let total = 0;
    const weights = pool.map((k) => {
      const w = 1 + (st.kanaMissMap[k.hira] || 0) * 2.5;
      total += w;
      return w;
    });
    let r = Math.random() * total;
    for (let i = 0; i < pool.length; i++) {
      r -= weights[i];
      if (r <= 0) return pool[i];
    }
    return pool[0];
  }

  function nextKanaQuizQuestion() {
    clearTimeout(kanaQuizNextTimer);
    kanaQuizNextTimer = null;
    const pool = JP.getFlatKanaList(st.kanaGroup);
    const target = pickWeightedKana(pool);
    const opts = [target];
    while (opts.length < 4 && opts.length < pool.length) {
      const cand = pool[Math.floor(Math.random() * pool.length)];
      if (!opts.some((x) => x.hira === cand.hira)) opts.push(cand);
    }
    opts.sort(() => Math.random() - 0.5);
    st.kanaQuizTarget = target;
    st.kanaQuizOptions = opts;
    st.kanaQuizHintShown = false;
    renderKanaQuiz();
    playKanaAudio(target);
  }

  function renderKanaQuiz() {
    if (!st.kanaQuizTarget) { nextKanaQuizQuestion(); return; }
    const t = st.kanaQuizTarget;
    el.kanaQuizWrap.textContent = '';

    const head = document.createElement('div');
    head.className = 'quiz-head';
    const stat = document.createElement('span');
    stat.textContent = `听音选假名：正确 ${st.kanaQuizScore} / ${st.kanaQuizTotal}`;
    const replayBtn = document.createElement('button');
    replayBtn.type = 'button';
    replayBtn.id = 'btn-kana-quiz-replay';
    replayBtn.className = 'pill-btn is-coral';
    replayBtn.textContent = '重播读音';
    replayBtn.addEventListener('click', () => playKanaAudio(t));
    head.append(stat, replayBtn);

    // 默认隐藏目标罗马字，用户须听读音作答；提供按需「查看读音提示」入口
    const promptRow = document.createElement('div');
    promptRow.className = 'quiz-prompt quiz-prompt-row';
    const promptText = document.createElement('span');
    promptText.id = 'kana-quiz-prompt-text';
    promptText.textContent = '听读音，选出对应的假名';
    const hintBtn = document.createElement('button');
    hintBtn.type = 'button';
    hintBtn.id = 'btn-kana-quiz-hint';
    hintBtn.className = 'home-assist-btn';
    hintBtn.textContent = '查看读音提示';
    const hintReveal = document.createElement('span');
    hintReveal.id = 'kana-quiz-hint-text';
    hintReveal.className = 'quiz-hint-reveal';
    hintReveal.hidden = !st.kanaQuizHintShown;
    if (st.kanaQuizHintShown) {
      hintReveal.textContent = `读音提示：[${t.romaji}]`;
      hintBtn.hidden = true;
    }
    hintBtn.addEventListener('click', () => {
      st.kanaQuizHintShown = true;
      hintReveal.textContent = `读音提示：[${t.romaji}]`;
      hintReveal.hidden = false;
      hintBtn.hidden = true;
    });
    promptRow.append(promptText, hintBtn, hintReveal);

    const grid = document.createElement('div');
    grid.className = 'quiz-options';
    const fb = document.createElement('div');
    fb.className = 'quiz-feedback';

    const optBtns = [];
    st.kanaQuizOptions.forEach((opt) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'quiz-opt-btn';
      btn.dataset.kanaHira = opt.hira;
      btn.textContent = st.kanaScript === 'kata' ? opt.kata : (st.kanaScript === 'both' ? `${opt.hira} / ${opt.kata}` : opt.hira);
      btn.addEventListener('click', () => {
        if (grid.dataset.answered) return;
        grid.dataset.answered = '1';
        hintBtn.disabled = true;
        st.kanaQuizTotal++;
        if (opt.hira === t.hira) {
          st.kanaQuizScore++;
          if (st.kanaMissMap[t.hira] > 0) { st.kanaMissMap[t.hira]--; saveMissMap(); }
          btn.classList.add('is-correct');
          fb.textContent = `正确：${t.hira} / ${t.kata} [${t.romaji}]（${t.origin}）`;
        } else {
          st.kanaMissMap[t.hira] = (st.kanaMissMap[t.hira] || 0) + 1;
          saveMissMap();
          btn.classList.add('is-wrong');
          const rightBtn = optBtns.find((b) => b.dataset.kanaHira === t.hira);
          if (rightBtn) rightBtn.classList.add('is-correct');
          fb.textContent = `正确答案：${t.hira} / ${t.kata} [${t.romaji}]（${t.origin}）`;
        }
        clearTimeout(kanaQuizNextTimer);
        kanaQuizNextTimer = setTimeout(() => {
          kanaQuizNextTimer = null;
          if (st.kanaQuizMode && isKanaViewActive()) nextKanaQuizQuestion();
        }, 1300);
      });
      optBtns.push(btn);
      grid.appendChild(btn);
    });

    el.kanaQuizWrap.append(head, promptRow, grid, fb);
  }

  let pairCompareSeqId = 0;

  function playSynthesizedPitchAsync(label, morae, levels, particleLevel) {
    return new Promise((resolve) => {
      if (!Demo || !Core || !morae || morae.length === 0) { resolve(); return; }
      const pack = Demo.buildCustomPitchPractice(label, morae, levels, particleLevel, '');
      const wav = Core.encodeWav16(pack.samples, pack.sampleRate);
      const blob = new Blob([wav], { type: 'audio/wav' });
      stopLocalPlayer();
      const url = URL.createObjectURL(blob);
      const a = new Audio(url);
      activeAudioPlayer = a;
      activeAudioUrl = url;
      a.onended = () => {
        if (activeAudioUrl === url) {
          URL.revokeObjectURL(url);
          activeAudioUrl = null;
          activeAudioPlayer = null;
        }
        resolve();
      };
      a.onerror = () => resolve();
      a.play().catch(() => resolve());
    });
  }

  async function playMinimalPairSequence(items) {
    const playable = (items || []).filter((it) => JP.parseAccentValue(it.accent) !== null);
    if (playable.length === 0) {
      toast('这一组词条声调尚未确认，暂不播放音高走向');
      return;
    }
    const mySeq = ++pairCompareSeqId;
    for (let i = 0; i < playable.length; i++) {
      if (mySeq !== pairCompareSeqId) return;
      const it = playable[i];
      const acc = JP.parseAccentValue(it.accent);
      const lexState = JP.createPitchStateFromLexiconItem(it, getAllPitchLexicon());
      applyPitchStateObject(lexState);
      renderPitchSection();
      const pat = JP.computePitchPattern(lexState.morae, lexState.accent);
      toast(`音高走向对比（${i + 1}/${playable.length}）：${it.kanji} ${acc}型（${it.meaning}）`);
      await playSynthesizedPitchAsync(it.kanji, pat.morae, pat.levels, pat.particleLevel);
      if (mySeq !== pairCompareSeqId) return;
      if (i < playable.length - 1) {
        await new Promise((r) => setTimeout(r, 420));
      }
    }
  }

  let pitchComposing = false;

  function applyPitchStateObject(ps) {
    if (!ps) return;
    st.pitchText = ps.inputText || '';
    st.pitchKana = ps.kana || '';
    st.pitchKanji = ps.surface && ps.surface !== ps.kana ? ps.surface : '';
    st.pitchMeaning = ps.meaning || '';
    st.pitchAccent = JP.parseAccentValue(ps.accent);
    st.pitchAccentSource = ps.accentSource || 'unconfirmed';
    st.pitchCandidates = Array.isArray(ps.candidates) ? ps.candidates : [];
    st.pitchStatus = ps.status || (st.pitchKana ? 'kana_ready' : 'empty');
  }

  function getCurrentPitchStateObject() {
    const morae = st.pitchKana ? JP.splitMorae(st.pitchKana) : [];
    return {
      status: st.pitchStatus,
      inputText: st.pitchText,
      surface: st.pitchKanji || st.pitchText,
      kana: st.pitchKana,
      morae,
      accent: st.pitchAccent,
      accentSource: st.pitchAccentSource,
      meaning: st.pitchMeaning,
      candidates: st.pitchCandidates || [],
    };
  }

  function handlePitchManualInput(rawVal) {
    pairCompareSeqId += 1;
    const nextState = JP.createPitchStateFromInput(rawVal, getAllPitchLexicon());
    applyPitchStateObject(nextState);
    renderPitchSection({ skipInputWrite: true });
  }

  function renderPitchSection(renderOpts) {
    const ro = renderOpts || {};
    if (!ro.skipInputWrite && !pitchComposing && el.pitchInput.value !== st.pitchText) {
      el.pitchInput.value = st.pitchText;
    }

    const morae = st.pitchKana ? JP.splitMorae(st.pitchKana) : [];
    const n = morae.length;
    const parsedAcc = n > 0 ? JP.parseAccentValue(st.pitchAccent) : null;
    const effectiveAcc = (parsedAcc !== null && parsedAcc >= 0 && parsedAcc <= n) ? parsedAcc : null;
    if (effectiveAcc !== st.pitchAccent) {
      st.pitchAccent = effectiveAcc;
      if (effectiveAcc === null) st.pitchAccentSource = 'unconfirmed';
    }
    const source = effectiveAcc === null ? 'unconfirmed' : (st.pitchAccentSource || 'unconfirmed');
    const isVerified = source === 'verified_dict' && effectiveAcc !== null;
    const isManualSim = source === 'manual_sim' && effectiveAcc !== null;
    const hasRawText = String(st.pitchText || '').trim().length > 0;
    const isKanjiBlocked = hasRawText && n === 0;

    // 读音主角区：普通读音播放与声调模拟保持独立，输入汉字或待确认词仍可直接听读音
    if (el.pitchWordHead) {
      if (!hasRawText) {
        el.pitchWordHead.textContent = '输入假名开始听读音';
      } else if (st.pitchKanji && st.pitchKana && st.pitchKanji !== st.pitchKana) {
        el.pitchWordHead.textContent = `${st.pitchKanji} / ${st.pitchKana}`;
      } else {
        el.pitchWordHead.textContent = st.pitchText;
      }
    }
    if (el.pitchWordMeaning) {
      el.pitchWordMeaning.textContent = st.pitchMeaning || '';
      el.pitchWordMeaning.hidden = !st.pitchMeaning;
    }
    if (el.pitchAudioOrigin) {
      const hasSpeech = typeof window !== 'undefined' && ('speechSynthesis' in window);
      el.pitchAudioOrigin.textContent = hasSpeech
        ? '合成读音（系统日语语音）'
        : '当前浏览器不支持系统朗读';
    }
    if (el.btnPitchSpeak) {
      el.btnPitchSpeak.disabled = !hasRawText;
    }

    // 声调编号栏：未确认假名读音时暂停选型，不按汉字字符生造拍数
    el.pitchAccentBar.textContent = '';
    if (n > 0) {
      const unkBtn = document.createElement('button');
      unkBtn.type = 'button';
      unkBtn.className = 'mini-pill' + (effectiveAcc === null ? ' is-active-toggle' : '');
      unkBtn.textContent = '待确认';
      unkBtn.addEventListener('click', () => {
        applyPitchStateObject(JP.setPitchManualAccent(getCurrentPitchStateObject(), null));
        renderPitchSection({ skipInputWrite: true });
      });
      el.pitchAccentBar.appendChild(unkBtn);

      for (let a = 0; a <= n; a++) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'mini-pill' + (a === effectiveAcc ? ' is-active-toggle' : '');
        btn.dataset.pitchAcc = String(a);
        btn.textContent = a === 0 ? '0型 平板' : (a === 1 ? '1型 头高' : (a === n ? `${a}型 尾高` : `${a}型 中高`));
        btn.addEventListener('click', () => {
          applyPitchStateObject(JP.setPitchManualAccent(getCurrentPitchStateObject(), a));
          renderPitchSection({ skipInputWrite: true });
        });
        el.pitchAccentBar.appendChild(btn);
      }
    }

    const pat = JP.computePitchPattern(morae, effectiveAcc);
    const hasKanjiInInput = hasRawText && JP.containsKanji(st.pitchText);
    if (!hasRawText) {
      el.pitchTypeTitle.textContent = '输入假名后可查看拍数与声调';
    } else if (isKanjiBlocked) {
      el.pitchTypeTitle.textContent = st.pitchCandidates.length > 0
        ? '检测到汉字，请先选择读音'
        : (hasKanjiInInput ? '读音待确认，请补充纯假名' : '请输入日语假名');
    } else if (pat.unknown) {
      el.pitchTypeTitle.textContent = `共 ${n} 拍 / 声调待确认`;
    } else if (isVerified) {
      el.pitchTypeTitle.textContent = `共 ${n} 拍 / ${pat.typeName}（词典已核验）`;
    } else {
      el.pitchTypeTitle.textContent = `共 ${n} 拍 / ${pat.typeName}（手动模拟预览）`;
    }

    el.pitchSvgBox.textContent = '';

    if (!hasRawText) {
      const msg = document.createElement('div');
      msg.className = 'empty-tip';
      msg.textContent = '输入日语假名（如 あめ / がっこう / ありがとう），或从下方词库选择词条查看拍数与声调。';
      el.pitchSvgBox.appendChild(msg);
      el.pitchNote.textContent = '';
      el.btnPitchSynth.disabled = true;
      el.btnPitchSendStage.disabled = true;
    } else if (isKanjiBlocked) {
      const box = document.createElement('div');
      box.className = 'pitch-reading-prompt';
      const tip = document.createElement('p');
      tip.className = 'empty-tip';
      if (st.pitchCandidates.length > 0) {
        tip.textContent = `「${st.pitchText}」含汉字，未确认读音前不按字数计拍或绘图。请点选下方本地词典读音，或直接改输纯假名：`;
        box.appendChild(tip);
        const candWrap = document.createElement('div');
        candWrap.className = 'pitch-candidate-row';
        st.pitchCandidates.forEach((cand) => {
          const cBtn = document.createElement('button');
          cBtn.type = 'button';
          cBtn.className = 'home-outline-btn pitch-candidate-btn';
          const accLabel = cand.accent === null ? '声调待确认' : `${cand.accent}型`;
          cBtn.textContent = `${cand.kanji}（${cand.kana}）${accLabel}${cand.meaning ? ` / ${cand.meaning}` : ''}`;
          cBtn.addEventListener('click', () => selectPitchLexiconItem(cand, 'speak'));
          candWrap.appendChild(cBtn);
        });
        box.appendChild(candWrap);
      } else {
        tip.textContent = hasKanjiInInput
          ? `「${st.pitchText}」含未确认读音的汉字，本地词典暂未收录，暂停计拍与绘图。请补充纯假名（如 きょう / がっこう）后再查看拍数与声调。`
          : `「${st.pitchText}」不是纯假名，暂不计拍与绘图。请直接输入日语平假名或片假名（如 あめ / スーパー）后再查看拍数与声调。`;
        box.appendChild(tip);
      }
      el.pitchSvgBox.appendChild(box);
      el.pitchNote.textContent = '普通读音播放保持独立，你仍可点上方「听读音」听系统朗读。';
      el.btnPitchSynth.disabled = true;
      el.btnPitchSendStage.disabled = true;
    } else if (pat.unknown) {
      const box = document.createElement('div');
      box.className = 'pitch-reading-prompt';
      const moraeLine = document.createElement('div');
      moraeLine.className = 'pitch-morae-preview';
      moraeLine.setAttribute('lang', 'ja');
      moraeLine.textContent = `逐拍拆解（${n} 拍）：${morae.join(' / ')}`;
      const msg = document.createElement('p');
      msg.className = 'empty-tip';
      msg.textContent = '该词声调待确认，暂不绘制确定曲线、不合成推测式标准声调，也暂不发送至跟读区。你可直接点上方「听读音」，或点声调编号进行手动模拟预览。';
      box.append(moraeLine, msg);

      if (st.pitchCandidates.length > 0) {
        const refLabel = document.createElement('div');
        refLabel.className = 'pitch-aux-hint';
        refLabel.textContent = '本地词典中存在同假名已核验词条，可按词义点选确认：';
        const candWrap = document.createElement('div');
        candWrap.className = 'pitch-candidate-row';
        st.pitchCandidates.forEach((cand) => {
          const cBtn = document.createElement('button');
          cBtn.type = 'button';
          cBtn.className = 'home-outline-btn pitch-candidate-btn';
          const accLabel = cand.accent === null ? '待确认' : `${cand.accent}型`;
          cBtn.textContent = `${cand.kanji}（${cand.kana}）${accLabel}${cand.meaning ? ` / ${cand.meaning}` : ''}`;
          cBtn.addEventListener('click', () => selectPitchLexiconItem(cand, 'speak'));
          candWrap.appendChild(cBtn);
        });
        box.append(refLabel, candWrap);
      }
      el.pitchSvgBox.appendChild(box);
      el.pitchNote.textContent = '来源：待确认（新输入词默认待确认，绝不沿用上一词声调或自动归为 0 型）。';
      el.btnPitchSynth.disabled = true;
      el.btnPitchSendStage.disabled = true;
    } else {
      el.pitchSvgBox.innerHTML = buildPitchSvg(pat);
      el.pitchNote.textContent = isVerified
        ? `来源：本地词典已核验。高低走向：${pat.levels.join('-')}（接助词「が」为 ${pat.particleLevel}）`
        : `来源：用户手动模拟预览（非词典标准结论）。模拟走向：${pat.levels.join('-')}（接助词「が」为 ${pat.particleLevel}）；仅词典已核验词条可作为标准发送至跟读区。`;
      el.btnPitchSynth.disabled = false;
      // 需求 8 / 9：手动模拟允许预览听音高走向，但绝不作为已核验标准发送到跟读区
      el.btnPitchSendStage.disabled = !isVerified;
    }

    renderPitchLexicon();
  }

  function buildPitchSvg(pat) {
    if (!pat || pat.unknown || !pat.morae || pat.morae.length === 0) return '';
    const count = pat.morae.length;
    const step = 54;
    const padX = 36;
    const w = Math.max(260, padX * 2 + count * step);
    const h = 112;
    const yH = 30;
    const yL = 68;

    const pts = pat.morae.map((m, i) => ({
      x: padX + i * step,
      y: pat.levels[i] === 'H' ? yH : yL,
      label: m,
      lv: pat.levels[i],
    }));
    const px = padX + count * step;
    const py = pat.particleLevel === 'H' ? yH : yL;

    const polyPoints = pts.map((p) => `${p.x},${p.y}`).join(' ');
    const last = pts[pts.length - 1];

    let nodesSvg = '';
    pts.forEach((p, idx) => {
      const isDrop = idx === pat.dropAfter;
      nodesSvg += `
        <circle cx="${p.x}" cy="${p.y}" r="6.5" fill="${isDrop ? 'var(--accent)' : 'var(--bg-ambient)'}" stroke="var(--accent)" stroke-width="2.4" />
        <text x="${p.x}" y="${p.y - 13}" text-anchor="middle" font-size="10.5" font-weight="600" fill="${p.lv === 'H' ? 'var(--accent)' : 'var(--ink-muted)'}">${p.lv}</text>
        <text x="${p.x}" y="100" text-anchor="middle" font-size="14.5" font-weight="600" fill="var(--ink)">${p.label}</text>
      `;
    });

    nodesSvg += `
      <line x1="${last.x}" y1="${last.y}" x2="${px}" y2="${py}" stroke="var(--ink-muted)" stroke-width="2" stroke-dasharray="4 4" />
      <circle cx="${px}" cy="${py}" r="5.5" fill="none" stroke="var(--ink-muted)" stroke-width="1.8" />
      <text x="${px}" y="${py - 12}" text-anchor="middle" font-size="10.5" fill="var(--ink-muted)">${pat.particleLevel}</text>
      <text x="${px}" y="100" text-anchor="middle" font-size="13" fill="var(--ink-muted)">(が)</text>
    `;

    return `
      <svg class="pitch-diagram-svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="日语拍调折线图">
        <line x1="16" y1="${yH}" x2="${w - 16}" y2="${yH}" stroke="var(--border)" stroke-dasharray="3 4" />
        <line x1="16" y1="${yL}" x2="${w - 16}" y2="${yL}" stroke="var(--border)" stroke-dasharray="3 4" />
        <polyline points="${polyPoints}" fill="none" stroke="var(--accent)" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" />
        ${nodesSvg}
      </svg>
    `;
  }

  function selectPitchLexiconItem(item, playMode) {
    pairCompareSeqId += 1;
    const lexState = JP.createPitchStateFromLexiconItem(item, getAllPitchLexicon());
    applyPitchStateObject(lexState);
    renderPitchSection();
    if (playMode === 'contour' && lexState.accent !== null && lexState.morae.length > 0) {
      const pat = JP.computePitchPattern(lexState.morae, lexState.accent);
      playSynthesizedPitch(item.kanji || lexState.kana, pat.morae, pat.levels, pat.particleLevel);
    } else {
      speakJp(lexState.kana || item.kanji || '', 0.9);
    }
  }

  function renderPitchLexicon() {
    el.pitchLexiconWrap.textContent = '';
    const q = st.pitchSearch.trim().toLowerCase();
    const list = getAllPitchLexicon().filter((it) => {
      if (!q) return true;
      return `${it.kanji}${it.kana}${it.meaning}${it.group || ''}${it.note || ''}`.toLowerCase().includes(q);
    });

    if (list.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-tip';
      empty.textContent = '没有匹配的词条，也可以直接在上方输入假名听读音。';
      el.pitchLexiconWrap.appendChild(empty);
      return;
    }

    // 按相同假名自动聚合同音异调最小对立对（>= 2 个词条为一组）
    const byKana = new Map();
    list.forEach((it) => {
      const key = String(it.kana || '').trim();
      if (!byKana.has(key)) byKana.set(key, []);
      byKana.get(key).push(it);
    });

    const pairGroups = [];
    const singleItems = [];
    byKana.forEach((items, kana) => {
      if (items.length >= 2) pairGroups.push({ kana, items });
      else singleItems.push(items[0]);
    });

    const CHEVRON_SVG = '<svg class="pitch-pair-chevron" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>';

    pairGroups.forEach((grp) => {
      const isOpen = !!q || st.pitchOpenPairKana === grp.kana;
      const box = document.createElement('div');
      box.className = 'pitch-pair-group' + (isOpen ? ' is-open' : '');

      const summary = document.createElement('button');
      summary.type = 'button';
      summary.className = 'pitch-pair-summary';
      summary.setAttribute('aria-expanded', isOpen ? 'true' : 'false');

      const left = document.createElement('div');
      left.className = 'pitch-pair-summary-left';
      const kanaSpan = document.createElement('span');
      kanaSpan.className = 'pitch-pair-kana';
      kanaSpan.setAttribute('lang', 'ja');
      kanaSpan.textContent = grp.kana;
      const wordsSpan = document.createElement('span');
      wordsSpan.className = 'pitch-pair-words';
      wordsSpan.setAttribute('lang', 'ja');
      wordsSpan.textContent = grp.items.map((x) => x.kanji).join(' / ');
      left.append(kanaSpan, wordsSpan);

      const right = document.createElement('span');
      right.className = 'pitch-pair-summary-right';
      right.innerHTML = `<span>${grp.items.length} 词对比</span>${CHEVRON_SVG}`;

      summary.append(left, right);
      summary.addEventListener('click', () => {
        st.pitchOpenPairKana = st.pitchOpenPairKana === grp.kana ? '' : grp.kana;
        renderPitchLexicon();
      });
      box.appendChild(summary);

      if (isOpen) {
        const body = document.createElement('div');
        body.className = 'pitch-pair-body';

        const toolbar = document.createElement('div');
        toolbar.className = 'pitch-pair-toolbar';
        const hint = document.createElement('span');
        hint.className = 'pitch-aux-hint';
        hint.textContent = '点词条可听读音，或按顺序听整组高低落差对比';
        const seqBtn = document.createElement('button');
        seqBtn.type = 'button';
        seqBtn.className = 'home-assist-btn';
        seqBtn.textContent = '依次对比听音高走向';
        seqBtn.addEventListener('click', () => playMinimalPairSequence(grp.items));
        toolbar.append(hint, seqBtn);
        body.appendChild(toolbar);

        grp.items.forEach((item) => {
          const acc = JP.parseAccentValue(item.accent);
          const active = st.pitchAccentSource === 'verified_dict'
            && st.pitchKana === item.kana
            && st.pitchAccent === acc
            && (!st.pitchKanji || st.pitchKanji === item.kanji);
          const row = document.createElement('div');
          row.className = 'pitch-pair-member' + (active ? ' is-active' : '');

          const info = document.createElement('div');
          info.className = 'pitch-member-info';

          const head = document.createElement('div');
          head.className = 'pitch-member-head';
          const strong = document.createElement('strong');
          strong.setAttribute('lang', 'ja');
          strong.textContent = item.kanji;
          const badge = document.createElement('span');
          badge.className = 'lex-acc';
          badge.textContent = acc === null ? '待确认' : `${acc}型`;
          const mean = document.createElement('span');
          mean.className = 'pitch-member-mean';
          mean.textContent = item.meaning;
          head.append(strong, badge, mean);
          info.appendChild(head);

          const noteText = item.needsAccentReview
            ? `${item.note || ''}（历史记录，建议复核声调）`
            : (item.note || '');
          if (noteText) {
            const note = document.createElement('div');
            note.className = 'pitch-member-note';
            note.textContent = noteText;
            info.appendChild(note);
          }

          const actions = document.createElement('div');
          actions.className = 'pitch-member-actions';
          const speakBtn = document.createElement('button');
          speakBtn.type = 'button';
          speakBtn.className = 'home-assist-btn';
          speakBtn.textContent = '听读音';
          speakBtn.addEventListener('click', () => selectPitchLexiconItem(item, 'speak'));

          const contourBtn = document.createElement('button');
          contourBtn.type = 'button';
          contourBtn.className = 'home-assist-btn';
          contourBtn.textContent = '听走向';
          contourBtn.disabled = acc === null;
          contourBtn.addEventListener('click', () => selectPitchLexiconItem(item, 'contour'));

          actions.append(speakBtn, contourBtn);
          row.append(info, actions);
          body.appendChild(row);
        });

        box.appendChild(body);
      }

      el.pitchLexiconWrap.appendChild(box);
    });

    if (singleItems.length > 0) {
      const details = document.createElement('details');
      details.className = 'pitch-other-details';
      if (q || pairGroups.length === 0) details.open = true;

      const sum = document.createElement('summary');
      sum.className = 'pitch-other-summary';
      sum.textContent = `更多常用词条（${singleItems.length} 词）`;
      details.appendChild(sum);

      const flatList = document.createElement('div');
      flatList.className = 'pitch-flat-list';
      singleItems.forEach((item) => {
        const acc = JP.parseAccentValue(item.accent);
        const active = st.pitchAccentSource === 'verified_dict'
          && st.pitchKana === item.kana
          && st.pitchAccent === acc
          && (!st.pitchKanji || st.pitchKanji === item.kanji);
        const row = document.createElement('div');
        row.className = 'pitch-flat-row' + (active ? ' is-active' : '');

        const main = document.createElement('div');
        main.className = 'pitch-flat-main';
        const strong = document.createElement('strong');
        strong.setAttribute('lang', 'ja');
        strong.textContent = item.kanji;
        const kana = document.createElement('span');
        kana.className = 'pitch-flat-kana';
        kana.setAttribute('lang', 'ja');
        kana.textContent = item.kana;
        const badge = document.createElement('span');
        badge.className = 'lex-acc';
        badge.textContent = acc === null ? '待确认' : `${acc}型`;
        const mean = document.createElement('span');
        mean.className = 'pitch-flat-mean';
        mean.textContent = item.meaning;
        main.append(strong, kana, badge, mean);

        const actions = document.createElement('div');
        actions.className = 'pitch-member-actions';
        const speakBtn = document.createElement('button');
        speakBtn.type = 'button';
        speakBtn.className = 'home-assist-btn';
        speakBtn.textContent = '听读音';
        speakBtn.addEventListener('click', () => selectPitchLexiconItem(item, 'speak'));
        actions.appendChild(speakBtn);

        row.append(main, actions);
        flatList.appendChild(row);
      });

      details.appendChild(flatList);
      el.pitchLexiconWrap.appendChild(details);
    }
  }

  function renderVerbSection() {
    el.verbInput.value = st.verbText;
    el.verbGroupSelect.value = st.verbGroup;
    el.btnVerbQuiz.textContent = st.verbQuizMode ? '返回活用推导' : '动词变形自测';
    el.btnVerbQuiz.classList.toggle('is-coral', st.verbQuizMode);
    el.verbStudyWrap.hidden = st.verbQuizMode;
    el.verbQuizWrap.hidden = !st.verbQuizMode;

    if (st.verbQuizMode) {
      renderVerbQuiz();
      return;
    }

    el.verbFormsGrid.textContent = '';
    try {
      const res = JP.conjugateVerb(st.verbText, st.verbGroup);
      el.verbMeta.textContent = `辞书形「${res.dict}」判定为：${res.groupLabel}`;
      res.forms.forEach((f) => {
        const box = document.createElement('div');
        box.className = 'verb-form-card';
        const head = document.createElement('div');
        head.className = 'vf-head';
        const strong = document.createElement('strong');
        strong.textContent = f.name;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'mini-pill';
        btn.textContent = '朗读';
        btn.addEventListener('click', () => speakJp(f.result, 0.88));
        head.append(strong, btn);

        const resEl = document.createElement('div');
        resEl.className = 'vf-result';
        resEl.textContent = f.result;
        const usageEl = document.createElement('div');
        usageEl.className = 'vf-usage';
        usageEl.textContent = f.usage;
        const ruleEl = document.createElement('div');
        ruleEl.className = 'vf-rule';
        ruleEl.textContent = f.rule;

        box.append(head, resEl, usageEl, ruleEl);
        el.verbFormsGrid.appendChild(box);
      });
    } catch (err) {
      el.verbMeta.textContent = err.message;
    }

    el.verbPresetsWrap.textContent = '';
    getAllVerbs().forEach((v) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'mini-pill' + (st.verbText === v.kana ? ' is-active-toggle' : '');
      b.textContent = `${v.kanji} (${v.meaning})`;
      b.addEventListener('click', () => {
        st.verbText = v.kana;
        st.verbGroup = v.group;
        renderVerbSection();
        speakJp(v.kana, 0.88);
      });
      el.verbPresetsWrap.appendChild(b);
    });
  }

  function nextVerbQuiz() {
    const verbs = getAllVerbs();
    const v = verbs[Math.floor(Math.random() * verbs.length)];
    const conj = JP.conjugateVerb(v.kana, v.group);
    const targetForms = conj.forms.filter((f) => ['masu', 'te', 'ta', 'nai', 'potential'].includes(f.key));
    const f = targetForms[Math.floor(Math.random() * targetForms.length)];
    const wrong = [
      v.kana.slice(0, -1) + 'て',
      v.kana.slice(0, -1) + 'ない',
      v.kana.slice(0, -1) + 'ます',
      v.kana.slice(0, -1) + 'んで',
      v.kana.slice(0, -1) + 'って',
    ].filter((x) => x !== f.result);
    const opts = [f.result, ...Array.from(new Set(wrong)).slice(0, 3)].sort(() => Math.random() - 0.5);
    st.verbQuizQ = { v, conj, f, opts };
    renderVerbQuiz();
  }

  function renderVerbQuiz() {
    if (!st.verbQuizQ) { nextVerbQuiz(); return; }
    const { v, conj, f, opts } = st.verbQuizQ;
    el.verbQuizWrap.textContent = '';

    const head = document.createElement('div');
    head.className = 'quiz-head';
    const stat = document.createElement('span');
    stat.textContent = `动词变形自测：正确 ${st.verbQuizScore} / ${st.verbQuizTotal}`;
    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'mini-pill';
    nextBtn.textContent = '换一题';
    nextBtn.addEventListener('click', nextVerbQuiz);
    head.append(stat, nextBtn);

    const prompt = document.createElement('div');
    prompt.className = 'quiz-prompt';
    prompt.textContent = `「${v.kanji}（${v.kana} / ${v.meaning}）」的 ${f.name} 是？`;

    const grid = document.createElement('div');
    grid.className = 'quiz-options';
    const fb = document.createElement('div');
    fb.className = 'quiz-feedback';

    opts.forEach((txt) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'quiz-opt-btn';
      btn.textContent = txt;
      btn.addEventListener('click', () => {
        if (grid.dataset.answered) return;
        grid.dataset.answered = '1';
        st.verbQuizTotal++;
        if (txt === f.result) {
          st.verbQuizScore++;
          btn.classList.add('is-correct');
          fb.textContent = `正确：${f.rule}（${conj.groupLabel}）`;
        } else {
          btn.classList.add('is-wrong');
          fb.textContent = `正确答案是「${f.result}」：${f.rule}`;
        }
        speakJp(f.result, 0.88);
        setTimeout(nextVerbQuiz, 1400);
      });
      grid.appendChild(btn);
    });

    el.verbQuizWrap.append(head, prompt, grid, fb);
  }

  // ==================== 资料库：全部句卡库、查词（P0-3）与内容包 ====================
  function renderScenesSection() {
    const all = getAllScenes();
    const cats = ['全部', ...Array.from(new Set(all.map((s) => s.category)))];
    if (!cats.includes(st.sceneCat)) st.sceneCat = '全部';

    el.sceneCatBar.textContent = '';
    cats.forEach((c) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mini-pill' + (st.sceneCat === c ? ' is-active-toggle' : '');
      btn.textContent = c;
      btn.addEventListener('click', () => { st.sceneCat = c; renderScenesSection(); });
      el.sceneCatBar.appendChild(btn);
    });

    const q = st.sceneQuery.trim().toLowerCase();
    const list = all.filter((s) => {
      if (st.sceneCat !== '全部' && s.category !== st.sceneCat) return false;
      if (!q) return true;
      return `${s.jp}${s.kana}${s.romaji || ''}${s.zh}${s.tip || ''}`.toLowerCase().includes(q);
    });

    el.sceneListWrap.textContent = '';
    if (list.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-tip';
      empty.textContent = '暂无匹配句卡。';
      el.sceneListWrap.appendChild(empty);
      return;
    }

    list.forEach((s) => {
      const row = document.createElement('article');
      row.className = 'scene-row';
      const clipKey = JP.makeSceneClipKey(s);
      const clipMeta = clipKey ? st.clipMetaMap.get(clipKey) : null;

      const head = document.createElement('div');
      head.className = 'scene-head';
      const catTag = document.createElement('span');
      catTag.className = 'scene-cat-tag';
      catTag.textContent = `${s.category}${clipMeta ? ` / 真人音频 ${clipMeta.durationSec || ''}s` : ''}`;

      const btns = document.createElement('div');
      btns.className = 'scene-btns';

      const readBtn = document.createElement('button');
      readBtn.type = 'button';
      readBtn.className = 'mini-pill';
      readBtn.textContent = clipMeta ? '播音频' : '朗读';
      readBtn.addEventListener('click', async () => {
        if (clipMeta) {
          const rec = await AudioStore.getClip(clipKey);
          if (rec && rec.blob) { playRealClipBlob(rec.blob, 1.0); return; }
        }
        speakJp(s.jp, 0.94);
      });

      const bindBtn = document.createElement('button');
      bindBtn.type = 'button';
      bindBtn.className = 'mini-pill';
      bindBtn.textContent = clipMeta ? '重绑音频' : '绑真人音频';
      bindBtn.addEventListener('click', () => {
        st.pendingBindTarget = { type: 'scene', key: clipKey };
        el.fileSceneAudio.click();
      });

      const stageBtn = document.createElement('button');
      stageBtn.type = 'button';
      stageBtn.className = 'mini-pill';
      stageBtn.textContent = '送入精听';
      stageBtn.addEventListener('click', async () => {
        if (clipMeta) {
          const rec = await AudioStore.getClip(clipKey);
          if (rec && rec.blob) {
            setMainView('listen');
            await window.ShadowAppBridge.loadRealAudioClip({
              key: clipKey,
              title: s.jp.slice(0, 14),
              note: `${s.jp}\n${s.zh}`,
              hint: s.tip || '',
              blob: rec.blob,
            });
            return;
          }
        }
        const pAcc = JP.parseAccentValue(s.pitchAccent);
        if (pAcc === null) {
          toast('该句无绑定原声且声调待确认，请先绑定音频再送入精听');
          return;
        }
        const morae = JP.splitMorae(s.pitchKana || (s.kana || '').slice(0, 8));
        const pat = JP.computePitchPattern(morae, pAcc);
        if (pat.unknown) {
          toast('声调待确认，请先绑定原声');
          return;
        }
        sendPitchToMainStage(`${s.pitchKana || s.jp.slice(0, 8)}（${s.zh}）`, pat, `${s.jp}（${s.tip || ''}）`);
      });

      btns.append(readBtn, bindBtn, stageBtn);
      head.append(catTag, btns);

      const jpEl = document.createElement('div');
      jpEl.className = 'scene-jp';
      jpEl.textContent = s.jp;

      const zhEl = document.createElement('div');
      zhEl.className = 'scene-zh';
      zhEl.textContent = s.zh;

      row.append(head, jpEl);
      if (s.kana) {
        const kEl = document.createElement('div');
        kEl.className = 'scene-kana';
        kEl.textContent = s.kana;
        row.appendChild(kEl);
      }
      row.appendChild(zhEl);

      if ((s.breakdown && s.breakdown.length > 0) || s.tip) {
        const det = document.createElement('details');
        det.className = 'scene-details';
        const sum = document.createElement('summary');
        sum.textContent = '展开拆解与提示';
        det.appendChild(sum);
        if (Array.isArray(s.breakdown) && s.breakdown.length > 0) {
          const ul = document.createElement('ul');
          ul.className = 'scene-bd-list';
          s.breakdown.forEach((b) => {
            const li = document.createElement('li');
            const stEl = document.createElement('strong');
            stEl.textContent = b.word || '';
            const em = document.createElement('em');
            em.textContent = b.role || '';
            const sp = document.createElement('span');
            sp.textContent = b.meaning || '';
            li.append(stEl, em, sp);
            ul.appendChild(li);
          });
          det.appendChild(ul);
        }
        if (s.tip) {
          const tipP = document.createElement('p');
          tipP.className = 'scene-tip';
          tipP.textContent = s.tip;
          det.appendChild(tipP);
        }
        row.appendChild(det);
      }

      el.sceneListWrap.appendChild(row);
    });
  }

  function sendPitchToMainStage(label, pat, hint) {
    if (!pat || pat.unknown) {
      toast('声调待确认，暂不生成推测式声调曲线');
      return;
    }
    if (!window.ShadowAppBridge || !window.ShadowAppBridge.loadCustomPack) return;
    const customPack = Demo.buildCustomPitchPractice(label, pat.morae, pat.levels, pat.particleLevel, hint);
    window.ShadowAppBridge.loadCustomPack(customPack);
    setMainView('lab');
    toast(`已将「${label}」合成拍调送入语调跟读实验室`);
  }

  function renderPackStats() {
    el.packStats.textContent =
      `资料库词条：声调词 ${getAllPitchLexicon().length} / 动词 ${getAllVerbs().length} / 句卡 ${getAllScenes().length} / 已订阅源 ${st.subscriptions.length}`;
    el.btnToggleAutoSync.textContent = `启动自动同步：${st.autoSync ? '开' : '关'}`;
  }

  function renderSubscriptions() {
    el.subList.textContent = '';
    if (st.subscriptions.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-tip';
      empty.textContent = '暂无已订阅的远程内容包。';
      el.subList.appendChild(empty);
      return;
    }
    st.subscriptions.forEach((sub) => {
      const row = document.createElement('div');
      row.className = 'sub-row';
      const info = document.createElement('div');
      info.className = 'sub-info';
      const strong = document.createElement('strong');
      strong.textContent = sub.name;
      const urlSpan = document.createElement('span');
      urlSpan.textContent = sub.url;
      info.append(strong, urlSpan);

      const act = document.createElement('div');
      act.className = 'sub-group';
      const syncBtn = document.createElement('button');
      syncBtn.type = 'button';
      syncBtn.className = 'mini-pill';
      syncBtn.textContent = '立即同步';
      syncBtn.addEventListener('click', () => fetchAndSubscribe(sub.url, false, sub.name));

      const rmBtn = document.createElement('button');
      rmBtn.type = 'button';
      rmBtn.className = 'mini-pill';
      rmBtn.textContent = '取消订阅';
      rmBtn.addEventListener('click', () => {
        st.subscriptions = st.subscriptions.filter((x) => x.url !== sub.url);
        saveSubscriptions();
        renderSubscriptions();
        renderPackStats();
      });

      act.append(syncBtn, rmBtn);
      row.append(info, act);
      el.subList.appendChild(row);
    });
  }

  async function loadBuiltinPacksManifest() {
    if (!el.builtinPacksRow) return;
    try {
      const res = await fetch('./packs/manifest.json', { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      const packs = Array.isArray(data.packs) ? data.packs : [];
      el.builtinPacksRow.textContent = '';
      packs.forEach((p) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'mini-pill';
        btn.textContent = `+ ${p.name}`;
        btn.title = p.desc || p.url;
        btn.addEventListener('click', () => fetchAndSubscribe(p.url, false, p.name));
        el.builtinPacksRow.appendChild(btn);
      });
    } catch (_) {
      el.builtinPacksRow.textContent = '离线模式：仍可使用本机已有词库或导入本地 .json 内容包。';
    }
  }

  function mergePackPayload(rawJson, silent) {
    try {
      const res = JP.mergeCustomPacks(st.customPack, rawJson);
      st.customPack = res.merged;
      saveCustomPack();
      if (st.mainView === 'library') refreshLibraryViews();
      if (!silent) {
        toast(res.addedTotal > 0
          ? `已合并内容包，新增 ${res.addedTotal} 条（个人进度未受影响）`
          : '内容包已存在，无新增条目');
      }
      return { ok: true, addedTotal: res.addedTotal, name: (typeof rawJson === 'object' && rawJson.name) || '' };
    } catch (err) {
      if (!silent) toast(`内容包解析失败：${err.message}`);
      return { ok: false, addedTotal: 0 };
    }
  }

  async function fetchAndSubscribe(urlStr, silent, fallbackName) {
    const u = String(urlStr || '').trim();
    if (!u) { if (!silent) toast('请输入远程 JSON 网址'); return false; }
    try {
      localStorage.setItem(REMOTE_URL_KEY, u);
      const res = await fetch(u, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const txt = await res.text();
      const merged = mergePackPayload(txt, silent);
      if (!merged.ok) return false;
      st.subscriptions = JP.upsertSubscription(st.subscriptions, {
        url: u,
        name: merged.name || fallbackName || u.split('/').pop(),
        lastSyncedAt: new Date().toISOString(),
        lastAdded: merged.addedTotal,
      });
      saveSubscriptions();
      renderSubscriptions();
      renderPackStats();
      return true;
    } catch (err) {
      if (!silent) toast(`拉取失败：${err.message}`);
      return false;
    }
  }

  async function syncAllSubscriptions(silent) {
    if (st.subscriptions.length === 0) {
      if (!silent) toast('暂无已订阅的远程源');
      return;
    }
    let totalAdded = 0;
    let okCount = 0;
    for (const sub of st.subscriptions.slice()) {
      try {
        const res = await fetch(sub.url, { cache: 'no-store' });
        if (!res.ok) continue;
        const txt = await res.text();
        const merged = mergePackPayload(txt, true);
        if (merged.ok) {
          okCount++;
          totalAdded += merged.addedTotal;
        }
      } catch (_) {}
    }
    if (!silent) {
      toast(totalAdded > 0 ? `已同步 ${okCount} 个订阅源，新增 ${totalAdded} 条` : `已同步 ${okCount} 个订阅源，已是最新`);
    }
  }

  function renderOfflineDictFallback(q) {
    const hits = JP.searchOfflineLibrary(q, getAllPitchLexicon(), getAllVerbs(), getAllScenes());
    el.dictResults.textContent = '';
    if (hits.length === 0) {
      const tip = document.createElement('div');
      tip.className = 'empty-tip';
      tip.textContent = `当前未联网或在线查词暂不可用，本机库暂未检索到「${q}」。`;
      el.dictResults.appendChild(tip);
      return;
    }
    hits.forEach((it) => {
      const card = document.createElement('div');
      card.className = 'dict-row';
      const main = document.createElement('div');
      main.className = 'dict-main';
      const line1 = document.createElement('div');
      const stEl = document.createElement('strong');
      stEl.textContent = it.word;
      const readEl = document.createElement('span');
      readEl.className = 'dict-reading';
      readEl.textContent = ` ${it.reading || ''}`;
      line1.append(stEl, readEl);
      const gloss = document.createElement('div');
      gloss.className = 'dict-gloss';
      gloss.textContent = it.gloss;
      main.append(line1, gloss);

      const act = document.createElement('div');
      act.className = 'dict-actions';
      const spk = document.createElement('button');
      spk.type = 'button';
      spk.className = 'mini-pill';
      spk.textContent = '朗读';
      spk.addEventListener('click', () => speakJp(it.reading || it.word, 0.9));
      act.appendChild(spk);

      card.append(main, act);
      el.dictResults.appendChild(card);
    });
  }

  async function lookupOnlineDict() {
    const q = el.dictQuery.value.trim();
    if (!q) { toast('请输入要查询的日语词'); return; }
    el.dictResults.textContent = '正在查询...';
    try {
      const res = await fetch(`/api/jp-lookup?q=${encodeURIComponent(q)}`, {
        referrerPolicy: 'same-origin',
      });
      if (res.status === 429) {
        toast('查词太频繁了，请稍等片刻再试（下方先展示离线词库匹配）');
        renderOfflineDictFallback(q);
        return;
      }
      if (!res.ok) { renderOfflineDictFallback(q); return; }
      const data = await res.json();
      if (!data.ok || !Array.isArray(data.items) || data.items.length === 0) {
        renderOfflineDictFallback(q);
        return;
      }
      el.dictResults.textContent = '';
      data.items.forEach((it) => {
        const card = document.createElement('div');
        card.className = 'dict-row';

        const main = document.createElement('div');
        main.className = 'dict-main';
        const line1 = document.createElement('div');
        const stEl = document.createElement('strong');
        stEl.textContent = it.word;
        const readEl = document.createElement('span');
        readEl.className = 'dict-reading';
        readEl.textContent = ` ${it.reading || ''}`;
        line1.append(stEl, readEl);
        if (it.jlpt) {
          const jEl = document.createElement('span');
          jEl.className = 'dict-jlpt';
          jEl.textContent = it.jlpt;
          line1.appendChild(jEl);
        }
        const gloss = document.createElement('div');
        gloss.className = 'dict-gloss';
        gloss.textContent = `${it.gloss}（声调待确认）`;
        main.append(line1, gloss);

        const acts = document.createElement('div');
        acts.className = 'dict-actions';

        const spkBtn = document.createElement('button');
        spkBtn.type = 'button';
        spkBtn.className = 'mini-pill';
        spkBtn.textContent = '朗读';
        spkBtn.addEventListener('click', () => speakJp(it.reading || it.word, 0.9));

        const saveWordBtn = document.createElement('button');
        saveWordBtn.type = 'button';
        saveWordBtn.className = 'mini-pill';
        saveWordBtn.textContent = '+ 收入资料库';
        saveWordBtn.addEventListener('click', () => {
          // P0-3：未知声调严格存 null，绝不写 0 伪装平板型；无音频仅存资料库不直接建盲听卡
          const m = mergePackPayload({
            name: '查词收入',
            pitch: [{
              kanji: it.word,
              kana: it.reading || it.word,
              accent: null,
              accentSource: 'lookup_unknown',
              meaning: it.gloss.slice(0, 48),
              group: it.jlpt || '查词资料库',
              note: `在线查词收入（${it.pos || ''}，声调待确认）`,
            }],
          }, true);
          if (m.addedTotal > 0) {
            toast('已收入资料库（声调记为待确认），关联原声后可建盲听卡');
          } else {
            toast('资料库中已有该词的明确条目，未覆盖或重复写入');
          }
        });

        acts.append(spkBtn, saveWordBtn);

        if (it.verbGroup) {
          const vbBtn = document.createElement('button');
          vbBtn.type = 'button';
          vbBtn.className = 'mini-pill';
          vbBtn.textContent = '+ 动词库';
          vbBtn.addEventListener('click', () => {
            mergePackPayload({
              name: '查词动词',
              verbs: [{ kanji: it.word, kana: it.reading || it.word, group: it.verbGroup, meaning: it.gloss.slice(0, 28), tip: `${it.jlpt || ''} 在线查词收入` }],
            });
          });
          acts.appendChild(vbBtn);
        }

        card.append(main, acts);
        el.dictResults.appendChild(card);
      });
    } catch (_) {
      renderOfflineDictFallback(q);
    }
  }

  // ==================== 旧版幂等迁移与启动初始化 ====================
  async function runLegacyMigrationCheck(showToastMsg) {
    const legacyNotes = loadJson(LEGACY_NOTES_KEY, {});
    const mig = StudyCore.migrateLegacyV1Data(st.studyState, {
      customPack: st.customPack,
      savedNotes: legacyNotes,
      clipMetaMap: st.clipMetaMap,
    });
    const changed = mig.migratedScenes > 0 || mig.cleanedUnknownAccents > 0 || mig.flaggedUnverifiedKana > 0 || !st.studyState.migrations.legacyV1Done;
    if (changed) {
      st.customPack = mig.cleanedCustomPack;
      saveCustomPack();
      const cr = await StudyStore.commitState(mig.state);
      if (cr.ok) st.studyState = mig.state;
    }
    if (showToastMsg) {
      toast(`迁移核查完成：新增迁移 ${mig.migratedScenes} 条片段、修正历史未知声调 ${mig.cleanedUnknownAccents} 条、标记待核对假名 ${mig.flaggedUnverifiedKana} 条`);
      renderBackupPane();
    }
  }

  async function initApp() {
    refreshJaVoice();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.onvoiceschanged = refreshJaVoice;
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
          clearKanaFallbackState(true);
          stopLocalPlayer();
        }
      });
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', () => {
        clearKanaFallbackState(true);
        stopLocalPlayer();
      });
    }

    if (AudioStore) {
      try { st.clipMetaMap = await AudioStore.listAllMeta(); } catch (_) {}
    }

    const loaded = await StudyStore.loadState();
    st.studyState = loaded.state || StudyCore.createEmptyStudyState();
    await runLegacyMigrationCheck(false);

    if (window.ShadowAppBridge && window.ShadowAppBridge.applyPreset) {
      window.ShadowAppBridge.applyPreset(st.v02Prefs.preset);
    }

    el.remoteUrlInput.value = localStorage.getItem(REMOTE_URL_KEY) || '';
    loadBuiltinPacksManifest();
    if (st.autoSync && st.subscriptions.length > 0 && st.env.online) {
      syncAllSubscriptions(true);
    }

    // 恢复自由精听轻量状态（不复制音频、不自动开麦）
    if (st.v02Prefs.freeStudyState) {
      st.studyLevel = st.v02Prefs.freeStudyState.level || 'all';
      st.studySelectedId = st.v02Prefs.freeStudyState.selectedId || '';
      st.studyBlind = !!st.v02Prefs.freeStudyState.blind;
      st.studyLoop = !!st.v02Prefs.freeStudyState.loop;
      st.studyRate = st.v02Prefs.freeStudyState.rate || 1.0;
    }

    // 监听网络切换实时更新首页提示
    window.addEventListener('online', () => { st.env.online = true; if (st.mainView === 'home') renderHome(); });
    window.addEventListener('offline', () => { st.env.online = false; if (st.mainView === 'home') renderHome(); });

    // 首次打开直接进入「带我学一句」第一步；老用户记住上次选择，不重复进引导
    const hasHistory = !!(
      st.v02Prefs.onboarded ||
      st.v02Prefs.lastSession ||
      (st.studyState.cards && st.studyState.cards.length > 0) ||
      (st.studyState.scenes && st.studyState.scenes.length > 0) ||
      (st.studyState.reviewLogs && st.studyState.reviewLogs.length > 0)
    );
    if (!hasHistory && getGuidedSets().length > 0) {
      st.v02Prefs.studyMode = 'guided';
      st.v02Prefs.guidedSession = createFreshGuidedSession('guided_teru_3', 0);
      saveV02Prefs();
      setMainView('listen');
    } else {
      if (!st.v02Prefs.onboarded) {
        st.v02Prefs.onboarded = true;
        saveV02Prefs();
      }
      setMainView('home');
    }
  }

  // ==================== 事件绑定 ====================
  [el.desktopMainNav, el.mobileBottomNav].forEach((nav) => {
    if (!nav) return;
    nav.querySelectorAll('[data-nav]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.getAttribute('data-nav');
        if (target !== 'listen' && !st.v02Prefs.onboarded) {
          st.v02Prefs.onboarded = true;
          saveV02Prefs();
        }
        setMainView(target);
      });
    });
  });

  if (el.studyModeSeg) {
    el.studyModeSeg.querySelectorAll('[data-study-mode]').forEach((btn) => {
      btn.addEventListener('click', () => setStudyMode(btn.getAttribute('data-study-mode')));
    });
  }

  if (el.btnGuidedExitHome) {
    el.btnGuidedExitHome.addEventListener('click', exitGuidedToHome);
  }

  if (el.btnHomeResumeGuided) {
    el.btnHomeResumeGuided.addEventListener('click', () => {
      st.v02Prefs.studyMode = 'guided';
      saveV02Prefs();
      setMainView('listen');
    });
  }

  function enterGuidedFromHome() {
    const gs = st.v02Prefs.guidedSession;
    const canResume = !!(gs && gs.inProgress && gs.step !== 'summary');
    startGuidedPractice(canResume ? gs.setId : 'guided_teru_3', canResume ? gs.index : 0, {
      reset: !canResume,
      markOnboarded: true,
    });
  }

  if (el.btnHomeFreeStudy) {
    el.btnHomeFreeStudy.addEventListener('click', () => {
      const recent = resolveRecentHomeTarget(st.v02Prefs.lastSession, JP.CURATED_V02_EXAMPLES || []);
      if (!st.homeBrowseExample && recent) {
        resumeLastListenSession();
        return;
      }
      const ex = getCurrentHomeExample();
      if (ex) openExampleInStudy(ex, false);
      else {
        st.v02Prefs.studyMode = 'free';
        saveV02Prefs();
        setMainView('listen');
      }
    });
  }

  el.btnHomePrimary.addEventListener('click', () => {
    const act = el.btnHomePrimary.dataset.action;
    if (act === 'start_review') setMainView('review');
    else if (act === 'start_guided') enterGuidedFromHome();
    else if (act === 'play_home_recent') toggleHomeRecentPlayback();
    else if (act === 'resume_listen') resumeLastListenSession();
    else toggleHomeExamplePlayback();
  });

  el.btnHomeGoListen.addEventListener('click', () => {
    const act = el.btnHomeGoListen.dataset.action;
    if (act === 'start_guided') {
      enterGuidedFromHome();
      return;
    }
    if (act === 'play_home_recent') {
      toggleHomeRecentPlayback();
      return;
    }
    if (act === 'play_home_example') {
      toggleHomeExamplePlayback();
      return;
    }
    const ex = getCurrentHomeExample();
    if (ex) openExampleInStudy(ex, false);
    else setMainView('listen');
  });

  // 精听句集页与二级语调实验室联动事件
  if (el.studyLevelTabs) {
    el.studyLevelTabs.querySelectorAll('[data-level]').forEach((btn) => {
      btn.addEventListener('click', () => {
        stopLocalPlayer();
        st.studyPlaying = false;
        st.postCardBanner = null;
        st.studyLevel = btn.getAttribute('data-level') || 'all';
        const filtered = getFilteredStudyExamples();
        st.studySelectedId = filtered[0] ? filtered[0].materialId : '';
        st.studyBlindRevealed = false;
        persistFreeStudyState();
        renderStudyView();
      });
    });
  }

  if (el.libraryCuratedTabs) {
    el.libraryCuratedTabs.querySelectorAll('[data-lib-level]').forEach((btn) => {
      btn.addEventListener('click', () => {
        st.libraryCuratedLevel = btn.getAttribute('data-lib-level') || 'all';
        renderCuratedExampleList(el.libraryCuratedList);
      });
    });
  }

  if (el.btnHomeDueBanner) {
    el.btnHomeDueBanner.addEventListener('click', () => setMainView('review'));
  }

  if (el.btnStudyPrev) {
    el.btnStudyPrev.addEventListener('click', () => {
      const list = getFilteredStudyExamples();
      if (list.length <= 1) return;
      stopLocalPlayer();
      st.studyPlaying = false;
      st.postCardBanner = null;
      const curIdx = Math.max(0, list.findIndex((x) => x.materialId === st.studySelectedId));
      const prev = list[(curIdx - 1 + list.length) % list.length];
      st.studySelectedId = prev.materialId;
      st.studyBlindRevealed = false;
      persistFreeStudyState();
      recordStudySession(prev);
      renderStudyView();
    });
  }

  if (el.btnStudyNext) {
    el.btnStudyNext.addEventListener('click', () => {
      const list = getFilteredStudyExamples();
      if (list.length <= 1) return;
      stopLocalPlayer();
      st.studyPlaying = false;
      st.postCardBanner = null;
      const curIdx = Math.max(0, list.findIndex((x) => x.materialId === st.studySelectedId));
      const next = list[(curIdx + 1) % list.length];
      st.studySelectedId = next.materialId;
      st.studyBlindRevealed = false;
      persistFreeStudyState();
      recordStudySession(next);
      renderStudyView();
    });
  }

  if (el.btnPostCardDismiss) {
    el.btnPostCardDismiss.addEventListener('click', () => {
      clearTimeout(postCardBannerTimer);
      st.postCardBanner = null;
      renderStudyView();
    });
  }

  if (el.btnPostCardReplay) {
    el.btnPostCardReplay.addEventListener('click', () => {
      clearTimeout(postCardBannerTimer);
      st.postCardBanner = null;
      renderStudyView();
      playStudyExampleAudio(1.0);
    });
  }

  if (el.btnPostCardNext) {
    el.btnPostCardNext.addEventListener('click', () => {
      clearTimeout(postCardBannerTimer);
      st.postCardBanner = null;
      if (el.btnStudyNext && !el.btnStudyNext.disabled) el.btnStudyNext.click();
      else renderStudyView();
    });
  }

  if (el.btnPostCardReview) {
    el.btnPostCardReview.addEventListener('click', () => {
      clearTimeout(postCardBannerTimer);
      st.postCardBanner = null;
      setMainView('review');
    });
  }

  if (el.btnPostCardUndo) {
    el.btnPostCardUndo.addEventListener('click', async () => {
      clearTimeout(postCardBannerTimer);
      const target = st.postCardBanner;
      st.postCardBanner = null;
      if (!target || !target.cardId) { renderStudyView(); return; }
      const undoRes = StudyCore.undoCreateCard(st.studyState, target.cardId);
      if (undoRes.ok) {
        const c2 = await StudyStore.commitState(undoRes.state);
        if (c2.ok) {
          st.studyState = undoRes.state;
          removeDailyCardAdded(target.cardId);
          clearGuidedCardRefs(target.cardId);
          updateDueBadges();
          renderHome();
          renderStudyView();
          toast('已撤销本次建卡，原收藏未受影响');
          return;
        }
      }
      renderStudyView();
    });
  }

  if (el.btnStudyToggleBlind) {
    el.btnStudyToggleBlind.addEventListener('click', () => {
      st.studyBlind = !st.studyBlind;
      st.studyBlindRevealed = false;
      persistFreeStudyState();
      renderStudyView();
    });
  }

  if (el.btnStudyRevealJa) {
    el.btnStudyRevealJa.addEventListener('click', () => {
      st.studyBlindRevealed = true;
      renderStudyView();
    });
  }

  if (el.btnStudyPlay) {
    el.btnStudyPlay.addEventListener('click', () => playStudyExampleAudio());
  }

  if (el.btnStudySlow) {
    el.btnStudySlow.addEventListener('click', () => {
      st.studyRate = st.studyRate < 1 ? 1.0 : 0.75;
      persistFreeStudyState();
      playStudyExampleAudio(st.studyRate);
    });
  }

  if (el.btnStudyLoop) {
    el.btnStudyLoop.addEventListener('click', () => {
      st.studyLoop = !st.studyLoop;
      if (activeAudioPlayer) activeAudioPlayer.loop = st.studyLoop;
      persistFreeStudyState();
      renderStudyView();
    });
  }

  if (el.btnStudyBookmark) {
    el.btnStudyBookmark.addEventListener('click', () => bookmarkFromCuratedExample(getActiveStudyExample()));
  }

  if (el.btnStudyEnroll) {
    el.btnStudyEnroll.addEventListener('click', () => enrollFromCuratedExample(getActiveStudyExample(), null));
  }

  const openLabWithCurrentStudy = () => {
    if (st.mainView === 'listen') {
      const ex = getActiveStudyExample();
      if (ex) {
        openLabFromOrigin(ex, {
          view: 'listen',
          studyMode: 'free',
          level: st.studyLevel,
          materialId: ex.materialId,
          label: '回到刚才那一句',
        });
        return;
      }
    }
    const recent = resolveRecentHomeTarget(st.v02Prefs.lastSession, JP.CURATED_V02_EXAMPLES || []);
    if (recent && recent.matchedEx) {
      openLabFromOrigin(recent.matchedEx, { view: st.mainView, label: '回到刚才页面' });
      return;
    }
    if (recent && recent.matchedScene) {
      st.labReturnContext = { view: st.mainView, label: '回到刚才页面' };
      openSceneInListenStage(recent.matchedScene, false);
      return;
    }
    const fallbackEx = getActiveStudyExample() || (JP.CURATED_V02_EXAMPLES && JP.CURATED_V02_EXAMPLES[0]);
    if (fallbackEx) openLabFromOrigin(fallbackEx, { view: 'listen', studyMode: st.v02Prefs.studyMode, label: '回到精听' });
    else setMainView('lab');
  };
  if (el.btnStudyOpenLab) el.btnStudyOpenLab.addEventListener('click', openLabWithCurrentStudy);
  if (el.btnStudySendLab) el.btnStudySendLab.addEventListener('click', openLabWithCurrentStudy);
  function openImportGuideModal() {
    if (el.importGuideModal) {
      el.importGuideModal.hidden = false;
    } else if (window.ShadowAppBridge && window.ShadowAppBridge.triggerImportMedia) {
      window.ShadowAppBridge.triggerImportMedia();
    }
  }

  if (el.btnStudyImportMedia) {
    el.btnStudyImportMedia.addEventListener('click', openImportGuideModal);
  }
  if (el.btnLabBackStudy) el.btnLabBackStudy.addEventListener('click', returnFromLab);
  if (el.btnToolsOpenLab) el.btnToolsOpenLab.addEventListener('click', openLabWithCurrentStudy);
  if (el.btnQuickLookup) {
    el.btnQuickLookup.addEventListener('click', () => {
      setMainView('library');
      setLibSubTab('tools');
      setToolSubTab('pitch');
      if (el.pitchInput) {
        requestAnimationFrame(() => el.pitchInput.focus());
      }
    });
  }

  if (el.btnCloseImportGuide) el.btnCloseImportGuide.addEventListener('click', () => { el.importGuideModal.hidden = true; });
  if (el.btnImportGuideCancel) el.btnImportGuideCancel.addEventListener('click', () => { el.importGuideModal.hidden = true; });
  if (el.importGuideModal) {
    el.importGuideModal.addEventListener('click', (e) => { if (e.target === el.importGuideModal) el.importGuideModal.hidden = true; });
  }
  if (el.btnImportGuideChoose) {
    el.btnImportGuideChoose.addEventListener('click', () => {
      if (el.importGuideModal) el.importGuideModal.hidden = true;
      if (window.ShadowAppBridge && window.ShadowAppBridge.triggerImportMedia) {
        window.ShadowAppBridge.triggerImportMedia();
      }
    });
  }

  el.btnHomeNextExample.addEventListener('click', () => {
    stopLocalPlayer();
    st.homePlaying = false;
    const wasExampleMode = el.btnHomeGoListen.dataset.action === 'play_home_example';
    if (!wasExampleMode) {
      st.homeBrowseExample = true;
    } else {
      st.homeExampleIdx += 1;
      st.homeBrowseExample = true;
    }
    st.homeDetailsOpen = false;
    st.homeBlindRevealed = false;
    renderHome();
  });

  el.btnHomeResume.addEventListener('click', () => resumeLastListenSession());
  el.btnHomeImport.addEventListener('click', openImportGuideModal);

  el.btnHomeAssistToggle.addEventListener('click', () => {
    st.homeAssistOpen = !st.homeAssistOpen;
    renderHome();
  });

  el.btnHomeRevealJa.addEventListener('click', () => {
    st.homeBlindRevealed = true;
    renderHome();
  });

  el.btnHomeToggleDetails.addEventListener('click', () => {
    st.homeDetailsOpen = !st.homeDetailsOpen;
    renderHome();
  });

  el.presetSelector.querySelectorAll('[data-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      st.v02Prefs.preset = btn.getAttribute('data-preset') === 'experienced' ? 'experienced' : 'beginner';
      st.homeBlindRevealed = false;
      if (st.v02Prefs.preset === 'experienced') st.homeDetailsOpen = false;
      st.homeAssistOpen = false;
      saveV02Prefs();
      if (window.ShadowAppBridge && window.ShadowAppBridge.applyPreset) {
        window.ShadowAppBridge.applyPreset(st.v02Prefs.preset);
      }
      renderHome();
      toast(st.v02Prefs.preset === 'beginner'
        ? '已切换为注音与词解辅助（进度不变）'
        : '已切换为先盲听模式（进度不变）');
    });
  });

  // 复习视图事件
  el.inputDailyNewLimit.addEventListener('change', () => {
    const v = Math.max(0, Math.min(50, Math.trunc(Number(el.inputDailyNewLimit.value) || 0)));
    st.v02Prefs.dailyNewLimit = v;
    saveV02Prefs();
    prepareReviewSession(true);
    renderReview();
    updateDueBadges();
  });

  el.btnReviewUndo.addEventListener('click', undoLastReviewAction);

  // 建卡模态框事件
  el.btnCloseCardModal.addEventListener('click', () => { el.cardModal.hidden = true; });
  el.btnCmCancel.addEventListener('click', () => { el.cardModal.hidden = true; });
  el.cardModal.addEventListener('click', (e) => { if (e.target === el.cardModal) el.cardModal.hidden = true; });
  el.cmTarget.addEventListener('input', () => {
    syncActiveCandidatePill(el.cmTarget.value.trim());
    updateCardModalPreviewAndDup();
  });
  el.cmPrompt.addEventListener('input', () => {
    updateCardModalPreviewAndDup();
    autoResizeCardTextareas();
  });
  el.cmAnswer.addEventListener('input', autoResizeCardTextareas);
  el.cmContrast.addEventListener('input', autoResizeCardTextareas);
  el.formCreateCard.addEventListener('submit', submitCreateCardForm);

  // 备份模态框事件
  el.btnCloseBackupModal.addEventListener('click', () => { el.backupModal.hidden = true; st.pendingBackupPayload = null; });
  el.btnCancelRestoreBackup.addEventListener('click', () => { el.backupModal.hidden = true; st.pendingBackupPayload = null; });
  el.btnConfirmRestoreBackup.addEventListener('click', confirmRestoreBackupAction);
  el.btnExportFullBackup.addEventListener('click', exportFullBackupAction);
  el.btnImportFullBackup.addEventListener('click', () => el.fileImportBackup.click());
  el.fileImportBackup.addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    if (f) handleImportBackupFile(f);
    el.fileImportBackup.value = '';
  });
  el.btnRunMigrationCheck.addEventListener('click', () => runLegacyMigrationCheck(true));
  el.btnVerifyStorageHealth.addEventListener('click', async () => {
    const res = await StudyStore.commitState(st.studyState);
    toast(res.persisted ? '检测通过：IndexedDB 本地持久化正常可用' : `当前存储状态：${res.status}（${res.reason}）`);
  });

  // 资料库子导航与查阅工具事件
  el.subTabs.querySelectorAll('[data-jp-sub]').forEach((btn) => {
    btn.addEventListener('click', () => setLibSubTab(btn.getAttribute('data-jp-sub')));
  });
  el.toolsSubTabs.querySelectorAll('[data-tool-sub]').forEach((btn) => {
    btn.addEventListener('click', () => setToolSubTab(btn.getAttribute('data-tool-sub')));
  });

  el.kanaGroupSeg.querySelectorAll('[data-kg]').forEach((btn) => {
    btn.addEventListener('click', () => {
      clearKanaFallbackState(true);
      stopLocalPlayer();
      st.kanaGroup = btn.getAttribute('data-kg');
      st.kanaQuizTarget = null;
      renderKanaSection();
    });
  });
  el.kanaScriptSeg.querySelectorAll('[data-ks]').forEach((btn) => {
    btn.addEventListener('click', () => { st.kanaScript = btn.getAttribute('data-ks'); renderKanaSection(); });
  });
  el.btnKanaQuiz.addEventListener('click', () => {
    clearKanaFallbackState(true);
    stopLocalPlayer();
    st.kanaQuizMode = !st.kanaQuizMode;
    st.kanaQuizScore = 0; st.kanaQuizTotal = 0; st.kanaQuizTarget = null;
    renderKanaSection();
  });

  el.pitchInput.addEventListener('compositionstart', () => {
    pitchComposing = true;
    // 组合输入开始时即刻清除旧词典核验绑定，避免组合期间继续挂着上一词声调
    if (st.pitchAccentSource !== 'unconfirmed' || st.pitchAccent !== null || st.pitchKanji || st.pitchMeaning) {
      st.pitchKanji = '';
      st.pitchMeaning = '';
      st.pitchAccent = null;
      st.pitchAccentSource = 'unconfirmed';
    }
  });
  el.pitchInput.addEventListener('compositionend', () => {
    pitchComposing = false;
    handlePitchManualInput(el.pitchInput.value);
  });
  el.pitchInput.addEventListener('input', (e) => {
    if (pitchComposing || (e && e.isComposing)) return;
    handlePitchManualInput(el.pitchInput.value);
  });
  el.pitchInput.addEventListener('blur', () => {
    if (pitchComposing) {
      pitchComposing = false;
      handlePitchManualInput(el.pitchInput.value);
    }
  });
  el.pitchSearch.addEventListener('input', () => { st.pitchSearch = el.pitchSearch.value; renderPitchLexicon(); });
  el.btnPitchSynth.addEventListener('click', () => {
    pairCompareSeqId += 1;
    const morae = st.pitchKana ? JP.splitMorae(st.pitchKana) : [];
    const pat = JP.computePitchPattern(morae, st.pitchAccent);
    if (pat.unknown || pat.morae.length === 0) { toast('声调待确认或尚未确认假名读音，暂不播放推测式音高走向'); return; }
    playSynthesizedPitch(st.pitchKana, pat.morae, pat.levels, pat.particleLevel);
  });
  let pitchSpeakBusy = false;

  function setPitchSpeakUI(playing, labelText) {
    pitchSpeakBusy = !!playing;
    if (!el.btnPitchSpeak) return;
    el.btnPitchSpeak.classList.toggle('is-speaking', pitchSpeakBusy);
    el.btnPitchSpeak.setAttribute('aria-busy', pitchSpeakBusy ? 'true' : 'false');
    if (el.pitchSpeakIcon) {
      el.pitchSpeakIcon.innerHTML = pitchSpeakBusy ? ICON_PAUSE_SVG : ICON_PLAY_SVG;
    }
    if (el.pitchSpeakLabel) {
      el.pitchSpeakLabel.textContent = pitchSpeakBusy ? (labelText || '播放中...') : '听读音';
    }
  }

  el.btnPitchSpeak.addEventListener('click', () => {
    pairCompareSeqId += 1;
    if (pitchSpeakBusy) {
      try { if (window.speechSynthesis) window.speechSynthesis.cancel(); } catch (_) {}
      stopLocalPlayer();
      setPitchSpeakUI(false);
      return;
    }
    const targetText = st.pitchKana || st.pitchText;
    if (!targetText) return;
    const morae = st.pitchKana ? JP.splitMorae(st.pitchKana) : [];
    const pat = JP.computePitchPattern(morae, st.pitchAccent);
    const canFallbackSynth = st.pitchAccentSource === 'verified_dict' && !pat.unknown && pat.morae.length > 0;
    speakJp(targetText, 0.9, {
      onStateChange: (phase) => {
        if (phase === 'playing') setPitchSpeakUI(true, '朗读中...');
        else setPitchSpeakUI(false);
      },
      onUnavailable: async (reason) => {
        if (canFallbackSynth) {
          toast(`${reason}，已改播已核验音高走向示意`);
          setPitchSpeakUI(true, '播放中...');
          try {
            await playSynthesizedPitchAsync(targetText, pat.morae, pat.levels, pat.particleLevel);
          } finally {
            setPitchSpeakUI(false);
          }
        } else {
          setPitchSpeakUI(false);
          toast(`${reason}，请在系统设置中安装日语语音包`);
        }
      },
    });
  });
  el.btnPitchSendStage.addEventListener('click', () => {
    const morae = st.pitchKana ? JP.splitMorae(st.pitchKana) : [];
    const pat = JP.computePitchPattern(morae, st.pitchAccent);
    if (st.pitchAccentSource !== 'verified_dict' || pat.unknown || pat.morae.length === 0) {
      toast('仅本地词典已核验声调可作为标准发送至跟读对比');
      return;
    }
    const displayLabel = st.pitchKanji ? `${st.pitchKanji} / ${st.pitchKana}` : st.pitchKana;
    sendPitchToMainStage(`${displayLabel}（${pat.typeName}）`, pat, `词典已核验拍调 ${pat.levels.join('-')}`);
  });

  el.verbInput.addEventListener('input', () => { st.verbText = el.verbInput.value.trim(); renderVerbSection(); });
  el.verbGroupSelect.addEventListener('change', () => { st.verbGroup = el.verbGroupSelect.value; renderVerbSection(); });
  el.btnVerbQuiz.addEventListener('click', () => {
    st.verbQuizMode = !st.verbQuizMode;
    st.verbQuizScore = 0; st.verbQuizTotal = 0; st.verbQuizQ = null;
    renderVerbSection();
  });

  el.sceneSearch.addEventListener('input', () => { st.sceneQuery = el.sceneSearch.value; renderScenesSection(); });
  el.btnExportJpCsv.addEventListener('click', () => {
    const csv = JP.exportJpCardsCsv(getAllScenes());
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = '日语场景句卡_Anki导出.csv';
    a.click();
    URL.revokeObjectURL(url);
    toast(`已导出 ${getAllScenes().length} 条场景句卡 CSV`);
  });

  el.btnDictLookup.addEventListener('click', lookupOnlineDict);
  el.dictQuery.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); lookupOnlineDict(); } });

  el.btnCopyAiPrompt.addEventListener('click', () => copyText(JP.AI_PACK_PROMPT, '已复制内容包模板提示词'));
  el.btnMergePackText.addEventListener('click', () => {
    const raw = el.packJsonInput.value.trim();
    if (!raw) { toast('请先粘贴内容包 JSON'); return; }
    if (mergePackPayload(raw).ok) el.packJsonInput.value = '';
  });
  el.btnImportPackFile.addEventListener('click', () => el.fileImportPack.click());
  el.fileImportPack.addEventListener('change', async (e) => {
    const f = e.target.files && e.target.files[0];
    if (f) {
      try { mergePackPayload(await f.text()); } catch (_) { toast('读取内容包失败'); }
    }
    el.fileImportPack.value = '';
  });
  el.btnExportCustomPack.addEventListener('click', () => {
    const total = st.customPack.pitch.length + st.customPack.verbs.length + st.customPack.scenes.length;
    if (total === 0) { toast('当前没有自定义内容包条目'); return; }
    downloadJson(Object.assign({ name: '我的日语内容包' }, st.customPack), '我的日语内容包.json');
    toast(`已导出 ${total} 条内容包（不含个人复习进度，进度请用「备份我的学习数据」）`);
  });
  el.btnClearCustomPack.addEventListener('click', () => {
    if (!window.confirm('确定清空已导入的内容包吗？你的个人复习卡片与进度不会受影响。')) return;
    st.customPack = { pitch: [], verbs: [], scenes: [] };
    saveCustomPack();
    refreshLibraryViews();
    toast('已清空已导入内容包');
  });

  el.btnFetchRemote.addEventListener('click', () => fetchAndSubscribe(el.remoteUrlInput.value, false));
  el.btnSyncAllSubs.addEventListener('click', () => syncAllSubscriptions(false));
  el.btnToggleAutoSync.addEventListener('click', () => {
    st.autoSync = !st.autoSync;
    saveAutoSyncPref();
    renderPackStats();
  });

  // 音频重绑处理器（支持句卡与缺音频复习卡重新关联）
  el.fileSceneAudio.addEventListener('change', async (e) => {
    const f = e.target.files && e.target.files[0];
    const target = st.pendingBindTarget;
    st.pendingBindTarget = null;
    el.fileSceneAudio.value = '';
    if (!f || !target) return;

    const clipKey = target.clipId || target.key;
    const saveRes = await AudioStore.saveClip(clipKey, f, {
      fileName: f.name,
      mimeType: f.type || 'audio/mpeg',
      audioType: 'user_import',
    });
    if (saveRes.meta) st.clipMetaMap.set(clipKey, saveRes.meta);

    if (target.type === 'review_card') {
      const next = JSON.parse(JSON.stringify(st.studyState));
      const card = (next.cards || []).find((c) => c.cardId === target.cardId);
      if (card) {
        card.clipId = clipKey;
        card.audioType = 'user_import';
      }
      const cr = await StudyStore.commitState(next);
      if (cr.ok) st.studyState = next;
      renderReview();
    } else {
      renderScenesSection();
    }

    toast(saveRes.status === 'persisted'
      ? `已将「${f.name}」保存到本机并完成关联`
      : `音频仅本次可用（${saveRes.reason}），请重试或检查存储空间`);
  });

  // ==================== 暴露给精听舞台的桥接接口 ====================
  window.ShadowJpBridge = {
    openView: setMainView,
    bookmarkStageClip,
    openCreateCardFromStage,
    onStageSessionUpdated: (info) => {
      if (info && (info.exampleId || info.sceneId || info.sourceId)) {
        st.labLoadedSourceId = info.exampleId || info.sceneId || info.sourceId;
      }
      st.v02Prefs.lastSession = info;
      saveV02Prefs();
      if (st.mainView === 'home') renderHome();
    },
    onMicPermissionChange: (perm) => {
      st.env.micPermission = perm;
      if (st.mainView === 'home') renderHome();
    },
    recordShadowPractice: async (rec) => {
      // 跟读记录与 FSRS 复习评分严格分离；拒绝示范与重复尝试；提交失败绝不伪报成功
      const res = StudyCore.appendShadowRecord(st.studyState, rec);
      if (!res || !res.ok) {
        return { ok: false, reason: (res && res.reason) || 'rejected' };
      }
      const cr = await StudyStore.commitState(res.state);
      if (!cr || !cr.ok) {
        return { ok: false, reason: (cr && cr.reason) || 'commit_failed' };
      }
      st.studyState = res.state;
      if (st.mainView === 'library' && st.libSubTab === 'collection') {
        renderCollectionView();
      }
      return { ok: true, record: res.record };
    },
    importPackFile: async (f) => {
      try {
        const res = mergePackPayload(await f.text());
        if (res.ok) {
          setMainView('library');
          setLibSubTab('explore');
        }
      } catch (_) {
        toast('读取 JSON 文件失败');
      }
    },
  };

  initApp();
})();
