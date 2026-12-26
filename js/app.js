/**
 * 语调叠影精听复读工坊：声学剧场主控（桌面独立 App + iPhone 暖光液态玻璃 PWA）
 */
(function () {
  'use strict';

  const Core = window.ShadowPitchCore;
  const Demo = window.ShadowDemoSynth;
  const View = window.ShadowCanvasView;
  const QR = window.LivingPadQR;

  const PREF_KEY = 'shadow_pitch_lab_prefs_v1';
  const NOTES_KEY = 'shadow_pitch_lab_notes_v1';
  const RING_CIRCUM = 2 * Math.PI * 18; // 113.097

  const prefs = loadPrefs();
  const savedNotes = loadNotes();

  const state = {
    sourceId: 'jp-pitch',
    sourceTitle: '',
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
    compareAltActive: false,
  };

  let mediaEl = null;
  let mediaObjectUrl = null;
  let userAudioEl = new Audio();
  let audioCtx = null;
  let recStream = null;
  let recNode = null;
  let recSource = null;
  let recChunks = [];
  let recStartPerf = 0;
  let recLiveTimer = null;
  let recAutoStopTimer = null;
  let playRaf = 0;
  let pitchMetrics = null;
  let waveMetrics = null;
  let toastTimer = null;

  function loadPrefs() {
    try {
      const p = JSON.parse(localStorage.getItem(PREF_KEY) || '{}');
      return { theme: p.theme === 'dark' ? 'dark' : 'light' };
    } catch (_) {
      return { theme: 'light' };
    }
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
      bestScore: seg.bestScore != null ? seg.bestScore : null,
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

    // 字幕与得分仪
    sourceTitleDisplay: document.getElementById('source-title-display'),
    segProgressTag: document.getElementById('seg-progress-tag'),
    noteInput: document.getElementById('note-input'),
    btnBlindMask: document.getElementById('btn-blind-mask'),
    btnStarCurrent: document.getElementById('btn-star-current'),
    btnSaveSceneCard: document.getElementById('btn-save-scene-card'),
    btnExportWav: document.getElementById('btn-export-wav'),
    refMetaLabel: document.getElementById('ref-meta-label'),
    modeRelativeBtn: document.getElementById('mode-relative'),
    modeAbsoluteBtn: document.getElementById('mode-absolute'),
    modeRelativeM: document.getElementById('mode-relative-m'),
    modeAbsoluteM: document.getElementById('mode-absolute-m'),
    pitchCanvas: document.getElementById('pitch-canvas'),
    waveCanvas: document.getElementById('wave-canvas'),
    scoreRingArc: document.getElementById('score-ring-arc'),
    scoreNumber: document.getElementById('score-number'),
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

  // ==================== 通用辅助 ====================
  function showToast(msg) {
    el.toast.textContent = msg;
    el.toast.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.toast.classList.remove('is-visible'), 1800);
  }

  function getActiveSegment() {
    return state.segments[state.activeIndex] || null;
  }

  function getAudioContext() {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      audioCtx = new AC();
    }
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    return audioCtx;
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
    document.documentElement.setAttribute('data-theme', prefs.theme);
    if (el.metaTheme) {
      el.metaTheme.setAttribute('content', prefs.theme === 'dark' ? '#12100F' : '#F5EFE6');
    }
    const statusMeta = document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]');
    if (statusMeta) {
      statusMeta.setAttribute('content', prefs.theme === 'dark' ? 'black-translucent' : 'default');
    }
    redrawAllCanvases();
  }

  function openSheet() { el.sheetBackdrop.hidden = false; }
  function closeSheet() { el.sheetBackdrop.hidden = true; }

  // ==================== 素材加载 ====================
  function loadDemoPack(packId) {
    stopAllPlayback();
    const pack = Demo.buildDemoPack(packId);
    state.sourceId = pack.id;
    state.sourceTitle = pack.title;
    state.isVideo = false;
    state.samples = pack.samples;
    state.sampleRate = pack.sampleRate;
    state.duration = pack.samples.length / pack.sampleRate;
    state.wavePeaks = Core.buildWaveformPeaks(pack.samples, 480);
    state.compareMode = pack.mode || 'relative';
    updateCompareModeUI();

    const wavBytes = Core.encodeWav16(pack.samples, pack.sampleRate);
    attachMediaSource(new Blob([wavBytes], { type: 'audio/wav' }), false);

    const stored = savedNotes[state.sourceId] || {};
    state.segments = pack.presetSegments.map((s, idx) => ({
      start: s.start,
      end: s.end,
      note: (stored[idx] && stored[idx].note) || s.note || '',
      hint: s.hint || '',
      starred: !!(stored[idx] && stored[idx].starred),
      bestScore: stored[idx] ? stored[idx].bestScore : null,
      lastDiagnosis: (stored[idx] && stored[idx].lastDiagnosis) || '',
    }));

    el.demoSelect.value = pack.id;
    el.demoSelectSheet.value = pack.id;
    el.sourceTitleDisplay.textContent = state.sourceTitle;
    el.videoWrap.hidden = true;
    el.btnToggleVideo.hidden = true;

    selectSegment(0, false);
    renderFilmstrip();
  }

  async function loadLocalMediaFile(file) {
    if (!file) return;
    stopAllPlayback();
    closeSheet();
    showToast(`正在解码「${file.name}」并自动断句...`);

    const isVid = (file.type && file.type.startsWith('video/')) || /\.(mp4|webm|mov|m4v)$/i.test(file.name);
    try {
      const arrayBuf = await file.arrayBuffer();
      const ctx = getAudioContext();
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
      state.isVideo = isVid;
      state.samples = mono;
      state.sampleRate = decoded.sampleRate;
      state.duration = decoded.duration;
      state.wavePeaks = Core.buildWaveformPeaks(mono, 640);

      attachMediaSource(file, isVid);
      el.sourceTitleDisplay.textContent = state.sourceTitle;
      el.btnToggleVideo.hidden = !isVid;
      el.videoWrap.hidden = !isVid;

      resegmentAudio(true);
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
      bestScore: stored[idx] ? stored[idx].bestScore : null,
      lastDiagnosis: (stored[idx] && stored[idx].lastDiagnosis) || '',
    }));
    selectSegment(0, false);
    renderFilmstrip();
  }

  // ==================== 切换句子与环形得分仪更新 ====================
  function selectSegment(index, autoPlay) {
    if (state.segments.length === 0) return;
    stopUserPlayback();
    state.activeIndex = Math.max(0, Math.min(state.segments.length - 1, index));
    const seg = getActiveSegment();

    const s0 = Math.max(0, Math.floor(seg.start * state.sampleRate));
    const s1 = Math.min(state.samples.length, Math.ceil(seg.end * state.sampleRate));
    const slice = state.samples.subarray(s0, Math.max(s0 + 256, s1));
    state.refTrack = Core.extractPitchTrack(slice, state.sampleRate, { startOffsetSec: seg.start });

    state.compareResult = null;
    state.userPcm = null;
    if (state.userAudioUrl) {
      URL.revokeObjectURL(state.userAudioUrl);
      state.userAudioUrl = null;
    }
    el.btnPlayUser.disabled = true;
    el.btnAltCompare.disabled = true;

    state.playTime = seg.start;
    if (mediaEl) mediaEl.currentTime = seg.start;

    updateSentencePanelUI();
    updateScoreRingUI();
    renderFilmstrip();
    redrawAllCanvases();

    if (autoPlay) startPlayback(true);
  }

  function updateSentencePanelUI() {
    const seg = getActiveSegment();
    if (!seg) return;
    el.segProgressTag.textContent = `第 ${state.activeIndex + 1} / ${state.segments.length} 句（${Core.formatTime(seg.start)}-${Core.formatTime(seg.end)}）`;
    el.noteInput.value = seg.note || '';
    el.noteInput.classList.toggle('is-masked', state.blindMask);
    el.btnBlindMask.classList.toggle('is-active-toggle', state.blindMask);
    el.btnStarCurrent.classList.toggle('is-starred', !!seg.starred);

    if (state.refTrack && Number.isFinite(state.refTrack.medianMidi)) {
      const medHz = 440 * Math.pow(2, (state.refTrack.medianMidi - 69) / 12);
      const noteName = Core.midiToNoteName(state.refTrack.medianMidi);
      el.refMetaLabel.textContent = `原声基准 ${Math.round(medHz)} Hz (${noteName})${seg.hint ? `，${seg.hint}` : ''}`;
    } else {
      el.refMetaLabel.textContent = seg.hint || '拖动下方 A / B 手柄可微调复读边界';
    }
  }

  function updateRingArc(scoreOrNull) {
    if (scoreOrNull == null || !Number.isFinite(scoreOrNull)) {
      el.scoreRingArc.style.strokeDashoffset = String(RING_CIRCUM.toFixed(1));
      el.scoreRingArc.setAttribute('class', 'ring-arc');
      el.scoreNumber.textContent = '--';
      return;
    }
    const clamped = Math.max(0, Math.min(100, scoreOrNull));
    const offset = RING_CIRCUM * (1 - clamped / 100);
    el.scoreRingArc.style.strokeDashoffset = String(offset.toFixed(1));
    const cls = clamped >= 85 ? 'ring-arc' : (clamped >= 65 ? 'ring-arc is-mid' : 'ring-arc is-low');
    el.scoreRingArc.setAttribute('class', cls);
    el.scoreNumber.textContent = String(Math.round(clamped));
  }

  function updateScoreRingUI() {
    const seg = getActiveSegment();
    const cmp = state.compareResult;
    if (cmp && cmp.ok) {
      updateRingArc(cmp.score);
      const spdText = cmp.speedRatio > 1.12 ? `偏快 ${Math.round((cmp.speedRatio - 1) * 100)}%`
        : (cmp.speedRatio < 0.88 ? `偏慢 ${Math.round((1 - cmp.speedRatio) * 100)}%` : '语速刚好');
      el.scoreMetrics.textContent = `均差 ${cmp.maeSemi} 半音，相关 ${Math.round(cmp.correlation * 100)}%，${spdText}`;
      el.scoreDiagnosis.textContent = cmp.diagnosis;
    } else if (cmp && !cmp.ok) {
      updateRingArc(null);
      el.scoreMetrics.textContent = '未生成有效对比';
      el.scoreDiagnosis.textContent = cmp.diagnosis;
    } else if (seg && seg.bestScore != null) {
      updateRingArc(seg.bestScore);
      el.scoreMetrics.textContent = '历史最高分，点「跟读」刷新叠影';
      el.scoreDiagnosis.textContent = seg.lastDiagnosis || '已准备好对比本句原声语调轮廓';
    } else {
      updateRingArc(null);
      el.scoreMetrics.textContent = '原声语调线已就绪';
      el.scoreDiagnosis.textContent = '点击绿色圆钮开口跟读，或点「示范试测」立即预览跨男女声叠影。';
    }
  }

  function updateCompareModeUI() {
    const isRel = state.compareMode === 'relative';
    el.modeRelativeBtn.classList.toggle('is-active', isRel);
    el.modeAbsoluteBtn.classList.toggle('is-active', !isRel);
    el.modeRelativeM.classList.toggle('is-active', isRel);
    el.modeAbsoluteM.classList.toggle('is-active', !isRel);
  }

  // ==================== 底部横向句子胶片轨渲染 ====================
  function renderFilmstrip() {
    el.segList.innerHTML = '';
    const total = state.segments.length;
    const starTotal = state.segments.filter((s) => s.starred).length;
    el.segCountLabel.textContent = state.onlyStarred
      ? `收藏难句 ${starTotal} / ${total}`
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

      if (seg.bestScore != null) {
        const sc = document.createElement('span');
        sc.className = 'film-score';
        sc.textContent = `${seg.bestScore}分`;
        top.appendChild(sc);
      }

      const preview = document.createElement('div');
      preview.className = 'film-preview';
      preview.textContent = state.blindMask ? '（盲听遮罩中）' : (seg.note || `片段 ${idx + 1}`);
      mainBtn.append(top, preview);

      const starBtn = document.createElement('button');
      starBtn.type = 'button';
      starBtn.className = 'film-star-btn' + (seg.starred ? ' is-starred' : '');
      starBtn.title = seg.starred ? '取消难句标记' : '标记为难句';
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

  // ==================== 播放与跟读录音 ====================
  function startPlayback(fromStart) {
    if (!mediaEl) return;
    stopUserPlayback();
    if (state.isRecording) stopRecording();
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
    cancelAnimationFrame(playRaf);
    updatePlayBtnIcon();
    redrawAllCanvases();
  }

  function stopUserPlayback() {
    userAudioEl.pause();
    userAudioEl.currentTime = 0;
    state.compareAltActive = false;
  }

  function stopAllPlayback() {
    pausePlayback();
    stopUserPlayback();
    if (state.isRecording) stopRecording();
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
        setTimeout(() => {
          if (!state.compareAltActive) return;
          state.compareAltActive = false;
          playUserRecording();
        }, 320);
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

  async function startRecording() {
    pausePlayback();
    stopUserPlayback();
    el.micWarning.hidden = true;

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      el.micWarning.hidden = false;
      el.micWarning.textContent = '当前非 HTTPS 网址，浏览器禁止访问麦克风。请改用电脑打开、部署至 HTTPS，或点「示范试测 / 导入录音」体验叠影评分。';
      return;
    }

    try {
      recStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true },
      });
    } catch (_) {
      el.micWarning.hidden = false;
      el.micWarning.textContent = '未能获得麦克风权限，请在浏览器地址栏允许访问后重试。';
      return;
    }

    const ctx = getAudioContext();
    recSource = ctx.createMediaStreamSource(recStream);
    recNode = ctx.createScriptProcessor(2048, 1, 1);
    recChunks = [];
    state.livePitchPoints = [];
    state.isRecording = true;
    recStartPerf = performance.now();
    const liveMidis = [];

    recNode.onaudioprocess = (ev) => {
      if (!state.isRecording) return;
      const input = ev.inputBuffer.getChannelData(0);
      const copy = new Float32Array(input.length);
      copy.set(input);
      recChunks.push(copy);

      let sum = 0;
      for (let i = 0; i < copy.length; i++) sum += copy[i] * copy[i];
      const rms = Math.sqrt(sum / copy.length);
      el.micMeterBar.style.width = `${Math.min(100, Math.round(rms * 380))}%`;

      const det = Core.yinDetectFrame(copy, ctx.sampleRate, 75, 580, 0.18);
      if (det.hz > 0) {
        const midi = Core.hzToMidi(det.hz);
        liveMidis.push(midi);
        const sorted = liveMidis.slice().sort((a, b) => a - b);
        state.liveMedianMidi = sorted[Math.floor(sorted.length / 2)];
        state.livePitchPoints.push({ elapsed: (performance.now() - recStartPerf) / 1000, midi });
      }
    };

    recSource.connect(recNode);
    recNode.connect(ctx.destination);

    el.btnRecord.classList.add('is-recording');
    el.recordLabel.textContent = '停止';
    recLiveTimer = setInterval(redrawAllCanvases, 60);

    const seg = getActiveSegment();
    const maxRecMs = Math.min(16000, Math.max(4500, ((seg ? (seg.end - seg.start) : 3) + 3.5) * 1000));
    recAutoStopTimer = setTimeout(() => { if (state.isRecording) stopRecording(); }, maxRecMs);
  }

  function stopRecording() {
    if (!state.isRecording) return;
    state.isRecording = false;
    clearInterval(recLiveTimer);
    clearTimeout(recAutoStopTimer);
    el.btnRecord.classList.remove('is-recording');
    el.recordLabel.textContent = '跟读';
    el.micMeterBar.style.width = '0%';

    if (recNode) { recNode.disconnect(); recNode = null; }
    if (recSource) { recSource.disconnect(); recSource = null; }
    if (recStream) { recStream.getTracks().forEach((t) => t.stop()); recStream = null; }

    const totalLen = recChunks.reduce((acc, c) => acc + c.length, 0);
    if (totalLen < 1024) {
      showToast('录音时间太短，请重新跟读');
      redrawAllCanvases();
      return;
    }

    const merged = new Float32Array(totalLen);
    let pos = 0;
    for (const c of recChunks) { merged.set(c, pos); pos += c.length; }
    evaluateUserShadowing(merged, audioCtx ? audioCtx.sampleRate : 24000);
  }

  function evaluateUserShadowing(pcm, sr) {
    state.userPcm = pcm;
    state.userSampleRate = sr;

    if (state.userAudioUrl) URL.revokeObjectURL(state.userAudioUrl);
    const wavBytes = Core.encodeWav16(pcm, sr);
    state.userAudioUrl = URL.createObjectURL(new Blob([wavBytes], { type: 'audio/wav' }));
    userAudioEl.src = state.userAudioUrl;
    el.btnPlayUser.disabled = false;
    el.btnAltCompare.disabled = false;

    const userTrack = Core.extractPitchTrack(pcm, sr);
    state.compareResult = Core.comparePitchContours(state.refTrack, userTrack, state.compareMode);

    const seg = getActiveSegment();
    if (seg && state.compareResult.ok) {
      if (seg.bestScore == null || state.compareResult.score > seg.bestScore) {
        seg.bestScore = state.compareResult.score;
      }
      seg.lastDiagnosis = state.compareResult.diagnosis;
      saveNoteForCurrent();
      renderFilmstrip();
    }

    updateScoreRingUI();
    redrawAllCanvases();
  }

  function runMockShadowingDemo() {
    if (!state.refTrack) return;
    stopAllPlayback();
    const mockPcm = Demo.synthesizeMockFromTrack(state.refTrack, state.sampleRate, {
      pitchShiftSemi: state.compareMode === 'absolute' ? -0.4 : -7.0,
      tailDriftSemi: -1.6,
      speedFactor: 1.05,
    });
    evaluateUserShadowing(mockPcm, state.sampleRate);
    showToast('已生成跨音域模拟跟读并完成语调叠影评分');
  }

  async function importUserRecordingFile(file) {
    if (!file) return;
    stopAllPlayback();
    closeSheet();
    try {
      const buf = await file.arrayBuffer();
      const ctx = getAudioContext();
      const decoded = await ctx.decodeAudioData(buf.slice(0));
      evaluateUserShadowing(new Float32Array(decoded.getChannelData(0)), decoded.sampleRate);
      showToast('已载入本地录音并完成叠影对比');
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

  // ==================== 句子拆分、合并与导出 ====================
  function splitCurrentSegment() {
    const seg = getActiveSegment();
    if (!seg) return;
    let splitT = state.playTime;
    if (splitT <= seg.start + 0.25 || splitT >= seg.end - 0.25) splitT = 0.5 * (seg.start + seg.end);
    if (seg.end - seg.start < 0.6) { showToast('本句时长太短，无法拆分'); return; }
    state.segments.splice(state.activeIndex + 1, 0, {
      start: Number(splitT.toFixed(3)), end: seg.end, note: '', hint: '', starred: false, bestScore: null, lastDiagnosis: '',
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

  async function saveCurrentSegmentAsSceneCard() {
    try {
      const seg = getActiveSegment();
      if (!seg || !state.samples) { showToast('当前没有可收藏的音频片段'); return; }
      if (!window.ShadowJpBridge || !window.ShadowJpBridge.saveStageClipAsScene) {
        showToast('日语工坊模块尚未就绪，请稍后重试');
        return;
      }
      const s0 = Math.max(0, Math.floor(seg.start * state.sampleRate));
      const s1 = Math.min(state.samples.length, Math.ceil(seg.end * state.sampleRate));
      if (s1 - s0 < Math.floor(state.sampleRate * 0.15)) {
        showToast('当前句子过短，请先拉宽 A/B 区间');
        return;
      }
      const slice = state.samples.subarray(s0, s1);
      const wavBytes = Core.encodeWav16(slice, state.sampleRate);
      const wavBlob = new Blob([wavBytes], { type: 'audio/wav' });
      const durationSec = Number(((s1 - s0) / state.sampleRate).toFixed(2));
      closeSheet();
      const saved = await window.ShadowJpBridge.saveStageClipAsScene({
        note: (el.noteInput.value || seg.note || '').trim(),
        hint: seg.hint || '',
        sourceTitle: state.sourceTitle || '精听录音',
        durationSec,
        wavBlob,
      });
      if (saved && el.btnSaveSceneCard) {
        el.btnSaveSceneCard.textContent = '已存句卡';
        setTimeout(() => { if (el.btnSaveSceneCard) el.btnSaveSceneCard.textContent = '存为句卡'; }, 1600);
      }
    } catch (err) {
      showToast(`存为句卡失败：${err && err.message ? err.message : '未知错误'}`);
    }
  }

  function exportAnkiCsvAction() {
    if (state.segments.length === 0) return;
    const list = state.onlyStarred ? state.segments.filter((s) => s.starred) : state.segments;
    if (list.length === 0) { showToast('当前没有收藏的难句'); return; }
    const csv = Core.exportAnkiCsv(state.sourceTitle, list);
    downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `${state.sourceTitle}_复习卡片.csv`);
    closeSheet();
    showToast(`已导出 ${list.length} 条 Anki 复习卡片`);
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
      el.lanQrBox.innerHTML = '<span style="font-size:12px;color:#63564D">请输入有效网址生成二维码</span>';
      return;
    }
    try { el.lanQrBox.innerHTML = QR.toSvg(urlStr.trim(), 184); }
    catch (err) { el.lanQrBox.innerHTML = `<span style="font-size:12px;color:#DC2626">${err.message}</span>`; }
  }

  function openLanModal() {
    el.lanModal.hidden = false;
    el.lanHint.textContent = '正在探测物理局域网地址...';
    const isHttp = window.location.protocol === 'http:' || window.location.protocol === 'https:';
    if (!isHttp) {
      el.lanUrlInput.value = '';
      el.lanHint.textContent = '请双击「启动桌面App.bat」开启局域网服务，或粘贴已部署的 HTTPS 网址。';
      renderLanQr('');
      return;
    }
    fetch('/api/lan-info')
      .then((res) => (res.ok ? res.json() : Promise.reject()))
      .then((info) => {
        const target = info.lanUrl || window.location.href;
        el.lanUrlInput.value = target;
        el.lanHint.textContent = info.lanUrl
          ? `已探测到局域网 IP（${info.ip}）。提示：同 Wi-Fi HTTP 下可完整精听切句，iPhone 实时麦克风录音需 HTTPS（见指南）。`
          : '未探测到局域网地址，当前显示本页地址。';
        renderLanQr(target);
      })
      .catch(() => {
        el.lanUrlInput.value = window.location.href;
        el.lanHint.textContent = '请用 iPhone 相机扫码打开，或粘贴部署好的 HTTPS 网址。';
        renderLanQr(window.location.href);
      });
  }

  // ==================== 事件绑定 ====================
  el.demoSelect.addEventListener('change', () => loadDemoPack(el.demoSelect.value));
  el.demoSelectSheet.addEventListener('change', () => {
    loadDemoPack(el.demoSelectSheet.value);
    closeSheet();
  });

  async function loadSubtitleFile(file) {
    if (!file) return;
    closeSheet();
    try {
      const txt = await file.text();
      const JP = window.ShadowJpCore;
      if (!JP) return;
      const segs = JP.parseTimedTranscript(txt, state.duration);
      if (!segs || segs.length === 0) {
        showToast('未识别到有效 .srt / .vtt / .lrc 时间轴');
        return;
      }
      // 限制在当前音频长度之内，若尚未导入长音频也允许作为完整句卡时间轴载入
      const dur = state.duration || 3600;
      const mapped = segs.map((s) => ({
        start: Math.min(dur, s.start),
        end: Math.min(dur, Math.max(s.start + 0.3, s.end)),
        note: s.note,
        hint: s.hint,
        starred: false,
        bestScore: null,
        lastDiagnosis: '',
      })).filter((s) => s.end > s.start + 0.05);
      if (mapped.length === 0) {
        showToast('字幕时间超出当前音频总时长，请先导入对应音视频文件');
        return;
      }
      state.segments = mapped;
      selectSegment(0, false);
      renderFilmstrip();
      showToast(`已按字幕/歌词精准切分 ${mapped.length} 句并填好台词`);
    } catch (_) {
      showToast('读取字幕文件失败');
    }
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
    if (state.userPcm) evaluateUserShadowing(state.userPcm, state.userSampleRate);
    else redrawAllCanvases();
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
  if (el.btnSaveSceneCard) el.btnSaveSceneCard.addEventListener('click', saveCurrentSegmentAsSceneCard);
  if (el.btnSSaveScene) el.btnSSaveScene.addEventListener('click', saveCurrentSegmentAsSceneCard);
  el.btnExportCsv.addEventListener('click', exportAnkiCsvAction);
  el.btnSExportCsv.addEventListener('click', exportAnkiCsvAction);

  el.btnOpenSheet.addEventListener('click', openSheet);
  el.btnCloseSheet.addEventListener('click', closeSheet);
  el.sheetBackdrop.addEventListener('click', (e) => { if (e.target === el.sheetBackdrop) closeSheet(); });

  el.btnTheme.addEventListener('click', () => {
    prefs.theme = prefs.theme === 'dark' ? 'light' : 'dark';
    savePrefs();
    applyTheme();
  });

  el.btnLanQr.addEventListener('click', openLanModal);
  el.btnCloseLan.addEventListener('click', () => { el.lanModal.hidden = true; });
  el.lanModal.addEventListener('click', (e) => { if (e.target === el.lanModal) el.lanModal.hidden = true; });
  el.lanUrlInput.addEventListener('input', () => renderLanQr(el.lanUrlInput.value));
  el.btnCopyLan.addEventListener('click', () => {
    const v = el.lanUrlInput.value.trim();
    if (v && navigator.clipboard) navigator.clipboard.writeText(v).then(() => showToast('已复制手机访问地址'), () => {});
  });

  window.addEventListener('keydown', (e) => {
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
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(scheduleRedraw);
    ro.observe(el.pitchCanvas.parentElement);
  }

  if ('serviceWorker' in navigator && (window.location.protocol === 'https:' || window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  // ==================== 桥接给日语工坊的跨视图跟读接口 ====================
  function loadCustomPack(pack) {
    stopAllPlayback();
    state.sourceId = pack.id;
    state.sourceTitle = pack.title;
    state.isVideo = false;
    state.samples = pack.samples;
    state.sampleRate = pack.sampleRate;
    state.duration = pack.samples.length / pack.sampleRate;
    state.wavePeaks = Core.buildWaveformPeaks(pack.samples, 480);
    state.compareMode = pack.mode || 'relative';
    updateCompareModeUI();

    const wavBytes = Core.encodeWav16(pack.samples, pack.sampleRate);
    attachMediaSource(new Blob([wavBytes], { type: 'audio/wav' }), false);

    state.segments = pack.presetSegments.map((s) => ({
      start: s.start,
      end: s.end,
      note: s.note || '',
      hint: s.hint || '',
      starred: false,
      bestScore: null,
      lastDiagnosis: '',
    }));

    el.sourceTitleDisplay.textContent = state.sourceTitle;
    el.videoWrap.hidden = true;
    el.btnToggleVideo.hidden = true;
    selectSegment(0, true);
    renderFilmstrip();
  }

  async function decodeAudioWithTimeout(arrayBuf, timeoutMs) {
    const ctx = getAudioContext();
    return new Promise((resolve, reject) => {
      let done = false;
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        reject(new Error('音频解码超时'));
      }, timeoutMs || 4000);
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
    try {
      const arrayBuf = await opts.blob.arrayBuffer();
      let mono = null;
      let sr = 24000;
      let dur = 0;

      // 16-bit PCM WAV 直接同步解码，零延迟且不依赖 AudioContext 硬件状态
      const wavFast = Core.decodeWav16 ? Core.decodeWav16(arrayBuf) : null;
      if (wavFast && wavFast.samples.length > 0) {
        mono = wavFast.samples;
        sr = wavFast.sampleRate;
        dur = wavFast.duration;
      } else {
        const decoded = await decodeAudioWithTimeout(arrayBuf, 4000);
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

      state.sourceId = `clip:${opts.key || Date.now()}`;
      state.sourceTitle = opts.title || '句卡真人原声';
      state.isVideo = false;
      state.samples = mono;
      state.sampleRate = sr;
      state.duration = dur;
      state.wavePeaks = Core.buildWaveformPeaks(mono, 480);
      state.compareMode = 'relative';
      updateCompareModeUI();

      attachMediaSource(opts.blob, false);
      state.segments = [{
        start: 0,
        end: Number(dur.toFixed(3)),
        note: opts.note || '',
        hint: opts.hint || '已载入真人原声切片，点下方绿色按钮直接跟读对比语调',
        starred: false,
        bestScore: null,
        lastDiagnosis: '',
      }];

      el.sourceTitleDisplay.textContent = state.sourceTitle;
      el.videoWrap.hidden = true;
      el.btnToggleVideo.hidden = true;
      selectSegment(0, false);
      renderFilmstrip();
      return true;
    } catch (_) {
      showToast('真人音频解码失败，请尝试重新绑定常见 MP3 / WAV / M4A 片段');
      return false;
    }
  }

  window.ShadowAppBridge = {
    loadCustomPack,
    loadRealAudioClip,
    redraw: redrawAllCanvases,
    showToast,
  };

  syncRangePct(el.sensRange);
  applyTheme();
  loadDemoPack('jp-pitch');
})();
