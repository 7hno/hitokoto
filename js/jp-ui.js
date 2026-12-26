/**
 * 语调叠影精听复读工坊：入门日语工坊与可无限扩容内容中心
 * 包含：五十音与错题加权刷题 / Pitch Accent 折线与送舞台跟读 / 动词活用与自测 /
 *       实用场景句卡 / 扩充库（手录新增、JSON热合并、AI造包Prompt、远程URL拉取、在线词典速查入库）
 */
(function () {
  'use strict';

  const JP = window.ShadowJpCore;
  const Demo = window.ShadowDemoSynth;
  const Core = window.ShadowPitchCore;
  const AudioStore = window.ShadowAudioStore;

  const MISS_KEY = 'shadow_jp_kana_miss_v1';
  const CUSTOM_PACK_KEY = 'shadow_jp_custom_pack_v1';
  const REMOTE_URL_KEY = 'shadow_jp_remote_pack_url_v1';
  const SUBS_KEY = 'shadow_jp_remote_subs_v1';
  const AUTO_SYNC_KEY = 'shadow_jp_auto_sync_v1';

  const st = {
    activeSub: 'kana', // 'kana' | 'pitch' | 'verb' | 'scene' | 'packs'
    kanaGroup: 'seion',
    kanaScript: 'hira',
    kanaQuizOpen: false,
    kanaQuizMode: 'audio',
    kanaQuizItem: null,
    kanaQuizOptions: [],
    kanaQuizAnswered: false,
    kanaStreak: 0,
    kanaTotal: 0,
    kanaCorrect: 0,
    kanaMissMap: loadJson(MISS_KEY, {}),
    customPack: loadCustomPack(),
    subscriptions: JP.normalizeSubscriptionList(loadJson(SUBS_KEY, [])),
    autoSync: loadJson(AUTO_SYNC_KEY, true) !== false,
    clipMetaMap: new Map(),
    pendingClipKey: '',
    pitchKana: 'はし',
    pitchAccent: 2,
    pitchLabel: '橋（桥梁）',
    pitchNote: '2型尾高 LH(+L)，接助词「が」骤降；对比 0型平板「端」与 1型头高「箸」',
    pitchQuery: '',
    verbKana: 'のむ',
    verbGroup: 'auto',
    verbKanji: '飲む（喝）',
    verbTip: '五段む结尾 → 拨音便「飲んで / 飲んだ」',
    verbQuizOpen: false,
    verbQuizQ: null,
    verbQuizAnswered: false,
    verbStreak: 0,
    sceneCat: '全部',
    sceneQuery: '',
  };

  let synthAudioEl = new Audio();
  let synthUrl = null;
  let jaVoice = null;

  function loadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (_) {
      return fallback;
    }
  }

  function loadCustomPack() {
    const raw = loadJson(CUSTOM_PACK_KEY, null);
    return {
      pitch: Array.isArray(raw && raw.pitch) ? raw.pitch : [],
      verbs: Array.isArray(raw && raw.verbs) ? raw.verbs : [],
      scenes: Array.isArray(raw && raw.scenes) ? raw.scenes : [],
    };
  }

  function saveCustomPack() {
    try { localStorage.setItem(CUSTOM_PACK_KEY, JSON.stringify(st.customPack)); } catch (_) {}
  }

  function saveSubscriptions() {
    try { localStorage.setItem(SUBS_KEY, JSON.stringify(st.subscriptions)); } catch (_) {}
  }

  function saveAutoSyncPref() {
    try { localStorage.setItem(AUTO_SYNC_KEY, JSON.stringify(st.autoSync)); } catch (_) {}
  }

  function saveMissMap() {
    try { localStorage.setItem(MISS_KEY, JSON.stringify(st.kanaMissMap)); } catch (_) {}
  }

  function playRealClipBlob(blob, rate) {
    if (!blob) return;
    if (synthUrl) URL.revokeObjectURL(synthUrl);
    synthUrl = URL.createObjectURL(blob);
    synthAudioEl.pause();
    synthAudioEl.src = synthUrl;
    synthAudioEl.playbackRate = rate || 1;
    if ('preservesPitch' in synthAudioEl) synthAudioEl.preservesPitch = true;
    if ('webkitPreservesPitch' in synthAudioEl) synthAudioEl.webkitPreservesPitch = true;
    if ('mozPreservesPitch' in synthAudioEl) synthAudioEl.mozPreservesPitch = true;
    synthAudioEl.currentTime = 0;
    synthAudioEl.play().catch(() => {});
  }

  async function measureAudioDuration(blob) {
    return new Promise((resolve) => {
      const url = URL.createObjectURL(blob);
      const a = new Audio();
      const done = (dur) => { URL.revokeObjectURL(url); resolve(Number.isFinite(dur) ? dur : 0); };
      a.onloadedmetadata = () => done(a.duration);
      a.onerror = () => done(0);
      a.src = url;
    });
  }

  // 获取合并后的全量动态词库（自定义优先展示在最前面！）
  function getAllPitchLexicon() { return [...st.customPack.pitch, ...JP.PITCH_LEXICON]; }
  function getAllVerbs() { return [...st.customPack.verbs, ...JP.BUILTIN_VERBS]; }
  function getAllScenes() { return [...st.customPack.scenes, ...JP.JP_SCENES]; }

  // ==================== 日语语音朗读 ====================
  function refreshJaVoice() {
    if (!('speechSynthesis' in window)) return;
    const list = window.speechSynthesis.getVoices() || [];
    jaVoice = list.find((v) => /ja[-_]JP/i.test(v.lang)) || list.find((v) => /^ja/i.test(v.lang)) || null;
  }
  if ('speechSynthesis' in window) {
    refreshJaVoice();
    window.speechSynthesis.onvoiceschanged = refreshJaVoice;
  }

  function speakJp(text, rate) {
    if (!text) return false;
    if ('speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
        const utt = new SpeechSynthesisUtterance(text);
        utt.lang = 'ja-JP';
        utt.rate = rate || 0.95;
        if (jaVoice) utt.voice = jaVoice;
        window.speechSynthesis.speak(utt);
        return true;
      } catch (_) {}
    }
    return false;
  }

  function playSynthesizedPitch(label, morae, levels, particleLevel) {
    const pack = Demo.buildCustomPitchPractice(label, morae, levels, particleLevel, '');
    const wav = Core.encodeWav16(pack.samples, pack.sampleRate);
    if (synthUrl) URL.revokeObjectURL(synthUrl);
    synthUrl = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }));
    synthAudioEl.pause();
    synthAudioEl.src = synthUrl;
    synthAudioEl.currentTime = 0;
    synthAudioEl.play().catch(() => {});
  }

  function toast(msg) {
    if (window.ShadowAppBridge && window.ShadowAppBridge.showToast) {
      window.ShadowAppBridge.showToast(msg);
    }
  }

  function copyText(txt, okMsg) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).then(() => toast(okMsg || '已复制'), () => {});
    }
  }

  // ==================== DOM 引用 ====================
  const el = {
    viewSwitchStage: document.getElementById('view-switch-stage'),
    viewSwitchJp: document.getElementById('view-switch-jp'),
    theaterStage: document.getElementById('theater-stage'),
    jpWorkshop: document.getElementById('jp-workshop'),
    subTabs: document.getElementById('jp-sub-tabs'),
    paneKana: document.getElementById('jp-pane-kana'),
    panePitch: document.getElementById('jp-pane-pitch'),
    paneVerb: document.getElementById('jp-pane-verb'),
    paneScene: document.getElementById('jp-pane-scene'),
    panePacks: document.getElementById('jp-pane-packs'),

    kanaGroupSeg: document.getElementById('kana-group-seg'),
    kanaScriptSeg: document.getElementById('kana-script-seg'),
    btnKanaQuizToggle: document.getElementById('btn-kana-quiz-toggle'),
    kanaInfoBanner: document.getElementById('kana-info-banner'),
    kanaGridWrap: document.getElementById('kana-grid-wrap'),
    kanaQuizWrap: document.getElementById('kana-quiz-wrap'),

    pitchInput: document.getElementById('jp-pitch-input'),
    pitchAccentBar: document.getElementById('jp-pitch-accent-bar'),
    pitchTypeTitle: document.getElementById('jp-pitch-type-title'),
    pitchSvgBox: document.getElementById('jp-pitch-svg-box'),
    pitchNoteText: document.getElementById('jp-pitch-note'),
    btnPitchPlaySynth: document.getElementById('btn-pitch-play-synth'),
    btnPitchSpeak: document.getElementById('btn-pitch-speak'),
    btnPitchSendStage: document.getElementById('btn-pitch-send-stage'),
    pitchSearch: document.getElementById('jp-pitch-search'),
    pitchLexiconWrap: document.getElementById('jp-pitch-lexicon'),

    verbInput: document.getElementById('jp-verb-input'),
    verbGroupSelect: document.getElementById('jp-verb-group'),
    btnVerbQuizToggle: document.getElementById('btn-verb-quiz-toggle'),
    verbStudyWrap: document.getElementById('jp-verb-study-wrap'),
    verbMetaLine: document.getElementById('jp-verb-meta'),
    verbFormsGrid: document.getElementById('jp-verb-forms'),
    verbPresetsWrap: document.getElementById('jp-verb-presets'),
    verbQuizWrap: document.getElementById('jp-verb-quiz'),

    sceneCatBar: document.getElementById('jp-scene-cats'),
    sceneSearch: document.getElementById('jp-scene-search'),
    btnExportJpCsv: document.getElementById('btn-export-jp-csv'),
    sceneListWrap: document.getElementById('jp-scene-list'),

    // 扩充库与热更新 DOM
    packStats: document.getElementById('jp-pack-stats'),
    dictQuery: document.getElementById('jp-dict-query'),
    btnDictLookup: document.getElementById('btn-dict-lookup'),
    dictResults: document.getElementById('jp-dict-results'),
    addKindSeg: document.getElementById('add-kind-seg'),
    formAddScene: document.getElementById('form-add-scene'),
    formAddPitch: document.getElementById('form-add-pitch'),
    formAddVerb: document.getElementById('form-add-verb'),
    addScJp: document.getElementById('add-sc-jp'),
    addScKana: document.getElementById('add-sc-kana'),
    addScZh: document.getElementById('add-sc-zh'),
    addScCat: document.getElementById('add-sc-cat'),
    addScTip: document.getElementById('add-sc-tip'),
    addPaKanji: document.getElementById('add-pa-kanji'),
    addPaKana: document.getElementById('add-pa-kana'),
    addPaAccent: document.getElementById('add-pa-accent'),
    addPaMeaning: document.getElementById('add-pa-meaning'),
    addVbKanji: document.getElementById('add-vb-kanji'),
    addVbKana: document.getElementById('add-vb-kana'),
    addVbGroup: document.getElementById('add-vb-group'),
    addVbMeaning: document.getElementById('add-vb-meaning'),
    btnCopyAiPrompt: document.getElementById('btn-copy-ai-prompt'),
    btnImportPackFile: document.getElementById('btn-import-pack-file'),
    fileImportPack: document.getElementById('file-import-pack'),
    fileSceneAudio: document.getElementById('file-scene-audio'),
    packJsonInput: document.getElementById('jp-pack-json-input'),
    btnMergePackText: document.getElementById('btn-merge-pack-text'),
    btnExportCustomPack: document.getElementById('btn-export-custom-pack'),
    btnClearCustomPack: document.getElementById('btn-clear-custom-pack'),
    builtinPacksWrap: document.getElementById('jp-builtin-packs'),
    remoteUrlInput: document.getElementById('jp-remote-url'),
    btnFetchRemotePack: document.getElementById('btn-fetch-remote-pack'),
    btnSyncAllSubs: document.getElementById('btn-sync-all-subs'),
    btnToggleAutoSync: document.getElementById('btn-toggle-auto-sync'),
    subListWrap: document.getElementById('jp-sub-list'),
  };

  if (!el.jpWorkshop) return;

  // ==================== 顶层视图与子模块切换 ====================
  function setMainView(view) {
    const isJp = view === 'jp';
    el.theaterStage.hidden = isJp;
    el.jpWorkshop.hidden = !isJp;
    el.viewSwitchStage.classList.toggle('is-active', !isJp);
    el.viewSwitchJp.classList.toggle('is-active', isJp);
    if (!isJp && window.ShadowAppBridge && window.ShadowAppBridge.redraw) {
      requestAnimationFrame(window.ShadowAppBridge.redraw);
    }
  }

  function setSubTab(sub) {
    st.activeSub = sub;
    el.subTabs.querySelectorAll('[data-jp-sub]').forEach((b) => {
      b.classList.toggle('is-active', b.getAttribute('data-jp-sub') === sub);
    });
    el.paneKana.hidden = sub !== 'kana';
    el.panePitch.hidden = sub !== 'pitch';
    el.paneVerb.hidden = sub !== 'verb';
    el.paneScene.hidden = sub !== 'scene';
    el.panePacks.hidden = sub !== 'packs';
    if (sub === 'packs') renderPackStats();
  }

  function refreshAllContentViews() {
    renderPitchLexicon();
    renderVerbPresets();
    renderScenesSection();
    renderPackStats();
  }

  // ==================== 模块 1：五十音图与闪电刷题 ====================
  function renderKanaSection() {
    el.kanaGridWrap.hidden = st.kanaQuizOpen;
    el.kanaQuizWrap.hidden = !st.kanaQuizOpen;
    el.btnKanaQuizToggle.classList.toggle('is-active-toggle', st.kanaQuizOpen);
    el.btnKanaQuizToggle.textContent = st.kanaQuizOpen ? '返回五十音表' : '闪电听辨测验';

    if (st.kanaQuizOpen) {
      renderKanaQuiz();
      return;
    }

    const rows = st.kanaGroup === 'dakuon'
      ? JP.KANA_DAKUON_ROWS
      : (st.kanaGroup === 'yoon' ? JP.KANA_YOON_ROWS : JP.KANA_SEION_ROWS);
    const cols = st.kanaGroup === 'yoon' ? 3 : 5;

    el.kanaGridWrap.innerHTML = '';
    const table = document.createElement('div');
    table.className = `kana-matrix cols-${cols}`;

    rows.forEach((r) => {
      const rowLabel = document.createElement('div');
      rowLabel.className = 'kana-row-label';
      rowLabel.textContent = r.row;
      table.appendChild(rowLabel);

      r.items.forEach((item) => {
        if (!item) {
          const empty = document.createElement('div');
          empty.className = 'kana-cell is-empty';
          table.appendChild(empty);
          return;
        }
        const misses = st.kanaMissMap[item.hira] || 0;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'kana-cell' + (misses > 0 ? ' has-miss' : '');
        const mainGlyph = st.kanaScript === 'kata' ? item.kata : item.hira;
        const subGlyph = st.kanaScript === 'both' ? `${item.kata} / ${item.romaji}` : item.romaji;
        btn.innerHTML = `
          <span class="kana-glyph">${mainGlyph}</span>
          <span class="kana-romaji">${subGlyph}</span>
          ${misses > 0 ? `<i class="kana-miss-dot" title="曾答错 ${misses} 次"></i>` : ''}
        `;
        btn.addEventListener('click', () => {
          speakJp(item.hira, 0.88);
          el.kanaInfoBanner.innerHTML = `
            <strong class="kana-info-big">${item.hira} / ${item.kata}</strong>
            <span class="kana-info-ro">${item.romaji}</span>
            <span class="kana-info-origin">字源：${item.origin}</span>
            <span class="kana-info-tip">${item.tip}</span>
          `;
        });
        table.appendChild(btn);
      });
    });

    el.kanaGridWrap.appendChild(table);
  }

  function pickWeightedKana(pool) {
    const weights = pool.map((it) => 1 + (st.kanaMissMap[it.hira] || 0) * 3);
    const total = weights.reduce((a, b) => a + b, 0);
    let r = Math.random() * total;
    for (let i = 0; i < pool.length; i++) {
      r -= weights[i];
      if (r <= 0) return pool[i];
    }
    return pool[pool.length - 1];
  }

  function nextKanaQuizQuestion() {
    const pool = JP.getFlatKanaList(st.kanaGroup);
    const target = pickWeightedKana(pool);
    const opts = [target];
    const used = new Set([target.hira]);
    while (opts.length < 4 && opts.length < pool.length) {
      const cand = pool[Math.floor(Math.random() * pool.length)];
      if (!used.has(cand.hira) && cand.romaji !== target.romaji) {
        used.add(cand.hira);
        opts.push(cand);
      }
    }
    opts.sort(() => Math.random() - 0.5);
    st.kanaQuizItem = target;
    st.kanaQuizOptions = opts;
    st.kanaQuizAnswered = false;
    if (st.kanaQuizMode === 'audio') speakJp(target.hira, 0.85);
    renderKanaQuiz();
  }

  function renderKanaQuiz() {
    if (!st.kanaQuizItem) { nextKanaQuizQuestion(); return; }
    const q = st.kanaQuizItem;
    const acc = st.kanaTotal > 0 ? Math.round((st.kanaCorrect / st.kanaTotal) * 100) : 100;
    const missTotal = Object.values(st.kanaMissMap).filter((n) => n > 0).length;

    let promptHtml = '';
    if (st.kanaQuizMode === 'audio') {
      promptHtml = `<button type="button" id="btn-kq-replay" class="orb-btn is-play kq-play-btn">再听一遍发音</button><div class="kq-sub">听发音选出对应的平/片假名（答错项会自动加权复抽）</div>`;
    } else if (st.kanaQuizMode === 'hira2kata') {
      promptHtml = `<div class="kq-big">${q.hira}</div><div class="kq-sub">选出对应的片假名</div>`;
    } else {
      promptHtml = `<div class="kq-big">${st.kanaScript === 'kata' ? q.kata : q.hira}</div><div class="kq-sub">选出对应的罗马音</div>`;
    }

    el.kanaQuizWrap.innerHTML = `
      <div class="quiz-top-bar">
        <div class="segmented-control">
          <button type="button" class="seg-tab ${st.kanaQuizMode === 'audio' ? 'is-active' : ''}" data-kqm="audio">听音辨假名</button>
          <button type="button" class="seg-tab ${st.kanaQuizMode === 'hira2kata' ? 'is-active' : ''}" data-kqm="hira2kata">平→片互测</button>
          <button type="button" class="seg-tab ${st.kanaQuizMode === 'kana2romaji' ? 'is-active' : ''}" data-kqm="kana2romaji">假名→罗马音</button>
        </div>
        <div class="quiz-stat">连对 <strong>${st.kanaStreak}</strong> / 正确率 <strong>${acc}%</strong> / 错题池 <strong>${missTotal}</strong></div>
      </div>
      <div class="quiz-prompt-box">${promptHtml}</div>
      <div class="quiz-options-grid" id="kq-options"></div>
      <div class="quiz-feedback" id="kq-feedback"></div>
    `;

    el.kanaQuizWrap.querySelectorAll('[data-kqm]').forEach((b) => {
      b.addEventListener('click', () => { st.kanaQuizMode = b.getAttribute('data-kqm'); nextKanaQuizQuestion(); });
    });
    const replayBtn = el.kanaQuizWrap.querySelector('#btn-kq-replay');
    if (replayBtn) replayBtn.addEventListener('click', () => speakJp(q.hira, 0.85));

    const optWrap = el.kanaQuizWrap.querySelector('#kq-options');
    const fb = el.kanaQuizWrap.querySelector('#kq-feedback');
    st.kanaQuizOptions.forEach((opt) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'quiz-opt-btn';
      btn.textContent = st.kanaQuizMode === 'kana2romaji' ? opt.romaji : (st.kanaQuizMode === 'hira2kata' ? opt.kata : `${opt.hira} / ${opt.kata}`);
      btn.addEventListener('click', () => {
        if (st.kanaQuizAnswered) return;
        st.kanaQuizAnswered = true;
        st.kanaTotal++;
        if (opt.hira === q.hira) {
          st.kanaCorrect++;
          st.kanaStreak++;
          if (st.kanaMissMap[q.hira] > 0) { st.kanaMissMap[q.hira] = Math.max(0, st.kanaMissMap[q.hira] - 1); saveMissMap(); }
          btn.classList.add('is-correct');
          fb.innerHTML = `<span class="fb-ok">回答正确：${q.hira} / ${q.kata} (${q.romaji})，${q.tip}</span><button type="button" class="pill-btn" id="btn-kq-next">下一题</button>`;
        } else {
          st.kanaStreak = 0;
          st.kanaMissMap[q.hira] = (st.kanaMissMap[q.hira] || 0) + 1;
          saveMissMap();
          btn.classList.add('is-wrong');
          fb.innerHTML = `<span class="fb-err">正确答案是 ${q.hira} / ${q.kata} (${q.romaji})，字源 ${q.origin}，${q.tip}</span><button type="button" class="pill-btn" id="btn-kq-next">下一题</button>`;
        }
        speakJp(q.hira, 0.9);
        const nextBtn = fb.querySelector('#btn-kq-next');
        if (nextBtn) nextBtn.addEventListener('click', nextKanaQuizQuestion);
      });
      optWrap.appendChild(btn);
    });
  }

  // ==================== 模块 2：Pitch Accent 动态折线图与扩容词库 ====================
  function renderPitchSection() {
    const morae = JP.splitMorae(st.pitchKana);
    const n = morae.length;
    if (st.pitchAccent > n) st.pitchAccent = 0;

    el.pitchAccentBar.innerHTML = '';
    for (let k = 0; k <= Math.min(n, 7); k++) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mini-pill' + (st.pitchAccent === k ? ' is-active-toggle' : '');
      btn.textContent = k === 0 ? '0型 平板' : (k === 1 ? '1型 头高' : (k === n ? `${k}型 尾高` : `${k}型 中高`));
      btn.addEventListener('click', () => {
        st.pitchAccent = k;
        st.pitchLabel = st.pitchKana;
        st.pitchNote = '手动切换核型观察每拍与助词「が」的高低变化，可试听或送入主舞台跟读。';
        renderPitchSection();
      });
      el.pitchAccentBar.appendChild(btn);
    }

    const pat = JP.computePitchPattern(morae, st.pitchAccent);
    el.pitchTypeTitle.textContent = n > 0 ? `${st.pitchLabel}（共 ${n} 拍，${pat.typeName}）` : '请输入假名查看标准拍调折线';
    el.pitchNoteText.textContent = st.pitchNote;
    el.pitchSvgBox.innerHTML = buildPitchSvg(pat);
  }

  function buildPitchSvg(pat) {
    const n = pat.morae.length;
    if (n === 0) return '<div class="empty-tip">在上方输入平假名或片假名，如 はし / ありがとう / コーヒー</div>';

    const stepX = Math.max(54, Math.min(76, Math.floor(560 / (n + 1))));
    const padX = 44;
    const width = padX * 2 + stepX * n;
    const height = 148;
    const yHigh = 42;
    const yLow = 94;

    const pts = pat.morae.map((m, i) => ({
      x: padX + i * stepX,
      y: pat.levels[i] === 'H' ? yHigh : yLow,
      text: m,
      level: pat.levels[i],
      isDrop: pat.dropAfter === i,
    }));
    const pPt = { x: padX + n * stepX, y: pat.particleLevel === 'H' ? yHigh : yLow };
    const mainPoly = pts.map((p) => `${p.x},${p.y}`).join(' ');
    const lastPt = pts[pts.length - 1];

    let nodesSvg = '';
    pts.forEach((p, idx) => {
      nodesSvg += `
        <circle cx="${p.x}" cy="${p.y}" r="6.5" class="pa-node ${p.isDrop ? 'is-kernel' : ''}" />
        ${p.isDrop ? `<path d="M${p.x + 10},${p.y - 11} h7 v12" class="pa-kernel-mark" />` : ''}
        <text x="${p.x}" y="128" text-anchor="middle" class="pa-mora-text">${p.text}</text>
        <text x="${p.x}" y="18" text-anchor="middle" class="pa-hl-tag">${idx + 1} ${p.level}</text>
      `;
    });

    const particleSvg = `
      <line x1="${lastPt.x}" y1="${lastPt.y}" x2="${pPt.x}" y2="${pPt.y}" class="pa-particle-line" />
      <circle cx="${pPt.x}" cy="${pPt.y}" r="6" class="pa-particle-node" />
      <text x="${pPt.x}" y="128" text-anchor="middle" class="pa-particle-text">(が)</text>
      <text x="${pPt.x}" y="18" text-anchor="middle" class="pa-hl-tag">助词 ${pat.particleLevel}</text>
    `;

    return `
      <svg class="pitch-diagram-svg" viewBox="0 0 ${width} ${height}" preserveAspectRatio="xMidYMid meet">
        <line x1="16" y1="${yHigh}" x2="${width - 16}" y2="${yHigh}" class="pa-guide" />
        <line x1="16" y1="${yLow}" x2="${width - 16}" y2="${yLow}" class="pa-guide" />
        <polyline points="${mainPoly}" class="pa-main-line" />
        ${particleSvg}
        ${nodesSvg}
      </svg>
    `;
  }

  function renderPitchLexicon() {
    el.pitchLexiconWrap.innerHTML = '';
    const q = st.pitchQuery.trim().toLowerCase();
    const list = getAllPitchLexicon().filter((e) => !q || `${e.kanji}${e.kana}${e.meaning}${e.group}`.toLowerCase().includes(q));
    if (list.length === 0) {
      el.pitchLexiconWrap.innerHTML = '<div class="empty-tip">未找到匹配词条，可切至「扩充库」手动添加或查词入库。</div>';
      return;
    }
    list.forEach((entry) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'lex-chip';
      btn.innerHTML = `<span class="lex-word">${entry.kanji}${entry.custom ? ' <em>自建</em>' : ''}</span><span class="lex-meta">${entry.kana} / ${entry.accent}型 / ${entry.meaning}</span>`;
      btn.addEventListener('click', () => {
        st.pitchKana = entry.kana;
        st.pitchAccent = entry.accent;
        st.pitchLabel = `${entry.kanji}（${entry.meaning}）`;
        st.pitchNote = entry.note || `${entry.accent}型`;
        el.pitchInput.value = entry.kana;
        renderPitchSection();
        const pat = JP.computePitchPattern(JP.splitMorae(entry.kana), entry.accent);
        playSynthesizedPitch(st.pitchLabel, pat.morae, pat.levels, pat.particleLevel);
      });
      el.pitchLexiconWrap.appendChild(btn);
    });
  }

  // ==================== 模块 3：动词活用推导与自测 ====================
  function renderVerbSection() {
    if (el.verbStudyWrap) el.verbStudyWrap.hidden = st.verbQuizOpen;
    el.verbQuizWrap.hidden = !st.verbQuizOpen;
    el.btnVerbQuizToggle.classList.toggle('is-active-toggle', st.verbQuizOpen);
    el.btnVerbQuizToggle.textContent = st.verbQuizOpen ? '返回活用推导' : '动词变形自测';

    if (st.verbQuizOpen) { renderVerbQuiz(); return; }

    try {
      const grp = st.verbGroup === 'auto' ? undefined : st.verbGroup;
      const res = JP.conjugateVerb(st.verbKana, grp);
      el.verbMetaLine.textContent = `${st.verbKanji || res.dict} / ${res.groupLabel}${st.verbTip ? `，${st.verbTip}` : ''}`;

      el.verbFormsGrid.innerHTML = '';
      res.forms.forEach((f) => {
        const row = document.createElement('div');
        row.className = 'verb-form-item';
        row.innerHTML = `
          <div class="vf-top">
            <span class="vf-name">${f.name}</span>
            <button type="button" class="mini-pill vf-speak" title="朗读该形态">朗读</button>
          </div>
          <div class="vf-result">${f.result}</div>
          <div class="vf-rule">${f.rule}</div>
        `;
        row.querySelector('.vf-speak').addEventListener('click', () => speakJp(f.result, 0.9));
        el.verbFormsGrid.appendChild(row);
      });
    } catch (err) {
      el.verbMetaLine.textContent = err.message;
      el.verbFormsGrid.innerHTML = '';
    }
  }

  function renderVerbPresets() {
    el.verbPresetsWrap.innerHTML = '';
    getAllVerbs().forEach((v) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mini-pill';
      btn.textContent = `${v.kanji} (${v.meaning})`;
      btn.addEventListener('click', () => {
        st.verbKana = v.kana;
        st.verbGroup = v.group;
        st.verbKanji = `${v.kanji}（${v.kana}，${v.meaning}）`;
        st.verbTip = v.tip || '';
        el.verbInput.value = v.kana;
        el.verbGroupSelect.value = v.group;
        renderVerbSection();
        speakJp(v.kana, 0.9);
      });
      el.verbPresetsWrap.appendChild(btn);
    });
  }

  function buildVerbDistractors(verbObj, formKey, correctText) {
    const stem = verbObj.kana.slice(0, -1);
    const pool = new Set();
    if (formKey === 'te') ['って', 'んで', 'いて', 'いで', 'して', 'て'].forEach((s) => pool.add(stem + s));
    else if (formKey === 'ta') ['った', 'んだ', 'いた', 'いだ', 'した', 'た'].forEach((s) => pool.add(stem + s));
    else if (formKey === 'nai') ['わない', 'あない', 'らない', 'かない', 'まない', 'ない', 'きない', 'こない'].forEach((s) => pool.add(stem + s));
    else if (formKey === 'masu') ['います', 'ります', 'きます', 'みます', 'ます', 'します'].forEach((s) => pool.add(stem + s));
    else ['える', 'られる', 'れる', 'よう', 'おう', 'できる'].forEach((s) => pool.add(stem + s));
    pool.delete(correctText);
    return [correctText, ...Array.from(pool).sort(() => Math.random() - 0.5).slice(0, 3)].sort(() => Math.random() - 0.5);
  }

  function nextVerbQuiz() {
    const pool = getAllVerbs();
    const v = pool[Math.floor(Math.random() * pool.length)];
    const conj = JP.conjugateVerb(v.kana, v.group);
    const targetForms = conj.forms.filter((f) => ['masu', 'te', 'ta', 'nai', 'potential'].includes(f.key));
    const f = targetForms[Math.floor(Math.random() * targetForms.length)];
    st.verbQuizQ = { verb: v, form: f, options: buildVerbDistractors(v, f.key, f.result) };
    st.verbQuizAnswered = false;
    renderVerbQuiz();
  }

  function renderVerbQuiz() {
    if (!st.verbQuizQ) { nextVerbQuiz(); return; }
    const { verb, form, options } = st.verbQuizQ;
    el.verbQuizWrap.innerHTML = `
      <div class="quiz-top-bar">
        <span class="filmstrip-title">随机动词活用自测（含你扩充的自定义动词）</span>
        <span class="quiz-stat">当前连对 <strong>${st.verbStreak}</strong></span>
      </div>
      <div class="quiz-prompt-box">
        <div class="kq-big">${verb.kanji} <small>(${verb.kana})</small></div>
        <div class="kq-sub">释义：${verb.meaning}，请选出它的 <strong>${form.name}</strong></div>
      </div>
      <div class="quiz-options-grid" id="vq-options"></div>
      <div class="quiz-feedback" id="vq-feedback"></div>
    `;

    const optWrap = el.verbQuizWrap.querySelector('#vq-options');
    const fb = el.verbQuizWrap.querySelector('#vq-feedback');
    options.forEach((opt) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'quiz-opt-btn';
      btn.textContent = opt;
      btn.addEventListener('click', () => {
        if (st.verbQuizAnswered) return;
        st.verbQuizAnswered = true;
        if (opt === form.result) {
          st.verbStreak++;
          btn.classList.add('is-correct');
          fb.innerHTML = `<span class="fb-ok">正确：${form.result}（${form.rule}）</span><button type="button" class="pill-btn" id="btn-vq-next">下一题</button>`;
        } else {
          st.verbStreak = 0;
          btn.classList.add('is-wrong');
          fb.innerHTML = `<span class="fb-err">应为「${form.result}」：${form.rule}${verb.tip ? `（${verb.tip}）` : ''}</span><button type="button" class="pill-btn" id="btn-vq-next">下一题</button>`;
        }
        speakJp(form.result, 0.9);
        fb.querySelector('#btn-vq-next').addEventListener('click', nextVerbQuiz);
      });
      optWrap.appendChild(btn);
    });
  }

  // ==================== 模块 4：高频实用场景句卡 ====================
  function renderScenesSection() {
    const all = getAllScenes();
    const cats = ['全部', ...Array.from(new Set(all.map((s) => s.category)))];
    if (!cats.includes(st.sceneCat)) st.sceneCat = '全部';

    el.sceneCatBar.innerHTML = '';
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
      return `${s.jp}${s.kana}${s.romaji}${s.zh}${s.tip}`.toLowerCase().includes(q);
    });

    el.sceneListWrap.innerHTML = '';
    if (list.length === 0) {
      el.sceneListWrap.innerHTML = '<div class="empty-tip">暂无匹配句卡，可切至「扩充库」添加或批量导入 JSON 内容包。</div>';
      return;
    }

    list.forEach((s) => {
      const row = document.createElement('article');
      row.className = 'scene-row';
      const clipKey = JP.makeSceneClipKey(s);
      const clipMeta = clipKey ? st.clipMetaMap.get(clipKey) : null;
      const durBadge = clipMeta
        ? `<span class="scene-audio-badge">真人原声${clipMeta.durationSec ? ` ${clipMeta.durationSec}s` : ''}</span>`
        : '';
      const bdHtml = (s.breakdown || []).map((b) => `<li><strong>${b.word}</strong><em>${b.role || ''}</em><span>${b.meaning || ''}</span></li>`).join('');
      const audioBtnsHtml = clipMeta
        ? `
            <button type="button" class="mini-pill sc-real-play is-active-toggle">播真人</button>
            <button type="button" class="mini-pill sc-real-slow">0.75× 慢播</button>
            <button type="button" class="mini-pill sc-stage">送入舞台跟读</button>
            <button type="button" class="mini-pill sc-bind-audio">重绑</button>
            <button type="button" class="mini-pill sc-del-audio">删音频</button>
          `
        : `
            <button type="button" class="mini-pill sc-read">朗读</button>
            <button type="button" class="mini-pill sc-slow">0.75× 慢读</button>
            <button type="button" class="mini-pill sc-bind-audio">绑真人音频</button>
            <button type="button" class="mini-pill sc-stage">送入舞台跟读</button>
          `;

      row.innerHTML = `
        <div class="scene-head">
          <span class="scene-cat-tag">${s.category}${s.custom ? ' / 自建' : ''}${durBadge ? ' ' + durBadge : ''}</span>
          <div class="scene-btns">${audioBtnsHtml}</div>
        </div>
        <div class="scene-jp">${s.jp}</div>
        <div class="scene-kana">${s.kana}</div>
        ${s.romaji ? `<div class="scene-romaji">${s.romaji}</div>` : ''}
        <div class="scene-zh">${s.zh}</div>
        <details class="scene-details">
          <summary>展开逐词语法拆解与易错提示</summary>
          ${bdHtml ? `<ul class="scene-bd-list">${bdHtml}</ul>` : ''}
          <p class="scene-tip">${s.tip}</p>
        </details>
      `;

      const bindBtn = row.querySelector('.sc-bind-audio');
      if (bindBtn) {
        bindBtn.addEventListener('click', () => {
          st.pendingClipKey = clipKey;
          if (el.fileSceneAudio) el.fileSceneAudio.click();
        });
      }

      if (clipMeta) {
        row.querySelector('.sc-real-play').addEventListener('click', async () => {
          const rec = AudioStore ? await AudioStore.getClip(clipKey) : null;
          if (rec && rec.blob) playRealClipBlob(rec.blob, 1.0);
          else toast('未读取到真人音频，请尝试重新绑定');
        });
        row.querySelector('.sc-real-slow').addEventListener('click', async () => {
          const rec = AudioStore ? await AudioStore.getClip(clipKey) : null;
          if (rec && rec.blob) playRealClipBlob(rec.blob, 0.75);
          else toast('未读取到真人音频，请尝试重新绑定');
        });
        row.querySelector('.sc-del-audio').addEventListener('click', async () => {
          if (AudioStore) await AudioStore.deleteClip(clipKey);
          st.clipMetaMap.delete(clipKey);
          renderScenesSection();
          renderPackStats();
          toast('已解除该句卡的真人音频绑定');
        });
      } else {
        row.querySelector('.sc-read').addEventListener('click', () => speakJp(s.jp, 0.96));
        row.querySelector('.sc-slow').addEventListener('click', () => speakJp(s.jp, 0.72));
      }

      row.querySelector('.sc-stage').addEventListener('click', async () => {
        if (clipMeta && AudioStore && window.ShadowAppBridge && window.ShadowAppBridge.loadRealAudioClip) {
          const rec = await AudioStore.getClip(clipKey);
          if (rec && rec.blob) {
            const ok = await window.ShadowAppBridge.loadRealAudioClip({
              key: clipKey,
              title: `真人句卡：${s.jp.slice(0, 14)}`,
              note: `${s.jp}\n${s.zh}`,
              hint: s.tip || '真人原声跟读，观察你的绿色轨迹与原声珊瑚橙线对齐程度',
              blob: rec.blob,
            });
            if (ok) {
              setMainView('stage');
              toast('已将真人原声句卡送入精听主舞台');
              return;
            }
          }
        }
        const morae = JP.splitMorae(s.pitchKana || s.kana.slice(0, 8));
        const pat = JP.computePitchPattern(morae, s.pitchAccent || 0);
        sendPitchToMainStage(`${s.pitchKana || s.jp.slice(0, 8)}（${s.zh}）`, pat, `${s.jp}（${s.tip}）`);
      });
      el.sceneListWrap.appendChild(row);
    });
  }

  function sendPitchToMainStage(label, pat, hint) {
    if (!window.ShadowAppBridge || !window.ShadowAppBridge.loadCustomPack) return;
    const customPack = Demo.buildCustomPitchPractice(label, pat.morae, pat.levels, pat.particleLevel, hint);
    window.ShadowAppBridge.loadCustomPack(customPack);
    setMainView('stage');
    toast(`已将「${label}」声调曲线送入精听主舞台`);
  }

  // ==================== 模块 5：内容库管理、手录、热更新与在线查词 ====================
  function renderPackStats() {
    const pAll = getAllPitchLexicon().length;
    const vAll = getAllVerbs().length;
    const sAll = getAllScenes().length;
    const cTotal = st.customPack.pitch.length + st.customPack.verbs.length + st.customPack.scenes.length;
    const realClips = st.clipMetaMap.size;
    el.packStats.innerHTML = `
      <span>当前可用总量：<strong>${pAll}</strong> 声调词 / <strong>${vAll}</strong> 动词 / <strong>${sAll}</strong> 场景句卡</span>
      <span class="kana-info-origin">自建与扩充 ${cTotal} 条，已挂载真人原声 ${realClips} 句（全部仅存本机）</span>
    `;
  }

  function renderSubscriptions() {
    if (el.btnToggleAutoSync) {
      el.btnToggleAutoSync.textContent = st.autoSync ? '启动自动同步：开' : '启动自动同步：关';
      el.btnToggleAutoSync.classList.toggle('is-active-toggle', st.autoSync);
    }
    if (!el.subListWrap) return;
    el.subListWrap.innerHTML = '';
    if (st.subscriptions.length === 0) {
      el.subListWrap.innerHTML = '<div class="pack-sub-note">尚未保存远程订阅源，粘贴任意公开 HTTPS .json 链接点击「拉取并订阅」即可跨设备同步更新。</div>';
      return;
    }
    st.subscriptions.forEach((sub) => {
      const row = document.createElement('div');
      row.className = 'sub-item';
      const timeText = sub.lastSyncedAt ? sub.lastSyncedAt.replace('T', ' ').slice(0, 16) : '未同步';
      row.innerHTML = `
        <div class="sub-item-info">
          <div class="sub-item-name">${sub.name}</div>
          <div class="sub-item-meta">${sub.url}（上次同步 ${timeText}，新增 ${sub.lastAdded} 条）</div>
        </div>
        <div class="sub-item-actions">
          <button type="button" class="mini-pill sub-sync-one">立即更新</button>
          <button type="button" class="mini-pill sub-remove">移除</button>
        </div>
      `;
      row.querySelector('.sub-sync-one').addEventListener('click', () => fetchAndSubscribe(sub.url, false));
      row.querySelector('.sub-remove').addEventListener('click', () => {
        st.subscriptions = st.subscriptions.filter((x) => x.url !== sub.url);
        saveSubscriptions();
        renderSubscriptions();
        toast('已移除该订阅源');
      });
      el.subListWrap.appendChild(row);
    });
  }

  async function loadBuiltinPacksCatalog() {
    if (!el.builtinPacksWrap) return;
    try {
      const res = await fetch('./packs/manifest.json');
      if (!res.ok) throw new Error('no manifest');
      const data = await res.json();
      const packs = Array.isArray(data && data.packs) ? data.packs : [];
      el.builtinPacksWrap.innerHTML = '';
      packs.forEach((pk) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'builtin-pack-chip';
        btn.innerHTML = `<strong>+ ${pk.name}</strong><span>${pk.desc || ''}</span>`;
        btn.addEventListener('click', () => fetchAndSubscribe(pk.url, false, pk.name));
        el.builtinPacksWrap.appendChild(btn);
      });
    } catch (_) {
      el.builtinPacksWrap.innerHTML = '<span class="pack-sub-note">离线未加载到专题包清单，可直接拖入本地 .json 文件。</span>';
    }
  }

  function mergePackPayload(rawJson, silent) {
    try {
      const parsed = JP.normalizeContentPack(rawJson);
      const res = JP.mergeCustomPacks(st.customPack, parsed);
      st.customPack = res.merged;
      saveCustomPack();
      refreshAllContentViews();
      if (!silent) {
        toast(res.addedTotal > 0
          ? `成功合并入库 ${res.addedTotal} 条新内容（声调+${res.addedPitch} / 动词+${res.addedVerbs} / 句卡+${res.addedScenes}）`
          : '内容包已校验，所含词条均已存在（已自动去重）');
      }
      return { ok: true, name: parsed.name, addedTotal: res.addedTotal };
    } catch (err) {
      if (!silent) toast(`导入失败：${err.message}`);
      return { ok: false, error: err.message, addedTotal: 0 };
    }
  }

  async function fetchAndSubscribe(urlStr, silent, fallbackName) {
    const u = String(urlStr || '').trim();
    if (!u) { if (!silent) toast('请输入远程 JSON 网址'); return false; }
    try {
      localStorage.setItem(REMOTE_URL_KEY, u);
      if (!silent) toast('正在拉取内容包...');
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
      return true;
    } catch (err) {
      if (!silent) toast(`拉取失败：${err.message}（请确认链接支持跨域访问）`);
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
          st.subscriptions = JP.upsertSubscription(st.subscriptions, {
            url: sub.url,
            name: merged.name || sub.name,
            lastSyncedAt: new Date().toISOString(),
            lastAdded: merged.addedTotal,
          });
        }
      } catch (_) {}
    }
    saveSubscriptions();
    renderSubscriptions();
    if (!silent) {
      toast(totalAdded > 0
        ? `已同步 ${okCount} 个订阅源，新增入库 ${totalAdded} 条`
        : `已同步 ${okCount} 个订阅源，当前内容已是最新`);
    } else if (totalAdded > 0) {
      toast(`后台已自动同步订阅包，新增 ${totalAdded} 条学习内容`);
    }
  }

  async function importPackFile(file) {
    if (!file) return;
    try {
      const txt = await file.text();
      const res = mergePackPayload(txt);
      if (res.ok) {
        setMainView('jp');
        setSubTab('packs');
      }
    } catch (_) {
      toast('读取 JSON 文件失败');
    }
  }

  async function saveStageClipAsScene(payload) {
    if (!payload || !payload.wavBlob) return false;
    const sc = JP.splitStageNoteToScene(payload.note, payload.hint, payload.sourceTitle);
    const clipKey = JP.makeSceneClipKey(sc);
    if (AudioStore && clipKey) {
      try {
        const meta = await AudioStore.saveClip(clipKey, payload.wavBlob, {
          fileName: `${payload.sourceTitle || 'stage'}.wav`,
          durationSec: payload.durationSec || 0,
          mimeType: 'audio/wav',
        });
        st.clipMetaMap.set(clipKey, meta);
      } catch (_) {}
    }
    mergePackPayload({ name: '精听真人收藏', scenes: [sc] }, true);
    renderScenesSection();
    renderPackStats();
    toast(`已存为日语真人句卡（${payload.durationSec || 0}s 原声），可在「日语工坊 -> 句卡」慢放或复练`);
    return true;
  }

  function renderOfflineDictFallback(q) {
    const localHits = JP.searchOfflineLibrary(q, getAllPitchLexicon(), getAllVerbs(), getAllScenes());
    const jishoUrl = `https://jisho.org/search/${encodeURIComponent(q)}`;
    el.dictResults.innerHTML = '';

    const noteBar = document.createElement('div');
    noteBar.className = 'dict-fallback-bar';
    noteBar.innerHTML = `
      <span>当前离线或为纯静态托管，已改查本机词库（命中 ${localHits.length} 条）。</span>
      <a class="dict-ext-link" href="${jishoUrl}" target="_blank" rel="noopener">打开 Jisho 网页查词</a>
    `;
    el.dictResults.appendChild(noteBar);

    localHits.forEach((it) => {
      const card = document.createElement('div');
      card.className = 'dict-row';
      card.innerHTML = `
        <div class="dict-main">
          <div><strong>${it.word}</strong> <span class="dict-reading">${it.reading}</span> <span class="dict-jlpt">${it.jlpt}</span></div>
          <div class="dict-gloss">${it.gloss}</div>
        </div>
        <div class="dict-actions">
          <button type="button" class="mini-pill dict-speak">朗读</button>
        </div>
      `;
      card.querySelector('.dict-speak').addEventListener('click', () => speakJp(it.reading || it.word, 0.9));
      el.dictResults.appendChild(card);
    });
  }

  async function lookupOnlineDict() {
    const q = el.dictQuery.value.trim();
    if (!q) return;
    el.dictResults.innerHTML = '<div class="empty-tip">正在检索词典...</div>';
    try {
      const res = await fetch(`/api/jp-lookup?q=${encodeURIComponent(q)}`);
      if (!res.ok) throw new Error('offline');
      const data = await res.json();
      if (!data.ok || !Array.isArray(data.items) || data.items.length === 0) {
        el.dictResults.innerHTML = '<div class="empty-tip">未查到相关词条，可换用假名或英文关键词重试。</div>';
        return;
      }
      el.dictResults.innerHTML = '';
      data.items.forEach((it) => {
        const card = document.createElement('div');
        card.className = 'dict-row';
        const jlptBadge = it.jlpt ? `<span class="dict-jlpt">${it.jlpt}</span>` : '';
        card.innerHTML = `
          <div class="dict-main">
            <div><strong>${it.word}</strong> <span class="dict-reading">${it.reading}</span> ${jlptBadge}</div>
            <div class="dict-gloss">${it.gloss}</div>
          </div>
          <div class="dict-actions">
            <button type="button" class="mini-pill dict-speak">朗读</button>
            <button type="button" class="mini-pill dict-save-pitch">+ 声调库</button>
            ${it.verbGroup ? '<button type="button" class="mini-pill dict-save-verb">+ 动词库</button>' : ''}
          </div>
        `;
        card.querySelector('.dict-speak').addEventListener('click', () => speakJp(it.reading || it.word, 0.9));
        card.querySelector('.dict-save-pitch').addEventListener('click', () => {
          mergePackPayload({
            name: '查词收藏',
            pitch: [{ kanji: it.word, kana: it.reading || it.word, accent: 0, meaning: it.gloss.slice(0, 28), group: it.jlpt || '查词收藏', note: `在线查词收入（${it.pos || ''}）` }],
          });
        });
        const vbBtn = card.querySelector('.dict-save-verb');
        if (vbBtn) {
          vbBtn.addEventListener('click', () => {
            mergePackPayload({
              name: '查词动词',
              verbs: [{ kanji: it.word, kana: it.reading || it.word, group: it.verbGroup, meaning: it.gloss.slice(0, 22), tip: `${it.jlpt || ''} 在线查词收入` }],
            });
          });
        }
        el.dictResults.appendChild(card);
      });
    } catch (_) {
      renderOfflineDictFallback(q);
    }
  }

  // ==================== 事件绑定 ====================
  el.viewSwitchStage.addEventListener('click', () => setMainView('stage'));
  el.viewSwitchJp.addEventListener('click', () => setMainView('jp'));

  el.subTabs.querySelectorAll('[data-jp-sub]').forEach((btn) => {
    btn.addEventListener('click', () => setSubTab(btn.getAttribute('data-jp-sub')));
  });

  el.kanaGroupSeg.querySelectorAll('[data-kg]').forEach((btn) => {
    btn.addEventListener('click', () => {
      st.kanaGroup = btn.getAttribute('data-kg');
      el.kanaGroupSeg.querySelectorAll('[data-kg]').forEach((b) => b.classList.toggle('is-active', b === btn));
      if (st.kanaQuizOpen) nextKanaQuizQuestion();
      else renderKanaSection();
    });
  });

  el.kanaScriptSeg.querySelectorAll('[data-ks]').forEach((btn) => {
    btn.addEventListener('click', () => {
      st.kanaScript = btn.getAttribute('data-ks');
      el.kanaScriptSeg.querySelectorAll('[data-ks]').forEach((b) => b.classList.toggle('is-active', b === btn));
      renderKanaSection();
    });
  });

  el.btnKanaQuizToggle.addEventListener('click', () => {
    st.kanaQuizOpen = !st.kanaQuizOpen;
    if (st.kanaQuizOpen) st.kanaQuizItem = null;
    renderKanaSection();
  });

  el.pitchInput.value = st.pitchKana;
  el.pitchInput.addEventListener('input', () => {
    st.pitchKana = el.pitchInput.value.trim();
    st.pitchLabel = st.pitchKana || '自定义词';
    renderPitchSection();
  });
  el.pitchSearch.addEventListener('input', () => { st.pitchQuery = el.pitchSearch.value; renderPitchLexicon(); });

  el.btnPitchPlaySynth.addEventListener('click', () => {
    const pat = JP.computePitchPattern(JP.splitMorae(st.pitchKana), st.pitchAccent);
    if (pat.morae.length > 0) playSynthesizedPitch(st.pitchLabel, pat.morae, pat.levels, pat.particleLevel);
  });
  el.btnPitchSpeak.addEventListener('click', () => { if (st.pitchKana) speakJp(st.pitchKana, 0.85); });
  el.btnPitchSendStage.addEventListener('click', () => {
    const pat = JP.computePitchPattern(JP.splitMorae(st.pitchKana), st.pitchAccent);
    if (pat.morae.length === 0) { toast('请先输入假名'); return; }
    sendPitchToMainStage(`${st.pitchLabel}（${pat.typeName}）`, pat, st.pitchNote);
  });

  el.verbInput.value = st.verbKana;
  el.verbInput.addEventListener('input', () => {
    st.verbKana = el.verbInput.value.trim();
    st.verbGroup = 'auto';
    el.verbGroupSelect.value = 'auto';
    st.verbKanji = st.verbKana;
    st.verbTip = '';
    renderVerbSection();
  });
  el.verbGroupSelect.addEventListener('change', () => { st.verbGroup = el.verbGroupSelect.value; renderVerbSection(); });
  el.btnVerbQuizToggle.addEventListener('click', () => {
    st.verbQuizOpen = !st.verbQuizOpen;
    if (st.verbQuizOpen) st.verbQuizQ = null;
    renderVerbSection();
  });

  el.sceneSearch.addEventListener('input', () => { st.sceneQuery = el.sceneSearch.value; renderScenesSection(); });
  el.btnExportJpCsv.addEventListener('click', () => {
    const all = getAllScenes();
    const list = st.sceneCat === '全部' ? all : all.filter((s) => s.category === st.sceneCat);
    const csv = JP.exportJpCardsCsv(list);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `日语实用场景句卡_${st.sceneCat}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast(`已导出 ${list.length} 张日语场景 Anki 卡片`);
  });

  // 扩充库事件
  el.btnDictLookup.addEventListener('click', lookupOnlineDict);
  el.dictQuery.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); lookupOnlineDict(); } });

  el.addKindSeg.querySelectorAll('[data-add-kind]').forEach((b) => {
    b.addEventListener('click', () => {
      const k = b.getAttribute('data-add-kind');
      el.addKindSeg.querySelectorAll('[data-add-kind]').forEach((x) => x.classList.toggle('is-active', x === b));
      el.formAddScene.hidden = k !== 'scene';
      el.formAddPitch.hidden = k !== 'pitch';
      el.formAddVerb.hidden = k !== 'verb';
    });
  });

  el.formAddScene.addEventListener('submit', (e) => {
    e.preventDefault();
    const res = mergePackPayload({
      name: '手录句卡',
      scenes: [{
        category: el.addScCat.value.trim() || '我的收藏',
        jp: el.addScJp.value.trim(),
        kana: el.addScKana.value.trim() || el.addScJp.value.trim(),
        zh: el.addScZh.value.trim(),
        tip: el.addScTip.value.trim() || '自定义收藏例句',
      }],
    });
    if (res.ok) { el.addScJp.value = ''; el.addScKana.value = ''; el.addScZh.value = ''; el.addScTip.value = ''; }
  });

  el.formAddPitch.addEventListener('submit', (e) => {
    e.preventDefault();
    const res = mergePackPayload({
      name: '手录声调词',
      pitch: [{
        kanji: el.addPaKanji.value.trim(),
        kana: el.addPaKana.value.trim(),
        accent: parseInt(el.addPaAccent.value, 10) || 0,
        meaning: el.addPaMeaning.value.trim(),
        group: '我的收藏',
      }],
    });
    if (res.ok) { el.addPaKanji.value = ''; el.addPaKana.value = ''; el.addPaMeaning.value = ''; }
  });

  el.formAddVerb.addEventListener('submit', (e) => {
    e.preventDefault();
    const grp = el.addVbGroup.value === 'auto' ? undefined : el.addVbGroup.value;
    const res = mergePackPayload({
      name: '手录动词',
      verbs: [{
        kanji: el.addVbKanji.value.trim(),
        kana: el.addVbKana.value.trim(),
        group: grp,
        meaning: el.addVbMeaning.value.trim(),
        tip: '自定义收藏动词',
      }],
    });
    if (res.ok) { el.addVbKanji.value = ''; el.addVbKana.value = ''; el.addVbMeaning.value = ''; }
  });

  el.btnCopyAiPrompt.addEventListener('click', () => copyText(JP.AI_PACK_PROMPT, '已复制 AI 造包提示词，直接发给 AI 即可生成无限新词包'));
  el.btnImportPackFile.addEventListener('click', () => el.fileImportPack.click());
  el.fileImportPack.addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    if (f) importPackFile(f);
    el.fileImportPack.value = '';
  });

  if (el.fileSceneAudio) {
    el.fileSceneAudio.addEventListener('change', async (e) => {
      const f = e.target.files && e.target.files[0];
      const key = st.pendingClipKey;
      el.fileSceneAudio.value = '';
      if (!f || !key || !AudioStore) return;
      try {
        const dur = await measureAudioDuration(f);
        const meta = await AudioStore.saveClip(key, f, {
          fileName: f.name,
          durationSec: dur,
          mimeType: f.type || 'audio/mpeg',
        });
        st.clipMetaMap.set(key, meta);
        renderScenesSection();
        renderPackStats();
        toast(`已挂载真人音频「${f.name}」（可慢播或送入舞台跟读）`);
      } catch (_) {
        toast('挂载音频失败，请换用常见 MP3 / WAV / M4A 文件');
      }
    });
  }

  el.btnMergePackText.addEventListener('click', () => {
    const raw = el.packJsonInput.value.trim();
    if (!raw) { toast('请先粘贴 JSON 内容包'); return; }
    // 自动剥离 AI 常带的 ```json ... ``` 代码块围栏
    const stripped = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
    const res = mergePackPayload(stripped);
    if (res.ok) el.packJsonInput.value = '';
  });

  el.btnExportCustomPack.addEventListener('click', () => {
    const payload = {
      name: `我的日语扩展包_${new Date().toISOString().slice(0, 10)}`,
      pitch: st.customPack.pitch,
      verbs: st.customPack.verbs,
      scenes: st.customPack.scenes,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${payload.name}.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast('已导出个人扩展包 JSON，可发给 iPhone 同步导入');
  });

  el.btnClearCustomPack.addEventListener('click', () => {
    if (!window.confirm('清空所有自定义扩展词条？（内置基础词库不受影响）')) return;
    st.customPack = { pitch: [], verbs: [], scenes: [] };
    saveCustomPack();
    refreshAllContentViews();
    toast('已清空自定义扩展词条');
  });

  el.remoteUrlInput.value = localStorage.getItem(REMOTE_URL_KEY) || '';
  el.btnFetchRemotePack.addEventListener('click', () => fetchAndSubscribe(el.remoteUrlInput.value, false));
  if (el.btnSyncAllSubs) el.btnSyncAllSubs.addEventListener('click', () => syncAllSubscriptions(false));
  if (el.btnToggleAutoSync) {
    el.btnToggleAutoSync.addEventListener('click', () => {
      st.autoSync = !st.autoSync;
      saveAutoSyncPref();
      renderSubscriptions();
      toast(st.autoSync ? '已开启启动时自动联网同步订阅源' : '已关闭启动自动同步');
    });
  }

  window.ShadowJpBridge = { importPackFile, saveStageClipAsScene };

  // 初始渲染与异步加载 IndexedDB 真人音频清单、内置专题包目录及自动同步
  renderKanaSection();
  renderPitchSection();
  renderVerbSection();
  renderSubscriptions();
  refreshAllContentViews();
  loadBuiltinPacksCatalog();

  if (AudioStore && AudioStore.listAllMeta) {
    AudioStore.listAllMeta().then((map) => {
      st.clipMetaMap = map;
      renderScenesSection();
      renderPackStats();
    }).catch(() => {});
  }

  // 支持通过分享网址参数 ?sub=<https-json-url> 一键跨端订阅
  try {
    const params = new URLSearchParams(window.location.search);
    const subUrl = params.get('sub');
    if (subUrl && /^https?:\/\//i.test(subUrl)) {
      fetchAndSubscribe(subUrl, false);
    } else if (st.autoSync && navigator.onLine && st.subscriptions.length > 0) {
      setTimeout(() => syncAllSubscriptions(true), 1200);
    }
  } catch (_) {}
})();
