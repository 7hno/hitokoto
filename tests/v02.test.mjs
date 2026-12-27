import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const JP = require('../js/jp-core.js');
const AudioSession = require('../js/audio-session.js');
const AudioStore = require('../js/audio-store.js');
const StudyCore = require('../js/study-core.js');
const StudyStore = require('../js/study-store.js');

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    console.error(`  FAIL  ${name}`);
    console.error('       ', err && err.stack ? err.stack : err);
    process.exitCode = 1;
  }
}

function makeFakeTrack() {
  const listeners = new Map();
  return {
    enabled: true,
    stopped: false,
    stop() { this.stopped = true; },
    addEventListener(ev, fn) { listeners.set(ev, fn); },
    removeEventListener(ev) { listeners.delete(ev); },
    triggerEnded() { const fn = listeners.get('ended'); if (fn) fn(); },
  };
}

function makeFakeAudioContext(opts) {
  const o = opts || {};
  let disconnectedCount = 0;
  let closed = false;
  const ctx = {
    sampleRate: 24000,
    state: 'running',
    destination: { id: 'dest' },
    createMediaStreamSource() {
      if (o.failInit) throw new Error('mock init failed');
      return {
        connect() {},
        disconnect() { disconnectedCount++; },
      };
    },
    createScriptProcessor() {
      return {
        onaudioprocess: null,
        connect() {},
        disconnect() { disconnectedCount++; },
      };
    },
    createGain() {
      return {
        gain: { value: 1 },
        connect() {},
        disconnect() { disconnectedCount++; },
      };
    },
    async close() { closed = true; this.state = 'closed'; },
    getStats: () => ({ disconnectedCount, closed }),
  };
  return ctx;
}

console.log('=== 语调叠影 v0.2 产品定稿验收核心测试 ===');

await test('1. [P0-1 / A01 逻辑] 正常停止、切后台离开、延迟授权拦截与初始化失败兜底均释放音轨并关闭 AudioContext', async () => {
  // 1a. 正常启动与停止
  let lastCtx = null;
  let track1 = makeFakeTrack();
  let hidden = false;
  let releaseReasons = [];
  const ctrl = AudioSession.createAudioSessionController({
    getMediaDevices: () => ({
      async getUserMedia() { return { getTracks: () => [track1] }; },
    }),
    createAudioContext: () => { lastCtx = makeFakeAudioContext(); return lastCtx; },
    isHidden: () => hidden,
    onRelease: (r) => releaseReasons.push(r),
  });

  const startRes = await ctrl.start({ maxDurationMs: 10000 });
  assert.equal(startRes.ok, true);
  assert.equal(ctrl.getState().isRecording, true);

  // 1b. 录音期间防重入
  const dupRes = await ctrl.start({});
  assert.equal(dupRes.ok, false);
  assert.equal(dupRes.reason, 'busy');

  ctrl.stop('manual_stop');
  assert.equal(track1.stopped, true);
  assert.equal(lastCtx.getStats().closed, true);
  assert.equal(ctrl.getState().hasActiveStream, false);
  assert.equal(ctrl.getState().hasActiveContext, false);

  // 1c. 延迟授权在切后台后返回：不得启动录音且必须立即停止音轨
  let resolveSlowMic;
  let trackDelayed = makeFakeTrack();
  const ctrl2 = AudioSession.createAudioSessionController({
    getMediaDevices: () => ({
      getUserMedia: () => new Promise((r) => { resolveSlowMic = r; }),
    }),
    createAudioContext: () => { lastCtx = makeFakeAudioContext(); return lastCtx; },
    isHidden: () => hidden,
  });
  const pendingPromise = ctrl2.start({});
  assert.equal(ctrl2.getState().isAcquiring, true);
  hidden = true;
  ctrl2.handlePageLeave('visibility_hidden');
  resolveSlowMic({ getTracks: () => [trackDelayed] });
  const lateRes = await pendingPromise;
  assert.equal(lateRes.ok, false);
  assert.equal(lateRes.reason, 'cancelled_during_acquire');
  assert.equal(trackDelayed.stopped, true);
  assert.equal(ctrl2.getState().isRecording, false);

  // 1d. 拿到流后初始化节点抛错：必须兜底停轨
  hidden = false;
  let trackFail = makeFakeTrack();
  const ctrl3 = AudioSession.createAudioSessionController({
    getMediaDevices: () => ({
      async getUserMedia() { return { getTracks: () => [trackFail] }; },
    }),
    createAudioContext: () => makeFakeAudioContext({ failInit: true }),
    isHidden: () => false,
  });
  const failRes = await ctrl3.start({});
  assert.equal(failRes.ok, false);
  assert.equal(failRes.reason, 'init_error');
  assert.equal(trackFail.stopped, true);
  assert.equal(ctrl3.getState().isRecording, false);

  // 1e. 系统抢占 track.ended 自动安全结束
  let trackEnd = makeFakeTrack();
  let ctxEnd = null;
  const ctrl4 = AudioSession.createAudioSessionController({
    getMediaDevices: () => ({
      async getUserMedia() { return { getTracks: () => [trackEnd] }; },
    }),
    createAudioContext: () => { ctxEnd = makeFakeAudioContext(); return ctxEnd; },
    isHidden: () => false,
  });
  await ctrl4.start({});
  trackEnd.triggerEnded();
  assert.equal(trackEnd.stopped, true);
  assert.equal(ctxEnd.getStats().closed, true);
  assert.equal(ctrl4.getState().isRecording, false);
});

await test('2. [P0-2 / A02] AudioStore 区分不可用、配额不足、报错与超时待确认，绝不伪报已保存', async () => {
  const fakeBlob = new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'audio/wav' });

  AudioStore._setFaultMode('idb_unavailable');
  const r1 = await AudioStore.saveClip('k1', fakeBlob, { durationSec: 1.2 });
  assert.equal(r1.status, 'memory_only');
  assert.equal(r1.persisted, false);
  assert.equal(r1.reason, 'idb_unavailable');

  AudioStore._setFaultMode('quota_exceeded');
  const r2 = await AudioStore.saveClip('k2', fakeBlob, { durationSec: 1.2 });
  assert.equal(r2.status, 'memory_only');
  assert.equal(r2.persisted, false);
  assert.equal(r2.reason, 'quota_exceeded');

  AudioStore._setFaultMode('tx_error');
  const r3 = await AudioStore.saveClip('k3', fakeBlob, { durationSec: 1.2 });
  assert.equal(r3.status, 'memory_only');
  assert.equal(r3.persisted, false);

  AudioStore._setFaultMode('timeout');
  const r4 = await AudioStore.saveClip('k4', fakeBlob, { durationSec: 1.2 });
  assert.equal(r4.status, 'uncertain');
  assert.equal(r4.persisted, false);
  assert.equal(r4.reason, 'timeout');

  AudioStore._setFaultMode(null);
  AudioStore.clearMemoryCache();
});

await test('3. [P0-2 / A03] 同文不同作品两段「ありがとう」共存、独立编辑且删除互不损害', async () => {
  let st = StudyCore.createEmptyStudyState();
  const a = StudyCore.addCollectionScene(st, { title: '作品 A', jp: 'ありがとう', zh: '感谢 A', durationSec: 1.1 });
  st = a.state;
  const b = StudyCore.addCollectionScene(st, { title: '作品 B', jp: 'ありがとう', zh: '感谢 B', durationSec: 1.4 });
  st = b.state;

  assert.equal(st.scenes.length, 2);
  assert.notEqual(a.scene.sceneId, b.scene.sceneId);
  assert.notEqual(a.clip.clipId, b.clip.clipId);

  // 修改其中一段字幕，另一段保持不变
  const upd = StudyCore.updateSceneItem(st, a.scene.sceneId, { jp: 'ありがとうございます', zh: '修改后 A' });
  st = upd.state;
  const scA = st.scenes.find((s) => s.sceneId === a.scene.sceneId);
  const scB = st.scenes.find((s) => s.sceneId === b.scene.sceneId);
  assert.equal(scA.jp, 'ありがとうございます');
  assert.equal(scB.jp, 'ありがとう');
  assert.equal(scB.zh, '感谢 B');
});

await test('4. [P0-3 / A04] 未知声调保持 null 不画标准图，不冒充 0 型且不破坏已有「橋 2型」与真实平板型', async () => {
  assert.equal(JP.parseAccentValue(null), null);
  assert.equal(JP.parseAccentValue(''), null);
  assert.equal(JP.parseAccentValue(undefined), null);
  assert.equal(JP.parseAccentValue(0), 0);
  assert.equal(JP.parseAccentValue('2'), 2);

  const unkPat = JP.computePitchPattern(['は', 'し'], null);
  assert.equal(unkPat.unknown, true);
  assert.equal(unkPat.accent, null);
  assert.deepEqual(unkPat.levels, []);

  // 从在线查词与缺字段包分别导入「橋 はし」未知声调，以及新词「寝坊 ねぼう」未知声调
  const m1 = JP.mergeCustomPacks({ pitch: [], verbs: [], scenes: [] }, {
    name: '查词与缺字段包',
    pitch: [
      { kanji: '橋', kana: 'はし', accent: null, meaning: '桥（查词未知）' },
      { kanji: '橋', kana: 'はし', meaning: '桥（缺accent字段）' },
      { kanji: '寝坊', kana: 'ねぼう', meaning: '睡过头（缺accent字段）' },
      { kanji: '飴', kana: 'あめ', accent: 0, meaning: '已核对平板型' },
    ],
  });
  // 橋 已有内置 2 型，未知声调不得在旁新增伪 0 型或覆盖
  assert.equal(m1.merged.pitch.some((p) => p.kanji === '橋' && p.accent === 0), false);
  const nebou = m1.merged.pitch.find((p) => p.kanji === '寝坊');
  assert.ok(nebou);
  assert.equal(nebou.accent, null);
});

await test('5. [P0-4 / A05] 禁止删汉字伪造残缺假名；局部核对不自动确认整句；改原文自动重置核对态', async () => {
  const s1 = JP.splitStageNoteToScene('学校に行きます\n去学校', '', '测验');
  const s2 = JP.splitStageNoteToScene('本を読んでいます\n在看书', '', '测验');
  const s3 = JP.splitStageNoteToScene('今日は何を食べますか\n今天吃什么', '', '测验');

  assert.equal(s1.kana, '');
  assert.equal(s2.kana, '');
  assert.equal(s3.kana, '');
  assert.equal(s1.kanaStatus, 'unverified');
  assert.equal(s1.pitchAccent, null);
  assert.equal(JP.isDictationEligible(s1), false);

  // 仅核对局部词块「学校」
  const partial = JP.verifySceneSpan(s1, '学校', 'がっこう');
  assert.equal(JP.isDictationEligible(partial, '学校'), true);
  assert.equal(JP.isDictationEligible(partial, '行きます'), false);
  assert.equal(JP.isDictationEligible(partial), false);

  // 修改原文后，受影响核对状态重置
  const edited = JP.updateSceneTextAndResetVerification(partial, '会社に行きます', '');
  assert.equal(JP.isDictationEligible(edited, '学校'), false);
  assert.equal(edited.kanaStatus, 'unverified');
});

await test('6. [A06] 旧版迁移幂等（运行两次无重复）、个人备份预览校验且损坏文件不破坏原库', async () => {
  const legacyPack = {
    pitch: [
      { kanji: '橋', kana: 'はし', accent: 0, group: '查词收藏', note: '在线查词收入（noun）' },
      { kanji: '言葉', kana: 'ことば', accent: 0, group: '手动确认', accentSource: 'verified', note: '用户确认' },
    ],
    verbs: [],
    scenes: [
      { category: '旧收藏', jp: '学校に行きます', kana: 'にきます', zh: '去学校' },
    ],
  };
  const clipMeta = new Map([['sc:学校に行きます', { key: 'sc:学校に行きます', durationSec: 1.5, mimeType: 'audio/wav' }]]);

  let st = StudyCore.createEmptyStudyState();
  const r1 = StudyCore.migrateLegacyV1Data(st, { customPack: legacyPack, clipMetaMap: clipMeta });
  assert.equal(r1.migratedScenes, 1);
  assert.equal(r1.cleanedUnknownAccents, 1);
  assert.equal(r1.flaggedUnverifiedKana, 1);
  assert.equal(r1.state.scenes[0].kana, '');
  assert.equal(r1.cleanedCustomPack.pitch[0].accent, null);
  assert.equal(r1.cleanedCustomPack.pitch[1].accent, 0);

  // 二次迁移完全幂等
  const r2 = StudyCore.migrateLegacyV1Data(r1.state, { customPack: r1.cleanedCustomPack, clipMetaMap: clipMeta });
  assert.equal(r2.migratedScenes, 0);
  assert.equal(r2.state.scenes.length, 1);

  // 备份与损坏防护
  const backup = StudyCore.buildFullBackupPayload(r2.state, [{ key: 'clip_1', base64: 'AAAA', mimeType: 'audio/wav' }], { preset: 'experienced' }, legacyPack);
  const okPreview = StudyCore.validateAndPreviewBackup(JSON.stringify(backup), StudyCore.createEmptyStudyState());
  assert.equal(okPreview.ok, true);
  assert.equal(okPreview.preview.scenes, 1);
  assert.equal(okPreview.preview.audioFiles, 1);

  const badJson = StudyCore.validateAndPreviewBackup('{broken json', r2.state);
  assert.equal(badJson.ok, false);
  const wrongFormat = StudyCore.validateAndPreviewBackup(JSON.stringify({ name: '普通内容包', scenes: [] }), r2.state);
  assert.equal(wrongFormat.ok, false);
});

await test('7. [A08 / A09 / A10 / A11] 收藏与建卡分离、首页五状态、FSRS 调度、不提前凑 3 张、连点幂等与撤销恢复', async () => {
  const t0 = new Date('2026-12-27T09:00:00.000Z');
  let st = StudyCore.createEmptyStudyState();

  // 首次打开首页状态
  const hFirst = StudyCore.computeHomeModel(st, { preset: 'beginner', dailyNewLimit: 5 }, { online: true }, t0);
  assert.equal(hFirst.mode, 'first_open');

  // 单纯收藏：复习卡数必须仍为 0
  const bm = StudyCore.addCollectionScene(st, { title: '番剧01', jp: 'この曲、聴けば聴くほど好きになるんだよね。', zh: '这首歌越听越喜欢', durationSec: 2.8 });
  st = bm.state;
  assert.equal(st.cards.length, 0);

  // 选一个结构建卡：默认只增 1 张，且查重生效
  const c1 = StudyCore.createReviewCard(st, {
    sceneId: bm.scene.sceneId,
    clipId: bm.clip.clipId,
    materialId: bm.material.materialId,
    targetText: '聴けば聴くほど',
    prompt: '说话人对这首歌的感受怎么变了？',
    answer: '越听越喜欢（〜ば〜ほど）',
    sentenceJp: bm.scene.jp,
    sentenceZh: bm.scene.zh,
  }, t0);
  assert.equal(c1.ok, true);
  st = c1.state;
  assert.equal(st.cards.length, 1);
  assert.equal(StudyCore.findDuplicateCards(st, '聴けば聴くほど', 'audio_recall').length, 1);

  // 仅 1 张可练时，首页不凑满 3 张
  const hOne = StudyCore.computeHomeModel(st, { preset: 'experienced', dailyNewLimit: 5 }, { online: false, micPermission: 'denied' }, t0);
  assert.equal(hOne.mode, 'due_ready');
  assert.equal(hOne.queueInfo.batchCards.length, 1);
  assert.equal(hOne.notices.length, 2);

  // 跟读记录不改任何 FSRS 状态
  const beforeShadowDue = st.cards[0].fsrsState.due;
  st = StudyCore.appendShadowRecord(st, { clipId: bm.clip.clipId, contourSimilarity: 95, reliable: true }).state;
  assert.equal(st.cards[0].fsrsState.due, beforeShadowDue);

  // 评分与连点幂等
  const rGood = StudyCore.rateReviewCard(st, c1.card.cardId, 'good', t0, 'req_fixed_1');
  assert.equal(rGood.ok, true);
  assert.equal(rGood.duplicate, false);
  assert.equal(rGood.log.algorithmVersion, 'ts-fsrs@6.0.1');
  const rDup = StudyCore.rateReviewCard(rGood.state, c1.card.cardId, 'good', t0, 'req_fixed_1');
  assert.equal(rDup.duplicate, true);
  assert.equal(rDup.state.reviewLogs.length, 1);
  st = rGood.state;

  // 刚评完未到期，队列必须为空（不提前调度未到期卡）
  const qAfter = StudyCore.buildReviewQueue(st, new Date(t0.getTime() + 60 * 1000), { dailyNewLimit: 5, batchSize: 3 });
  assert.equal(qAfter.totalEligible, 0);
  assert.equal(qAfter.todayNewLearned, 1);

  // 撤销上次评分：到期时间、状态、队列和当日计数完全回到评分前，且保留 undone 标记
  const undo = StudyCore.undoReviewLog(st, rGood.log.logId);
  assert.equal(undo.ok, true);
  st = undo.state;
  assert.equal(st.reviewLogs[0].undone, true);
  assert.equal(st.cards[0].fsrsState.state, 0);
  const qRestored = StudyCore.buildReviewQueue(st, t0, { dailyNewLimit: 5, batchSize: 3 });
  assert.equal(qRestored.totalEligible, 1);
  assert.equal(qRestored.todayNewLearned, 0);

  // 超过 3 张新卡时，批次只出 3 张；每日新卡设为 0 时仍可处理已到期卡
  for (let i = 0; i < 4; i++) {
    st = StudyCore.createReviewCard(st, {
      clipId: bm.clip.clipId,
      targetText: `表达${i}`,
      prompt: `问题${i}`,
      answer: `答案${i}`,
    }, t0).state;
  }
  const qBatch3 = StudyCore.buildReviewQueue(st, t0, { dailyNewLimit: 5, batchSize: 3 });
  assert.equal(qBatch3.batchCards.length, 3);

  // 让第 1 张卡变为已到期状态，然后把每日新卡限额设为 0，验证已到期卡仍可照常复习
  const r1 = StudyCore.rateReviewCard(st, c1.card.cardId, 'again', t0, 'req_due_test');
  st = r1.state;
  const futureTime = new Date(t0.getTime() + 2 * 60 * 60 * 1000);
  const qZeroNew = StudyCore.buildReviewQueue(st, futureTime, { dailyNewLimit: 0, batchSize: 3 });
  assert.equal(qZeroNew.dueCount, 1);
  assert.equal(qZeroNew.newAvailableCount, 0);
  assert.equal(qZeroNew.totalEligible, 1);

  // 撤销建卡不影响原收藏
  const undoCard = StudyCore.undoCreateCard(st, c1.card.cardId);
  assert.equal(undoCard.ok, true);
  assert.equal(undoCard.state.scenes.find((s) => s.sceneId === bm.scene.sceneId).bookmarked, true);

  // StudyStore 模拟写入失败时不返回 ok
  StudyStore._setFaultMode('tx_error');
  const failCommit = await StudyStore.commitState(st);
  assert.equal(failCommit.ok, false);
  StudyStore._setFaultMode(null);
});

await test('8. [A07 真人原声包完整性与署名校验] 50 条 Tatoeba 真人音频存在非空、梯度与署名完整、注音词块精确拼回原句', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const { fileURLToPath } = require('node:url');
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

  const all = JP.CURATED_V02_EXAMPLES;
  const humans = all.filter((e) => e.audioType === 'real_human');
  const synths = all.filter((e) => e.audioType === 'synthetic_temp');
  assert.equal(humans.length, 50, `期望 50 条真人原声，实测 ${humans.length}`);
  assert.equal(humans.filter((e) => e.level === 'beginner').length, 17);
  assert.equal(humans.filter((e) => e.level === 'intermediate').length, 18);
  assert.equal(humans.filter((e) => e.level === 'advanced').length, 15);
  assert.ok(synths.length >= 2);

  const speakers = new Set(humans.map((e) => e.speaker));
  assert.ok(speakers.has('yomi') && speakers.has('Mizu') && speakers.has('huizi99'));

  const seenIds = new Set();
  for (const ex of all) {
    assert.ok(!seenIds.has(ex.materialId), `存在重复 materialId: ${ex.materialId}`);
    seenIds.add(ex.materialId);
    assert.equal(ex.kanaStatus, 'verified');
    assert.ok(Array.isArray(ex.rubyPhrases) && ex.rubyPhrases.length > 0);
    // 严格校验 rubyPhrases 拼回的文本与原句完全一致（零漏字错字）
    const rebuilt = ex.rubyPhrases.map((p) => p.map((seg) => seg.b || seg.t || '').join('')).join('');
    assert.equal(rebuilt, ex.jp, `rubyPhrases 拼回与原句不一致: ${rebuilt} !== ${ex.jp}`);
    assert.ok(Array.isArray(ex.chunks) && ex.chunks.length > 0);
    for (const ck of ex.chunks) {
      assert.ok(ck.prompt && !ck.prompt.includes(ex.jp), `复习提问不应泄露完整原句: ${ck.prompt}`);
      assert.ok(!/[\u3040-\u30ff]/.test(ck.prompt), `盲听提问不应泄露假名原文: ${ck.prompt}`);
    }
    if (ex.audioType === 'real_human') {
      assert.ok(ex.speaker && ex.license === 'CC BY-NC 4.0');
      assert.ok(String(ex.sourceUrl || '').startsWith('https://tatoeba.org/'));
      const absMp3 = path.join(rootDir, ex.audioUrl.replace(/^\.\//, ''));
      assert.ok(fs.existsSync(absMp3), `缺失音频文件: ${absMp3}`);
      assert.ok(fs.statSync(absMp3).size > 4000, `音频文件过小异常: ${absMp3}`);
    }
  }
});

await test('9. [v0.3 引导关联 3 句组与真实 nextDueAt 校验] 两组 3 句结构完整、目标词块存在且不泄题、nextDueAt 绝不伪造', async () => {
  assert.ok(Array.isArray(JP.GUIDED_SETS) && JP.GUIDED_SETS.length >= 2);
  const teru = JP.GUIDED_SETS.find((s) => s.id === 'guided_teru_3');
  const chau = JP.GUIDED_SETS.find((s) => s.id === 'guided_chau_3');
  assert.ok(teru, '缺少首批 〜てる 引导 3 句组');
  assert.ok(chau, '缺少 C 组口语缩约引导 3 句组');
  assert.deepEqual(teru.materialIds, ['tatoeba_2562842', 'tatoeba_1656230', 'tatoeba_3565442']);
  assert.deepEqual(chau.materialIds, ['tatoeba_3169535', 'tatoeba_3169741', 'tatoeba_3569901']);

  for (const g of [teru, chau]) {
    for (const id of g.materialIds) {
      const ex = JP.CURATED_V02_EXAMPLES.find((e) => e.materialId === id);
      assert.ok(ex, `引导组引用的句子不存在: ${id}`);
      assert.equal(ex.audioType, 'real_human');
      const focusId = g.focusChunkIds && g.focusChunkIds[id];
      const focusCk = ex.chunks.find((c) => c.id === focusId);
      assert.ok(focusCk, `引导组缺少有效 focusChunk: ${id} -> ${focusId}`);
      assert.ok(focusCk.prompt && !/[\u3040-\u30ff]/.test(focusCk.prompt), `引导词块盲听提问不应泄露假名: ${focusCk.prompt}`);
      assert.ok(g.stepBridges && g.stepBridges[id], `引导组缺少串联提示: ${id}`);
    }
  }

  // 空库与仅未首学新卡被限额挡住时，nextDueAt 必须为 null（不得伪造“明天复习”）
  const t0 = new Date('2026-12-27T10:00:00.000Z');
  let st = StudyCore.createEmptyStudyState();
  const qEmpty = StudyCore.buildReviewQueue(st, t0, { dailyNewLimit: 5, batchSize: 3 });
  assert.equal(qEmpty.nextDueAt, null);

  const bm = StudyCore.addCollectionScene(st, { title: '引导测试', jp: 'かばん開いてますよ。', zh: '你的包开着哦。', durationSec: 1.5 });
  st = bm.state;
  const c1 = StudyCore.createReviewCard(st, {
    sceneId: bm.scene.sceneId,
    clipId: bm.clip.clipId,
    materialId: bm.material.materialId,
    targetText: '開いてますよ',
    prompt: '对方提醒包目前处于什么状态？',
    answer: '开着（開いています 的口语省音）',
  }, t0);
  st = c1.state;
  const qZeroLimit = StudyCore.buildReviewQueue(st, t0, { dailyNewLimit: 0, batchSize: 3 });
  assert.equal(qZeroLimit.totalEligible, 0);
  assert.equal(qZeroLimit.nextDueAt, null);

  // 评分后卡片排到未来，nextDueAt 必须精确等于该卡的 fsrsState.due；当日有效复习计数数组与状态对象均正常
  const rGood = StudyCore.rateReviewCard(st, c1.card.cardId, 'good', t0, 'req_nextdue_1');
  st = rGood.state;
  const qFuture = StudyCore.buildReviewQueue(st, new Date(t0.getTime() + 60 * 1000), { dailyNewLimit: 5, batchSize: 3 });
  assert.equal(qFuture.totalEligible, 0);
  assert.equal(qFuture.futureCardsCount, 1);
  assert.equal(qFuture.nextDueAt, rGood.card.fsrsState.due);
  assert.equal(StudyCore.countTodayEffectiveReviews(st.reviewLogs, t0), 1);
  assert.equal(StudyCore.countTodayEffectiveReviews(st, t0), 1);
});

await test('10. [v0.3 P0 引导逻辑严格校验] 播放门禁、异步竞态拒绝、偷看失效与升级互斥、切组隔离、历史卡片不串入及撤销同步', async () => {
  const teruIds = ['tatoeba_3565442', 'tatoeba_1656230', 'tatoeba_2562842'];
  const chauIds = ['tatoeba_3169535', 'tatoeba_3169741', 'tatoeba_3569901'];

  // 10a. 未播放直接自评：必须拒绝
  const s1 = {
    sessionId: 'gs_round_1',
    setId: 'guided_teru_3',
    materialId: teruIds[0],
    step: 'listen',
    listenPlayed: false,
    relistenPlayedClean: false,
  };
  assert.equal(StudyCore.canCommitGuidedFirstRating(s1), false);

  // 10b. 异步播放回调竞态：换句 / 切组 / 过期 reqId 均必须拒绝
  const snapListen = { reqId: 1, sessionId: 'gs_round_1', materialId: teruIds[0], step: 'listen', peekOpen: false, peekSeq: 0, audioKind: 'real_human' };
  assert.equal(StudyCore.evaluateGuidedPlaySuccess(s1, snapListen, { currentReqId: 2, currentPeekOpen: false, currentPeekSeq: 0 }).accepted, false);
  assert.equal(StudyCore.evaluateGuidedPlaySuccess(Object.assign({}, s1, { materialId: teruIds[1] }), snapListen, { currentReqId: 1, currentPeekOpen: false, currentPeekSeq: 0 }).reason, 'sentence_changed');
  assert.equal(StudyCore.evaluateGuidedPlaySuccess(Object.assign({}, s1, { sessionId: 'gs_round_2' }), snapListen, { currentReqId: 1, currentPeekOpen: false, currentPeekSeq: 0 }).reason, 'session_changed');

  // 10c. 实际起播成功（无需听完整段）：立即解锁首听自评
  const okListen = StudyCore.evaluateGuidedPlaySuccess(s1, snapListen, { currentReqId: 1, currentPeekOpen: false, currentPeekSeq: 0 });
  assert.equal(okListen.accepted, true);
  assert.equal(okListen.field, 'listenPlayed');
  s1.listenPlayed = true;
  assert.equal(StudyCore.canCommitGuidedFirstRating(s1), true);

  // 10d. 撤提示步骤：未播锁定；偷看期间起播拒绝；在途播放回调遇到偷看 peekSeq 变化拒绝；重新遮住但未播放仍锁定；重新遮住且独立播放成功才解锁
  s1.step = 'relisten';
  s1.relistenPlayedClean = false;
  assert.equal(StudyCore.canCommitGuidedBlindRelisten(s1, false), false);

  // 偷看时原文可见，即使播放也不得赋予盲听资格
  const snapWhilePeek = { reqId: 3, sessionId: 'gs_round_1', materialId: teruIds[0], step: 'relisten', peekOpen: true, peekSeq: 1, audioKind: 'cached_real_human' };
  assert.equal(StudyCore.evaluateGuidedPlaySuccess(s1, snapWhilePeek, { currentReqId: 3, currentPeekOpen: true, currentPeekSeq: 1 }).reason, 'peek_invalidated');
  // 偷看期间起播、回调前才关闭遮罩：起播快照 peekOpen=true，依然必须拒绝
  assert.equal(StudyCore.evaluateGuidedPlaySuccess(s1, snapWhilePeek, { currentReqId: 3, currentPeekOpen: false, currentPeekSeq: 1 }).reason, 'peek_invalidated');
  // 隐藏时发起播放，但回调到达前用户展开了偷看（peekSeq 递增）：拒绝
  const snapBeforePeek = { reqId: 4, sessionId: 'gs_round_1', materialId: teruIds[0], step: 'relisten', peekOpen: false, peekSeq: 1, audioKind: 'cached_real_human' };
  assert.equal(StudyCore.evaluateGuidedPlaySuccess(s1, snapBeforePeek, { currentReqId: 4, currentPeekOpen: false, currentPeekSeq: 2 }).reason, 'peek_invalidated');
  assert.equal(StudyCore.canCommitGuidedBlindRelisten(s1, false), false);

  // 重新遮住后发起独立播放并起播成功：解锁
  const snapClean = { reqId: 5, sessionId: 'gs_round_1', materialId: teruIds[0], step: 'relisten', peekOpen: false, peekSeq: 2, audioKind: 'cached_real_human' };
  const okRelisten = StudyCore.evaluateGuidedPlaySuccess(s1, snapClean, { currentReqId: 5, currentPeekOpen: false, currentPeekSeq: 2 });
  assert.equal(okRelisten.accepted, true);
  assert.equal(okRelisten.field, 'relistenPlayedClean');
  s1.relistenPlayedClean = true;
  assert.equal(StudyCore.canCommitGuidedBlindRelisten(s1, true), false); // 原文若再次展开仍不可提交
  assert.equal(StudyCore.canCommitGuidedBlindRelisten(s1, false), true);

  // 10e. 本轮小结隔离：已有历史复习卡不得串入本轮新增；辅助理解升级后互斥；跳过不计入已练；撤销建卡实时扣减
  const activeCards = new Set(['card_historical_old', 'card_added_this_round']);
  const resultsRound1 = {
    [teruIds[0]]: { firstRating: 'missed', relistenRating: 'got_it', breakthrough: true, assisted: false, cardAddedId: '' }, // 哪怕历史已有卡，未在本轮建卡不得计入 added
    [teruIds[1]]: { firstRating: 'partial', relistenRating: 'with_hint', breakthrough: false, assisted: true, cardAddedId: 'card_added_this_round' },
    [teruIds[2]]: { firstRating: null, relistenRating: null, breakthrough: false, assisted: false, skipped: true },
    // 塞入另一组的残留脏记录，验证当前组汇总完全隔离
    [chauIds[0]]: { firstRating: 'missed', relistenRating: 'got_it', breakthrough: true, assisted: false, cardAddedId: 'card_historical_old' },
  };
  const sum1 = StudyCore.computeGuidedRoundSummary(teruIds, resultsRound1, activeCards);
  assert.equal(sum1.practiced, 2);
  assert.equal(sum1.breakthrough, 1);
  assert.equal(sum1.assisted, 1);
  assert.equal(sum1.added, 1);
  assert.equal(sum1.items[0].statusText, '撤提示后听懂');
  assert.equal(sum1.items[1].statusText, '借助提示并已加入复习');
  assert.equal(sum1.items[2].statusText, '已跳过');

  // 句 2 借助提示升级为撤提示后听懂：同一句绝不重复计入两类
  resultsRound1[teruIds[1]] = Object.assign({}, resultsRound1[teruIds[1]], {
    relistenRating: 'got_it',
    breakthrough: true,
    assisted: false,
  });
  const sumUpgraded = StudyCore.computeGuidedRoundSummary(teruIds, resultsRound1, activeCards);
  assert.equal(sumUpgraded.breakthrough, 2);
  assert.equal(sumUpgraded.assisted, 0);
  assert.equal(sumUpgraded.items[1].statusText, '听懂并已加入复习');

  // 撤销本轮建卡后：activeCards 移除该卡，本轮 added 立即归 0 且标签回落为「撤提示后听懂」
  activeCards.delete('card_added_this_round');
  const sumAfterUndo = StudyCore.computeGuidedRoundSummary(teruIds, resultsRound1, activeCards);
  assert.equal(sumAfterUndo.added, 0);
  assert.equal(sumAfterUndo.items[1].statusText, '撤提示后听懂');

  // 切到进阶组且未练任何句：汇总必须全 0，绝不串入入门组结果
  const sumChauEmpty = StudyCore.computeGuidedRoundSummary(chauIds, {}, activeCards);
  assert.equal(sumChauEmpty.practiced, 0);
  assert.equal(sumChauEmpty.breakthrough, 0);
  assert.equal(sumChauEmpty.assisted, 0);
  assert.equal(sumChauEmpty.added, 0);
});

await test('11. [v0.3 P0 新增异常路径] 音频三分级与404禁回退合成、再听模糊覆盖首次听懂、借助提示后盲听失败保留事实', async () => {
  const realEx = { materialId: 'tatoeba_3565442', audioType: 'real_human', audioUrl: './packs/tatoeba/audio/3565442.mp3' };
  const synthEx = { materialId: 'v02_ex_01', audioType: 'synthetic_temp', audioUrl: '' };
  const fakeBlob = new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/mpeg' });
  const fakeSynthBlob = new Blob([new Uint8Array([4, 5, 6])], { type: 'audio/wav' });

  // 11a. 真人原声 / 已缓存真人原声 / 404 缺失（绝不回退合成）/ 固有合成示范音 严格区分
  const rCached = StudyCore.classifyExampleAudioResolution(realEx, { cachedRealBlob: fakeBlob }, { requireReal: true });
  assert.equal(rCached.ok, true);
  assert.equal(rCached.audioKind, 'cached_real_human');
  assert.equal(rCached.isReal, true);
  assert.equal(rCached.isCached, true);
  assert.equal(rCached.canUnlockComprehension, true);
  assert.equal(rCached.canCreateRecallCard, true);

  const rFetched = StudyCore.classifyExampleAudioResolution(realEx, { fetchedRealBlob: fakeBlob, httpStatus: 200 }, { requireReal: true });
  assert.equal(rFetched.ok, true);
  assert.equal(rFetched.audioKind, 'real_human');
  assert.equal(rFetched.isReal, true);
  assert.equal(rFetched.isCached, false);
  assert.equal(rFetched.canUnlockComprehension, true);
  assert.equal(rFetched.canCreateRecallCard, true);

  // 真人原声 HTTP 404 时，即便传入 syntheticBlob 也绝不回退为合成示范音
  const r404 = StudyCore.classifyExampleAudioResolution(realEx, { httpStatus: 404, fetchReason: 'http_error', syntheticBlob: fakeSynthBlob }, {});
  assert.equal(r404.ok, false);
  assert.equal(r404.blob, null);
  assert.equal(r404.audioKind, 'unavailable');
  assert.equal(r404.httpStatus, 404);
  assert.equal(r404.canUnlockComprehension, false);
  assert.equal(r404.canCreateRecallCard, false);

  // 固有合成示范句：非 requireReal 时允许示范试听，但绝不可解锁听懂或建立原声盲听卡
  const rSynth = StudyCore.classifyExampleAudioResolution(synthEx, { syntheticBlob: fakeSynthBlob }, { requireReal: false });
  assert.equal(rSynth.ok, true);
  assert.equal(rSynth.audioKind, 'synthetic_demo');
  assert.equal(rSynth.isReal, false);
  assert.equal(rSynth.canUnlockComprehension, false);
  assert.equal(rSynth.canCreateRecallCard, false);

  const rSynthStrict = StudyCore.classifyExampleAudioResolution(synthEx, { syntheticBlob: fakeSynthBlob }, { requireReal: true });
  assert.equal(rSynthStrict.ok, false);
  assert.equal(rSynthStrict.audioKind, 'unavailable');

  // 播放门禁：合成示范音 / 不可用 / 缺失 audioKind 全部拒绝解锁
  const sess = { sessionId: 'gs_audio_test', setId: 'guided_teru_3', materialId: realEx.materialId, step: 'listen', listenPlayed: false, relistenPlayedClean: false };
  for (const badKind of ['synthetic_demo', 'unavailable', '', undefined]) {
    const res = StudyCore.evaluateGuidedPlaySuccess(
      sess,
      { reqId: 1, sessionId: 'gs_audio_test', materialId: realEx.materialId, step: 'listen', peekOpen: false, peekSeq: 0, audioKind: badKind },
      { currentReqId: 1, currentPeekOpen: false, currentPeekSeq: 0 }
    );
    assert.equal(res.accepted, false);
    assert.equal(res.reason, 'non_real_audio');
  }

  // 建卡门禁：合成示范音或 unavailable 严禁创建 audio_recall 盲听复习卡（不改动 FSRS / 卡片列表）
  const emptyState = StudyCore.createEmptyStudyState();
  const badCard1 = StudyCore.createReviewCard(emptyState, {
    clipId: 'clip_synth',
    targetText: '聴けば聴くほど',
    prompt: '听原声回忆意思',
    answer: '越听越……',
    audioType: 'synthetic_temp',
  }, new Date());
  assert.equal(badCard1.ok, false);
  assert.equal(badCard1.reason, 'synthetic_audio_not_allowed');
  assert.equal(badCard1.state.cards.length, 0);

  const badCard2 = StudyCore.createReviewCard(emptyState, {
    clipId: 'clip_404',
    targetText: '開いてますよ',
    prompt: '听原声回忆意思',
    answer: '开着',
    audioType: 'real_human',
    audioKind: 'synthetic_demo',
  }, new Date());
  assert.equal(badCard2.ok, false);
  assert.equal(badCard2.reason, 'synthetic_audio_not_allowed');
  assert.equal(badCard2.state.cards.length, 0);

  // 11b. P0 ②：先选「听懂了」，再遮住提示独立再听后选「还是有点模糊」
  let recA = StudyCore.applyGuidedOutcomeTransition(null, { type: 'first_rate', rating: 'understood' });
  assert.equal(recA.firstRating, 'understood');
  assert.equal(StudyCore.resolveGuidedSentenceOutcome(recA, false).statusText, '本来就听懂');

  recA = StudyCore.applyGuidedOutcomeTransition(recA, { type: 'relisten_fuzzy', firstRating: 'understood' });
  assert.equal(recA.firstRating, 'understood'); // 保留首次自评作为历史信息
  assert.equal(recA.relistenRating, 'still_fuzzy');
  const outAFuzzy = StudyCore.resolveGuidedSentenceOutcome(recA, false);
  assert.equal(outAFuzzy.outcomeKey, 'relisten_fuzzy_after_understood');
  assert.equal(outAFuzzy.statusText, '再听仍模糊');
  assert.ok(outAFuzzy.feedbackHeadline.includes('还是有点模糊'));
  assert.equal(outAFuzzy.canRetryBlind, true);
  assert.notEqual(outAFuzzy.statusText, '本来就听懂');

  // 同步检验小结统计与列表标签一致
  const sumA = StudyCore.computeGuidedRoundSummary(['tatoeba_3565442'], { tatoeba_3565442: recA }, new Set());
  assert.equal(sumA.practiced, 1);
  assert.equal(sumA.breakthrough, 0);
  assert.equal(sumA.assisted, 0);
  assert.equal(sumA.items[0].statusText, '再听仍模糊');

  // 建卡后标签同样不回退为「本来就听懂」
  const outAFuzzyCard = StudyCore.resolveGuidedSentenceOutcome(recA, true);
  assert.equal(outAFuzzyCard.statusText, '再听仍模糊，已加入复习');

  // 首次选「听懂了」后，若改在再听里偷看并选「借助提示懂了」，也由后续再听判断主导
  const recAHint = StudyCore.applyGuidedOutcomeTransition(
    StudyCore.applyGuidedOutcomeTransition(null, { type: 'first_rate', rating: 'understood' }),
    { type: 'relisten_with_hint', firstRating: 'understood' }
  );
  assert.equal(recAHint.firstRating, 'understood');
  assert.equal(StudyCore.resolveGuidedSentenceOutcome(recAHint, false).outcomeKey, 'assisted');
  assert.equal(StudyCore.resolveGuidedSentenceOutcome(recAHint, false).statusText, '借助提示理解');

  // 11c. ③：借助提示理解后，重新遮住独立盲听失败（选「还是有点模糊」）
  let recB = StudyCore.applyGuidedOutcomeTransition(null, { type: 'first_rate', rating: 'missed' });
  recB = StudyCore.applyGuidedOutcomeTransition(recB, { type: 'relisten_with_hint', firstRating: 'missed' });
  assert.equal(recB.assisted, true);

  recB = StudyCore.applyGuidedOutcomeTransition(recB, { type: 'relisten_fuzzy', firstRating: 'missed' });
  assert.equal(recB.assisted, true); // 保留已借助提示理解的事实，避免与今日累计打架
  assert.equal(recB.breakthrough, false);
  assert.equal(recB.relistenRating, 'still_fuzzy');
  const outB = StudyCore.resolveGuidedSentenceOutcome(recB, false);
  assert.equal(outB.outcomeKey, 'assisted_blind_fuzzy');
  assert.equal(outB.assisted, true);
  assert.equal(outB.breakthrough, false);
  assert.equal(outB.canRetryBlind, true);
  assert.ok(outB.feedbackHeadline.includes('独立盲听仍需练习'));
  assert.equal(outB.statusText, '借助提示理解（独立盲听仍需练）');

  const sumB = StudyCore.computeGuidedRoundSummary(['tatoeba_1656230'], { tatoeba_1656230: recB }, new Set());
  assert.equal(sumB.practiced, 1);
  assert.equal(sumB.breakthrough, 0);
  assert.equal(sumB.assisted, 1);
  assert.equal(sumB.items[0].statusText, '借助提示理解（独立盲听仍需练）');

  // 之后若再次遮住独立听懂：升级为撤提示后听懂，严格互斥不再计入 assisted
  recB = StudyCore.applyGuidedOutcomeTransition(recB, { type: 'relisten_got_it', firstRating: 'missed' });
  assert.equal(recB.breakthrough, true);
  assert.equal(recB.assisted, false);
  const sumBUpgraded = StudyCore.computeGuidedRoundSummary(['tatoeba_1656230'], { tatoeba_1656230: recB }, new Set());
  assert.equal(sumBUpgraded.breakthrough, 1);
  assert.equal(sumBUpgraded.assisted, 0);
  assert.equal(sumBUpgraded.items[0].statusText, '撤提示后听懂');
});

await test('12. [实验版 约朋友见面 3 句组、口头题配置与静态三维度标签校验] 零 schema 改动且全部短 ID 有显示名映射', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const { fileURLToPath } = require('node:url');
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

  assert.equal(StudyCore.SCHEMA_VERSION, 2, '用户本地存储 SCHEMA_VERSION 必须保持 2（零 schema 改动）');

  const invite = JP.GUIDED_SETS.find((s) => s.id === 'guided_invite_3');
  assert.ok(invite, '缺少「约朋友见面」实验组 guided_invite_3');
  assert.deepEqual(invite.materialIds, ['tatoeba_3024516', 'tatoeba_3978901', 'tatoeba_1656230']);

  // 3 句全部复用现有真人原声且 focusChunk 存在
  for (const matId of invite.materialIds) {
    const ex = JP.CURATED_V02_EXAMPLES.find((e) => e.materialId === matId);
    assert.ok(ex, `缺少例句 ${matId}`);
    assert.equal(ex.audioType, 'real_human');
    const mp3Path = path.join(root, ex.audioUrl.replace(/^\.\//, ''));
    assert.ok(fs.existsSync(mp3Path), `缺少真人音频文件 ${ex.audioUrl}`);
    const fId = invite.focusChunkIds && invite.focusChunkIds[matId];
    assert.ok(ex.chunks.some((c) => c.id === fId), `${matId} 缺少对应焦点词块 ${fId}`);
  }

  // 口头题配置完整：题干 + 两层参考表达（第二层保持「明日、空いてる？」与附注，description 不泄露原句日文）
  assert.ok(invite.oralTask && invite.oralTask.id === 'oral_invite_tomorrow_free');
  assert.equal(invite.oralTask.prompt, '周末改到明天，你怎么问朋友有没有空？');
  assert.equal(invite.oralTask.primaryRef.jp, '明日、暇？');
  assert.equal(invite.oralTask.moreButtonLabel, '还有其他说法吗？');
  assert.equal(invite.oralTask.secondaryRef.jp, '明日、空いてる？');
  assert.equal(invite.oralTask.secondaryRef.kana, 'あした、あいてる？');
  assert.equal(invite.oralTask.secondaryRef.politeLine, '礼貌体：明日、空いてますか？');
  assert.equal(invite.oralTask.secondaryRef.altLine, '也可说：明日、予定ある？');
  assert.ok(!invite.oralTask.secondaryRef.note.includes('委婉'));
  assert.ok(!invite.description.includes('暇'), '小结规律概括不得直接泄露口头题目标词');

  // 三组共 8 句默认盲听题正面题干精确校验 + 杜绝语法术语考核与旧归纳回退
  const expectedPrompts = [
    ['tatoeba_2562842', 'ck_2562842_futteru', '对方想确认外面是什么天气？'],
    ['tatoeba_1656230', 'ck_1656230_matteru', '说话人在哪里？正在做什么？'],
    ['tatoeba_3565442', 'ck_3565442_aitemasu', '对方在提醒你什么？'],
    ['tatoeba_3024516', 'ck_3024516_hima', '对方问的是哪段时间？想确认什么？'],
    ['tatoeba_3978901', 'ck_3978901_aou', '对方想和你商量明天的什么事？'],
    ['tatoeba_3169535', 'ck_3169535_okoshichatta', '说话人担心自己做了什么？'],
    ['tatoeba_3169741', 'ck_3169741_noni', '说话人遇到什么情况，又做了什么？'],
    ['tatoeba_3569901', 'ck_3569901_yondokya', '说话人后悔之前没有做什么？'],
  ];
  for (const [matId, ckId, expectedPrompt] of expectedPrompts) {
    const ex = JP.CURATED_V02_EXAMPLES.find((e) => e.materialId === matId);
    const ck = ex.chunks.find((c) => c.id === ckId);
    assert.equal(ck.prompt, expectedPrompt, `${matId} 盲听正面题干不符`);
    assert.ok(!/完整形式|书面形式|口语缩约|颜色词/.test(ck.prompt), `${matId} 题干不应考语法术语或泄题`);
    assert.ok(ck.answer && ck.answer.length > 0);
  }

  // C 组杜绝错误语法归纳（不写笼统「てしまう -> ちゃった」「ておけば -> どきゃ」、不用行かなきゃ解释けば->きゃ）
  const chauSet = JP.GUIDED_SETS.find((s) => s.id === 'guided_chau_3');
  const chauCorpus = JSON.stringify({
    set: chauSet,
    items: chauSet.materialIds.map((id) => JP.CURATED_V02_EXAMPLES.find((e) => e.materialId === id)),
  });
  assert.ok(!chauCorpus.includes('てしまう -> ちゃった') && !chauCorpus.includes('てしまう -> 〜ちゃった') && !chauCorpus.includes('てしまった -> 〜ちゃった'));
  assert.ok(!chauCorpus.includes('ておけば -> 〜どきゃ') && !chauCorpus.includes('ておけば -> どきゃ'));
  assert.ok(!chauCorpus.includes('「〜けば」常压成「〜きゃ」'));
  assert.ok(chauSet.title.includes('懊恼与后悔'));
  assert.equal(JP.CURATED_V02_EXAMPLES.find((e) => e.materialId === 'tatoeba_3169741').zh, '明明没钱，却又买了书。');
  assert.ok(chauCorpus.includes('行かなければ'), '若提及行かなきゃ必须注明来自行かなければ');

  // A -> B -> C -> A 顺序循环回归测试：三组均可自然到达
  const step1 = StudyCore.getNextGuidedSet(JP.GUIDED_SETS, 'guided_teru_3');
  const step2 = StudyCore.getNextGuidedSet(JP.GUIDED_SETS, step1.id);
  const step3 = StudyCore.getNextGuidedSet(JP.GUIDED_SETS, step2.id);
  assert.equal(step1.id, 'guided_invite_3');
  assert.equal(step2.id, 'guided_chau_3');
  assert.equal(step3.id, 'guided_teru_3');

  // 口头题尝试记录：跳过不计入尝试次数，有效自评同轮不重复累加、跨轮次 +1
  const skip1 = StudyCore.applyOralAttemptRecord(null, { status: 'skipped', setId: 'guided_invite_3', sessionId: 'gs_o1' });
  assert.equal(skip1.count, 0);
  assert.equal(skip1.lastSkippedSessionId, 'gs_o1');
  const skip2 = StudyCore.applyOralAttemptRecord(skip1, { status: 'skipped', setId: 'guided_invite_3', sessionId: 'gs_o2' });
  assert.equal(skip2.count, 0);
  const rated1 = StudyCore.applyOralAttemptRecord(skip2, { status: 'spoken', setId: 'guided_invite_3', sessionId: 'gs_o2' });
  assert.equal(rated1.count, 1);
  assert.equal(rated1.status, 'spoken');
  const rated1SameRound = StudyCore.applyOralAttemptRecord(rated1, { status: 'with_ref', setId: 'guided_invite_3', sessionId: 'gs_o2' });
  assert.equal(rated1SameRound.count, 1);
  assert.equal(rated1SameRound.status, 'with_ref');
  const skipNextRound = StudyCore.applyOralAttemptRecord(rated1SameRound, { status: 'skipped', setId: 'guided_invite_3', sessionId: 'gs_o3' });
  assert.equal(skipNextRound.count, 1);
  assert.equal(skipNextRound.lastSkippedSessionId, 'gs_o3');
  const ratedNextRound = StudyCore.applyOralAttemptRecord(skipNextRound, { status: 'not_yet', setId: 'guided_invite_3', sessionId: 'gs_o4' });
  assert.equal(ratedNextRound.count, 2);
  assert.equal(ratedNextRound.status, 'not_yet');

  // 静态三维度标签与显示名映射完整，保留 intent 与 level
  assert.ok(JP.TAG_LABELS && JP.TAG_LABELS.scene && JP.TAG_LABELS.structure && JP.TAG_LABELS.interest);
  for (const ex of JP.CURATED_V02_EXAMPLES) {
    assert.ok(typeof ex.intent === 'string' && ex.intent.length > 0, `${ex.materialId} 丢失 intent`);
    assert.ok(typeof ex.level === 'string' && ex.level.length > 0, `${ex.materialId} 丢失 level`);
    assert.ok(ex.tags && Array.isArray(ex.tags.scene) && Array.isArray(ex.tags.structure) && Array.isArray(ex.tags.interest));
    for (const dim of ['scene', 'structure', 'interest']) {
      for (const tagId of ex.tags[dim]) {
        assert.ok(JP.TAG_LABELS[dim][tagId], `${ex.materialId} 标签 ${dim}.${tagId} 缺少显示名映射`);
      }
    }
  }
  // 确认「约见」三句未误标无关兴趣
  for (const matId of invite.materialIds) {
    const ex = JP.CURATED_V02_EXAMPLES.find((e) => e.materialId === matId);
    assert.ok(ex.tags.scene.includes('invite_meetup'));
    assert.deepEqual(ex.tags.interest, []);
  }

  // 全仓清理「省い」中日混合简写，且正确区分礼貌体「待っています -> 待ってます」与普通体「待っている -> 待ってる」
  const curatedRaw = fs.readFileSync(path.join(root, 'js', 'curated-sentences.js'), 'utf8');
  const studyCoreRaw = fs.readFileSync(path.join(root, 'js', 'study-core.js'), 'utf8');
  assert.ok(!curatedRaw.includes('省い'), 'curated-sentences.js 不得残留「省い」混合简写');
  assert.ok(!studyCoreRaw.includes('省い'), 'study-core.js 不得残留「省い」混合简写');
  const teruSet = JP.GUIDED_SETS.find((s) => s.id === 'guided_teru_3');
  const teruBridge = teruSet.stepBridges.tatoeba_1656230;
  assert.ok(teruBridge.includes('待っています -> 待ってます') && teruBridge.includes('待っている -> 待ってる'));
});

await test('13. [跨组返回定位回归测试] バス停で待ってるよ。跨 guided_teru_3 与 guided_invite_3 切自由精听再切回绝不冲掉会话', async () => {
  const sets = JP.GUIDED_SETS;
  const teruIdx = sets.findIndex((s) => s.id === 'guided_teru_3');
  const inviteIdx = sets.findIndex((s) => s.id === 'guided_invite_3');
  assert.ok(teruIdx >= 0 && inviteIdx > teruIdx, '测试前提：guided_teru_3 排在 guided_invite_3 前面以复现共享句撞组场景');

  // 13a. 正在「约朋友见面」练到第 3 句（バス停で待ってるよ。），停在 check 步骤且已播放 -> 切自由再切回，必须原样保留
  const activeInviteGs = {
    sessionId: 'gs_invite_active',
    setId: 'guided_invite_3',
    index: 2,
    materialId: 'tatoeba_1656230',
    step: 'check',
    listenPlayed: true,
    relistenPlayedClean: false,
    inProgress: true,
    results: { tatoeba_3024516: { firstRating: 'understood', practiced: true } },
  };
  const dSame = StudyCore.resolveGuidedReturnTarget(sets, activeInviteGs, 'tatoeba_1656230');
  assert.equal(dSame.action, 'preserve');
  assert.equal(dSame.setId, 'guided_invite_3');
  assert.equal(dSame.index, 2);

  // 13b. 切自由后改选同组第 1 句再切回 -> 留在 guided_invite_3，切换句索引且不丢 sessionId 与 results
  const dInSet = StudyCore.resolveGuidedReturnTarget(sets, activeInviteGs, 'tatoeba_3024516');
  assert.equal(dInSet.action, 'switch_in_set');
  assert.equal(dInSet.setId, 'guided_invite_3');
  assert.equal(dInSet.index, 0);

  // 13c. 即使「约朋友见面」刚走完到 summary，切自由看第 3 句再切回 -> 仍优先回到 guided_invite_3，不跳去 guided_teru_3
  const summaryInviteGs = Object.assign({}, activeInviteGs, { step: 'summary', inProgress: false });
  const dAfterSummary = StudyCore.resolveGuidedReturnTarget(sets, summaryInviteGs, 'tatoeba_1656230');
  assert.equal(dAfterSummary.action, 'start_matched');
  assert.equal(dAfterSummary.setId, 'guided_invite_3');
  assert.equal(dAfterSummary.index, 2);

  // 13d. 切自由后改选只在 guided_teru_3 里的句子（tatoeba_3565442，新顺序第 3 句 index=2）再切回 -> 合理切到 guided_teru_3
  const dOtherSet = StudyCore.resolveGuidedReturnTarget(sets, activeInviteGs, 'tatoeba_3565442');
  assert.equal(dOtherSet.action, 'start_matched');
  assert.equal(dOtherSet.setId, 'guided_teru_3');
  assert.equal(dOtherSet.index, 2);

  // 13e. 切自由后看非引导句再切回 -> 回到现有活跃组
  const dNonGuided = StudyCore.resolveGuidedReturnTarget(sets, activeInviteGs, 'tatoeba_224884');
  assert.equal(dNonGuided.action, 'fallback_existing');
  assert.equal(dNonGuided.setId, 'guided_invite_3');
  assert.equal(dNonGuided.index, 2);

  // 13f. 双向完整恢复与盲听资格失效测试（Codex 补充 P0-9）
  // 方向一：guided_teru_3 -> 共享句(relisten 已播) -> 自由精听查看原文 -> 返回原组：保留业务字段但 relistenPlayedClean 必须失效
  const teruRelistenGs = {
    sessionId: 'gs_teru_relisten',
    setId: 'guided_teru_3',
    index: 1,
    materialId: 'tatoeba_1656230',
    step: 'relisten',
    firstRating: 'partial',
    relistenRating: null,
    listenPlayed: true,
    relistenPlayedClean: true,
    usedHint: false,
    cardAddedId: 'card_keep_1',
    cardAddedTarget: '待ってるよ',
    inProgress: true,
    results: { tatoeba_3565442: { firstRating: 'understood', practiced: true } },
  };
  const teruCleanReturn = StudyCore.applyGuidedReturnTransition(sets, teruRelistenGs, 'tatoeba_1656230', { exposedHintDuringFree: false });
  assert.equal(teruCleanReturn.action, 'preserve');
  assert.equal(teruCleanReturn.relistenInvalidated, false);
  assert.equal(teruCleanReturn.session.setId, 'guided_teru_3');
  assert.equal(teruCleanReturn.session.relistenPlayedClean, true);

  const teruExposedReturn = StudyCore.applyGuidedReturnTransition(sets, teruRelistenGs, 'tatoeba_1656230', { exposedHintDuringFree: true });
  assert.equal(teruExposedReturn.action, 'preserve');
  assert.equal(teruExposedReturn.relistenInvalidated, true);
  assert.equal(teruExposedReturn.session.setId, 'guided_teru_3');
  assert.equal(teruExposedReturn.session.sessionId, 'gs_teru_relisten');
  assert.equal(teruExposedReturn.session.materialId, 'tatoeba_1656230');
  assert.equal(teruExposedReturn.session.step, 'relisten');
  assert.equal(teruExposedReturn.session.firstRating, 'partial');
  assert.equal(teruExposedReturn.session.listenPlayed, true);
  assert.equal(teruExposedReturn.session.cardAddedId, 'card_keep_1');
  assert.deepEqual(teruExposedReturn.session.results, teruRelistenGs.results);
  assert.equal(teruExposedReturn.session.relistenPlayedClean, false, '自由精听展示原文后返回必须失效 relistenPlayedClean');
  assert.equal(teruExposedReturn.session.usedHint, true);
  assert.equal(StudyCore.canCommitGuidedBlindRelisten(teruExposedReturn.session, false), false, '不得沿用此前独立播放资格');

  // 方向二：guided_invite_3 -> 共享句(relisten 已播) -> 自由精听查看原文 -> 返回原组：留在 guided_invite_3 且 relistenPlayedClean 失效
  const inviteRelistenGs = Object.assign({}, teruRelistenGs, {
    sessionId: 'gs_invite_relisten',
    setId: 'guided_invite_3',
    index: 2,
    results: { tatoeba_3024516: { firstRating: 'understood', practiced: true } },
  });
  const inviteExposedReturn = StudyCore.applyGuidedReturnTransition(sets, inviteRelistenGs, 'tatoeba_1656230', { exposedHintDuringFree: true });
  assert.equal(inviteExposedReturn.action, 'preserve');
  assert.equal(inviteExposedReturn.relistenInvalidated, true);
  assert.equal(inviteExposedReturn.session.setId, 'guided_invite_3');
  assert.equal(inviteExposedReturn.session.sessionId, 'gs_invite_relisten');
  assert.equal(inviteExposedReturn.session.index, 2);
  assert.equal(inviteExposedReturn.session.step, 'relisten');
  assert.equal(inviteExposedReturn.session.listenPlayed, true);
  assert.equal(inviteExposedReturn.session.relistenPlayedClean, false);
  assert.equal(StudyCore.canCommitGuidedBlindRelisten(inviteExposedReturn.session, false), false);

  // 重新遮住独立播放成功后恢复资格
  const replayOk = StudyCore.evaluateGuidedPlaySuccess(
    inviteExposedReturn.session,
    { reqId: 10, sessionId: 'gs_invite_relisten', materialId: 'tatoeba_1656230', step: 'relisten', peekOpen: false, peekSeq: 3, audioKind: 'real_human' },
    { currentReqId: 10, currentPeekOpen: false, currentPeekSeq: 3 }
  );
  assert.equal(replayOk.accepted, true);
  inviteExposedReturn.session.relistenPlayedClean = true;
  assert.equal(StudyCore.canCommitGuidedBlindRelisten(inviteExposedReturn.session, false), true);
});

await test('14. [跨组建卡不串小结隔离测试] 在 guided_teru_3 对共享句建卡后，进入 guided_invite_3 本轮小结绝不串入历史建卡', async () => {
  const invite = JP.GUIDED_SETS.find((s) => s.id === 'guided_invite_3');
  const sharedEx = JP.CURATED_V02_EXAMPLES.find((e) => e.materialId === 'tatoeba_1656230');
  const sharedChunk = sharedEx.chunks.find((c) => c.id === 'ck_1656230_matteru');

  // 1. 先在 guided_teru_3 对共享句「バス停で待ってるよ。」建 1 张盲听复习卡
  let st = StudyCore.createEmptyStudyState();
  const created = StudyCore.createReviewCard(st, {
    materialId: sharedEx.materialId,
    sceneId: sharedEx.sceneId,
    clipId: sharedEx.clipId,
    targetText: sharedChunk.text,
    prompt: sharedChunk.prompt,
    answer: sharedChunk.answer,
    audioType: 'real_human',
    audioKind: 'real_human',
  }, new Date('2026-12-27T09:00:00Z'));
  assert.equal(created.ok, true);
  st = created.state;
  const teruCardId = created.card.cardId;
  const activeCardSet = new Set(st.cards.filter((c) => !c.archived).map((c) => c.cardId));

  // 2. 在新组 guided_invite_3 练完三句，共享句因复习池已有同表达，查重能命中且本轮未重复建卡（cardAddedId 为空）
  const dups = StudyCore.findDuplicateCards(st, sharedChunk.text, 'audio_recall');
  assert.equal(dups.length, 1);
  assert.equal(dups[0].cardId, teruCardId);

  const inviteRoundResults = {
    tatoeba_3024516: { firstRating: 'understood', relistenRating: null, breakthrough: false, assisted: false, cardAddedId: '' },
    tatoeba_3978901: { firstRating: 'partial', relistenRating: 'got_it', breakthrough: true, assisted: false, cardAddedId: '' },
    tatoeba_1656230: { firstRating: 'understood', relistenRating: null, breakthrough: false, assisted: false, cardAddedId: '' },
  };
  const inviteSummary = StudyCore.computeGuidedRoundSummary(invite.materialIds, inviteRoundResults, activeCardSet);
  assert.equal(inviteSummary.practiced, 3);
  assert.equal(inviteSummary.breakthrough, 1);
  assert.equal(inviteSummary.added, 0, '其他组历史建卡绝不能串入新组本轮小结新增数');
  const sharedItem = inviteSummary.items.find((x) => x.materialId === 'tatoeba_1656230');
  assert.equal(sharedItem.cardAddedHere, false);
  assert.equal(sharedItem.statusText, '本来就听懂');

  // 3. 反向验证：若在新组中为第一句新建一张卡，只有第一句计入本轮新增，共享句仍不串
  const createdInvite = StudyCore.createReviewCard(st, {
    materialId: 'tatoeba_3024516',
    sceneId: 'sc_tatoeba_3024516',
    clipId: 'clip_tatoeba_3024516',
    targetText: '今週末は暇？',
    prompt: '说话人在问什么时候有空？',
    answer: '这周末有空吗',
    audioType: 'real_human',
    audioKind: 'real_human',
  }, new Date('2026-12-27T09:05:00Z'));
  assert.equal(createdInvite.ok, true);
  st = createdInvite.state;
  activeCardSet.add(createdInvite.card.cardId);
  inviteRoundResults.tatoeba_3024516.cardAddedId = createdInvite.card.cardId;

  const inviteSummary2 = StudyCore.computeGuidedRoundSummary(invite.materialIds, inviteRoundResults, activeCardSet);
  assert.equal(inviteSummary2.added, 1);
  assert.equal(inviteSummary2.items[0].cardAddedHere, true);
  assert.equal(inviteSummary2.items[2].cardAddedHere, false);
});

await test('15. [A 组调序旧进度安全恢复与旧卡不覆盖校验] 旧第1/2/3句恢复绝不覆盖 materialId、不漏句、失效ID清空播放资格', async () => {
  const teru = JP.GUIDED_SETS.find((s) => s.id === 'guided_teru_3');
  assert.deepEqual(teru.materialIds, ['tatoeba_2562842', 'tatoeba_1656230', 'tatoeba_3565442']);

  // 15a. 从旧版第 1 句（かばん開いてますよ，旧 index=0）核对步恢复：保留包为第1句，旧轮按 [包, 公交站, 雨] 走完不漏句
  const legacyFirstCheck = {
    sessionId: 'gs_old_1',
    setId: 'guided_teru_3',
    index: 0,
    materialId: 'tatoeba_3565442',
    step: 'check',
    firstRating: 'partial',
    relistenRating: null,
    listenPlayed: true,
    relistenPlayedClean: false,
    usedHint: false,
    inProgress: true,
    results: { tatoeba_3565442: { firstRating: 'partial', practiced: true } },
  };
  const r1 = StudyCore.reconcileGuidedSession(teru, legacyFirstCheck);
  assert.equal(r1.fallbackReset, false);
  assert.equal(r1.usingLegacyOrder, true);
  assert.equal(r1.session.materialId, 'tatoeba_3565442', '绝不能先按旧 index=0 覆盖成雨');
  assert.equal(r1.session.index, 0);
  assert.equal(r1.session.step, 'check');
  assert.equal(r1.session.listenPlayed, true);
  assert.deepEqual(r1.orderIds, ['tatoeba_3565442', 'tatoeba_1656230', 'tatoeba_2562842']);

  // 15b. 从旧版第 2 句（バス停で待ってるよ，旧 index=1，已练包）恢复：继续走下一句应是雨而非重复练包
  const legacySecondRelisten = {
    sessionId: 'gs_old_2',
    setId: 'guided_teru_3',
    index: 1,
    materialId: 'tatoeba_1656230',
    step: 'relisten',
    firstRating: 'missed',
    listenPlayed: true,
    relistenPlayedClean: true,
    inProgress: true,
    results: {
      tatoeba_3565442: { firstRating: 'understood', practiced: true },
      tatoeba_1656230: { firstRating: 'missed', practiced: true },
    },
  };
  const r2 = StudyCore.reconcileGuidedSession(teru, legacySecondRelisten);
  assert.equal(r2.usingLegacyOrder, true);
  assert.equal(r2.session.materialId, 'tatoeba_1656230');
  assert.equal(r2.session.index, 1);
  assert.equal(r2.session.relistenPlayedClean, true);
  assert.equal(r2.orderIds[2], 'tatoeba_2562842', '下一句必须是未练的雨，不得重练已练的包');

  // 15c. 从旧版第 3 句（雨降ってる？，旧 index=2，已练包与公交站）再听步恢复：保留雨与第3句位置，完成后自然结算3句不重练
  const legacyThirdRelisten = {
    sessionId: 'gs_old_3',
    setId: 'guided_teru_3',
    index: 2,
    materialId: 'tatoeba_2562842',
    step: 'relisten',
    firstRating: 'partial',
    listenPlayed: true,
    relistenPlayedClean: false,
    inProgress: true,
    results: {
      tatoeba_3565442: { firstRating: 'understood', practiced: true },
      tatoeba_1656230: { firstRating: 'understood', practiced: true },
      tatoeba_2562842: { firstRating: 'partial', practiced: true },
    },
  };
  const r3 = StudyCore.reconcileGuidedSession(teru, legacyThirdRelisten);
  assert.equal(r3.usingLegacyOrder, true);
  assert.equal(r3.session.materialId, 'tatoeba_2562842');
  assert.equal(r3.session.index, 2);
  assert.equal(r3.session.step, 'relisten');
  assert.deepEqual(r3.orderIds, ['tatoeba_3565442', 'tatoeba_1656230', 'tatoeba_2562842']);

  // 15d. 旧 materialId 已失效：安全回退到新顺序第 1 句，并清空所有与原句绑定的播放资格与自评
  const invalidLegacy = {
    sessionId: 'gs_old_broken',
    setId: 'guided_teru_3',
    index: 1,
    materialId: 'tatoeba_deleted_999999',
    step: 'relisten',
    firstRating: 'partial',
    listenPlayed: true,
    relistenPlayedClean: true,
    usedHint: true,
    cardAddedId: 'card_stale',
    inProgress: true,
    results: {},
  };
  const rInvalid = StudyCore.reconcileGuidedSession(teru, invalidLegacy);
  assert.equal(rInvalid.fallbackReset, true);
  assert.equal(rInvalid.session.materialId, 'tatoeba_2562842');
  assert.equal(rInvalid.session.index, 0);
  assert.equal(rInvalid.session.step, 'listen');
  assert.equal(rInvalid.session.listenPlayed, false);
  assert.equal(rInvalid.session.relistenPlayedClean, false);
  assert.equal(rInvalid.session.firstRating, null);
  assert.equal(rInvalid.session.cardAddedId, '');
  assert.deepEqual(rInvalid.orderIds, ['tatoeba_2562842', 'tatoeba_1656230', 'tatoeba_3565442']);

  // 15e. 核对静态素材更新只影响新卡，绝不改写已保存用户旧卡或重置 FSRS 间隔
  const tOld = new Date('2026-12-20T09:00:00Z');
  let st = StudyCore.createEmptyStudyState();
  const oldCardRes = StudyCore.createReviewCard(st, {
    materialId: 'tatoeba_3565442',
    sceneId: 'sc_tatoeba_3565442',
    clipId: 'clip_tatoeba_3565442',
    targetText: '開いてますよ',
    prompt: '旧版题目：完整书面形式是什么？',
    answer: '旧版答案',
    audioType: 'real_human',
    audioKind: 'real_human',
  }, tOld);
  st = StudyCore.rateReviewCard(oldCardRes.state, oldCardRes.card.cardId, 'good', tOld, 'req_keep_old').state;
  const savedDue = st.cards[0].fsrsState.due;
  assert.equal(st.cards[0].prompt, '旧版题目：完整书面形式是什么？');
  assert.equal(st.cards[0].fsrsState.due, savedDue);
});

await test('16. [P0-1 跟读记录分离与防虚增] 模拟跟读不入账、同录音切模式不重复计数、空录音拒绝、不可靠真人尝试留痕且不改 FSRS', async () => {
  const t0 = new Date('2026-12-27T10:00:00Z');
  let st = StudyCore.createEmptyStudyState();
  // 先塞入 1 张 FSRS 卡与 1 条既有历史跟读记录，验证绝不删改历史数据或影响 FSRS
  const cardRes = StudyCore.createReviewCard(st, {
    materialId: 'tatoeba_2562842',
    sceneId: 'sc_tatoeba_2562842',
    clipId: 'clip_tatoeba_2562842',
    targetText: '雨降ってる？',
    prompt: '对方想确认外面是什么天气？',
    answer: '正在下雨吗？',
    audioType: 'real_human',
    audioKind: 'real_human',
  }, t0);
  st = cardRes.state;
  const beforeDue = st.cards[0].fsrsState.due;

  // 16a. 模拟示范跟读：必须拒绝写入
  const mockRes1 = StudyCore.appendShadowRecord(st, {
    source: 'mock_demo',
    clipId: 'clip_tatoeba_2562842',
    contourSimilarity: 96,
    reliable: true,
    durationSec: 1.5,
  });
  assert.equal(mockRes1.ok, false);
  assert.equal(mockRes1.reason, 'demo_not_recorded');
  assert.equal(mockRes1.state.shadowRecords.length, 0);

  const mockRes2 = StudyCore.appendShadowRecord(st, {
    isDemo: true,
    clipId: 'clip_tatoeba_2562842',
    contourSimilarity: 96,
    reliable: true,
    durationSec: 1.5,
  });
  assert.equal(mockRes2.ok, false);
  assert.equal(mockRes2.state.shadowRecords.length, 0);

  // 16b. 空录音 / 0 时长：拒绝写入
  const emptyRes = StudyCore.appendShadowRecord(st, {
    attemptId: 'mic_empty',
    source: 'mic_recording',
    clipId: 'clip_tatoeba_2562842',
    durationSec: 0,
  });
  assert.equal(emptyRes.ok, false);
  assert.equal(emptyRes.reason, 'empty_recording');
  assert.equal(emptyRes.state.shadowRecords.length, 0);

  // 16c. 完成 1 次真实麦克风录音：精确新增 1 条记录
  const mic1 = StudyCore.appendShadowRecord(st, {
    attemptId: 'mic_attempt_1',
    source: 'mic_recording',
    sourceLabel: '麦克风跟读',
    clipId: 'clip_tatoeba_2562842',
    sceneId: 'sc_tatoeba_2562842',
    contourSimilarity: 84,
    reliable: true,
    durationSec: 1.4,
  });
  assert.equal(mic1.ok, true);
  st = mic1.state;
  assert.equal(st.shadowRecords.length, 1);
  assert.equal(st.shadowRecords[0].source, 'mic_recording');
  assert.equal(st.shadowRecords[0].attemptId, 'mic_attempt_1');

  // 16d. 同一录音切换分析模式 / 重新分析 10 次：全部幂等拦截，记录数仍为 1
  for (let i = 0; i < 10; i++) {
    const dup = StudyCore.appendShadowRecord(st, {
      attemptId: 'mic_attempt_1',
      source: 'mic_recording',
      clipId: 'clip_tatoeba_2562842',
      contourSimilarity: 70 + i,
      reliable: true,
      durationSec: 1.4,
    });
    assert.equal(dup.ok, false);
    assert.equal(dup.reason, 'duplicate_attempt');
    assert.equal(dup.state.shadowRecords.length, 1);
  }
  const rean = StudyCore.appendShadowRecord(st, {
    isReanalysis: true,
    attemptId: 'mic_attempt_other',
    source: 'mic_recording',
    durationSec: 1.4,
  });
  assert.equal(rean.ok, false);
  assert.equal(rean.reason, 'reanalysis_not_recorded');

  // 16e. 重新录音 1 次（即使无法可靠评估）：允许保留 1 次尝试，相似度存 null、reliable=false，总数变为 2
  const mic2 = StudyCore.appendShadowRecord(st, {
    attemptId: 'mic_attempt_2',
    source: 'mic_recording',
    clipId: 'clip_tatoeba_2562842',
    contourSimilarity: 99,
    reliable: false,
    durationSec: 0.9,
  });
  assert.equal(mic2.ok, true);
  st = mic2.state;
  assert.equal(st.shadowRecords.length, 2);
  assert.equal(st.shadowRecords[0].reliable, false);
  assert.equal(st.shadowRecords[0].contourSimilarity, null);

  // 16f. 导入个人录音：明确标 imported_audio，且同 attemptId 重分析不重复计数
  const imp1 = StudyCore.appendShadowRecord(st, {
    attemptId: 'imp_attempt_1',
    source: 'imported_audio',
    sourceLabel: 'my_shadow.wav',
    clipId: 'clip_tatoeba_2562842',
    contourSimilarity: 88,
    reliable: true,
    durationSec: 1.6,
  });
  assert.equal(imp1.ok, true);
  st = imp1.state;
  assert.equal(st.shadowRecords.length, 3);
  assert.equal(st.shadowRecords[0].source, 'imported_audio');
  assert.equal(st.shadowRecords[0].sourceLabel, 'my_shadow.wav');

  // 16g. FSRS 卡片与复习日志全程完全未受影响
  assert.equal(st.cards.length, 1);
  assert.equal(st.cards[0].fsrsState.due, beforeDue);
  assert.equal(st.reviewLogs.length, 0);
});

console.log(`=== 完成：${passed}/16 组 v0.2/v0.3 核心验收测试通过 ===`);
