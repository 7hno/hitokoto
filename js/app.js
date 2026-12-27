/**
 * 语调叠影精听复读工坊：声学精听剧场主控（v0.2）
 * - 接入 ShadowAudioSession（P0-1 全路径录音释放与独立 AudioContext close）
 * - 主界面移除醒目百分制总分，仅以克制文字显示语调轮廓相似度或建议回听
 * - 支持双起点预设（初学者词块与核对假名 / 听觉经验默认盲听）、精选示例与收藏/建卡分流
 */
(function () {
  'use strict';

  const Core = window.ShadowPitchCore;
  const Demo = window.ShadowDemoSynth;
  const View = window.ShadowCanvasView;
  const QR = window.LivingPadQR;
  const JP = window.ShadowJpCore;
  const AudioSessionMod = window.ShadowAudioSession;

  const PREF_KEY = 'shadow_pitch_lab_prefs_v1';
  const NOTES_KEY = 'shadow_pitch_lab_notes_v1';

  const PALETTE_META = {
    indigo: { label: '和纸靛', light: '#F5F2EB', dark: '#161719' },
    matcha: { label: '若竹绿', light: '#F4F6F3', dark: '#151716' },
    ink: { label: '素墨灰', light: '#F6F5F2', dark: '#151617' },
    wisteria: { label: '淡藤紫', light: '#F6F5F9', dark: '#161519' },
    vermilion: { label: '暖纸朱', light: '#F7F3EC', dark: '#171616' },
  };

  const prefs = loadPrefs();
  const savedNotes = loadNotes();

  const state = {
    sourceId: 'jp-pitch',
    sourceTitle: '',
    audioType: 'synthetic_temp', // 'real_human' | 'user_import' | 'synthetic_temp'
    sourceCredit: '',
    license: '',
    currentExample: null,
    selectedChunkId: '',
    showExampleKana: false,
    showExampleZh: false,
    currentSceneId: '',
    currentClipId: '',
    currentMaterialId: '',
    preset: 'beginner',
    isVideo: false,
    samples: null,
    sampleRate: 24000,
    duration: 0,
    wavePeaks: null,
    segments: [],
    activeIndex: 0,
    refTrack: null,
    compareResult: null,
    compareMode: 'relative',
    speed: 1.0,
    loopSentence: true,
    sensitivity: 0.55,
    onlyStarred: false,
    blindMask: false,
    playTime: 0,
    isPlaying: false,
    isRecording: false,
    livePitchPoints: [],
    liveMedianMidi: 60,
    userPcm: null,
    userSampleRate: 24000,
    userAudioUrl: null,
    userAudioSource: 'none', // 'none' | 'mic_recording' | 'imported_audio' | 'mock_demo'
    userAttemptId: '',
    userAudioLabel: '',
    compareAltActive: false,
    altCompareTimer: null,
    micPermission: 'unknown', // 'unknown' | 'granted' | 'denied'
  };

  let mediaEl = null;
  let mediaObjectUrl = null;
  let userAudioEl = new Audio();
  let decodeAudioCtx = null;
  let playRaf = 0;
  let pitchMetrics = null;
  let waveMetrics = null;
  let toastTimer = null;

  function loadPrefs() {
    try {
      const p = JSON.parse(localStorage.getItem(PREF_KEY) || '{}');
      const themeMode = (p.themeMode === 'dark' || p.themeMode === 'light' || p.themeMode === 'system')
        ? p.themeMode
        : (p.theme === 'dark' || p.theme === 'light' ? p.theme : 'system');
      const palette = PALETTE_META[p.palette] ? p.palette : 'indigo';
      return { themeMode, palette };
    } catch (_) {
      return { themeMode: 'system', palette: 'indigo' };
    }
  }

  function resolveEffectiveTheme() {
    if (prefs.themeMode === 'dark' || prefs.themeMode === 'light') return prefs.themeMode;
    try {
      if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
        return 'dark';
      }
    } catch (_) {}
    return 'light';
  }

  function savePrefs() {
    try { localStorage.setItem(PREF_KEY, JSON.stringify(prefs)); } catch (_) {}
  }

  function loadNotes() {
    try { return JSON.parse(localStorage.getItem(NOTES_KEY) || '{}'); } catch (_) { return {}; }
  }

  function saveNoteForCurrent() {
    const seg = getActiveSegment();
    if (!seg) return;
    if (!savedNotes[state.sourceId]) savedNotes[state.sourceId] = {};
    savedNotes[state.sourceId][state.activeIndex] = {
      note: seg.note || '',
      starred: !!seg.starred,
      lastDiagnosis: seg.lastDiagnosis || '',
    };
    try { localStorage.setItem(NOTES_KEY, JSON.stringify(savedNotes)); } catch (_) {}
  }

  // ==================== DOM 引用 ====================
  const el = {
    metaTheme: document.getElementById('meta-theme-color'),
    audioPlayer: document.getElementById('main-audio'),
    videoWrap: document.getElementById('video-stage-wrap'),
    videoPlayer: document.getElementById('main-video'),
    btnToggleVideo: document.getElementById('btn-toggle-video'),
    demoSelect: document.getElementById('demo-select'),
    demoSelectSheet: document.getElementById('demo-select-sheet'),
    btnImportMedia: document.getElementById('btn-import-media'),
    fileImportMedia: document.getElementById('file-import-media'),
    btnImportSub: document.getElementById('btn-import-sub'),
    btnSImportSub: document.getElementById('btn-s-import-sub'),
    fileImportSub: document.getElementById('file-import-sub'),
    btnExportCsv: document.getElementById('btn-export-csv'),
    btnLanQr: document.getElementById('btn-lan-qr'),
    btnOpenSheet: document.getElementById('btn-open-sheet'),
    btnCloseSheet: document.getElementById('btn-close-sheet'),
    sheetBackdrop: document.getElementById('sheet-backdrop'),
    btnTheme: document.getElementById('btn-theme'),
    themePopover: document.getElementById('theme-popover'),
    themeModeSeg: document.getElementById('theme-mode-seg'),
    themePaletteGrid: document.getElementById('theme-palette-grid'),

    // 字幕、来源与词块区
    sourceTitleDisplay: document.getElementById('source-title-display'),
    audioOriginBadge: document.getElementById('audio-origin-badge'),
    segProgressTag: document.getElementById('seg-progress-tag'),
    noteInput: document.getElementById('note-input'),
    btnBlindMask: document.getElementById('btn-blind-mask'),
    blindMaskLabel: document.getElementById('blind-mask-label'),
    btnStarCurrent: document.getElementById('btn-star-current'),
    btnSaveSceneCard: document.getElementById('btn-save-scene-card'),
    btnEnrollReview: document.getElementById('btn-enroll-review'),
    btnExportWav: document.getElementById('btn-export-wav'),
    refMetaLabel: document.getElementById('ref-meta-label'),

    stageExampleBox: document.getElementById('stage-example-box'),
    stageExampleLicense: document.getElementById('stage-example-license'),
    stageChunkBar: document.getElementById('stage-chunk-bar'),
    stageChunkDetail: document.getElementById('stage-chunk-detail'),
    btnStageToggleKana: document.getElementById('btn-stage-toggle-kana'),
    btnStageToggleZh: document.getElementById('btn-stage-toggle-zh'),
    stageKanaLine: document.getElementById('stage-kana-line'),
    stageZhLine: document.getElementById('stage-zh-line'),

    modeRelativeBtn: document.getElementById('mode-relative'),
    modeAbsoluteBtn: document.getElementById('mode-absolute'),
    modeRelativeM: document.getElementById('mode-relative-m'),
    modeAbsoluteM: document.getElementById('mode-absolute-m'),
    pitchCanvas: document.getElementById('pitch-canvas'),
    waveCanvas: document.getElementById('wave-canvas'),
    scoreMetrics: document.getElementById('score-metrics'),
    scoreDiagnosis: document.getElementById('score-diagnosis'),
    micWarning: document.getElementById('mic-warning'),

    // 悬浮播控台
    btnPrevSeg: document.getElementById('btn-prev-seg'),
    btnPlayPause: document.getElementById('btn-play-pause'),
    btnReplaySeg: document.getElementById('btn-replay-seg'),
    btnNextSeg: document.getElementById('btn-next-seg'),
    btnLoopToggle: document.getElementById('btn-loop-toggle'),
    btnRecord: document.getElementById('btn-record'),
    recordLabel: document.getElementById('record-label'),
    micMeterBar: document.getElementById('mic-meter-bar'),
    btnPlayUser: document.getElementById('btn-play-user'),
    btnAltCompare: document.getElementById('btn-alt-compare'),
    btnMockTest: document.getElementById('btn-mock-test'),
    btnImportRec: document.getElementById('btn-import-rec'),
    fileImportRec: document.getElementById('file-import-rec'),
    speedBtns: document.getElementById('speed-btns'),

    // 横向句子胶片轨
    segCountLabel: document.getElementById('seg-count-label'),
    btnStarFilter: document.getElementById('btn-star-filter'),
    btnSplitSeg: document.getElementById('btn-split-seg'),
    btnMergeSeg: document.getElementById('btn-merge-seg'),
    segList: document.getElementById('seg-list'),

    // Bottom Sheet 抽屉内控件
    sensRange: document.getElementById('sens-range'),
    sensVal: document.getElementById('sens-val'),
    btnSImportMedia: document.getElementById('btn-s-import-media'),
    btnSImportRec: document.getElementById('btn-s-import-rec'),
    btnSExportWav: document.getElementById('btn-s-export-wav'),
    btnSSaveScene: document.getElementById('btn-s-save-scene'),
    btnSEnrollReview: document.getElementById('btn-s-enroll-review'),
    btnSExportCsv: document.getElementById('btn-s-export-csv'),
    btnSSplit: document.getElementById('btn-s-split'),
    btnSMerge: document.getElementById('btn-s-merge'),

    // 扫码与拖拽
    lanModal: document.getElementById('lan-modal'),
    btnCloseLan: document.getElementById('btn-close-lan'),
    lanQrBox: document.getElementById('lan-qr-box'),
    lanUrlInput: document.getElementById('lan-url-input'),
    btnCopyLan: document.getElementById('btn-copy-lan'),
    lanHint: document.getElementById('lan-hint'),
    dropOverlay: document.getElementById('drop-overlay'),
    toast: document.getElementById('toast'),
  };

  // ==================== 通用辅助与 Toast（支持单次撤销动作） ====================
  function showToast(msg, action) {
    if (!el.toast) return;
    el.toast.textContent = '';
    const span = document.createElement('span');
    span.textContent = String(msg || '');
    el.toast.appendChild(span);
    if (action && action.label && typeof action.onClick === 'function') {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'toast-undo-btn';
      btn.textContent = action.label;
      btn.addEventListener('click', () => {
        el.toast.classList.remove('is-visible');
        action.onClick();
      });
      el.toast.appendChild(btn);
    }
    el.toast.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.toast.classList.remove('is-visible'), action ? 3800 : 2200);
  }

  function getActiveSegment() {
    return state.segments[state.activeIndex] || null;
  }

  function getDecodeAudioContext() {
    if (!decodeAudioCtx || decodeAudioCtx.state === 'closed') {
      const AC = window.AudioContext || window.webkitAudioContext;
      decodeAudioCtx = new AC();
    }
    if (decodeAudioCtx.state === 'suspended') {
      decodeAudioCtx.resume().catch(() => {});
    }
    return decodeAudioCtx;
  }

  function suspendDecodeContext() {
    if (decodeAudioCtx && decodeAudioCtx.state === 'running') {
      decodeAudioCtx.suspend().catch(() => {});
    }
  }

  function syncRangePct(input) {
    if (!input) return;
    const min = parseFloat(input.min) || 0;
    const max = parseFloat(input.max) || 100;
    const val = parseFloat(input.value) || 0;
    const pct = max > min ? ((val - min) / (max - min)) * 100 : 50;
    input.style.setProperty('--pct', `${Math.max(0, Math.min(100, pct)).toFixed(1)}%`);
  }

  function applyTheme() {
    const resolved = resolveEffectiveTheme();
    const paletteKey = PALETTE_META[prefs.palette] ? prefs.palette : 'indigo';
    const palInfo = PALETTE_META[paletteKey];
    document.documentElement.setAttribute('data-theme', resolved);
    document.documentElement.setAttribute('data-palette', paletteKey);
    if (el.metaTheme) {
      el.metaTheme.setAttribute('content', resolved === 'dark' ? palInfo.dark : palInfo.light);
    }
    const statusMeta = document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]');
    if (statusMeta) {
      statusMeta.setAttribute('content', resolved === 'dark' ? 'black-translucent' : 'default');
    }
    if (el.btnTheme) {
      const modeDesc = `配色：${palInfo.label} / ${prefs.themeMode === 'system' ? `跟随系统（${resolved === 'dark' ? '深色' : '浅色'}）` : (resolved === 'dark' ? '深色' : '浅色')}`;
      el.btnTheme.title = modeDesc;
      el.btnTheme.setAttribute('aria-label', modeDesc);
    }
    if (el.themeModeSeg) {
      el.themeModeSeg.querySelectorAll('[data-theme-mode]').forEach((btn) => {
        btn.classList.toggle('is-active', btn.getAttribute('data-theme-mode') === prefs.themeMode);
      });
    }
    if (el.themePaletteGrid) {
      el.themePaletteGrid.querySelectorAll('[data-palette-opt]').forEach((btn) => {
        btn.classList.toggle('is-active', btn.getAttribute('data-palette-opt') === paletteKey);
      });
    }
    redrawAllCanvases();
  }

  function closeThemePopover() {
    if (!el.themePopover) return;
    el.themePopover.hidden = true;
    if (el.btnTheme) el.btnTheme.setAttribute('aria-expanded', 'false');
  }

  function toggleThemePopover() {
    if (!el.themePopover) {
      const cur = resolveEffectiveTheme();
      prefs.themeMode = cur === 'dark' ? 'light' : 'dark';
      savePrefs();
      applyTheme();
      return;
    }
    const nextHidden = !el.themePopover.hidden;
    el.themePopover.hidden = nextHidden;
    if (el.btnTheme) el.btnTheme.setAttribute('aria-expanded', nextHidden ? 'false' : 'true');
  }

  function openSheet() { el.sheetBackdrop.hidden = false; }
  function closeSheet() { el.sheetBackdrop.hidden = true; }

  function updateOriginBadgeUI() {
    if (!el.audioOriginBadge) return;
    el.audioOriginBadge.classList.remove('is-human', 'is-synth');
    if (state.audioType === 'real_human') {
      el.audioOriginBadge.textContent = '真人原声';
      el.audioOriginBadge.classList.add('is-human');
    } else if (state.audioType === 'user_import') {
      el.audioOriginBadge.textContent = '本地导入原声';
      el.audioOriginBadge.classList.add('is-human');
    } else {
      el.audioOriginBadge.textContent = '合成示例';
      el.audioOriginBadge.classList.add('is-synth');
    }
  }

  function notifyLastSession() {
    if (!window.ShadowJpBridge || typeof window.ShadowJpBridge.onStageSessionUpdated !== 'function') return;
    const seg = getActiveSegment();
    window.ShadowJpBridge.onStageSessionUpdated({
      sourceId: state.sourceId,
      title: state.sourceTitle,
      audioType: state.audioType,
      exampleId: state.currentExample ? state.currentExample.materialId : '',
      sceneId: state.currentSceneId || '',
      clipId: state.currentClipId || '',
      segIndex: state.activeIndex,
      previewText: seg ? (seg.note || '').split(/\r?\n/)[0] : '',
      updatedAt: new Date().toISOString(),
    });
  }

  // ==================== P0-1 录音会话与全路径音频释放控制器 ====================
  let liveMidis = [];
  const audioSession = AudioSessionMod
    ? AudioSessionMod.createAudioSessionController({
      onBeforeStart: () => {
        pausePlayback();
        stopUserPlayback();
        suspendDecodeContext();
      },
      onRelease: () => {
        state.isRecording = false;
        el.btnRecord.classList.remove('is-recording');
        el.recordLabel.textContent = '跟读';
        el.micMeterBar.style.width = '0%';
        redrawAllCanvases();
      },
      onPageLeave: (reason, hadRec) => {
        pausePlayback();
        stopUserPlayback();
        suspendDecodeContext();
        if (window.speechSynthesis) {
          try { window.speechSynthesis.cancel(); } catch (_) {}
        }
        if (hadRec) {
          showToast('页面切至后台，已自动停止录音并释放麦克风');
        }
      },
    })
    : null;

  if (audioSession) {
    audioSession.attachWindowLifecycle(window, document);
  }

  async function startRecording() {
    if (!audioSession) return;
    el.micWarning.hidden = true;
    liveMidis = [];
    state.livePitchPoints = [];

    const seg = getActiveSegment();
    const maxRecMs = Math.min(16000, Math.max(4500, ((seg ? (seg.end - seg.start) : 3) + 3.5) * 1000));

    el.recordLabel.textContent = '准备中';
    const res = await audioSession.start({
      maxDurationMs: maxRecMs,
      liveTickMs: 60,
      onStarted: () => {
        state.isRecording = true;
        state.micPermission = 'granted';
        el.btnRecord.classList.add('is-recording');
        el.recordLabel.textContent = '停止';
        if (window.ShadowJpBridge && window.ShadowJpBridge.onMicPermissionChange) {
          window.ShadowJpBridge.onMicPermissionChange('granted');
        }
      },
      onFrame: (copy, sr, elapsedSec) => {
        let sum = 0;
        for (let i = 0; i < copy.length; i++) sum += copy[i] * copy[i];
        const rms = Math.sqrt(sum / copy.length);
        el.micMeterBar.style.width = `${Math.min(100, Math.round(rms * 380))}%`;

        const det = Core.yinDetectFrame(copy, sr, 75, 580, 0.18);
        if (det.hz > 0) {
          const midi = Core.hzToMidi(det.hz);
          liveMidis.push(midi);
          const sorted = liveMidis.slice().sort((a, b) => a - b);
          state.liveMedianMidi = sorted[Math.floor(sorted.length / 2)];
          state.livePitchPoints.push({ elapsed: elapsedSec, midi });
        }
      },
      onLiveTick: () => redrawAllCanvases(),
      onStopped: (result) => {
        if (!result || !result.pcm || result.totalSamples < 1024) {
          showToast('录音时间太短，请重新跟读');
          redrawAllCanvases();
          return;
        }
        const attemptId = createShadowAttemptId('mic');
        const analysis = analyzeUserShadowing(result.pcm, result.sampleRate, {
          source: 'mic_recording',
          attemptId,
          sourceLabel: '麦克风跟读',
        });
        commitShadowPracticeAttempt(analysis);
      },
      onCancelled: (info) => {
        if (info && info.reason === 'track_ended') {
          showToast('系统中断了麦克风采集，已安全释放音频资源');
        }
      },
    });

    if (!res.ok) {
      el.recordLabel.textContent = '跟读';
      if (res.reason === 'unsupported') {
        el.micWarning.hidden = false;
        el.micWarning.textContent = '当前环境不支持麦克风采集（需 HTTPS），不影响听原声、查看拆解与盲听自评。';
      } else if (res.reason === 'permission_denied') {
        state.micPermission = 'denied';
        el.micWarning.hidden = false;
        el.micWarning.textContent = '未获得麦克风权限：仍可正常听原声、跟口练习与盲听自评，需要录音时可在系统设置开启。';
        if (window.ShadowJpBridge && window.ShadowJpBridge.onMicPermissionChange) {
          window.ShadowJpBridge.onMicPermissionChange('denied');
        }
      } else if (res.reason === 'init_error') {
        el.micWarning.hidden = false;
        el.micWarning.textContent = '录音设备初始化失败，已自动释放音频通道，请重试。';
      }
    }
  }

  function stopRecording() {
    if (!audioSession) return;
    audioSession.stop('manual_stop');
  }

  function cancelRecording(reason) {
    if (!audioSession) return;
    audioSession.cancel(reason || 'cancelled');
  }

  // ==================== 示例词块互动区（双起点预设共用同一条内容） ====================
  function renderStageExampleUI() {
    const ex = state.currentExample;
    if (!ex || !el.stageExampleBox) {
      if (el.stageExampleBox) el.stageExampleBox.hidden = true;
      return;
    }
    el.stageExampleBox.hidden = false;
    if (el.stageExampleLicense) {
      el.stageExampleLicense.textContent = `来源：${ex.sourceCredit} / 许可：${ex.license}`;
    }

    el.stageChunkBar.textContent = '';
    const chunks = Array.isArray(ex.chunks) ? ex.chunks : [];
    chunks.forEach((ck) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chunk-chip' + (state.selectedChunkId === ck.id ? ' is-active' : '');
      const wordSpan = document.createElement('span');
      wordSpan.textContent = ck.text;
      const roleSpan = document.createElement('span');
      roleSpan.className = 'chunk-role';
      roleSpan.textContent = ck.role || '';
      btn.append(wordSpan, roleSpan);
      btn.addEventListener('click', () => {
        state.selectedChunkId = state.selectedChunkId === ck.id ? '' : ck.id;
        renderStageExampleUI();
        if (state.selectedChunkId === ck.id) {
          playIsolatedChunkAudio(ck);
        }
      });
      el.stageChunkBar.appendChild(btn);
    });

    const activeCk = chunks.find((c) => c.id === state.selectedChunkId);
    if (activeCk) {
      el.stageChunkDetail.hidden = false;
      el.stageChunkDetail.textContent = '';

      const line1 = document.createElement('div');
      const strong = document.createElement('strong');
      strong.textContent = `${activeCk.text}（${activeCk.reading}）`;
      const mean = document.createElement('span');
      const accTxt = activeCk.accent != null ? ` / ${activeCk.accent}型` : ' / 声调待确认';
      mean.textContent = `：${activeCk.meaning}${accTxt}`;
      line1.append(strong, mean);

      const line2 = document.createElement('div');
      line2.textContent = activeCk.contrast || activeCk.answer || '';

      const actRow = document.createElement('div');
      actRow.className = 'sub-group';

      const playWordBtn = document.createElement('button');
      playWordBtn.type = 'button';
      playWordBtn.className = 'mini-pill';
      playWordBtn.textContent = `单听「${activeCk.text}」`;
      playWordBtn.addEventListener('click', () => playIsolatedChunkAudio(activeCk));

      const playFullBtn = document.createElement('button');
      playFullBtn.type = 'button';
      playFullBtn.className = 'mini-pill';
      playFullBtn.textContent = '再听整句';
      playFullBtn.addEventListener('click', () => startPlayback(true));

      const enrollBtn = document.createElement('button');
      enrollBtn.type = 'button';
      enrollBtn.className = 'mini-pill is-active-toggle';
      enrollBtn.textContent = '用此词块建盲听卡';
      enrollBtn.addEventListener('click', () => openEnrollModalFromStage(activeCk));

      actRow.append(playWordBtn, playFullBtn, enrollBtn);
      el.stageChunkDetail.append(line1, line2, actRow);
    } else {
      el.stageChunkDetail.hidden = true;
    }

    el.btnStageToggleKana.textContent = state.showExampleKana ? '收起核对假名' : '显示核对假名';
    el.stageKanaLine.hidden = !state.showExampleKana;
    el.stageKanaLine.textContent = state.showExampleKana ? `核对读音：${ex.kana}` : '';

    el.btnStageToggleZh.textContent = state.showExampleZh ? '收起中文与罗马音' : '展开中文与罗马音';
    el.stageZhLine.hidden = !state.showExampleZh;
    el.stageZhLine.textContent = state.showExampleZh
      ? `中文：${ex.zh}${ex.romaji ? ` / ${ex.romaji}` : ''}`
      : '';
  }

  function playIsolatedChunkAudio(chunk) {
    if (!chunk) return;
    pausePlayback();
    stopUserPlayback();
    // 优先尝试浏览器原生日语朗读播放单词；无原生声音时用拍调合成（仅当声调已知或用中性平缓音节）
    if (typeof window !== 'undefined' && 'speechSynthesis' in window && chunk.reading) {
      try {
        window.speechSynthesis.cancel();
        const utt = new SpeechSynthesisUtterance(chunk.text || chunk.reading);
        utt.lang = 'ja-JP';
        utt.rate = 0.88;
        const voices = window.speechSynthesis.getVoices() || [];
        const jaVoice = voices.find((v) => v.lang && v.lang.toLowerCase().startsWith('ja'));
        if (jaVoice) {
          utt.voice = jaVoice;
          window.speechSynthesis.speak(utt);
          return;
        }
      } catch (_) {}
    }
    if (JP && Demo && chunk.reading) {
      const morae = JP.splitMorae(chunk.reading.split('/')[0]);
      if (morae.length > 0) {
        const levels = chunk.accent != null
          ? JP.computePitchPattern(morae, chunk.accent).levels
          : morae.map((_, i) => (i === 0 ? 'L' : 'H'));
        const pack = Demo.buildCustomPitchPractice(chunk.text, morae, levels, null, '');
        const wav = Core.encodeWav16(pack.samples, pack.sampleRate);
        const url = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }));
        const a = new Audio(url);
        a.onended = () => URL.revokeObjectURL(url);
        a.play().catch(() => URL.revokeObjectURL(url));
      }
    }
  }

  function applyPresetToStage(preset) {
    state.preset = preset === 'experienced' ? 'experienced' : 'beginner';
    if (state.currentExample) {
      const ex = state.currentExample;
      if (state.preset === 'beginner') {
        state.blindMask = false;
        state.showExampleKana = true;
        state.showExampleZh = false;
        const pick = (ex.chunks || []).find((c) => c.beginnerPick) || (ex.chunks || [])[0];
        state.selectedChunkId = pick ? pick.id : '';
      } else {
        state.blindMask = true;
        state.showExampleKana = false;
        state.showExampleZh = false;
        state.selectedChunkId = '';
      }
      renderStageExampleUI();
    } else {
      state.blindMask = state.preset === 'experienced';
    }
    updateSentencePanelUI();
    renderFilmstrip();
  }

  // ==================== 素材加载 ====================
  function loadDemoPack(packId, silentSession) {
    stopAllPlayback();
    cancelRecording('load_demo');
    const pack = Demo.buildDemoPack(packId);
    state.sourceId = pack.id;
    state.sourceTitle = pack.title;
    state.audioType = 'synthetic_temp';
    state.sourceCredit = '内置共振峰合成示范';
    state.license = '项目内置合成';
    state.currentExample = null;
    state.currentSceneId = '';
    state.currentClipId = '';
    state.currentMaterialId = '';
    state.isVideo = false;
    state.samples = pack.samples;
    state.sampleRate = pack.sampleRate;
    state.duration = pack.samples.length / pack.sampleRate;
    state.wavePeaks = Core.buildWaveformPeaks(pack.samples, 480);
    state.compareMode = pack.mode || 'relative';
    updateCompareModeUI();
    updateOriginBadgeUI();

    const wavBytes = Core.encodeWav16(pack.samples, pack.sampleRate);
    attachMediaSource(new Blob([wavBytes], { type: 'audio/wav' }), false);

    const stored = savedNotes[state.sourceId] || {};
    state.segments = pack.presetSegments.map((s, idx) => ({
      start: s.start,
      end: s.end,
      note: (stored[idx] && stored[idx].note) || s.note || '',
      hint: s.hint || '',
      starred: !!(stored[idx] && stored[idx].starred),
      lastDiagnosis: (stored[idx] && stored[idx].lastDiagnosis) || '',
    }));

    el.demoSelect.value = pack.id;
    el.demoSelectSheet.value = pack.id;
    el.sourceTitleDisplay.textContent = state.sourceTitle;
    el.videoWrap.hidden = true;
    el.btnToggleVideo.hidden = true;

    renderStageExampleUI();
    selectSegment(0, false, silentSession);
    renderFilmstrip();
  }

  async function loadCuratedExample(exampleObj, opts) {
    if (!exampleObj) return false;
    stopAllPlayback();
    cancelRecording('load_example');
    const o = opts || {};

    state.sourceId = exampleObj.materialId;
    state.sourceTitle = exampleObj.title || '精选示例';
    state.audioType = exampleObj.audioType || 'synthetic_temp';
    state.sourceCredit = exampleObj.sourceCredit || '';
    state.license = exampleObj.license || '';
    state.currentExample = exampleObj;
    state.currentMaterialId = exampleObj.materialId;
    state.currentSceneId = exampleObj.sceneId;
    state.currentClipId = exampleObj.clipId;
    state.isVideo = false;

    // 优先检查是否存在真人音频 URL 或本地绑定切片，否则生成临时合成音轨并诚实标注
    let loadedBlob = null;
    if (o.realBlob) {
      loadedBlob = o.realBlob;
      state.audioType = 'real_human';
    } else if (exampleObj.audioUrl) {
      try {
        const res = await fetch(exampleObj.audioUrl);
        if (res.ok) {
          loadedBlob = await res.blob();
          state.audioType = 'real_human';
        }
      } catch (_) {}
    }

    if (loadedBlob) {
      const ok = await decodeAndMountBlob(loadedBlob, {
        note: `${exampleObj.jp}\n${exampleObj.zh}`,
        hint: exampleObj.tip || '',
      });
      if (!ok) loadedBlob = null;
    }

    if (!loadedBlob) {
      state.audioType = 'synthetic_temp';
      const kanaForSynth = (exampleObj.pitchKana || exampleObj.kana || '').replace(/[、。！？!?\s]/g, '').slice(0, 14);
      const morae = JP ? JP.splitMorae(kanaForSynth) : ['あ', 'い'];
      const levels = morae.map((_, i) => (i === 0 ? 'L' : (i < Math.max(2, Math.floor(morae.length * 0.65)) ? 'H' : 'L')));
      const synthPack = Demo.buildCustomPitchPractice(exampleObj.title, morae, levels, null, exampleObj.tip);
      state.samples = synthPack.samples;
      state.sampleRate = synthPack.sampleRate;
      state.duration = synthPack.samples.length / synthPack.sampleRate;
      state.wavePeaks = Core.buildWaveformPeaks(synthPack.samples, 480);
      state.compareMode = 'relative';
      updateCompareModeUI();
      const wavBytes = Core.encodeWav16(synthPack.samples, synthPack.sampleRate);
      attachMediaSource(new Blob([wavBytes], { type: 'audio/wav' }), false);
      state.segments = [{
        start: 0.08,
        end: Number(Math.max(0.5, state.duration - 0.08).toFixed(3)),
        note: `${exampleObj.jp}\n${exampleObj.zh}`,
        hint: exampleObj.tip || '',
        starred: false,
        lastDiagnosis: '',
      }];
    }

    updateOriginBadgeUI();
    el.sourceTitleDisplay.textContent = state.sourceTitle;
    el.videoWrap.hidden = true;
    el.btnToggleVideo.hidden = true;

    applyPresetToStage(state.preset);
    selectSegment(0, !!o.autoPlay);
    renderFilmstrip();
    return true;
  }

  async function decodeAndMountBlob(blob, segMeta) {
    try {
      const arrayBuf = await blob.arrayBuffer();
      let mono = null;
      let sr = 24000;
      let dur = 0;

      const wavFast = Core.decodeWav16 ? Core.decodeWav16(arrayBuf) : null;
      if (wavFast && wavFast.samples.length > 0) {
        mono = wavFast.samples;
        sr = wavFast.sampleRate;
        dur = wavFast.duration;
      } else {
        const decoded = await decodeAudioWithTimeout(arrayBuf, 4500);
        const ch0 = decoded.getChannelData(0);
        mono = ch0;
        if (decoded.numberOfChannels > 1) {
          const ch1 = decoded.getChannelData(1);
          mono = new Float32Array(ch0.length);
          for (let i = 0; i < ch0.length; i++) mono[i] = 0.5 * (ch0[i] + ch1[i]);
        }
        sr = decoded.sampleRate;
        dur = decoded.duration;
      }

      state.samples = mono;
      state.sampleRate = sr;
      state.duration = dur;
      state.wavePeaks = Core.buildWaveformPeaks(mono, 480);
      state.compareMode = 'relative';
      updateCompareModeUI();
      attachMediaSource(blob, false);
      state.segments = [{
        start: 0,
        end: Number(Math.max(0.2, dur).toFixed(3)),
        note: (segMeta && segMeta.note) || '',
        hint: (segMeta && segMeta.hint) || '',
        starred: false,
        lastDiagnosis: '',
      }];
      return true;
    } catch (_) {
      return false;
    }
  }

  async function loadLocalMediaFile(file) {
    if (!file) return;
    stopAllPlayback();
    cancelRecording('load_local_media');
    closeSheet();
    showToast(`正在解码「${file.name}」并自动断句...`);

    const isVid = (file.type && file.type.startsWith('video/')) || /\.(mp4|webm|mov|m4v)$/i.test(file.name);
    try {
      const arrayBuf = await file.arrayBuffer();
      const ctx = getDecodeAudioContext();
      const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));

      const ch0 = decoded.getChannelData(0);
      let mono = ch0;
      if (decoded.numberOfChannels > 1) {
        const ch1 = decoded.getChannelData(1);
        mono = new Float32Array(ch0.length);
        for (let i = 0; i < ch0.length; i++) mono[i] = 0.5 * (ch0[i] + ch1[i]);
      }

      state.sourceId = `file:${file.name}:${file.size}`;
      state.sourceTitle = file.name.replace(/\.[^.]+$/, '');
      state.audioType = 'user_import';
      state.sourceCredit = `本地导入：${file.name}`;
      state.license = '个人本地素材';
      state.currentExample = null;
      state.currentSceneId = '';
      state.currentClipId = '';
      state.currentMaterialId = '';
      state.isVideo = isVid;
      state.samples = mono;
      state.sampleRate = decoded.sampleRate;
      state.duration = decoded.duration;
      state.wavePeaks = Core.buildWaveformPeaks(mono, 640);

      attachMediaSource(file, isVid);
      updateOriginBadgeUI();
      el.sourceTitleDisplay.textContent = state.sourceTitle;
      el.btnToggleVideo.hidden = !isVid;
      el.videoWrap.hidden = !isVid;

      renderStageExampleUI();
      resegmentAudio(true);
      if (window.ShadowJpBridge && window.ShadowJpBridge.openView) {
        window.ShadowJpBridge.openView('lab');
      }
      showToast(`已自动切分出 ${state.segments.length} 个精听句子`);
    } catch (_) {
      showToast('解码失败：请换用常见 MP3 / WAV / M4A / MP4 文件');
    }
  }

  function attachMediaSource(blobOrFile, isVideo) {
    if (mediaObjectUrl) URL.revokeObjectURL(mediaObjectUrl);
    mediaObjectUrl = URL.createObjectURL(blobOrFile);
    el.audioPlayer.pause();
    el.videoPlayer.pause();
    mediaEl = isVideo ? el.videoPlayer : el.audioPlayer;
    mediaEl.src = mediaObjectUrl;
    mediaEl.playbackRate = state.speed;
    setPreservesPitch(mediaEl);
  }

  function setPreservesPitch(m) {
    if (!m) return;
    if ('preservesPitch' in m) m.preservesPitch = true;
    if ('webkitPreservesPitch' in m) m.webkitPreservesPitch = true;
    if ('mozPreservesPitch' in m) m.mozPreservesPitch = true;
  }

  function resegmentAudio(preserveStoredNotes) {
    if (!state.samples) return;
    const raw = Core.autoSegmentAudio(state.samples, state.sampleRate, { sensitivity: state.sensitivity });
    const stored = preserveStoredNotes ? (savedNotes[state.sourceId] || {}) : {};
    state.segments = raw.map((s, idx) => ({
      start: s.start,
      end: s.end,
      note: (stored[idx] && stored[idx].note) || '',
      hint: '',
      starred: !!(stored[idx] && stored[idx].starred),
      lastDiagnosis: (stored[idx] && stored[idx].lastDiagnosis) || '',
    }));
    selectSegment(0, false);
    renderFilmstrip();
  }

  // ==================== 切换句子与诚实诊断条更新（无醒目百分制总分） ====================
  function selectSegment(index, autoPlay, silentSession) {
    if (state.segments.length === 0) return;
    stopUserPlayback();
    cancelRecording('switch_segment');
    state.activeIndex = Math.max(0, Math.min(state.segments.length - 1, index));
    const seg = getActiveSegment();

    const s0 = Math.max(0, Math.floor(seg.start * state.sampleRate));
    const s1 = Math.min(state.samples.length, Math.ceil(seg.end * state.sampleRate));
    const slice = state.samples.subarray(s0, Math.max(s0 + 256, s1));
    state.refTrack = Core.extractPitchTrack(slice, state.sampleRate, { startOffsetSec: seg.start });

    state.compareResult = null;
    state.userPcm = null;
    state.userAudioSource = 'none';
    state.userAttemptId = '';
    state.userAudioLabel = '';
    if (state.userAudioUrl) {
      URL.revokeObjectURL(state.userAudioUrl);
      state.userAudioUrl = null;
    }
    el.btnPlayUser.disabled = true;
    el.btnAltCompare.disabled = true;

    state.playTime = seg.start;
    if (mediaEl) mediaEl.currentTime = seg.start;

    updateSentencePanelUI();
    updateFeedbackStripUI();
    renderFilmstrip();
    redrawAllCanvases();
    if (!silentSession) notifyLastSession();

    if (autoPlay) startPlayback(true);
  }

  function updateSentencePanelUI() {
    const seg = getActiveSegment();
    if (!seg) return;
    el.segProgressTag.textContent = `第 ${state.activeIndex + 1} / ${state.segments.length} 句（${Core.formatTime(seg.start)}-${Core.formatTime(seg.end)}）`;
    el.noteInput.value = seg.note || '';
    el.noteInput.classList.toggle('is-masked', state.blindMask);
    el.btnBlindMask.classList.toggle('is-active-toggle', state.blindMask);
    if (el.blindMaskLabel) {
      el.blindMaskLabel.textContent = state.blindMask ? '显示原文' : '盲听遮罩';
    }
    el.btnStarCurrent.classList.toggle('is-starred', !!seg.starred);

    if (state.refTrack && Number.isFinite(state.refTrack.medianMidi)) {
      const medHz = 440 * Math.pow(2, (state.refTrack.medianMidi - 69) / 12);
      const noteName = Core.midiToNoteName(state.refTrack.medianMidi);
      el.refMetaLabel.textContent = `原声基准 ${Math.round(medHz)} Hz (${noteName})${seg.hint ? `，${seg.hint}` : ''}`;
    } else {
      el.refMetaLabel.textContent = seg.hint || '拖动下方 A / B 手柄可微调复读边界';
    }
  }

  function updateFeedbackStripUI() {
    const cmp = state.compareResult;
    const isDemo = state.userAudioSource === 'mock_demo';
    const isImported = state.userAudioSource === 'imported_audio';
    const sourcePrefix = isDemo
      ? '示范对比：'
      : (isImported ? '个人导入录音：' : '');
    if (cmp && cmp.ok && cmp.alignedPoints && cmp.alignedPoints.length >= 12) {
      const spdText = cmp.speedRatio > 1.12 ? `语速偏快 ${Math.round((cmp.speedRatio - 1) * 100)}%`
        : (cmp.speedRatio < 0.88 ? `语速偏慢 ${Math.round((1 - cmp.speedRatio) * 100)}%` : '时长接近原声');
      el.scoreMetrics.textContent = `${sourcePrefix}语调轮廓相似度 ${cmp.score}%（仅看走势，${spdText}）`;
      el.scoreDiagnosis.textContent = isDemo
        ? `${cmp.diagnosis} 当前为合成示范对比，不计入个人跟读记录，也不覆盖历史诊断。`
        : `${cmp.diagnosis} 建议点击「交替连播」用耳朵核对差异，此记录不计入复习评分。`;
    } else if (cmp) {
      el.scoreMetrics.textContent = `${sourcePrefix}有效音高不足，暂不参考轮廓数值`;
      el.scoreDiagnosis.textContent = isDemo
        ? '当前为示范音频分析，不计入个人跟读记录。'
        : '本段建议直接点「听自己」或「交替连播」靠听觉对比（背景干扰或发声偏短时曲线不可靠）。';
    } else {
      el.scoreMetrics.textContent = '原声轮廓已就绪';
      el.scoreDiagnosis.textContent = '点击跟读录音，录完可用「听自己」或「交替连播」对比；跟读记录不自动改变复习调度。';
    }
  }

  function updateCompareModeUI() {
    const isRel = state.compareMode === 'relative';
    if (el.modeRelativeBtn) el.modeRelativeBtn.classList.toggle('is-active', isRel);
    if (el.modeAbsoluteBtn) el.modeAbsoluteBtn.classList.toggle('is-active', !isRel);
    if (el.modeRelativeM) el.modeRelativeM.classList.toggle('is-active', isRel);
    if (el.modeAbsoluteM) el.modeAbsoluteM.classList.toggle('is-active', !isRel);
  }

  // ==================== 横向句子胶片轨 ====================
  function renderFilmstrip() {
    el.segList.textContent = '';
    const total = state.segments.length;
    const starTotal = state.segments.filter((s) => s.starred).length;
    el.segCountLabel.textContent = state.onlyStarred
      ? `已标记 ${starTotal} / ${total}`
      : `全部句子（共 ${total} 句）`;

    state.segments.forEach((seg, idx) => {
      if (state.onlyStarred && !seg.starred) return;

      const chip = document.createElement('div');
      chip.className = 'film-chip' + (idx === state.activeIndex ? ' is-active' : '');

      const mainBtn = document.createElement('button');
      mainBtn.type = 'button';
      mainBtn.className = 'film-main-btn';
      mainBtn.addEventListener('click', () => selectSegment(idx, true));

      const top = document.createElement('div');
      top.className = 'film-top';
      const num = document.createElement('span');
      num.className = 'film-num';
      num.textContent = `#${idx + 1}`;
      const time = document.createElement('span');
      time.className = 'film-time';
      time.textContent = `${(seg.end - seg.start).toFixed(1)}s`;
      top.append(num, time);

      const preview = document.createElement('div');
      preview.className = 'film-preview';
      preview.textContent = state.blindMask ? '（盲听遮罩中）' : (seg.note || `片段 ${idx + 1}`);
      mainBtn.append(top, preview);

      const starBtn = document.createElement('button');
      starBtn.type = 'button';
      starBtn.className = 'film-star-btn' + (seg.starred ? ' is-starred' : '');
      starBtn.title = seg.starred ? '取消标记' : '标记本句';
      starBtn.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>';
      starBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        seg.starred = !seg.starred;
        if (idx === state.activeIndex) {
          el.btnStarCurrent.classList.toggle('is-starred', seg.starred);
          saveNoteForCurrent();
        } else {
          if (!savedNotes[state.sourceId]) savedNotes[state.sourceId] = {};
          savedNotes[state.sourceId][idx] = Object.assign({}, savedNotes[state.sourceId][idx] || {}, { starred: seg.starred });
          try { localStorage.setItem(NOTES_KEY, JSON.stringify(savedNotes)); } catch (_) {}
        }
        renderFilmstrip();
      });

      chip.append(mainBtn, starBtn);
      el.segList.appendChild(chip);

      if (idx === state.activeIndex) {
        requestAnimationFrame(() => chip.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' }));
      }
    });
  }

  // ==================== 播放与跟读回放 ====================
  function startPlayback(fromStart) {
    if (!mediaEl) return;
    stopUserPlayback();
    if (state.isRecording) cancelRecording('start_playback');
    const seg = getActiveSegment();
    if (seg && (fromStart || mediaEl.currentTime < seg.start || mediaEl.currentTime >= seg.end - 0.04)) {
      mediaEl.currentTime = seg.start;
    }
    mediaEl.playbackRate = state.speed;
    setPreservesPitch(mediaEl);
    mediaEl.play().then(() => {
      state.isPlaying = true;
      updatePlayBtnIcon();
      tickPlayback();
    }).catch(() => showToast('请点击页面后再播放音频'));
  }

  function pausePlayback() {
    if (mediaEl) mediaEl.pause();
    state.isPlaying = false;
    state.compareAltActive = false;
    if (state.altCompareTimer) {
      clearTimeout(state.altCompareTimer);
      state.altCompareTimer = null;
    }
    cancelAnimationFrame(playRaf);
    updatePlayBtnIcon();
    redrawAllCanvases();
  }

  function stopUserPlayback() {
    userAudioEl.pause();
    userAudioEl.currentTime = 0;
    state.compareAltActive = false;
    if (state.altCompareTimer) {
      clearTimeout(state.altCompareTimer);
      state.altCompareTimer = null;
    }
  }

  function stopAllPlayback() {
    pausePlayback();
    stopUserPlayback();
    cancelRecording('stop_all');
  }

  function updatePlayBtnIcon() {
    el.btnPlayPause.innerHTML = state.isPlaying
      ? '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>'
      : '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polygon points="7 4 20 12 7 20 7 4"/></svg>';
  }

  function tickPlayback() {
    if (!state.isPlaying || !mediaEl) return;
    const seg = getActiveSegment();
    state.playTime = mediaEl.currentTime;
    if (seg && state.playTime >= seg.end) {
      if (state.compareAltActive && state.userAudioUrl) {
        mediaEl.pause();
        state.isPlaying = false;
        updatePlayBtnIcon();
        state.altCompareTimer = setTimeout(() => {
          state.altCompareTimer = null;
          if (!state.compareAltActive) return;
          state.compareAltActive = false;
          playUserRecording();
        }, 300);
        return;
      }
      if (state.loopSentence) {
        mediaEl.currentTime = seg.start;
        state.playTime = seg.start;
      } else {
        pausePlayback();
        return;
      }
    }
    redrawAllCanvases();
    playRaf = requestAnimationFrame(tickPlayback);
  }

  let shadowAttemptSeq = 0;

  function createShadowAttemptId(prefix) {
    shadowAttemptSeq += 1;
    const rand = Math.random().toString(36).slice(2, 8);
    return `${prefix || 'sh'}_${Date.now().toString(36)}_${shadowAttemptSeq}_${rand}`;
  }

  /**
   * 纯音频语调轮廓分析与界面展示（P0-1：与学习行为记录彻底解耦）
   * - 绝不在此函数内写入 shadowRecords
   * - 模拟示范（mock_demo）绝不覆盖 seg.lastDiagnosis 或本地片段笔记
   */
  function analyzeUserShadowing(pcm, sr, opts) {
    const o = opts || {};
    const source = o.source || state.userAudioSource || 'none';
    const attemptId = o.attemptId !== undefined ? String(o.attemptId || '') : state.userAttemptId;
    const sourceLabel = o.sourceLabel !== undefined ? String(o.sourceLabel || '') : state.userAudioLabel;

    state.userPcm = pcm;
    state.userSampleRate = sr;
    state.userAudioSource = source;
    state.userAttemptId = attemptId;
    state.userAudioLabel = sourceLabel;

    if (!o.isReanalysis || !state.userAudioUrl) {
      if (state.userAudioUrl) URL.revokeObjectURL(state.userAudioUrl);
      const wavBytes = Core.encodeWav16(pcm, sr);
      state.userAudioUrl = URL.createObjectURL(new Blob([wavBytes], { type: 'audio/wav' }));
      userAudioEl.src = state.userAudioUrl;
    }
    el.btnPlayUser.disabled = false;
    el.btnAltCompare.disabled = false;

    const userTrack = Core.extractPitchTrack(pcm, sr);
    state.compareResult = Core.comparePitchContours(state.refTrack, userTrack, state.compareMode);

    const reliable = !!(state.compareResult && state.compareResult.ok && state.compareResult.alignedPoints && state.compareResult.alignedPoints.length >= 12);
    const isRealUserAttempt = source === 'mic_recording' || source === 'imported_audio';
    const seg = getActiveSegment();
    if (isRealUserAttempt && !o.isReanalysis && seg && reliable) {
      seg.lastDiagnosis = state.compareResult.diagnosis;
      saveNoteForCurrent();
    }

    updateFeedbackStripUI();
    redrawAllCanvases();

    return {
      source,
      attemptId,
      sourceLabel,
      clipId: state.currentClipId || state.sourceId,
      sceneId: state.currentSceneId || '',
      contourSimilarity: reliable ? state.compareResult.score : null,
      reliable,
      durationSec: sr > 0 && pcm && pcm.length > 0 ? Number((pcm.length / sr).toFixed(2)) : 0,
    };
  }

  /**
   * 显式提交一次个人跟读记录（仅由真实录音完成或有效个人录音导入调用 1 次；
   * 模拟示范、切换分析模式、重新分析、回放、取消/空录音绝不调用）
   */
  async function commitShadowPracticeAttempt(analysis, successToastMsg) {
    if (!analysis) return { ok: false, reason: 'invalid_analysis' };
    if (analysis.source !== 'mic_recording' && analysis.source !== 'imported_audio') {
      return { ok: false, reason: 'demo_not_recorded' };
    }
    if (!analysis.attemptId || analysis.durationSec <= 0) {
      return { ok: false, reason: 'empty_recording' };
    }
    if (!window.ShadowJpBridge || typeof window.ShadowJpBridge.recordShadowPractice !== 'function') {
      return { ok: false, reason: 'bridge_unavailable' };
    }
    try {
      const res = await window.ShadowJpBridge.recordShadowPractice({
        attemptId: analysis.attemptId,
        source: analysis.source,
        sourceLabel: analysis.sourceLabel,
        clipId: analysis.clipId,
        sceneId: analysis.sceneId,
        contourSimilarity: analysis.contourSimilarity,
        reliable: analysis.reliable,
        durationSec: analysis.durationSec,
      });
      if (!res || !res.ok) {
        if (res && res.reason !== 'duplicate_attempt') {
          showToast('本次跟读记录未能保存到本地数据库，请检查存储状态');
        }
        return res || { ok: false, reason: 'commit_failed' };
      }
      if (successToastMsg) showToast(successToastMsg);
      return res;
    } catch (_) {
      showToast('本次跟读记录未能保存到本地数据库，请检查存储状态');
      return { ok: false, reason: 'commit_error' };
    }
  }

  function runMockShadowingDemo() {
    if (!state.refTrack) return;
    stopAllPlayback();
    const mockPcm = Demo.synthesizeMockFromTrack(state.refTrack, state.sampleRate, {
      pitchShiftSemi: state.compareMode === 'absolute' ? -0.4 : -7.0,
      tailDriftSemi: -1.6,
      speedFactor: 1.05,
    });
    // 模拟跟读仅做示范对比，绝不写入个人跟读记录，也不覆盖真人历史诊断
    analyzeUserShadowing(mockPcm, state.sampleRate, {
      source: 'mock_demo',
      attemptId: '',
      sourceLabel: '模拟示范',
    });
    showToast('已生成示范对比（不计入个人跟读记录），可点击交替连播试听');
  }

  async function importUserRecordingFile(file) {
    if (!file) return;
    stopAllPlayback();
    closeSheet();
    try {
      const buf = await file.arrayBuffer();
      const ctx = getDecodeAudioContext();
      const decoded = await ctx.decodeAudioData(buf.slice(0));
      const ch0 = new Float32Array(decoded.getChannelData(0));
      if (ch0.length < 1024) {
        showToast('导入录音时长过短或为空，未计入跟读记录');
        return;
      }
      const attemptId = createShadowAttemptId('imp');
      const analysis = analyzeUserShadowing(ch0, decoded.sampleRate, {
        source: 'imported_audio',
        attemptId,
        sourceLabel: String(file.name || '个人导入录音'),
      });
      await commitShadowPracticeAttempt(analysis, '已载入个人录音并记录本次跟读');
    } catch (_) {
      showToast('录音文件解码失败');
    }
  }

  function playUserRecording() {
    if (!state.userAudioUrl) return;
    pausePlayback();
    userAudioEl.currentTime = 0;
    userAudioEl.play().catch(() => {});
  }

  // ==================== 画布交互 ====================
  function redrawAllCanvases() {
    if (!el.pitchCanvas || !el.waveCanvas) return;
    if (el.pitchCanvas.offsetParent === null) return;
    pitchMetrics = View.drawPitchOverlay(el.pitchCanvas, {
      activeSegment: getActiveSegment(),
      refTrack: state.refTrack,
      compareResult: state.compareResult,
      compareMode: state.compareMode,
      isRecording: state.isRecording,
      livePitchPoints: state.livePitchPoints,
      liveMedianMidi: state.liveMedianMidi,
      playTime: state.playTime,
    });
    waveMetrics = View.drawWaveNav(el.waveCanvas, {
      duration: state.duration,
      wavePeaks: state.wavePeaks,
      segments: state.segments,
      activeSegment: getActiveSegment(),
      playTime: state.playTime,
    });
  }

  el.pitchCanvas.addEventListener('pointerdown', (e) => {
    if (!pitchMetrics || !mediaEl) return;
    const rect = el.pitchCanvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const { pad, plotW, tStart, tEnd } = pitchMetrics;
    if (x < pad.l || x > pad.l + plotW) return;
    const t = tStart + ((x - pad.l) / plotW) * (tEnd - tStart);
    mediaEl.currentTime = t;
    state.playTime = t;
    redrawAllCanvases();
  });

  let waveDragMode = null;
  el.waveCanvas.addEventListener('pointerdown', (e) => {
    if (!waveMetrics) return;
    const rect = el.waveCanvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const seg = getActiveSegment();
    if (seg && Math.abs(x - waveMetrics.ax) <= 16) {
      waveDragMode = 'A';
      el.waveCanvas.setPointerCapture(e.pointerId);
      return;
    }
    if (seg && Math.abs(x - waveMetrics.bx) <= 16) {
      waveDragMode = 'B';
      el.waveCanvas.setPointerCapture(e.pointerId);
      return;
    }
    const t = ((x - waveMetrics.padX) / waveMetrics.innerW) * waveMetrics.dur;
    const hitIdx = state.segments.findIndex((s) => t >= s.start && t <= s.end);
    if (hitIdx !== -1 && hitIdx !== state.activeIndex) {
      selectSegment(hitIdx, false);
    } else if (mediaEl && seg && t >= seg.start && t <= seg.end) {
      mediaEl.currentTime = t;
      state.playTime = t;
      redrawAllCanvases();
    }
  });

  el.waveCanvas.addEventListener('pointermove', (e) => {
    if (!waveDragMode || !waveMetrics) return;
    const seg = getActiveSegment();
    if (!seg) return;
    const rect = el.waveCanvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const t = Math.max(0, Math.min(waveMetrics.dur, ((x - waveMetrics.padX) / waveMetrics.innerW) * waveMetrics.dur));
    if (waveDragMode === 'A') seg.start = Number(Math.min(seg.end - 0.25, t).toFixed(3));
    else if (waveDragMode === 'B') seg.end = Number(Math.max(seg.start + 0.25, t).toFixed(3));
    updateSentencePanelUI();
    redrawAllCanvases();
  });

  const finishWaveDrag = () => {
    if (!waveDragMode) return;
    waveDragMode = null;
    selectSegment(state.activeIndex, false);
  };
  el.waveCanvas.addEventListener('pointerup', finishWaveDrag);
  el.waveCanvas.addEventListener('pointercancel', finishWaveDrag);

  // ==================== 切片构建、收藏与选点建卡 ====================
  function buildCurrentSegmentAudioPayload() {
    const seg = getActiveSegment();
    if (!seg || !state.samples) return null;
    const s0 = Math.max(0, Math.floor(seg.start * state.sampleRate));
    const s1 = Math.min(state.samples.length, Math.ceil(seg.end * state.sampleRate));
    if (s1 - s0 < Math.floor(state.sampleRate * 0.15)) return null;
    const slice = state.samples.subarray(s0, s1);
    const wavBytes = Core.encodeWav16(slice, state.sampleRate);
    const wavBlob = new Blob([wavBytes], { type: 'audio/wav' });
    const durationSec = Number(((s1 - s0) / state.sampleRate).toFixed(2));
    return {
      note: (el.noteInput.value || seg.note || '').trim(),
      hint: seg.hint || '',
      sourceTitle: state.sourceTitle || '精听录音',
      audioType: state.audioType,
      sourceCredit: state.sourceCredit,
      license: state.license,
      startSec: seg.start,
      endSec: seg.end,
      durationSec,
      wavBlob,
      example: state.currentExample,
    };
  }

  async function bookmarkCurrentSegment() {
    try {
      const payload = buildCurrentSegmentAudioPayload();
      if (!payload) {
        showToast('当前没有可收藏的有效音频片段，请先拉宽 A/B 区间');
        return;
      }
      if (!window.ShadowJpBridge || !window.ShadowJpBridge.bookmarkStageClip) {
        showToast('学习数据模块尚未就绪，请稍后重试');
        return;
      }
      closeSheet();
      const res = await window.ShadowJpBridge.bookmarkStageClip(payload);
      if (res && res.sceneId) {
        state.currentSceneId = res.sceneId;
        state.currentClipId = res.clipId || '';
        state.currentMaterialId = res.materialId || '';
      }
    } catch (err) {
      showToast(`收藏失败：${err && err.message ? err.message : '未知错误'}`);
    }
  }

  function openEnrollModalFromStage(prefillChunk) {
    const payload = buildCurrentSegmentAudioPayload();
    if (!payload) {
      showToast('当前没有可用的音频切片，请先载入音频或示例');
      return;
    }
    let selectedText = '';
    if (el.noteInput && el.noteInput.selectionStart !== el.noteInput.selectionEnd) {
      selectedText = el.noteInput.value.slice(el.noteInput.selectionStart, el.noteInput.selectionEnd).trim();
    }
    closeSheet();
    if (window.ShadowJpBridge && window.ShadowJpBridge.openCreateCardFromStage) {
      window.ShadowJpBridge.openCreateCardFromStage(Object.assign({}, payload, {
        selectedText,
        prefillChunk: prefillChunk || null,
      }));
    }
  }

  function splitCurrentSegment() {
    const seg = getActiveSegment();
    if (!seg) return;
    let splitT = state.playTime;
    if (splitT <= seg.start + 0.25 || splitT >= seg.end - 0.25) splitT = 0.5 * (seg.start + seg.end);
    if (seg.end - seg.start < 0.6) { showToast('本句时长太短，无法拆分'); return; }
    state.segments.splice(state.activeIndex + 1, 0, {
      start: Number(splitT.toFixed(3)), end: seg.end, note: '', hint: '', starred: false, lastDiagnosis: '',
    });
    seg.end = Number(splitT.toFixed(3));
    selectSegment(state.activeIndex, false);
    closeSheet();
    showToast('已拆分为两句');
  }

  function mergeWithNextSegment() {
    if (state.activeIndex >= state.segments.length - 1) { showToast('已是最后一句'); return; }
    const cur = state.segments[state.activeIndex];
    const next = state.segments[state.activeIndex + 1];
    cur.end = next.end;
    if (next.note) cur.note = cur.note ? `${cur.note} / ${next.note}` : next.note;
    cur.starred = cur.starred || next.starred;
    state.segments.splice(state.activeIndex + 1, 1);
    selectSegment(state.activeIndex, false);
    closeSheet();
    showToast('已与下一句合并');
  }

  function exportCurrentWavSlice() {
    const seg = getActiveSegment();
    if (!seg || !state.samples) return;
    const s0 = Math.max(0, Math.floor(seg.start * state.sampleRate));
    const s1 = Math.min(state.samples.length, Math.ceil(seg.end * state.sampleRate));
    const wavBytes = Core.encodeWav16(state.samples.subarray(s0, s1), state.sampleRate);
    downloadBlob(new Blob([wavBytes], { type: 'audio/wav' }), `${state.sourceTitle}_第${state.activeIndex + 1}句.wav`);
    closeSheet();
    showToast('已导出本句 16-bit WAV 切片');
  }

  function exportAnkiCsvAction() {
    if (state.segments.length === 0) return;
    const list = state.onlyStarred ? state.segments.filter((s) => s.starred) : state.segments;
    if (list.length === 0) { showToast('当前没有标记的句子'); return; }
    const csv = Core.exportAnkiCsv(state.sourceTitle, list);
    downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `${state.sourceTitle}_复习卡片.csv`);
    closeSheet();
    showToast(`已导出 ${list.length} 条 CSV 卡片`);
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  // ==================== 扫码弹窗 ====================
  function renderLanQr(urlStr) {
    if (!urlStr || !QR) {
      el.lanQrBox.textContent = '请输入有效网址生成二维码';
      return;
    }
    try { el.lanQrBox.innerHTML = QR.toSvg(urlStr.trim(), 184); }
    catch (err) { el.lanQrBox.textContent = err.message; }
  }

  function openLanModal() {
    el.lanModal.hidden = false;
    el.lanHint.textContent = '正在探测物理局域网地址...';
    const isHttp = window.location.protocol === 'http:' || window.location.protocol === 'https:';
    if (!isHttp) {
      el.lanUrlInput.value = '';
      el.lanHint.textContent = '请先启动本地服务，或粘贴已部署的 HTTPS 网址。';
      renderLanQr('');
      return;
    }
    fetch('/api/lan-info')
      .then((res) => (res.ok ? res.json() : Promise.reject()))
      .then((info) => {
        const target = info.lanUrl || window.location.href;
        el.lanUrlInput.value = target;
        el.lanHint.textContent = info.lanUrl
          ? `已探测到局域网 IP（${info.ip}）。iPhone 实时麦克风录音需通过 HTTPS 访问。`
          : '未探测到局域网地址，当前显示本页地址。';
        renderLanQr(target);
      })
      .catch(() => {
        el.lanUrlInput.value = window.location.href;
        el.lanHint.textContent = '请用 iPhone 相机扫码打开，或粘贴部署好的 HTTPS 网址。';
        renderLanQr(window.location.href);
      });
  }

  // ==================== 字幕加载与事件绑定 ====================
  async function loadSubtitleFile(file) {
    if (!file) return;
    closeSheet();
    try {
      const txt = await file.text();
      if (!JP) return;
      const segs = JP.parseTimedTranscript(txt, state.duration);
      if (!segs || segs.length === 0) {
        showToast('未识别到有效 .srt / .vtt / .lrc 时间轴');
        return;
      }
      const dur = state.duration || 3600;
      const mapped = segs.map((s) => ({
        start: Math.min(dur, s.start),
        end: Math.min(dur, Math.max(s.start + 0.3, s.end)),
        note: s.note,
        hint: s.hint,
        starred: false,
        lastDiagnosis: '',
      })).filter((s) => s.end > s.start + 0.05);
      if (mapped.length === 0) {
        showToast('字幕时间超出当前音频总时长，请先导入对应音视频文件');
        return;
      }
      state.segments = mapped;
      selectSegment(0, false);
      renderFilmstrip();
      showToast(`已按字幕/歌词切分 ${mapped.length} 句并填好台词`);
    } catch (_) {
      showToast('读取字幕文件失败');
    }
  }

  el.demoSelect.addEventListener('change', () => loadDemoPack(el.demoSelect.value));
  el.demoSelectSheet.addEventListener('change', () => {
    loadDemoPack(el.demoSelectSheet.value);
    closeSheet();
  });

  if (el.btnStageToggleKana) {
    el.btnStageToggleKana.addEventListener('click', () => {
      state.showExampleKana = !state.showExampleKana;
      renderStageExampleUI();
    });
  }
  if (el.btnStageToggleZh) {
    el.btnStageToggleZh.addEventListener('click', () => {
      state.showExampleZh = !state.showExampleZh;
      renderStageExampleUI();
    });
  }

  el.btnImportMedia.addEventListener('click', () => el.fileImportMedia.click());
  el.btnSImportMedia.addEventListener('click', () => el.fileImportMedia.click());
  if (el.btnImportSub) el.btnImportSub.addEventListener('click', () => el.fileImportSub.click());
  if (el.btnSImportSub) el.btnSImportSub.addEventListener('click', () => el.fileImportSub.click());
  if (el.fileImportSub) {
    el.fileImportSub.addEventListener('change', (e) => {
      const f = e.target.files && e.target.files[0];
      if (f) loadSubtitleFile(f);
      el.fileImportSub.value = '';
    });
  }
  el.fileImportMedia.addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    if (f) loadLocalMediaFile(f);
    el.fileImportMedia.value = '';
  });

  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth++; el.dropOverlay.hidden = false; });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (dragDepth === 0) el.dropOverlay.hidden = true; });
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    el.dropOverlay.hidden = true;
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (!f) return;
    if (/\.(srt|vtt|lrc)$/i.test(f.name)) {
      loadSubtitleFile(f);
    } else if (/\.json$/i.test(f.name) && window.ShadowJpBridge && window.ShadowJpBridge.importPackFile) {
      window.ShadowJpBridge.importPackFile(f);
    } else {
      loadLocalMediaFile(f);
    }
  });

  el.sensRange.addEventListener('input', () => {
    state.sensitivity = parseFloat(el.sensRange.value);
    el.sensVal.textContent = `${Math.round(state.sensitivity * 100)}%`;
    syncRangePct(el.sensRange);
  });
  el.sensRange.addEventListener('change', () => resegmentAudio(true));

  const switchMode = (m) => {
    state.compareMode = m;
    updateCompareModeUI();
    if (state.userPcm) {
      // 切换分析模式只重新分析当前音频并重绘，绝不新增跟读记录
      analyzeUserShadowing(state.userPcm, state.userSampleRate, {
        source: state.userAudioSource,
        attemptId: state.userAttemptId,
        sourceLabel: state.userAudioLabel,
        isReanalysis: true,
      });
    } else {
      redrawAllCanvases();
    }
  };
  el.modeRelativeBtn.addEventListener('click', () => switchMode('relative'));
  el.modeAbsoluteBtn.addEventListener('click', () => switchMode('absolute'));
  el.modeRelativeM.addEventListener('click', () => switchMode('relative'));
  el.modeAbsoluteM.addEventListener('click', () => switchMode('absolute'));

  el.btnPrevSeg.addEventListener('click', () => selectSegment(state.activeIndex - 1, state.isPlaying));
  el.btnNextSeg.addEventListener('click', () => selectSegment(state.activeIndex + 1, state.isPlaying));
  el.btnPlayPause.addEventListener('click', () => (state.isPlaying ? pausePlayback() : startPlayback(false)));
  el.btnReplaySeg.addEventListener('click', () => startPlayback(true));
  el.btnLoopToggle.addEventListener('click', () => {
    state.loopSentence = !state.loopSentence;
    el.btnLoopToggle.classList.toggle('is-active-toggle', state.loopSentence);
  });

  el.btnRecord.addEventListener('click', () => (state.isRecording ? stopRecording() : startRecording()));
  el.btnPlayUser.addEventListener('click', playUserRecording);
  el.btnAltCompare.addEventListener('click', () => {
    if (!state.userAudioUrl) return;
    state.compareAltActive = true;
    startPlayback(true);
  });
  el.btnMockTest.addEventListener('click', runMockShadowingDemo);
  el.btnImportRec.addEventListener('click', () => el.fileImportRec.click());
  el.btnSImportRec.addEventListener('click', () => el.fileImportRec.click());
  el.fileImportRec.addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    if (f) importUserRecordingFile(f);
    el.fileImportRec.value = '';
  });

  el.speedBtns.querySelectorAll('[data-speed]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.speed = parseFloat(btn.getAttribute('data-speed'));
      if (mediaEl) { mediaEl.playbackRate = state.speed; setPreservesPitch(mediaEl); }
      el.speedBtns.querySelectorAll('[data-speed]').forEach((b) => b.classList.toggle('is-active', b === btn));
    });
  });

  el.btnStarFilter.addEventListener('click', () => {
    state.onlyStarred = !state.onlyStarred;
    el.btnStarFilter.classList.toggle('is-active-toggle', state.onlyStarred);
    renderFilmstrip();
  });

  el.btnSplitSeg.addEventListener('click', splitCurrentSegment);
  el.btnSSplit.addEventListener('click', splitCurrentSegment);
  el.btnMergeSeg.addEventListener('click', mergeWithNextSegment);
  el.btnSMerge.addEventListener('click', mergeWithNextSegment);
  el.btnToggleVideo.addEventListener('click', () => { el.videoWrap.hidden = !el.videoWrap.hidden; });

  el.noteInput.addEventListener('input', () => {
    const seg = getActiveSegment();
    if (!seg) return;
    seg.note = el.noteInput.value;
    saveNoteForCurrent();
    renderFilmstrip();
  });

  el.btnBlindMask.addEventListener('click', () => {
    state.blindMask = !state.blindMask;
    updateSentencePanelUI();
    renderFilmstrip();
  });

  el.btnStarCurrent.addEventListener('click', () => {
    const seg = getActiveSegment();
    if (!seg) return;
    seg.starred = !seg.starred;
    saveNoteForCurrent();
    updateSentencePanelUI();
    renderFilmstrip();
  });

  el.btnExportWav.addEventListener('click', exportCurrentWavSlice);
  el.btnSExportWav.addEventListener('click', exportCurrentWavSlice);
  if (el.btnSaveSceneCard) el.btnSaveSceneCard.addEventListener('click', bookmarkCurrentSegment);
  if (el.btnSSaveScene) el.btnSSaveScene.addEventListener('click', bookmarkCurrentSegment);
  if (el.btnEnrollReview) el.btnEnrollReview.addEventListener('click', () => openEnrollModalFromStage(null));
  if (el.btnSEnrollReview) el.btnSEnrollReview.addEventListener('click', () => openEnrollModalFromStage(null));
  el.btnExportCsv.addEventListener('click', exportAnkiCsvAction);
  el.btnSExportCsv.addEventListener('click', exportAnkiCsvAction);

  el.btnOpenSheet.addEventListener('click', openSheet);
  el.btnCloseSheet.addEventListener('click', closeSheet);
  el.sheetBackdrop.addEventListener('click', (e) => { if (e.target === el.sheetBackdrop) closeSheet(); });

  el.btnTheme.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleThemePopover();
  });

  if (el.themeModeSeg) {
    el.themeModeSeg.querySelectorAll('[data-theme-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const m = btn.getAttribute('data-theme-mode');
        if (m === 'system' || m === 'light' || m === 'dark') {
          prefs.themeMode = m;
          savePrefs();
          applyTheme();
          const labels = { system: '跟随系统', light: '浅色外观', dark: '深色外观' };
          showToast(`已切换为${labels[m]}`);
        }
      });
    });
  }

  if (el.themePaletteGrid) {
    el.themePaletteGrid.querySelectorAll('[data-palette-opt]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.getAttribute('data-palette-opt');
        if (PALETTE_META[key]) {
          prefs.palette = key;
          savePrefs();
          applyTheme();
          showToast(`已切换配色：${PALETTE_META[key].label}`);
        }
      });
    });
  }

  document.addEventListener('click', (e) => {
    if (!el.themePopover || el.themePopover.hidden) return;
    if (el.themePopover.contains(e.target) || (el.btnTheme && el.btnTheme.contains(e.target))) return;
    closeThemePopover();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && el.themePopover && !el.themePopover.hidden) {
      closeThemePopover();
    }
  });

  if (window.matchMedia) {
    const darkMq = window.matchMedia('(prefers-color-scheme: dark)');
    const onSystemThemeChange = () => {
      if (prefs.themeMode === 'system') applyTheme();
    };
    if (typeof darkMq.addEventListener === 'function') darkMq.addEventListener('change', onSystemThemeChange);
    else if (typeof darkMq.addListener === 'function') darkMq.addListener(onSystemThemeChange);
  }

  el.btnLanQr.addEventListener('click', openLanModal);
  el.btnCloseLan.addEventListener('click', () => { el.lanModal.hidden = true; });
  el.lanModal.addEventListener('click', (e) => { if (e.target === el.lanModal) el.lanModal.hidden = true; });
  el.lanUrlInput.addEventListener('input', () => renderLanQr(el.lanUrlInput.value));
  el.btnCopyLan.addEventListener('click', () => {
    const v = el.lanUrlInput.value.trim();
    if (v && navigator.clipboard) navigator.clipboard.writeText(v).then(() => showToast('已复制手机访问地址'), () => {});
  });

  window.addEventListener('keydown', (e) => {
    const stageEl = document.getElementById('theater-stage');
    if (!stageEl || stageEl.hidden) return;
    const tag = (document.activeElement && document.activeElement.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
    if (e.code === 'Space') { e.preventDefault(); state.isPlaying ? pausePlayback() : startPlayback(false); }
    else if (e.key === 'r' || e.key === 'R') { e.preventDefault(); startPlayback(true); }
    else if (e.key === 'l' || e.key === 'L') { state.loopSentence = !state.loopSentence; el.btnLoopToggle.classList.toggle('is-active-toggle', state.loopSentence); }
    else if (e.key === '[' || e.key === 'ArrowLeft') selectSegment(state.activeIndex - 1, state.isPlaying);
    else if (e.key === ']' || e.key === 'ArrowRight') selectSegment(state.activeIndex + 1, state.isPlaying);
    else if (e.key === 'm' || e.key === 'M') state.isRecording ? stopRecording() : startRecording();
    else if (e.key === 'h' || e.key === 'H') { state.blindMask = !state.blindMask; updateSentencePanelUI(); renderFilmstrip(); }
  });

  let resizeRaf = 0;
  function scheduleRedraw() {
    cancelAnimationFrame(resizeRaf);
    resizeRaf = requestAnimationFrame(redrawAllCanvases);
  }
  window.addEventListener('resize', scheduleRedraw);
  if (typeof ResizeObserver !== 'undefined' && el.pitchCanvas && el.pitchCanvas.parentElement) {
    const ro = new ResizeObserver(scheduleRedraw);
    ro.observe(el.pitchCanvas.parentElement);
  }

  if ('serviceWorker' in navigator && (window.location.protocol === 'https:' || window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  // ==================== 桥接接口 ====================
  function loadCustomPack(pack) {
    stopAllPlayback();
    state.sourceId = pack.id;
    state.sourceTitle = pack.title;
    state.audioType = 'synthetic_temp';
    state.sourceCredit = '内置拍调合成';
    state.license = '项目内置合成';
    state.currentExample = null;
    state.currentSceneId = '';
    state.currentClipId = '';
    state.currentMaterialId = '';
    state.isVideo = false;
    state.samples = pack.samples;
    state.sampleRate = pack.sampleRate;
    state.duration = pack.samples.length / pack.sampleRate;
    state.wavePeaks = Core.buildWaveformPeaks(pack.samples, 480);
    state.compareMode = pack.mode || 'relative';
    updateCompareModeUI();
    updateOriginBadgeUI();

    const wavBytes = Core.encodeWav16(pack.samples, pack.sampleRate);
    attachMediaSource(new Blob([wavBytes], { type: 'audio/wav' }), false);

    state.segments = pack.presetSegments.map((s) => ({
      start: s.start,
      end: s.end,
      note: s.note || '',
      hint: s.hint || '',
      starred: false,
      lastDiagnosis: '',
    }));

    el.sourceTitleDisplay.textContent = state.sourceTitle;
    el.videoWrap.hidden = true;
    el.btnToggleVideo.hidden = true;
    renderStageExampleUI();
    selectSegment(0, true);
    renderFilmstrip();
  }

  async function decodeAudioWithTimeout(arrayBuf, timeoutMs) {
    const ctx = getDecodeAudioContext();
    return new Promise((resolve, reject) => {
      let done = false;
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        reject(new Error('音频解码超时'));
      }, timeoutMs || 4500);
      ctx.decodeAudioData(arrayBuf.slice(0))
        .then((buf) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          resolve(buf);
        })
        .catch((err) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          reject(err);
        });
    });
  }

  async function loadRealAudioClip(opts) {
    if (!opts || !opts.blob) return false;
    stopAllPlayback();
    state.sourceId = `clip:${opts.clipId || opts.key || Date.now()}`;
    state.sourceTitle = opts.title || '个人原声切片';
    state.audioType = opts.audioType || 'user_import';
    state.sourceCredit = opts.sourceCredit || '本机保存的原声切片';
    state.license = opts.license || '';
    state.currentExample = null;
    state.currentSceneId = opts.sceneId || '';
    state.currentClipId = opts.clipId || opts.key || '';
    state.currentMaterialId = opts.materialId || '';
    state.isVideo = false;

    const ok = await decodeAndMountBlob(opts.blob, {
      note: opts.note || '',
      hint: opts.hint || '已载入本机原声切片，可反复听或开口跟读',
    });
    if (!ok) {
      showToast('原声音频解码失败，请尝试重新关联常见 MP3 / WAV / M4A 片段');
      return false;
    }

    updateOriginBadgeUI();
    el.sourceTitleDisplay.textContent = state.sourceTitle;
    el.videoWrap.hidden = true;
    el.btnToggleVideo.hidden = true;
    renderStageExampleUI();
    selectSegment(0, !!opts.autoPlay);
    renderFilmstrip();
    return true;
  }

  window.ShadowAppBridge = {
    loadCustomPack,
    loadRealAudioClip,
    loadCuratedExample,
    loadDemoPack,
    triggerImportMedia: () => el.fileImportMedia && el.fileImportMedia.click(),
    applyPreset: applyPresetToStage,
    stopAllActivity: () => {
      stopAllPlayback();
      suspendDecodeContext();
    },
    redraw: redrawAllCanvases,
    showToast,
    getAudioSessionState: () => (audioSession ? audioSession.getState() : null),
  };

  syncRangePct(el.sensRange);
  applyTheme();
  loadDemoPack('jp-pitch', true);
})();
