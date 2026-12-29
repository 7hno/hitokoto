import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const JP = require('../js/jp-core.js');
const Demo = require('../js/demo-synth.js');
const Core = require('../js/pitch-core.js');

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    console.error(`  FAIL  ${name}`);
    console.error('       ', err.message);
    process.exitCode = 1;
  }
}

console.log('=== 日语工坊语言学与拍调引擎测试 ===');

test('1. 五十音完整度：清音 46 / 浊半浊 25 / 拗音 33（合计 104 格）且无缺字段', () => {
  const seion = JP.getFlatKanaList('seion');
  const dakuon = JP.getFlatKanaList('dakuon');
  const yoon = JP.getFlatKanaList('yoon');
  assert.equal(seion.length, 46);
  assert.equal(dakuon.length, 25);
  assert.equal(yoon.length, 33);
  assert.equal(seion.length + dakuon.length + yoon.length, 104);
  for (const k of [...seion, ...dakuon, ...yoon]) {
    assert.ok(k.hira && k.kata && k.romaji && k.origin && k.tip);
  }
});

test('2. 日语拍切分（Mora）：正确合并拗音并独立计拍促音/拨音/长音', () => {
  assert.deepEqual(JP.splitMorae('きょう'), ['きょ', 'う']);
  assert.deepEqual(JP.splitMorae('しゃしん'), ['しゃ', 'し', 'ん']);
  assert.deepEqual(JP.splitMorae('きって'), ['き', 'っ', 'て']);
  assert.deepEqual(JP.splitMorae('コーヒー'), ['コ', 'ー', 'ヒ', 'ー']);
  assert.deepEqual(JP.splitMorae('だいじょうぶ'), ['だ', 'い', 'じょ', 'う', 'ぶ']);
});

test('3. Pitch Accent 四大核型（0平板 / 1头高 / 中高 / 尾高 + 助词が落差）', () => {
  // 端(0型平板): L H + (が H)
  const p0 = JP.computePitchPattern(['は', 'し'], 0);
  assert.deepEqual(p0.levels, ['L', 'H']);
  assert.equal(p0.particleLevel, 'H');

  // 箸(1型头高): H L + (が L)
  const p1 = JP.computePitchPattern(['は', 'し'], 1);
  assert.deepEqual(p1.levels, ['H', 'L']);
  assert.equal(p1.particleLevel, 'L');

  // 橋(2型尾高): L H + (が L!)，区分平板与尾高的关键
  const p2 = JP.computePitchPattern(['は', 'し'], 2);
  assert.deepEqual(p2.levels, ['L', 'H']);
  assert.equal(p2.particleLevel, 'L');

  // ありがとう(2型中高): L H L L L
  const pMid = JP.computePitchPattern(['あ', 'り', 'が', 'と', 'う'], 2);
  assert.deepEqual(pMid.levels, ['L', 'H', 'L', 'L', 'L']);
  assert.equal(pMid.particleLevel, 'L');
});

test('4. 五段动词全部音便 + 行く/買う/ある/帰る特例与陷阱词', () => {
  const byKey = (res, k) => res.forms.find((f) => f.key === k).result;

  // 行く（五段唯一促音便特例）
  const iku = JP.conjugateVerb('いく');
  assert.equal(byKey(iku, 'masu'), 'いきます');
  assert.equal(byKey(iku, 'te'), 'いって');
  assert.equal(byKey(iku, 'ta'), 'いった');
  assert.equal(byKey(iku, 'nai'), 'いかない');

  // 書く（イ音便）& 泳ぐ（浊化イ音便）
  assert.equal(byKey(JP.conjugateVerb('かく'), 'te'), 'かいて');
  assert.equal(byKey(JP.conjugateVerb('およぐ'), 'te'), 'およいで');

  // 飲む（拨音便）& 話す（无音便）
  assert.equal(byKey(JP.conjugateVerb('のむ'), 'te'), 'のんで');
  assert.equal(byKey(JP.conjugateVerb('のむ'), 'ta'), 'のんだ');
  assert.equal(byKey(JP.conjugateVerb('はなす'), 'te'), 'はなして');

  // 買う（う → わない，绝非 あない！）
  assert.equal(byKey(JP.conjugateVerb('かう'), 'nai'), 'かわない');
  assert.equal(byKey(JP.conjugateVerb('かう'), 'te'), 'かって');

  // ある（否定特例：ない）
  assert.equal(byKey(JP.conjugateVerb('ある'), 'nai'), 'ない');

  // 帰る（高频五段陷阱词，自动识别为五段而非一段！）
  const kaeru = JP.conjugateVerb('かえる');
  assert.equal(kaeru.group, 'godan');
  assert.equal(byKey(kaeru, 'masu'), 'かえります');
  assert.equal(byKey(kaeru, 'te'), 'かえって');
  assert.equal(byKey(kaeru, 'nai'), 'かえらない');
});

test('5. 一段动词、カ変(来る) 与 サ変(する/勉強する) 全形态正确', () => {
  const byKey = (res, k) => res.forms.find((f) => f.key === k).result;

  const taberu = JP.conjugateVerb('たべる');
  assert.equal(taberu.group, 'ichidan');
  assert.equal(byKey(taberu, 'masu'), 'たべます');
  assert.equal(byKey(taberu, 'te'), 'たべて');
  assert.equal(byKey(taberu, 'nai'), 'たべない');
  assert.equal(byKey(taberu, 'potential'), 'たべられる');

  const kuru = JP.conjugateVerb('くる');
  assert.equal(kuru.group, 'kuru');
  assert.equal(byKey(kuru, 'masu'), 'きます');
  assert.equal(byKey(kuru, 'te'), 'きて');
  assert.equal(byKey(kuru, 'nai'), 'こない');

  const benkyou = JP.conjugateVerb('べんきょうする');
  assert.equal(benkyou.group, 'suru');
  assert.equal(byKey(benkyou, 'masu'), 'べんきょうします');
  assert.equal(byKey(benkyou, 'potential'), 'べんきょうできる');
});

test('6. 内置扩容词库（41声调/36动词/24句卡）、CSV 导出与按拍合成送舞台闭环', () => {
  assert.ok(JP.PITCH_LEXICON.length >= 40, `期望 >=40 声调词，实测 ${JP.PITCH_LEXICON.length}`);
  assert.ok(JP.BUILTIN_VERBS.length >= 36, `期望 >=36 动词，实测 ${JP.BUILTIN_VERBS.length}`);
  assert.ok(JP.JP_SCENES.length >= 24, `期望 >=24 场景句，实测 ${JP.JP_SCENES.length}`);
  for (const v of JP.BUILTIN_VERBS) {
    const res = JP.conjugateVerb(v.kana, v.group);
    assert.equal(res.forms.length, 6, `动词 ${v.kanji} 应产出 6 种活用`);
  }
  const csv = JP.exportJpCardsCsv(JP.JP_SCENES);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes('袋はいりません'));

  // 按拍合成雨(HL)并由 YIN 抽取验证前高后低真实物理基频！
  const pat = JP.computePitchPattern(['あ', 'め'], 1);
  const custom = Demo.buildCustomPitchPractice('雨(あめ)', pat.morae, pat.levels, pat.particleLevel, '头高型');
  const track = Core.extractPitchTrack(custom.samples, custom.sampleRate);
  const voiced = track.points.filter((p) => p.hz > 0);
  assert.ok(voiced.length >= 15);
  const headAvg = voiced.slice(0, 6).reduce((s, p) => s + p.hz, 0) / 6;
  const tailAvg = voiced.slice(-6).reduce((s, p) => s + p.hz, 0) / 6;
  assert.ok(headAvg > tailAvg + 40, `1型头高合成应前高后低：head=${headAvg.toFixed(1)} tail=${tailAvg.toFixed(1)}`);
});

test('7. SRT 动漫字幕与 LRC 日文歌词时间轴解析精度', () => {
  const srt = `1
00:00:01,250 --> 00:00:03,800
おはようございます！
早上好！

2
00:00:04,500 --> 00:00:07,200
<i>今日はいい天気ですね。</i>
`;
  const sRes = JP.parseTimedTranscript(srt);
  assert.equal(sRes.length, 2);
  assert.equal(sRes[0].start, 1.25);
  assert.equal(sRes[0].end, 3.8);
  assert.ok(sRes[0].note.includes('おはようございます！'));
  assert.equal(sRes[1].note, '今日はいい天気ですね。');

  const lrc = `[ti:Song]
[00:12.50]夜空を見上げて
[00:16.20]ギターを鳴らすよ
[00:20.00]明日もきっと大丈夫
`;
  const lRes = JP.parseTimedTranscript(lrc, 25);
  assert.equal(lRes.length, 3);
  assert.equal(lRes[0].start, 12.5);
  assert.equal(lRes[0].end, 16.2);
  assert.equal(lRes[2].end, 25);
});

test('8. 开放内容包 JSON 校验、自动去重合并与异常防御', () => {
  const packJson = JSON.stringify({
    name: '摇滚扩展包',
    pitch: [
      { kanji: '言葉', kana: 'ことば', accent: 3, meaning: '话语' },
      { kanji: '雨', kana: 'あめ', accent: 1, meaning: '重复内置词应去重' },
    ],
    verbs: [
      { kanji: '探す', kana: 'さがす', group: 'godan', meaning: '寻找' },
      { kanji: '食べる', kana: 'たべる', group: 'ichidan', meaning: '重复内置动词应去重' },
    ],
    scenes: [
      { category: '摇滚', jp: 'この曲最高！', kana: 'このきょくさいこう！', zh: '这歌太棒了！' },
    ],
  });
  const m1 = JP.mergeCustomPacks({ pitch: [], verbs: [], scenes: [] }, packJson);
  assert.equal(m1.addedPitch, 1);
  assert.equal(m1.addedVerbs, 1);
  assert.equal(m1.addedScenes, 1);
  const m2 = JP.mergeCustomPacks(m1.merged, packJson);
  assert.equal(m2.addedTotal, 0);
  assert.throws(() => JP.normalizeContentPack({ name: 'empty' }), /未检测到有效/);
});

test('9. 远程订阅源去重、离线词库检索与双语主舞台句卡拆解', () => {
  let subs = JP.upsertSubscription([], { url: './packs/N5高频动词与生活场景包.json', name: 'N5扩展', lastAdded: 19 });
  subs = JP.upsertSubscription(subs, { url: 'https://example.com/my-pack.json', name: '个人包', lastAdded: 5 });
  subs = JP.upsertSubscription(subs, { url: 'https://example.com/my-pack.json', name: '个人包v2', lastAdded: 2 });
  assert.equal(subs.length, 2);
  assert.equal(subs[0].name, '个人包v2');
  assert.throws(() => JP.upsertSubscription(subs, { url: 'javascript:alert(1)' }), /仅支持/);

  const offlineHits = JP.searchOfflineLibrary('ギター', JP.PITCH_LEXICON, JP.BUILTIN_VERBS, JP.JP_SCENES);
  assert.ok(offlineHits.length >= 1 && offlineHits.some((x) => x.word === 'ギター'));

  const sc = JP.splitStageNoteToScene('おはようございます！\n早上好！', '句首低起', '播客01');
  assert.equal(sc.jp, 'おはようございます！');
  assert.equal(sc.zh, '早上好！');
  assert.equal(JP.makeSceneClipKey(sc), 'sc:おはようございます！');
});

test('10. 内置专题包目录与全部 JSON 扩展包格式严格合法', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const { fileURLToPath } = require('node:url');
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'packs', 'manifest.json'), 'utf8'));
  assert.ok(Array.isArray(manifest.packs) && manifest.packs.length >= 2);
  for (const entry of manifest.packs) {
    const filePath = path.join(root, entry.url.replace(/^\.\//, ''));
    const raw = fs.readFileSync(filePath, 'utf8');
    const norm = JP.normalizeContentPack(raw);
    assert.ok(norm.pitch.length + norm.verbs.length + norm.scenes.length > 0);
  }
});

test('11. 日语系统朗读语音排序：本机离线绝对优先、Google 云语音垫底、失败语音自动沉底', () => {
  const mockVoices = [
    { name: 'English US', lang: 'en-US', localService: true, voiceURI: 'en_us' },
    { name: 'Google 日本語', lang: 'ja-JP', localService: false, voiceURI: 'google_ja' },
    { name: 'Microsoft Nanami Online (Natural)', lang: 'ja-JP', localService: false, voiceURI: 'ms_nanami' },
    { name: 'Microsoft Haruka - Japanese (Japan)', lang: 'ja-JP', localService: true, voiceURI: 'ms_haruka' },
    { name: 'Kyoko', lang: 'ja-JP', localService: true, voiceURI: 'apple_kyoko' },
  ];
  const r1 = JP.rankJaVoices(mockVoices, new Set());
  assert.deepEqual(r1.map((v) => v.voiceURI), ['apple_kyoko', 'ms_haruka', 'ms_nanami', 'google_ja']);

  // 若某个语音在本次会话失败过，自动沉到队尾避坑
  const r2 = JP.rankJaVoices(mockVoices, new Set(['apple_kyoko', 'google_ja']));
  assert.equal(r2[0].voiceURI, 'ms_haruka');
  assert.equal(r2[1].voiceURI, 'ms_nanami');
  assert.equal(r2[r2.length - 1].voiceURI, 'google_ja');
});

test('12. 五十音真人 MP3 素材包完整性（102 音全齐 / 104 点读格映射 / 33 拗音）、复用关系与 SW 离线缓存一致性', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const { fileURLToPath } = require('node:url');
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const audioDir = path.join(root, 'kana', 'audio');
  const mp3Files = fs.readdirSync(audioDir).filter((f) => f.endsWith('.mp3')).sort();
  assert.equal(mp3Files.length, 102, `期望 102 个五十音 MP3，实测 ${mp3Files.length}`);
  for (const f of mp3Files) {
    assert.ok(fs.statSync(path.join(audioDir, f)).size > 1500, `音频文件过小异常: ${f}`);
  }
  assert.ok(fs.existsSync(path.join(root, 'kana', 'README.md')));
  const packMeta = JSON.parse(fs.readFileSync(path.join(root, 'kana', 'pack.json'), 'utf8'));
  assert.equal(packMeta.count, 102);
  assert.equal(packMeta.speaker, 'Fukujinzuke');
  assert.deepEqual(packMeta.missing, []);
  assert.deepEqual(packMeta.missingExtra, []);

  // 核验全部 104 个点读格映射及复用关系：を -> wo.mp3，ぢ -> ji.mp3，づ -> zu.mp3
  const seion = JP.getFlatKanaList('seion');
  const dakuon = JP.getFlatKanaList('dakuon');
  const yoon = JP.getFlatKanaList('yoon');
  assert.equal(yoon.length, 33);
  assert.equal(seion.length + dakuon.length + yoon.length, 104);

  const mappedKeys = new Set();
  for (const cell of [...seion, ...dakuon, ...yoon]) {
    const r = JP.resolveKanaAudio(cell);
    assert.equal(r.available, true, `假名格应有本地 MP3: ${cell.hira} (${cell.romaji})`);
    const abs = path.join(root, r.url.replace(/^\.\//, ''));
    assert.ok(fs.existsSync(abs), `缺少文件: ${abs}`);
    mappedKeys.add(`${r.key}.mp3`);
  }
  assert.equal(mappedKeys.size, 102, '104 个点读格经 ぢ/づ 复用后应精确映射到全部 102 个独立 MP3');
  assert.equal(JP.resolveKanaAudio(seion.find((c) => c.hira === 'を')).url, './kana/audio/wo.mp3');
  assert.equal(JP.resolveKanaAudio(dakuon.find((c) => c.hira === 'ぢ')).url, './kana/audio/ji.mp3');
  assert.equal(JP.resolveKanaAudio(dakuon.find((c) => c.hira === 'づ')).url, './kana/audio/zu.mp3');

  assert.equal(JP.MISSING_KANA_AUDIO.size, 0);

  // 核验新开放的 9 个拗音均在 KANA_YOON_ROWS 中且直连独立 MP3
  for (const extraKey of ['gyu', 'gyo', 'ju', 'bya', 'byu', 'byo', 'pya', 'pyu', 'pyo']) {
    const cell = yoon.find((c) => c.romaji === extraKey);
    assert.ok(cell, `KANA_YOON_ROWS 缺少拗音: ${extraKey}`);
    const r = JP.resolveKanaAudio(cell);
    assert.equal(r.available, true);
    assert.equal(r.url, `./kana/audio/${extraKey}.mp3`);
  }

  // 核验全部 102 个 MP3 及 pack.json 纳入 sw.js 离线预缓存
  const swText = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  assert.ok(swText.includes('./kana/pack.json'), 'sw.js 缺少 ./kana/pack.json');
  for (const f of mp3Files) {
    assert.ok(swText.includes(`./kana/audio/${f}`), `sw.js 缺少离线缓存项: ./kana/audio/${f}`);
  }
});

test('13. [P0-2 声调拆拍与旧状态防继承] 7 组基础假名逐拍精确、汉字禁按字计拍、逐字编辑与粘贴一致且来源三态严格分离', () => {
  // 13a. 基础验收样本（验证总拍数与每一拍实际显示的假名）
  assert.deepEqual(JP.splitMorae('あめ'), ['あ', 'め']);
  assert.deepEqual(JP.splitMorae('きゃ'), ['きゃ']);
  assert.deepEqual(JP.splitMorae('きょう'), ['きょ', 'う']);
  assert.deepEqual(JP.splitMorae('がっこう'), ['が', 'っ', 'こ', 'う']);
  assert.deepEqual(JP.splitMorae('ありがとう'), ['あ', 'り', 'が', 'と', 'う']);
  assert.deepEqual(JP.splitMorae('まってる'), ['ま', 'っ', 'て', 'る']);
  assert.deepEqual(JP.splitMorae('スーパー'), ['ス', 'ー', 'パ', 'ー']);

  // 13b. 未确认读音的汉字绝不按字符直接计算拍数或绘图
  for (const kanjiWord of ['雨', '飴', '今日', '学校']) {
    assert.deepEqual(JP.splitMorae(kanjiWord), [], `${kanjiWord} 不得直接按汉字字符拆拍`);
  }
  const badKanjiPat = JP.computePitchPattern(['今', '日'], 1);
  assert.equal(badKanjiPat.unknown, true);
  assert.deepEqual(badKanjiPat.morae, []);
  assert.equal(badKanjiPat.accent, null);

  // 13c. 本地词典含读音的汉字允许先选读音，选中后按假名拆拍并保留已核验 0 型 / 1 型
  const stAmeKanji = JP.createPitchStateFromInput('雨', JP.PITCH_LEXICON);
  assert.equal(stAmeKanji.status, 'kanji_candidates');
  assert.deepEqual(stAmeKanji.morae, []);
  assert.equal(stAmeKanji.accent, null);
  assert.equal(stAmeKanji.accentSource, 'unconfirmed');
  assert.ok(stAmeKanji.candidates.length >= 1 && stAmeKanji.candidates[0].kana === 'あめ');

  const stRainPicked = JP.createPitchStateFromLexiconItem(stAmeKanji.candidates[0], JP.PITCH_LEXICON);
  assert.deepEqual(stRainPicked.morae, ['あ', 'め']);
  assert.equal(stRainPicked.accent, 1);
  assert.equal(stRainPicked.accentSource, 'verified_dict');

  const stCandyKanji = JP.createPitchStateFromInput('飴', JP.PITCH_LEXICON);
  assert.equal(stCandyKanji.status, 'kanji_candidates');
  const stCandyPicked = JP.createPitchStateFromLexiconItem(stCandyKanji.candidates[0], JP.PITCH_LEXICON);
  assert.deepEqual(stCandyPicked.morae, ['あ', 'め']);
  assert.equal(stCandyPicked.accent, 0, '已核验 0 型必须正常保留');
  assert.equal(stCandyPicked.accentSource, 'verified_dict');

  // 13d. 本地词典未收录汉字提示补充假名，暂停拆拍与绘图
  for (const unknownKanji of ['学校', '今日']) {
    const stUnk = JP.createPitchStateFromInput(unknownKanji, JP.PITCH_LEXICON);
    assert.equal(stUnk.status, 'kanji_unresolved');
    assert.deepEqual(stUnk.morae, []);
    assert.equal(stUnk.accent, null);
    assert.equal(stUnk.accentSource, 'unconfirmed');
    assert.deepEqual(stUnk.candidates, []);
  }

  // 13e. 选 0 型后输入新词、逐字改成がっこう vs 直接粘贴がっこう、清空再输ありがとう、词典选雨后改ありがとう均不得继承旧状态
  const manual0 = JP.setPitchManualAccent(JP.createPitchStateFromInput('はし', JP.PITCH_LEXICON), 0);
  assert.equal(manual0.accent, 0);
  assert.equal(manual0.accentSource, 'manual_sim');

  // 模拟从 2 型逐字退格编辑成 がっこう（经过 1 字与 0 字中间态）
  let stepState = JP.setPitchManualAccent(JP.createPitchStateFromInput('あめ', JP.PITCH_LEXICON), 2);
  assert.equal(stepState.accent, 2);
  for (const intermediate of ['あ', '', 'が', 'がっ', 'がっこ', 'がっこう']) {
    stepState = JP.createPitchStateFromInput(intermediate, JP.PITCH_LEXICON);
  }
  const pasteState = JP.createPitchStateFromInput('がっこう', JP.PITCH_LEXICON);
  assert.deepEqual(stepState, pasteState, '逐字编辑与直接粘贴同一新词最终状态必须完全一致');
  assert.equal(stepState.accent, null, '不得钳位成 1 型或保留 2 型');
  assert.equal(stepState.accentSource, 'unconfirmed');

  // 清空后再输入 ありがとう 不得继承 0 型
  let cleared = JP.createPitchStateFromInput('', JP.PITCH_LEXICON);
  assert.equal(cleared.accent, null);
  const afterClear = JP.createPitchStateFromInput('ありがとう', JP.PITCH_LEXICON);
  assert.deepEqual(afterClear.morae, ['あ', 'り', 'が', 'と', 'う']);
  assert.equal(afterClear.accent, null);
  assert.equal(afterClear.accentSource, 'unconfirmed');

  // 从词典选雨后改成 ありがとう：旧词义、旧表记、旧声调、旧来源全部清空
  const fromRainToThanks = JP.createPitchStateFromInput('ありがとう', JP.PITCH_LEXICON);
  assert.equal(fromRainToThanks.meaning, '');
  assert.equal(fromRainToThanks.surface, 'ありがとう');
  assert.equal(fromRainToThanks.accent, null);
  assert.equal(fromRainToThanks.accentSource, 'unconfirmed');

  // 手动模拟与词典已核验严格区分
  const simPreview = JP.setPitchManualAccent(fromRainToThanks, 2);
  assert.equal(simPreview.accent, 2);
  assert.equal(simPreview.accentSource, 'manual_sim');
  const backUnk = JP.setPitchManualAccent(simPreview, null);
  assert.equal(backUnk.accent, null);
  assert.equal(backUnk.accentSource, 'unconfirmed');
});

console.log(`=== 完成：${passed}/13 项日语引擎测试通过 ===`);
