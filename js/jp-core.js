/**
 * 语调叠影精听复读工坊：日语学习核心语言学引擎（纯 JS，零依赖）
 * 涵盖：
 * 1. 五十音全表（清音46 / 浊半浊25 / 拗音33）含汉字源流与易混对比提示
 * 2. 标准日语拍切分（Mora Splitter）与东京音调 Pitch Accent 折线计算（0/1/中高/尾高 + 助词落差）
 * 3. 动词活用全自动推导（五段全音便 + 行く/う/ある特例、一段、カ変来る、サ変する）与中文步骤解析
 * 4. 入门高频实用场景句卡库（日常 / 便利店 / 问路 / 动漫与独立音乐口语）与 Anki CSV 导出
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    let curated = [];
    try { curated = require('./curated-sentences.js'); } catch (_) {}
    module.exports = factory(curated);
  } else {
    root.ShadowJpCore = factory(root.ShadowCuratedSentences || []);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (CURATED_INPUT) {
  'use strict';

  // ==================== 1. 五十音全表（按 5 列矩阵排布，null 为空位） ====================
  const KANA_SEION_ROWS = [
    { row: 'あ行', items: [
      { hira: 'あ', kata: 'ア', romaji: 'a', origin: '安 / 阿', tip: '开口自然发“啊”' },
      { hira: 'い', kata: 'イ', romaji: 'i', origin: '以 / 伊', tip: '嘴角微拉发“衣”' },
      { hira: 'う', kata: 'ウ', romaji: 'u', origin: '宇 / 宇', tip: '嘴唇不前撅，轻收发“乌”' },
      { hira: 'え', kata: 'エ', romaji: 'e', origin: '衣 / 江', tip: '接近“诶”，非汉语“鹅”' },
      { hira: 'お', kata: 'オ', romaji: 'o', origin: '於 / 於', tip: '口型小圆发“哦”' },
    ]},
    { row: 'か行', items: [
      { hira: 'か', kata: 'カ', romaji: 'ka', origin: '加 / 加', tip: '词首送气，词中略轻' },
      { hira: 'き', kata: 'キ', romaji: 'ki', origin: '幾 / 幾', tip: '手写体左下常断开' },
      { hira: 'く', kata: 'ク', romaji: 'ku', origin: '久 / 久', tip: '像折角，读“哭”不撅嘴' },
      { hira: 'け', kata: 'ケ', romaji: 'ke', origin: '計 / 介', tip: '注意与「は」区分' },
      { hira: 'こ', kata: 'コ', romaji: 'ko', origin: '己 / 己', tip: '上下两短弧' },
    ]},
    { row: 'さ行', items: [
      { hira: 'さ', kata: 'サ', romaji: 'sa', origin: '左 / 散', tip: '手写体类似「き」少一横' },
      { hira: 'し', kata: 'シ', romaji: 'shi', origin: '之 / 之', tip: '读“西”；片假名「シ」点从下往上挑，区别于「ツ」' },
      { hira: 'す', kata: 'ス', romaji: 'su', origin: '寸 / 須', tip: '舌尖轻擦发“思”，嘴唇放松' },
      { hira: 'せ', kata: 'セ', romaji: 'se', origin: '世 / 世', tip: '像汉字“世”简化' },
      { hira: 'そ', kata: 'ソ', romaji: 'so', origin: '曽 / 曽', tip: '片假名「ソ」两笔从上往下，区别于「ン」' },
    ]},
    { row: 'た行', items: [
      { hira: 'た', kata: 'タ', romaji: 'ta', origin: '太 / 多', tip: '左“十”右“こ”' },
      { hira: 'ち', kata: 'チ', romaji: 'chi', origin: '知 / 千', tip: '读“七”，像数字 5' },
      { hira: 'つ', kata: 'ツ', romaji: 'tsu', origin: '川 / 川', tip: '读“次”；小「っ」表停顿一拍（促音）' },
      { hira: 'て', kata: 'テ', romaji: 'te', origin: '天 / 天', tip: '一笔弯折' },
      { hira: 'と', kata: 'ト', romaji: 'to', origin: '止 / 止', tip: '像小萝卜「ト」' },
    ]},
    { row: 'な行', items: [
      { hira: 'な', kata: 'ナ', romaji: 'na', origin: '奈 / 奈', tip: '右上一点别漏写' },
      { hira: 'に', kata: 'ニ', romaji: 'ni', origin: '仁 / 二', tip: '片假名就是“二”' },
      { hira: 'ぬ', kata: 'ヌ', romaji: 'nu', origin: '奴 / 奴', tip: '末尾打小圈，以此区分无圈的「め」' },
      { hira: 'ね', kata: 'ネ', romaji: 'ne', origin: '祢 / 祢', tip: '末尾打圈，区别于「れ」「わ」' },
      { hira: 'の', kata: 'ノ', romaji: 'no', origin: '乃 / 乃', tip: '最常见助词“的”' },
    ]},
    { row: 'は行', items: [
      { hira: 'は', kata: 'ハ', romaji: 'ha', origin: '波 / 八', tip: '作主题助词时读 wa（わ）' },
      { hira: 'ひ', kata: 'ヒ', romaji: 'hi', origin: '比 / 比', tip: '像微笑嘴巴' },
      { hira: 'ふ', kata: 'フ', romaji: 'fu', origin: '不 / 不', tip: '双唇轻吹气，不咬下唇' },
      { hira: 'へ', kata: 'ヘ', romaji: 'he', origin: '部 / 部', tip: '平片同形；作方向助词时读 e（え）' },
      { hira: 'ほ', kata: 'ホ', romaji: 'ho', origin: '保 / 保', tip: '比「は」多顶上一横，竖不出头' },
    ]},
    { row: 'ま行', items: [
      { hira: 'ま', kata: 'マ', romaji: 'ma', origin: '末 / 末', tip: '竖笔穿过两横后打圈' },
      { hira: 'み', kata: 'ミ', romaji: 'mi', origin: '美 / 三', tip: '像连笔数字 21' },
      { hira: 'む', kata: 'ム', romaji: 'mu', origin: '武 / 牟', tip: '右边带一点' },
      { hira: 'め', kata: 'メ', romaji: 'me', origin: '女 / 女', tip: '末尾不打圈，区别于打圈的「ぬ」' },
      { hira: 'も', kata: 'モ', romaji: 'mo', origin: '毛 / 毛', tip: '由汉字“毛”演变' },
    ]},
    { row: 'や行', items: [
      { hira: 'や', kata: 'ヤ', romaji: 'ya', origin: '也 / 也', tip: '小「ゃ」构成拗音' },
      null,
      { hira: 'ゆ', kata: 'ユ', romaji: 'yu', origin: '由 / 由', tip: '像一条游鱼' },
      null,
      { hira: 'よ', kata: 'ヨ', romaji: 'yo', origin: '与 / 與', tip: '常用句尾语气词“哦/呀”' },
    ]},
    { row: 'ら行', items: [
      { hira: 'ら', kata: 'ラ', romaji: 'ra', origin: '良 / 良', tip: 'ら行辅音是舌尖轻弹一下，介于 l 与 r 之间' },
      { hira: 'り', kata: 'リ', romaji: 'ri', origin: '利 / 利', tip: '左短右长' },
      { hira: 'る', kata: 'ル', romaji: 'ru', origin: '留 / 流', tip: '末尾打圈，区别于不打圈的「ろ」' },
      { hira: 'れ', kata: 'レ', romaji: 're', origin: '礼 / 礼', tip: '末尾外扬，区别于「ね」「わ」' },
      { hira: 'ろ', kata: 'ロ', romaji: 'ro', origin: '呂 / 呂', tip: '像数字 3，末尾无圈' },
    ]},
    { row: 'わ行', items: [
      { hira: 'わ', kata: 'ワ', romaji: 'wa', origin: '和 / 和', tip: '右半圆收内，区别于「ね」「れ」' },
      null,
      null,
      null,
      { hira: 'を', kata: 'ヲ', romaji: 'o', origin: '遠 / 乎', tip: '现代日语仅作宾语助词，读音同「お」' },
    ]},
    { row: '拨音', items: [
      { hira: 'ん', kata: 'ン', romaji: 'n', origin: '无 / 爾', tip: '独立占 1 拍；片假名「ン」从下往上挑，区别于「ソ」' },
      null, null, null, null,
    ]},
  ];

  const KANA_DAKUON_ROWS = [
    { row: 'が行', items: [
      { hira: 'が', kata: 'ガ', romaji: 'ga', origin: 'か + ゛', tip: '清音「か」加浊点' },
      { hira: 'ぎ', kata: 'ギ', romaji: 'gi', origin: 'き + ゛', tip: '吉他 ギター(gitā)' },
      { hira: 'ぐ', kata: 'グ', romaji: 'gu', origin: 'く + ゛', tip: '浊音 gu' },
      { hira: 'げ', kata: 'ゲ', romaji: 'ge', origin: 'け + ゛', tip: '游戏 ゲーム(gēmu)' },
      { hira: 'ご', kata: 'ゴ', romaji: 'go', origin: 'こ + ゛', tip: '米饭 ごはん' },
    ]},
    { row: 'ざ行', items: [
      { hira: 'ざ', kata: 'ザ', romaji: 'za', origin: 'さ + ゛', tip: '浊音 za' },
      { hira: 'じ', kata: 'ジ', romaji: 'ji', origin: 'し + ゛', tip: '读“基”，最常用 ji' },
      { hira: 'ず', kata: 'ズ', romaji: 'zu', origin: 'す + ゛', tip: '读“自”浊化' },
      { hira: 'ぜ', kata: 'ゼ', romaji: 'ze', origin: 'せ + ゛', tip: '绝对 ぜったい' },
      { hira: 'ぞ', kata: 'ゾ', romaji: 'zo', origin: 'そ + ゛', tip: '大象 ぞう' },
    ]},
    { row: 'だ行', items: [
      { hira: 'だ', kata: 'ダ', romaji: 'da', origin: 'た + ゛', tip: '简体判断助动词 だ' },
      { hira: 'ぢ', kata: 'ヂ', romaji: 'ji', origin: 'ち + ゛', tip: '读音同「じ」，仅在连浊词中出现（如 鼻血 はなぢ）' },
      { hira: 'づ', kata: 'ヅ', romaji: 'zu', origin: 'つ + ゛', tip: '读音同「ず」，如 続く(つづく)' },
      { hira: 'で', kata: 'デ', romaji: 'de', origin: 'て + ゛', tip: '常用场所/手段助词 で' },
      { hira: 'ど', kata: 'ド', romaji: 'do', origin: 'と + ゛', tip: '哪里 どこ' },
    ]},
    { row: 'ば行', items: [
      { hira: 'ば', kata: 'バ', romaji: 'ba', origin: 'は + ゛', tip: '乐队 バンド(bando)' },
      { hira: 'び', kata: 'ビ', romaji: 'bi', origin: 'ひ + ゛', tip: '啤酒 ビール' },
      { hira: 'ぶ', kata: 'ブ', romaji: 'bu', origin: 'ふ + ゛', tip: '社团 ぶかつ' },
      { hira: 'べ', kata: 'ベ', romaji: 'be', origin: 'へ + ゛', tip: '贝斯 ベース(bēsu)' },
      { hira: 'ぼ', kata: 'ボ', romaji: 'bo', origin: 'ほ + ゛', tip: '我(男) ぼく' },
    ]},
    { row: 'ぱ行', items: [
      { hira: 'ぱ', kata: 'パ', romaji: 'pa', origin: 'は + ゜', tip: '半浊音，面包 パン' },
      { hira: 'ぴ', kata: 'ピ', romaji: 'pi', origin: 'ひ + ゜', tip: '钢琴 ピアノ' },
      { hira: 'ぷ', kata: 'プ', romaji: 'pu', origin: 'ふ + ゜', tip: '礼物 プレゼント' },
      { hira: 'ぺ', kata: 'ペ', romaji: 'pe', origin: 'へ + ゜', tip: '笔 ペン' },
      { hira: 'ぽ', kata: 'ポ', romaji: 'po', origin: 'ほ + ゜', tip: '流行乐 ポップス' },
    ]},
  ];

  const KANA_YOON_ROWS = [
    { row: 'きゃ行', items: [
      { hira: 'きゃ', kata: 'キャ', romaji: 'kya', origin: 'き + ゃ', tip: '合占 1 拍' },
      { hira: 'きゅ', kata: 'キュ', romaji: 'kyu', origin: 'き + ゅ', tip: '合占 1 拍' },
      { hira: 'きょ', kata: 'キョ', romaji: 'kyo', origin: 'き + ょ', tip: '今天 きょう(2拍)' },
    ]},
    { row: 'しゃ行', items: [
      { hira: 'しゃ', kata: 'シャ', romaji: 'sha', origin: 'し + ゃ', tip: '照片 しゃしん' },
      { hira: 'しゅ', kata: 'シュ', romaji: 'shu', origin: 'し + ゅ', tip: '兴趣 しゅみ' },
      { hira: 'しょ', kata: 'ショ', romaji: 'sho', origin: 'し + ょ', tip: '一起 いっしょ' },
    ]},
    { row: 'ちゃ行', items: [
      { hira: 'ちゃ', kata: 'チャ', romaji: 'cha', origin: 'ち + ゃ', tip: '绿茶 おちゃ' },
      { hira: 'ちゅ', kata: 'チュ', romaji: 'chu', origin: 'ち + ゅ', tip: '中国 ちゅうごく' },
      { hira: 'ちょ', kata: 'チョ', romaji: 'cho', origin: 'ち + ょ', tip: '稍微 ちょっと' },
    ]},
    { row: 'にゃ行', items: [
      { hira: 'にゃ', kata: 'ニャ', romaji: 'nya', origin: 'に + ゃ', tip: '猫叫 にゃあ' },
      { hira: 'にゅ', kata: 'ニュ', romaji: 'nyu', origin: 'に + ゅ', tip: '牛奶 ぎゅうにゅう' },
      { hira: 'にょ', kata: 'ニョ', romaji: 'nyo', origin: 'に + ょ', tip: '合占 1 拍' },
    ]},
    { row: 'ひゃ行', items: [
      { hira: 'ひゃ', kata: 'ヒャ', romaji: 'hya', origin: 'ひ + ゃ', tip: '一百 ひゃく' },
      { hira: 'ひゅ', kata: 'ヒュ', romaji: 'hyu', origin: 'ひ + ゅ', tip: '合占 1 拍' },
      { hira: 'ひょ', kata: 'ヒョ', romaji: 'hyo', origin: 'ひ + ょ', tip: '表达 ひょうげん' },
    ]},
    { row: 'みゃ行', items: [
      { hira: 'みゃ', kata: 'ミャ', romaji: 'mya', origin: 'み + ゃ', tip: '合占 1 拍' },
      { hira: 'みゅ', kata: 'ミュ', romaji: 'myu', origin: 'み + ゅ', tip: '音乐 ミュージック' },
      { hira: 'みょ', kata: 'ミョ', romaji: 'myo', origin: 'み + ょ', tip: '姓氏 みょうじ' },
    ]},
    { row: 'りゃ行', items: [
      { hira: 'りゃ', kata: 'リャ', romaji: 'rya', origin: 'り + ゃ', tip: '省略 りゃく' },
      { hira: 'りゅ', kata: 'リュ', romaji: 'ryu', origin: 'り + ゅ', tip: '留学 りゅうがく' },
      { hira: 'りょ', kata: 'リョ', romaji: 'ryo', origin: 'り + ょ', tip: '旅行 りょこう' },
    ]},
    { row: 'ぎゃ行', items: [
      { hira: 'ぎゃ', kata: 'ギャ', romaji: 'gya', origin: 'ぎ + ゃ', tip: '相反 ぎゃく' },
      { hira: 'ぎゅ', kata: 'ギュ', romaji: 'gyu', origin: 'ぎ + ゅ', tip: '牛肉 ぎゅうにく' },
      { hira: 'ぎょ', kata: 'ギョ', romaji: 'gyo', origin: 'ぎ + ょ', tip: '煎饺 ぎょうざ' },
    ]},
    { row: 'じゃ行', items: [
      { hira: 'じゃ', kata: 'ジャ', romaji: 'ja', origin: 'じ + ゃ', tip: '那么 じゃあ' },
      { hira: 'じゅ', kata: 'ジュ', romaji: 'ju', origin: 'じ + ゅ', tip: '上课 じゅぎょう' },
      { hira: 'じょ', kata: 'ジョ', romaji: 'jo', origin: 'じ + ょ', tip: '没问题 だいじょうぶ' },
    ]},
    { row: 'びゃ行', items: [
      { hira: 'びゃ', kata: 'ビャ', romaji: 'bya', origin: 'び + ゃ', tip: '三百 さんびゃく' },
      { hira: 'びゅ', kata: 'ビュ', romaji: 'byu', origin: 'び + ゅ', tip: '合占 1 拍，常见于外来词（如 ビュー）' },
      { hira: 'びょ', kata: 'ビョ', romaji: 'byo', origin: 'び + ょ', tip: '医院 びょういん' },
    ]},
    { row: 'ぴゃ行', items: [
      { hira: 'ぴゃ', kata: 'ピャ', romaji: 'pya', origin: 'ぴ + ゃ', tip: '六百 ろっぴゃく' },
      { hira: 'ぴゅ', kata: 'ピュ', romaji: 'pyu', origin: 'ぴ + ゅ', tip: '电脑 コンピュータ' },
      { hira: 'ぴょ', kata: 'ピョ', romaji: 'pyo', origin: 'ぴ + ょ', tip: '发表 はっぴょう' },
    ]},
  ];

  function getFlatKanaList(group) {
    const src = group === 'dakuon' ? KANA_DAKUON_ROWS : (group === 'yoon' ? KANA_YOON_ROWS : KANA_SEION_ROWS);
    const out = [];
    for (const r of src) {
      for (const it of r.items) {
        if (it) out.push(it);
      }
    }
    return out;
  }

  // ==================== 2. 拍切分（Mora）与 Pitch Accent 音调折线引擎 ====================
  const SMALL_COMBINE = new Set(['ゃ', 'ゅ', 'ょ', 'ぁ', 'ぃ', 'ぅ', 'ぇ', 'ぉ', 'ャ', 'ュ', 'ョ', 'ァ', 'ィ', 'ゥ', 'ェ', 'ォ']);
  const PITCH_STRIP_PUNCT_RE = /[\s・、。！？!?()（）「」〜~]/g;
  const KANA_ONLY_RE = /^[\u3041-\u3096\u3099-\u309C\u30A1-\u30FA\u30FC\u30FD\u30FE]+$/;

  /**
   * 清洗标点与空白后，判定文本是否为纯假名（平假名 / 片假名 / 长音符号）
   * 含汉字、拉丁字母或数字均返回 false
   */
  function isKanaOnlyText(text) {
    const clean = String(text || '').replace(PITCH_STRIP_PUNCT_RE, '');
    if (!clean) return false;
    if (containsKanji(clean)) return false;
    return KANA_ONLY_RE.test(clean);
  }

  /**
   * 精准按日语“拍（Mora）”切分纯假名字符串（P0-2）：
   * - 严禁对未确认读音的汉字或非假名文本按字符计拍，遇非纯假名直接返回 []
   * - 拗音/外来小假名（きゃ、しゃ、きょう、ティ、ファ）与前一假名合并为 1 拍
   * - 促音（っ/ッ）、拨音（ん/ン）、长音（ー）各独立占 1 拍
   */
  function splitMorae(kanaStr) {
    const clean = String(kanaStr || '').replace(PITCH_STRIP_PUNCT_RE, '');
    if (!clean || containsKanji(clean) || !KANA_ONLY_RE.test(clean)) {
      return [];
    }
    const out = [];
    for (let i = 0; i < clean.length; i++) {
      const ch = clean[i];
      if (SMALL_COMBINE.has(ch) && out.length > 0) {
        out[out.length - 1] += ch;
      } else {
        out.push(ch);
      }
    }
    return out;
  }

  /**
   * 严格区分「声调未知 (null)」与「0型平板型 (0)」(P0-3)
   * 绝不让 Number(null) / Number('') 误变成 0
   */
  function parseAccentValue(val) {
    if (val === null || val === undefined) return null;
    if (typeof val === 'boolean') return null;
    if (typeof val === 'number') {
      if (!Number.isFinite(val) || val < 0) return null;
      return Math.trunc(val);
    }
    const s = String(val).trim();
    if (!s || s === 'unknown' || s === '待确认' || s === '--') return null;
    if (/^\d+$/.test(s)) return parseInt(s, 10);
    return null;
  }

  /**
   * 检查文本是否含日文汉字（用于防止删汉字伪造残缺假名, P0-4）
   */
  function containsKanji(text) {
    return /[\u4e00-\u9faf\u3400-\u4dbf々ヶ]/.test(String(text || ''));
  }

  /**
   * 按标准东京方言计算每一拍的高低（'L' / 'H'）及后续助词「が」的高低
   * @param {string[]} morae 拍数组
   * @param {number|null|undefined} accent 核型编号：null=未知, 0=平板, 1=头高, 2..N-1=中高, N=尾高
   */
  function computePitchPattern(moraeInput, accent) {
    const morae = Array.isArray(moraeInput)
      ? moraeInput.filter((m) => typeof m === 'string' && isKanaOnlyText(m))
      : splitMorae(moraeInput);
    const hasInvalidMora = Array.isArray(moraeInput) && morae.length !== moraeInput.length;
    const n = hasInvalidMora ? 0 : morae.length;
    const parsedAcc = parseAccentValue(accent);
    if (n === 0) {
      return {
        morae: [],
        accent: hasInvalidMora ? null : parsedAcc,
        unknown: hasInvalidMora || parsedAcc === null,
        typeName: hasInvalidMora ? '请先确认假名读音' : (parsedAcc === null ? '声调待确认' : ''),
        levels: [],
        particleLevel: (hasInvalidMora || parsedAcc === null) ? null : 'H',
        dropAfter: -1,
      };
    }
    if (parsedAcc === null) {
      return {
        morae,
        accent: null,
        unknown: true,
        typeName: '声调待确认',
        levels: [],
        particleLevel: null,
        dropAfter: -1,
      };
    }
    const acc = Math.max(0, Math.min(n, parsedAcc));
    const levels = new Array(n);
    let particleLevel = 'H';
    let typeName = '';
    let dropAfter = -1;

    if (acc === 0) {
      // 平板型：第1拍低，第2拍起全高，助词继续高
      typeName = '0型 平板型（无下降核）';
      for (let i = 0; i < n; i++) levels[i] = i === 0 ? 'L' : 'H';
      particleLevel = 'H';
      dropAfter = -1;
    } else if (acc === 1) {
      // 头高型：第1拍高，第2拍起全低，助词低
      typeName = '1型 头高型（第1拍后急降）';
      for (let i = 0; i < n; i++) levels[i] = i === 0 ? 'H' : 'L';
      particleLevel = 'L';
      dropAfter = 0;
    } else if (acc === n) {
      // 尾高型：第1拍低，第2..N拍高，但接助词「が」时骤降！
      typeName = `${acc}型 尾高型（接助词时骤降）`;
      for (let i = 0; i < n; i++) levels[i] = i === 0 ? 'L' : 'H';
      particleLevel = 'L';
      dropAfter = n - 1;
    } else {
      // 中高型：第1拍低，第2..acc拍高，随后下降
      typeName = `${acc}型 中高型（第${acc}拍后下降）`;
      for (let i = 0; i < n; i++) levels[i] = (i >= 1 && i < acc) ? 'H' : 'L';
      particleLevel = 'L';
      dropAfter = acc - 1;
    }

    return { morae, accent: acc, unknown: false, typeName, levels, particleLevel, dropAfter };
  }

  /**
   * 在已有本地词典中查找与输入表记或假名匹配的候选词条（绝不调用第三方注音服务）
   */
  function findLocalPitchCandidates(rawText, lexicon) {
    const text = String(rawText || '').trim();
    if (!text) return [];
    const list = Array.isArray(lexicon) ? lexicon : PITCH_LEXICON;
    const seen = new Set();
    const out = [];
    const inputIsKana = isKanaOnlyText(text);

    for (const it of list) {
      if (!it || typeof it !== 'object') continue;
      const kana = String(it.kana || '').trim();
      const kanji = String(it.kanji || '').trim();
      if (!isKanaOnlyText(kana)) continue;
      let matched = false;
      if (inputIsKana) {
        matched = kana === text;
      } else if (kanji) {
        const variants = kanji.split(/[\/／]/).map((v) => v.trim()).filter(Boolean);
        matched = kanji === text || variants.includes(text);
      }
      if (!matched) continue;
      const acc = parseAccentValue(it.accent);
      const isVerified = acc !== null && it.accentSource !== 'lookup_unknown' && it.accentSource !== 'unknown';
      const dedupKey = `${kanji}|${kana}|${acc === null ? 'null' : acc}|${it.meaning || ''}`;
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);
      out.push({
        kanji: kanji || kana,
        kana,
        accent: acc,
        accentSource: isVerified ? 'verified_dict' : 'unconfirmed',
        meaning: String(it.meaning || '').trim(),
        note: String(it.note || '').trim(),
      });
    }
    return out;
  }

  /**
   * 用户手动修改声调输入框内容时的纯状态转移（P0-2）：
   * - 无论逐字编辑、退格清空还是直接粘贴，均完全清空旧词条绑定、旧释义、旧声调与旧来源
   * - 新词声调默认为 null（unconfirmed），绝不继承旧声调，绝不自动回落为 0 型
   * - 含未确认读音的汉字绝不按字符拆拍（morae 为 []）
   */
  function createPitchStateFromInput(rawInput, lexicon) {
    const text = String(rawInput || '').trim();
    if (!text) {
      return {
        status: 'empty',
        inputText: '',
        surface: '',
        kana: '',
        morae: [],
        accent: null,
        accentSource: 'unconfirmed',
        meaning: '',
        candidates: [],
      };
    }

    const candidates = findLocalPitchCandidates(text, lexicon);
    if (!isKanaOnlyText(text)) {
      return {
        status: candidates.length > 0 ? 'kanji_candidates' : 'kanji_unresolved',
        inputText: text,
        surface: text,
        kana: '',
        morae: [],
        accent: null,
        accentSource: 'unconfirmed',
        meaning: '',
        candidates,
      };
    }

    return {
      status: 'kana_ready',
      inputText: text,
      surface: text,
      kana: text,
      morae: splitMorae(text),
      accent: null,
      accentSource: 'unconfirmed',
      meaning: '',
      candidates,
    };
  }

  /**
   * 从本地词典条目或读音候选载入声调状态（严格保留已核验 0 型与未知 null 的区分）
   */
  function createPitchStateFromLexiconItem(item, lexicon) {
    if (!item || typeof item !== 'object') {
      return createPitchStateFromInput('', lexicon);
    }
    const kana = String(item.kana || '').trim();
    const surface = String(item.kanji || kana).trim();
    if (!isKanaOnlyText(kana)) {
      return createPitchStateFromInput(surface, lexicon);
    }
    const acc = parseAccentValue(item.accent);
    const isVerified = acc !== null && item.accentSource !== 'lookup_unknown' && item.accentSource !== 'unknown';
    return {
      status: 'kana_ready',
      inputText: kana,
      surface,
      kana,
      morae: splitMorae(kana),
      accent: acc,
      accentSource: isVerified ? 'verified_dict' : 'unconfirmed',
      meaning: String(item.meaning || '').trim(),
      candidates: findLocalPitchCandidates(kana, lexicon),
    };
  }

  /**
   * 用户手动选择声调编号进行模拟预览，或切换回「待确认」（绝不将手动模拟标为词典标准）
   */
  function setPitchManualAccent(pitchState, accentVal) {
    if (!pitchState || !pitchState.kana || !Array.isArray(pitchState.morae) || pitchState.morae.length === 0) {
      return Object.assign({}, pitchState || {}, {
        accent: null,
        accentSource: 'unconfirmed',
      });
    }
    const parsed = parseAccentValue(accentVal);
    if (parsed === null) {
      return Object.assign({}, pitchState, {
        surface: pitchState.kana,
        meaning: '',
        accent: null,
        accentSource: 'unconfirmed',
      });
    }
    const clamped = Math.max(0, Math.min(pitchState.morae.length, parsed));
    return Object.assign({}, pitchState, {
      surface: pitchState.kana,
      meaning: '',
      accent: clamped,
      accentSource: 'manual_sim',
    });
  }

  // 高频易混声调词库（覆盖最经典的同音异调组 + 常用问候与音乐词）
  const PITCH_LEXICON = [
    { kanji: '雨', kana: 'あめ', accent: 1, meaning: '下雨的雨', group: '易混同音', note: '头高 HL，对比「飴(0型 LH)」' },
    { kanji: '飴', kana: 'あめ', accent: 0, meaning: '糖果', group: '易混同音', note: '平板 LH(+H)，接助词不降' },
    { kanji: '箸', kana: 'はし', accent: 1, meaning: '筷子', group: '易混同音', note: '1型头高 HL，开声即高' },
    { kanji: '橋', kana: 'はし', accent: 2, meaning: '桥梁', group: '易混同音', note: '2型尾高 LH(+L)，接「が」掉下来' },
    { kanji: '端', kana: 'はし', accent: 0, meaning: '边缘/尽头', group: '易混同音', note: '0型平板 LH(+H)，接「が」保持高' },
    { kanji: '神', kana: 'かみ', accent: 1, meaning: '神明', group: '易混同音', note: '1型头高 HL' },
    { kanji: '紙 / 髪', kana: 'かみ', accent: 2, meaning: '纸张 / 头发', group: '易混同音', note: '2型尾高 LH(+L)' },
    { kanji: '牡蠣', kana: 'かき', accent: 1, meaning: '生蚝/牡蛎', group: '易混同音', note: '1型头高 HL' },
    { kanji: '柿', kana: 'かき', accent: 0, meaning: '柿子', group: '易混同音', note: '0型平板 LH(+H)' },
    { kanji: '花', kana: 'はな', accent: 2, meaning: '花朵', group: '易混同音', note: '2型尾高 LH(+L)，接助词降' },
    { kanji: '鼻', kana: 'はな', accent: 0, meaning: '鼻子', group: '易混同音', note: '0型平板 LH(+H)，接助词高' },
    { kanji: '今', kana: 'いま', accent: 1, meaning: '现在', group: '易混同音', note: '1型头高 HL' },
    { kanji: '居間', kana: 'いま', accent: 2, meaning: '客厅', group: '易混同音', note: '2型尾高 LH(+L)' },
    { kanji: '日本語', kana: 'にほんご', accent: 0, meaning: '日语', group: '高频常用', note: '0型平板 LHHH，一路平稳高调' },
    { kanji: 'ありがとう', kana: 'ありがとう', accent: 2, meaning: '谢谢', group: '高频常用', note: '2型中高 LHLLL，重音落在「り」' },
    { kanji: 'おはよう', kana: 'おはよう', accent: 0, meaning: '早上好', group: '高频常用', note: '0型平板 LHHH' },
    { kanji: 'すみません', kana: 'すみません', accent: 4, meaning: '不好意思/请问', group: '高频常用', note: '4型中高 LHHHL，「せ」后下降' },
    { kanji: '大丈夫', kana: 'だいじょうぶ', accent: 3, meaning: '没问题/不要紧', group: '高频常用', note: '「じょ」合1拍，共5拍，第3拍后降' },
    { kanji: 'コーヒー', kana: 'コーヒー', accent: 3, meaning: '咖啡', group: '外来词汇', note: '长音「ー」各占1拍，LHH-L' },
    { kanji: 'ギター', kana: 'ギター', accent: 1, meaning: '吉他', group: '音乐与兴趣', note: '1型头高 HLL，重音在「ギ」' },
    { kanji: 'バンド', kana: 'バンド', accent: 0, meaning: '乐队', group: '音乐与兴趣', note: '0型平板 LHH，拨音「ン」占1拍' },
    { kanji: 'ライブ', kana: 'ライブ', accent: 1, meaning: '现场演出 Live', group: '音乐与兴趣', note: '1型头高 HLL' },
    { kanji: '暑い / 熱い', kana: 'あつい', accent: 2, meaning: '炎热 / 滚烫', group: '易混同音', note: '2型中高 LHL，对比「厚い(0型)」' },
    { kanji: '厚い', kana: 'あつい', accent: 0, meaning: '厚实的', group: '易混同音', note: '0型平板 LHH' },
    { kanji: '鮭', kana: 'さけ', accent: 1, meaning: '三文鱼', group: '易混同音', note: '1型头高 HL，对比「酒(0型)」' },
    { kanji: '酒', kana: 'さけ', accent: 0, meaning: '酒', group: '易混同音', note: '0型平板 LH(+H)' },
    { kanji: '蜘蛛', kana: 'くも', accent: 1, meaning: '蜘蛛', group: '易混同音', note: '1型头高 HL' },
    { kanji: '雲', kana: 'くも', accent: 1, meaning: '云朵', group: '易混同音', note: '东京方言常见1型 HL，关西为0型' },
    { kanji: '切る', kana: 'きる', accent: 1, meaning: '切、剪', group: '易混同音', note: '1型头高 HL，五段动词' },
    { kanji: '着る', kana: 'きる', accent: 0, meaning: '穿（衣服）', group: '易混同音', note: '0型平板 LH，一段动词' },
    { kanji: '帰る', kana: 'かえる', accent: 1, meaning: '回家', group: '易混同音', note: '1型头高 HLL，对比「変える(0型)」' },
    { kanji: '変える', kana: 'かえる', accent: 0, meaning: '改变', group: '易混同音', note: '0型平板 LHH' },
    { kanji: '東京', kana: 'とうきょう', accent: 0, meaning: '东京', group: '高频常用', note: '0型平板 LHHH' },
    { kanji: '先生', kana: 'せんせい', accent: 3, meaning: '老师/医生', group: '高频常用', note: '3型中高 LHHL' },
    { kanji: '友達', kana: 'ともだち', accent: 0, meaning: '朋友', group: '高频常用', note: '0型平板 LHHH' },
    { kanji: 'コンビニ', kana: 'コンビニ', accent: 0, meaning: '便利店', group: '外来词汇', note: '0型平板 LHHH' },
    { kanji: 'パソコン', kana: 'パソコン', accent: 0, meaning: '电脑', group: '外来词汇', note: '0型平板 LHHH' },
    { kanji: 'スマホ', kana: 'スマホ', accent: 0, meaning: '智能手机', group: '外来词汇', note: '0型平板 LHH' },
    { kanji: 'ベース', kana: 'ベース', accent: 1, meaning: '贝斯 Bass', group: '音乐与兴趣', note: '1型头高 HLL' },
    { kanji: 'ドラム', kana: 'ドラム', accent: 0, meaning: '架子鼓 Drums', group: '音乐与兴趣', note: '0型平板 LHH' },
    { kanji: 'メロディ', kana: 'メロディ', accent: 1, meaning: '旋律 Melody', group: '音乐与兴趣', note: '1型头高 HLLL' },
  ];

  // ==================== 3. 动词活用全自动推导引擎 ====================
  const GODAN_TABLE = {
    'う': { a: 'わ', i: 'い', e: 'え', o: 'お', te: 'って', ta: 'った', teRule: '促音便（う、つ、る → って）' },
    'つ': { a: 'た', i: 'ち', e: 'て', o: 'と', te: 'って', ta: 'った', teRule: '促音便（う、つ、る → って）' },
    'る': { a: 'ら', i: 'り', e: 'れ', o: 'ろ', te: 'って', ta: 'った', teRule: '促音便（う、つ、る → って）' },
    'ぬ': { a: 'な', i: 'に', e: 'ね', o: 'の', te: 'んで', ta: 'んだ', teRule: '拨音便（ぬ、ぶ、む → んで）' },
    'ぶ': { a: 'ば', i: 'び', e: 'べ', o: 'ぼ', te: 'んで', ta: 'んだ', teRule: '拨音便（ぬ、ぶ、む → んで）' },
    'む': { a: 'ま', i: 'み', e: 'め', o: 'も', te: 'んで', ta: 'んだ', teRule: '拨音便（ぬ、ぶ、む → んで）' },
    'く': { a: 'か', i: 'き', e: 'け', o: 'こ', te: 'いて', ta: 'いた', teRule: 'イ音便（く → いて）' },
    'ぐ': { a: 'が', i: 'ぎ', e: 'げ', o: 'ご', te: 'いで', ta: 'いだ', teRule: 'イ音便浊化（ぐ → いで）' },
    'す': { a: 'さ', i: 'し', e: 'せ', o: 'そ', te: 'して', ta: 'した', teRule: '无音便（す → して）' },
  };

  // 长得像一段动词（词尾为 い/え段 + る）但实际是五段的常见“陷阱词”
  const GODAN_RU_TRAPS = new Set([
    'かえる', 'はしる', 'きる', 'しる', 'はいる', 'しゃべる', 'いる', 'へる', 'すべる', 'けずる', 'かぎる',
  ]);

  const BUILTIN_VERBS = [
    { kanji: '食べる', kana: 'たべる', group: 'ichidan', meaning: '吃', tip: '典型一段动词（え段+る），直接去る接各类变形' },
    { kanji: '見る', kana: 'みる', group: 'ichidan', meaning: '看', tip: '短词干一段动词（い段+る），去る变 みます / みて' },
    { kanji: '寝る', kana: 'ねる', group: 'ichidan', meaning: '睡觉', tip: '一段动词，去る变 ねます / ねて' },
    { kanji: '覚える', kana: 'おぼえる', group: 'ichidan', meaning: '记住/背诵', tip: '一段动词，学习高频词' },
    { kanji: '行く', kana: 'いく', group: 'godan', meaning: '去', tip: '五段唯一特例！て/た形不走イ音便，而是促音便「行って / 行った」' },
    { kanji: '書く', kana: 'かく', group: 'godan', meaning: '写', tip: '五段く结尾 → イ音便「書いて / 書いた」' },
    { kanji: '聞く', kana: 'きく', group: 'godan', meaning: '听 / 问', tip: '五段く结尾 → 「聞いて / 聞いた」' },
    { kanji: '弾く', kana: 'ひく', group: 'godan', meaning: '弹奏（吉他/钢琴）', tip: '五段く结尾 → 「弾いて / 弾いた」' },
    { kanji: '泳ぐ', kana: 'およぐ', group: 'godan', meaning: '游泳', tip: '五段ぐ结尾 → 浊化イ音便「泳いで / 泳いだ」（注意是 で！）' },
    { kanji: '飲む', kana: 'のむ', group: 'godan', meaning: '喝', tip: '五段む结尾 → 拨音便「飲んで / 飲んだ」' },
    { kanji: '読む', kana: 'よむ', group: 'godan', meaning: '读', tip: '五段む结尾 → 拨音便「読んで / 読んだ」' },
    { kanji: '遊ぶ', kana: 'あそぶ', group: 'godan', meaning: '玩耍', tip: '五段ぶ结尾 → 拨音便「遊んで / 遊んだ」' },
    { kanji: '話す', kana: 'はなす', group: 'godan', meaning: '说/聊', tip: '五段す结尾 → 无音便「話して / 話した」' },
    { kanji: '買う', kana: 'かう', group: 'godan', meaning: '买', tip: '五段う结尾 → ない形变「買わない」（是 わ 不是 あ！）' },
    { kanji: '待つ', kana: 'まつ', group: 'godan', meaning: '等待', tip: '五段つ结尾 → 促音便「待って / 待った」' },
    { kanji: '帰る', kana: 'かえる', group: 'godan', meaning: '回家', tip: '高频五段陷阱词！虽是 え段+る，实为五段 → 「帰ります / 帰って」' },
    { kanji: '走る', kana: 'はしる', group: 'godan', meaning: '奔跑', tip: '五段陷阱词！实为五段 → 「走ります / 走って」' },
    { kanji: '知る', kana: 'しる', group: 'godan', meaning: '知道', tip: '五段陷阱词！否定常说「知らない」' },
    { kanji: 'ある', kana: 'ある', group: 'godan', meaning: '有/存在（无生命）', tip: '五段特例：ない形直接是「ない」，不是「あらない」' },
    { kanji: '来る', kana: 'くる', group: 'kuru', meaning: '来', tip: 'カ变动词：读音在 く / き / こ 间切换，必须整组背熟' },
    { kanji: 'する', kana: 'する', group: 'suru', meaning: '做', tip: 'サ变动词：可能形是「できる」，大量动名词（勉強する）均照此变形' },
    { kanji: '勉強する', kana: 'べんきょうする', group: 'suru', meaning: '学习', tip: 'サ变复合动词：词干「勉強」不变，仅后面「する」变形' },
    { kanji: '起きる', kana: 'おきる', group: 'ichidan', meaning: '起床 / 发生', tip: '一段动词（い段+る），去る变 おきます / おきて' },
    { kanji: '開ける', kana: 'あける', group: 'ichidan', meaning: '打开（他动词）', tip: '一段动词，对应自动词是五段「開く(あく)」' },
    { kanji: '忘れる', kana: 'わすれる', group: 'ichidan', meaning: '忘记', tip: '一段动词，去る变 わすれない / わすれて' },
    { kanji: '教える', kana: 'おしえる', group: 'ichidan', meaning: '教 / 告诉', tip: '一段动词，常用于「教えてください（请告诉我）」' },
    { kanji: '歩く', kana: 'あるく', group: 'godan', meaning: '步行', tip: '五段く结尾 → イ音便「歩いて」' },
    { kanji: '急ぐ', kana: 'いそぐ', group: 'godan', meaning: '赶快/匆忙', tip: '五段ぐ结尾 → 浊化「急いで」' },
    { kanji: '使う', kana: 'つかう', group: 'godan', meaning: '使用', tip: '五段う结尾 → ない形「使わない」，て形「使って」' },
    { kanji: '言う', kana: 'いう', group: 'godan', meaning: '说', tip: '五段う结尾 → 促音便「言って」，否定「言わない」' },
    { kanji: '作る', kana: 'つくる', group: 'godan', meaning: '制作', tip: '五段る结尾 → 促音便「作って」' },
    { kanji: '入る', kana: 'はいる', group: 'godan', meaning: '进入', tip: '五段陷阱词！虽然是 い段+る，实为五段 → 「入ります / 入って」' },
    { kanji: '切る', kana: 'きる', group: 'godan', meaning: '切/挂断', tip: '五段陷阱词！区别于一段「着る(穿)」→ 切ります / 切って' },
    { kanji: '喋る', kana: 'しゃべる', group: 'godan', meaning: '聊天/闲聊', tip: '五段陷阱词！口语超高频 → 「喋って / 喋らない」' },
    { kanji: '練習する', kana: 'れんしゅうする', group: 'suru', meaning: '练习', tip: 'サ变复合动词：练习日语/练琴必备' },
    { kanji: '録音する', kana: 'ろくおんする', group: 'suru', meaning: '录音', tip: 'サ变复合动词：録音して / 録音できる' },
  ];

  /**
   * 自动推断用户自由输入的假名动词类别（若未显式指定）
   */
  function guessVerbGroup(kana) {
    const s = String(kana || '').trim();
    if (s === 'くる' || s === '来る') return 'kuru';
    if (s === 'する' || s.endsWith('する')) return 'suru';
    if (!s.endsWith('る')) return 'godan';
    if (GODAN_RU_TRAPS.has(s)) return 'godan';
    const prev = s.length >= 2 ? s[s.length - 2] : '';
    const ieCol = 'いきしちにひみりぎじぢびぴえけせてねへめれげぜでべぺ';
    return ieCol.includes(prev) ? 'ichidan' : 'godan';
  }

  /**
   * 推导日语动词全部核心活用形态，并附带大白话中文变化步骤
   */
  function conjugateVerb(dictKana, groupOverride) {
    const kana = String(dictKana || '').trim();
    if (!kana) throw new Error('请输入假名辞书形');
    const group = groupOverride || guessVerbGroup(kana);

    // 1. カ变动词：くる
    if (group === 'kuru') {
      const prefix = kana.endsWith('くる') ? kana.slice(0, -2) : '';
      return {
        dict: kana,
        group: 'kuru',
        groupLabel: 'カ变动词（不规则）',
        forms: [
          { key: 'masu', name: 'ます形（礼貌）', result: `${prefix}きます`, rule: 'くる 词干读音变 き + ます' },
          { key: 'te', name: 'て形（连接/请求）', result: `${prefix}きて`, rule: 'くる 变 き + て' },
          { key: 'ta', name: 'た形（过去简体）', result: `${prefix}きた`, rule: 'くる 变 き + た' },
          { key: 'nai', name: 'ない形（否定简体）', result: `${prefix}こない`, rule: '注意读音变 こ + ない（不是 きない！）' },
          { key: 'potential', name: '可能形（能够）', result: `${prefix}こられる`, rule: '变 こ + られる（口语常见 こられる/これる）' },
          { key: 'volitional', name: '意志形（一起/打算）', result: `${prefix}こよう`, rule: '变 こ + よう' },
        ],
      };
    }

    // 2. サ变动词：する / XXする
    if (group === 'suru') {
      const stem = kana.endsWith('する') ? kana.slice(0, -2) : '';
      return {
        dict: kana,
        group: 'suru',
        groupLabel: 'サ变动词（不规则）',
        forms: [
          { key: 'masu', name: 'ます形（礼貌）', result: `${stem}します`, rule: 'する 变 し + ます' },
          { key: 'te', name: 'て形（连接/请求）', result: `${stem}して`, rule: 'する 变 し + て' },
          { key: 'ta', name: 'た形（过去简体）', result: `${stem}した`, rule: 'する 变 し + た' },
          { key: 'nai', name: 'ない形（否定简体）', result: `${stem}しない`, rule: 'する 变 し + ない' },
          { key: 'potential', name: '可能形（能够）', result: `${stem}できる`, rule: 'サ变特例：する 整体变为 できる' },
          { key: 'volitional', name: '意志形（一起/打算）', result: `${stem}しよう`, rule: 'する 变 し + よう' },
        ],
      };
    }

    // 3. 一段动词（二类）
    if (group === 'ichidan') {
      if (!kana.endsWith('る') || kana.length < 2) {
        throw new Error('一段动词必须以「る」结尾');
      }
      const stem = kana.slice(0, -1);
      return {
        dict: kana,
        group: 'ichidan',
        groupLabel: '一段动词（二类，去る直变）',
        forms: [
          { key: 'masu', name: 'ます形（礼貌）', result: `${stem}ます`, rule: '直接去掉词尾「る」+ ます' },
          { key: 'te', name: 'て形（连接/请求）', result: `${stem}て`, rule: '直接去掉词尾「る」+ て（无音便）' },
          { key: 'ta', name: 'た形（过去简体）', result: `${stem}た`, rule: '直接去掉词尾「る」+ た' },
          { key: 'nai', name: 'ない形（否定简体）', result: `${stem}ない`, rule: '直接去掉词尾「る」+ ない' },
          { key: 'potential', name: '可能形（能够）', result: `${stem}られる`, rule: '去「る」+ られる（口语常见略去 ら 变 れる）' },
          { key: 'volitional', name: '意志形（一起/打算）', result: `${stem}よう`, rule: '去「る」+ よう' },
        ],
      };
    }

    // 4. 五段动词（一类）
    const last = kana[kana.length - 1];
    const row = GODAN_TABLE[last];
    if (!row) {
      throw new Error(`无法按五段变形：词尾「${last}」不是标准う段假名`);
    }
    const stem = kana.slice(0, -1);
    const isIku = kana === 'いく' || kana === 'ゆく';
    const isAru = kana === 'ある';

    const teRes = isIku ? `${stem}って` : `${stem}${row.te}`;
    const taRes = isIku ? `${stem}った` : `${stem}${row.ta}`;
    const teRule = isIku ? '唯一特例！いく 不走イ音便，促音变为「いって」' : row.teRule;
    const taRule = isIku ? '唯一特例！いく 促音变为「いった」' : row.teRule.replace(/て/g, 'た').replace(/で/g, 'だ');

    const naiRes = isAru ? 'ない' : `${stem}${row.a}ない`;
    const naiRule = isAru
      ? '特例：「ある」的否定直接为「ない」，没有「あらない」'
      : (last === 'う' ? '词尾「う」变「わ」（不是 あ！）+ ない' : `词尾「${last}」变あ段「${row.a}」+ ない`);

    return {
      dict: kana,
      group: 'godan',
      groupLabel: '五段动词（一类，词尾跨段变）',
      forms: [
        { key: 'masu', name: 'ます形（礼貌）', result: `${stem}${row.i}ます`, rule: `词尾「${last}」变い段「${row.i}」+ ます` },
        { key: 'te', name: 'て形（连接/请求）', result: teRes, rule: teRule },
        { key: 'ta', name: 'た形（过去简体）', result: taRes, rule: taRule },
        { key: 'nai', name: 'ない形（否定简体）', result: naiRes, rule: naiRule },
        { key: 'potential', name: '可能形（能够）', result: `${stem}${row.e}る`, rule: `词尾「${last}」变え段「${row.e}」+ る` },
        { key: 'volitional', name: '意志形（一起/打算）', result: `${stem}${row.o}う`, rule: `词尾「${last}」变お段「${row.o}」+ う` },
      ],
    };
  }

  // ==================== 4. 高频实用场景句卡库（全中文拆解） ====================
  const JP_SCENES = [
    {
      category: '日常寒暄',
      jp: 'おはようございます、今日もよろしくお願いします。',
      kana: 'おはようございます、きょうもよろしくおねがいします。',
      romaji: 'Ohayō gozaimasu, kyō mo yoroshiku onegaishimasu.',
      zh: '早上好，今天也请多多关照。',
      pitchKana: 'よろしくおねがいします',
      pitchAccent: 7,
      breakdown: [
        { word: 'おはよう', role: '寒暄', meaning: '早安（加 ございます 变敬语）' },
        { word: '今日(きょう)も', role: '名词+助词', meaning: '今天也（も 表示“也”）' },
        { word: 'よろしくお願いします', role: '固定表达', meaning: '请多关照 / 拜托了' },
      ],
      tip: '职场、学校、合作前万能起手式；跟朋友之间可以简说「おはよう、よろしくね」。',
    },
    {
      category: '日常寒暄',
      jp: 'すみません、今ちょっとよろしいですか？',
      kana: 'すみません、いまちょっとよろしいですか？',
      romaji: 'Sumimasen, ima chotto yoroshii desu ka?',
      zh: '不好意思，现在方便打扰一下吗？',
      pitchKana: 'すみません',
      pitchAccent: 4,
      breakdown: [
        { word: 'すみません', role: '寒暄', meaning: '打扰一下 / 不好意思' },
        { word: '今(いま)', role: '时间副词', meaning: '现在（1型头高 HL）' },
        { word: 'ちょっと', role: '缓冲副词', meaning: '稍微、一下（极大缓和唐突感）' },
        { word: 'よろしいですか', role: '礼貌询问', meaning: '方便吗 / 可以吗（いい 的郑重说法）' },
      ],
      tip: '日语里打断别人说话前加一个「ちょっと」会礼貌地道很多。',
    },
    {
      category: '日常寒暄',
      jp: '本当に助かりました、ありがとうございます！',
      kana: 'ほんとうにたすかりました、ありがとうございます！',
      romaji: 'Hontō ni tasukarimashita, arigatō gozaimasu!',
      zh: '真的帮大忙了，太感谢您了！',
      pitchKana: 'たすかりました',
      pitchAccent: 5,
      breakdown: [
        { word: '本当に', role: '副词', meaning: '真的、实在' },
        { word: '助かりました', role: '动词た形礼貌', meaning: '得救了 / 帮了大忙（原形 助かる）' },
        { word: 'ありがとうございます', role: '致谢', meaning: '非常感谢' },
      ],
      tip: '「助かりました」比单说「ありがとう」更有“多亏你解了燃眉之急”的温度，极其常用！',
    },
    {
      category: '日常寒暄',
      jp: 'もう一回ゆっくり言ってもらえますか？',
      kana: 'もういっかいゆっくりいってもらえますか？',
      romaji: 'Mō ikkai yukkuri itte moraemasu ka?',
      zh: '能再慢一点说一遍吗？',
      pitchKana: 'もういっかい',
      pitchAccent: 4,
      breakdown: [
        { word: 'もう一回', role: '数量表达', meaning: '再一次（いっかい 带促音停顿）' },
        { word: 'ゆっくり', role: '副词', meaning: '慢慢地' },
        { word: '言って(て形)', role: '动词て形', meaning: '说（原形 言う，促音便）' },
        { word: 'もらえますか', role: '请求句型', meaning: '能请您为我……吗（比 ください 更客气）' },
      ],
      tip: '听不懂日本人说话时的救命神句！「て形 + もらえますか」是极实用的委婉请求句型。',
    },
    {
      category: '便利店与点餐',
      jp: '袋はいりません、このままで大丈夫です。',
      kana: 'ふくろはいりません、このままでだいじょうぶです。',
      romaji: 'Fukuro wa irimasen, kono mama de daijōbu desu.',
      zh: '不用袋子，就这样拿就可以。',
      pitchKana: 'だいじょうぶです',
      pitchAccent: 3,
      breakdown: [
        { word: '袋(ふくろ)', role: '名词', meaning: '塑料袋' },
        { word: 'いりません', role: '动词否定', meaning: '不需要（原形 要る いる，注意是五段动词！）' },
        { word: 'このままで', role: '固定表达', meaning: '维持原样就行' },
        { word: '大丈夫です', role: '回应', meaning: '没问题 / 可以了' },
      ],
      tip: '经典陷阱：「要る(いる，需要)」是五段动词，否定是「いりません」，别和一段「居る(いる，在)」混成「いません」！',
    },
    {
      category: '便利店与点餐',
      jp: 'すみません、おすすめは何ですか？',
      kana: 'すみません、おすすめはなんですか？',
      romaji: 'Sumimasen, osusume wa nan desu ka?',
      zh: '请问，店里有什么推荐菜吗？',
      pitchKana: 'おすすめはなんですか',
      pitchAccent: 0,
      breakdown: [
        { word: 'おすすめ', role: '名词', meaning: '推荐（动词 勧める 演化而来）' },
        { word: 'は', role: '主题助词', meaning: '读作 wa' },
        { word: '何(なん)ですか', role: '疑问', meaning: '是什么（接 d/t/n 行时「何」读 なん）' },
      ],
      tip: '记住规律：「何」后面接「です / の / と」等 d/t/n 开头音节时读 なん，其余多数读 なに。',
    },
    {
      category: '便利店与点餐',
      jp: 'アイスコーヒーを一つ、持ち帰りでお願いします。',
      kana: 'アイスコーヒーをひとつ、もちかえりでおねがいします。',
      romaji: 'Aisu kōhī o hitotsu, mochikaeri de onegaishimasu.',
      zh: '请给我一杯冰美式，打包带走。',
      pitchKana: 'もちかえり',
      pitchAccent: 0,
      breakdown: [
        { word: 'アイスコーヒー', role: '外来词', meaning: '冰咖啡（Ice Coffee）' },
        { word: 'を一つ(ひとつ)', role: '宾语+量词', meaning: '一杯/一个（点餐万能数词）' },
        { word: '持ち帰りで', role: '方式', meaning: '外带/打包（堂食说 店内 てんないで）' },
      ],
      tip: '点餐记熟「〜を一つお願いします」和「持ち帰り(外带) / 店内(堂食)」就能打通日本 90% 咖啡馆和快餐店。',
    },
    {
      category: '便利店与点餐',
      jp: 'お会計お願いします、カードで払えますか？',
      kana: 'おかいけいおねがいします、カードではらえますか？',
      romaji: 'Okaikei onegaishimasu, kādo de haraemasu ka?',
      zh: '麻烦结账，可以刷卡吗？',
      pitchKana: 'おかいけい',
      pitchAccent: 0,
      breakdown: [
        { word: 'お会計', role: '名词', meaning: '结账/买单' },
        { word: 'カードで', role: '手段助词', meaning: '用银行卡（で 表示支付手段）' },
        { word: '払えますか', role: '可能形疑问', meaning: '能支付吗（五段 払う → 可能形 払える）' },
      ],
      tip: '看可能形的实战威力：五段「払う」词尾 う 变 え段 え + る = 「払える（能付）」。',
    },
    {
      category: '问路与出行',
      jp: 'ここから駅まで歩いて何分かかりますか？',
      kana: 'ここからえきまであるいてなんぷんかかりますか？',
      romaji: 'Koko kara eki made aruite nanpun kakarimasu ka?',
      zh: '从这里走到车站大概要花几分钟？',
      pitchKana: 'なんぷんかかりますか',
      pitchAccent: 1,
      breakdown: [
        { word: 'ここから〜まで', role: '起止助词', meaning: '从这里到……' },
        { word: '歩いて', role: 'て形表方式', meaning: '步行（五段 歩く → イ音便 歩いて）' },
        { word: '何分(なんぷん)', role: '疑问数量', meaning: '几分钟（注意半浊音 ぷん！）' },
        { word: 'かかりますか', role: '动词', meaning: '花费（时间或金钱）' },
      ],
      tip: '实用提醒：问耗时用「かかる」，问步行直接把「歩く」变成て形「歩いて」。',
    },
    {
      category: '问路与出行',
      jp: 'この電車は渋谷に止まりますか？',
      kana: 'このでんしゃはしぶやにとまりますか？',
      romaji: 'Kono densha wa Shibuya ni tomarimasu ka?',
      zh: '这趟电车在涩谷停靠吗？',
      pitchKana: 'とまりますか',
      pitchAccent: 4,
      breakdown: [
        { word: 'この電車', role: '名词短语', meaning: '这趟电车' },
        { word: '渋谷に', role: '地点助词', meaning: '在涩谷（に 表停留着落点）' },
        { word: '止まりますか', role: '自动词', meaning: '停靠吗（五段 止まる）' },
      ],
      tip: '日本电车分普通/急行/特急，上车前问一句「〜に止まりますか」绝不坐过站！',
    },
    {
      category: '口语与音乐兴趣',
      jp: 'このギターのリフ、めちゃくちゃカッコいいね！',
      kana: 'このギターのリフ、めちゃくちゃかっこいいね！',
      romaji: 'Kono gitā no rifu, mechakucha kakkoii ne!',
      zh: '这段吉他 Riff 也太帅了吧！',
      pitchKana: 'かっこいい',
      pitchAccent: 4,
      breakdown: [
        { word: 'ギターのリフ', role: '音乐词汇', meaning: '吉他连复段（Guitar Riff）' },
        { word: 'めちゃくちゃ', role: '程度副词', meaning: '超级、非常（口语常略作 めっちゃ）' },
        { word: 'カッコいい', role: 'い形容词', meaning: '帅气、带感' },
        { word: 'ね', role: '语气终助词', meaning: '征求共鸣“对吧/是吧”' },
      ],
      tip: '日常口语里表示“超喜欢/超帅”常把「すごく」换成「めっちゃ / めちゃくちゃ」，句尾加「ね」拉近距离。',
    },
    {
      category: '口语与音乐兴趣',
      jp: 'この曲、すごくエモくて何回も聴いちゃう。',
      kana: 'このきょく、すごくエモくてなんかいもきいちゃう。',
      romaji: 'Kono kyoku, sugoku emokute nankai mo kiichau.',
      zh: '这首歌太有氛围感（Emo）了，忍不住循环听了好多遍。',
      pitchKana: 'きいちゃう',
      pitchAccent: 0,
      breakdown: [
        { word: 'エモくて', role: '形容词て形', meaning: '很 Emo / 很戳情绪（エモい 去い加くて表原因）' },
        { word: '何回も', role: '数量强调', meaning: '好多次、一遍又一遍' },
        { word: '聴いちゃう', role: '口语缩约', meaning: '忍不住就听了（聴いてしまう 的地道口语缩约！）' },
      ],
      tip: '地道口语秘籍：「〜てしまう → 〜ちゃう」「〜でしまう → 〜じゃう」表示“不知不觉/忍不住做了某事”，看动漫听日摇每天必遇到！',
    },
    {
      category: '口语与音乐兴趣',
      jp: 'まあ、なんとかなるよ、焦らなくて大丈夫。',
      kana: 'まあ、なんとかなるよ、あせらなくてだいじょうぶ。',
      romaji: 'Mā, nantoka naru yo, aseranakute daijōbu.',
      zh: '嘛，船到桥头自然直，别着急没关系的。',
      pitchKana: 'なんとかなるよ',
      pitchAccent: 1,
      breakdown: [
        { word: 'まあ', role: '语气词', meaning: '嘛、反正（缓冲轻松语气）' },
        { word: 'なんとかなる', role: '高频惯用句', meaning: '总会有办法的 / 船到桥头自然直' },
        { word: '焦らなくて', role: '否定て形', meaning: '不用焦急（五段 焦る → 焦らない → 焦らなくて）' },
      ],
      tip: '「焦る(あせる)」也是五段陷阱词（不是一段！），所以否定是「焦らない」而非「焦ない」。',
    },
    {
      category: '口语与音乐兴趣',
      jp: '今度一緒にライブ行かない？絶対楽しいと思うよ。',
      kana: 'こんどいっしょにライブいかない？ぜったいたのしいとおもうよ。',
      romaji: 'Kondo issho ni raibu ikanai? Zettai tanoshii to omou yo.',
      zh: '下次一起去看 Live 吗？我觉得肯定超好玩。',
      pitchKana: 'いっしょにいかない',
      pitchAccent: 0,
      breakdown: [
        { word: '今度(こんど)', role: '时间副词', meaning: '下次、改天' },
        { word: '行かない？', role: '否定邀请', meaning: '要不要一起去？（用否定升调委婉邀请）' },
        { word: '〜と思うよ', role: '表达观点', meaning: '我觉得……（简体句 + と思う）' },
      ],
      tip: '日语邀请别人常用否定疑问句「行かない？ / 食べない？」（礼貌版「行きませんか？」），句尾记得升调！',
    },
    {
      category: 'N5/N4 核心句型',
      jp: '日本語を話すことができるようになりました。',
      kana: 'にほんごをはなすことができるようになりました。',
      romaji: 'Nihongo o hanasu koto ga dekiru yō ni narimashita.',
      zh: '变得能够说日语了。',
      pitchKana: 'できるようになりました',
      pitchAccent: 2,
      breakdown: [
        { word: '話すこと', role: '动词名词化', meaning: '说这件事（辞书形 + こと）' },
        { word: 'できる', role: '能力动词', meaning: '能够' },
        { word: 'ようになりました', role: 'N4核心句型', meaning: '变得（从不能到能的能力变化）' },
      ],
      tip: '「可能形/できる + ようになる」表示经过练习后“从不会变成会了”，N4 必考句型。',
    },
    {
      category: 'N5/N4 核心句型',
      jp: '雨が降りそうだから、傘を持って行ったほうがいいよ。',
      kana: 'あめがふりそうだから、かさをもっていったほうがいいよ。',
      romaji: 'Ame ga furisō dakara, kasa o motte itta hō ga ii yo.',
      zh: '看样子要下雨了，最好带把伞去哦。',
      pitchKana: 'もっていったほうがいい',
      pitchAccent: 6,
      breakdown: [
        { word: '降りそう', role: '样态助动词', meaning: '看起来快要下（ます形去ます + そう）' },
        { word: 'だから', role: '原因接续', meaning: '因为……所以' },
        { word: '持って行ったほうがいい', role: '建议句型', meaning: '最好带去（た形 + ほうがいい）' },
      ],
      tip: '记住「た形 + ほうがいい」表示“最好做某事”，否定建议用「ない形 + ほうがいい（最好别做）」。',
    },
    {
      category: 'N5/N4 核心句型',
      jp: 'ここで写真を撮ってもいいですか？',
      kana: 'ここでしゃしんをとってもいいですか？',
      romaji: 'Koko de shashin o totte mo ii desu ka?',
      zh: '可以在这里拍照吗？',
      pitchKana: 'とってもいいですか',
      pitchAccent: 1,
      breakdown: [
        { word: 'ここで', role: '场所助词', meaning: '在这里（动作发生地用 で）' },
        { word: '撮って(て形)', role: '动词て形', meaning: '拍摄（五段 撮る → 促音便 撮って）' },
        { word: 'もいいですか', role: '请求许可', meaning: '可以……吗' },
      ],
      tip: '旅游万能许可句型「て形 + もいいですか」，禁止则说「て形 + はいけません」。',
    },
    {
      category: 'N5/N4 核心句型',
      jp: '毎日少しずつ練習すれば、きっと上手になるよ。',
      kana: 'まいにちすこしずつれんしゅうすれば、きっとじょうずになるよ。',
      romaji: 'Mainichi sukoshizutsu renshū sureba, kitto jōzu ni naru yo.',
      zh: '每天一点点坚持练习的话，一定会变厉害的。',
      pitchKana: 'じょうずになるよ',
      pitchAccent: 3,
      breakdown: [
        { word: '少しずつ', role: '副词', meaning: '一点点地（ずつ 表均等递进）' },
        { word: '練習すれば', role: '假定ば形', meaning: '如果练习的话（する → すれば）' },
        { word: '上手になる', role: '变化句型', meaning: '变得擅长（な形容词 + になる）' },
      ],
      tip: 'な形容词和名词接「になる」，い形容词把「い」变「く」接「なる」（如 高くなる）。',
    },
    {
      category: 'N5/N4 核心句型',
      jp: 'さっき食べたラーメン、思っていたよりずっと美味しかった。',
      kana: 'さっきたべたラーメン、おもっていたよりずっとおいしかった。',
      romaji: 'Sakki tabeta rāmen, omotte ita yori zutto oishikatta.',
      zh: '刚才吃的拉面，比想象中好吃太多了。',
      pitchKana: 'ずっとおいしかった',
      pitchAccent: 0,
      breakdown: [
        { word: 'さっき食べた', role: '定语从句', meaning: '刚才吃的（简体句直接修饰名词）' },
        { word: '思っていたより', role: '比较助词', meaning: '比原本想象的……' },
        { word: 'ずっと', role: '程度副词', meaning: '……得多（用于比较级强调差距大）' },
      ],
      tip: '评价美食、电影、歌单都能直接套用「思っていたよりずっと〜（比想象中……得多）」。',
    },
    {
      category: '日常寒暄',
      jp: 'お先に失礼します、お疲れ様でした！',
      kana: 'おさきにしつれいします、おつかれさまでした！',
      romaji: 'Osaki ni shitsurei shimasu, otsukaresama deshita!',
      zh: '我先告辞一步，大家辛苦了！',
      pitchKana: 'おつかれさまでした',
      pitchAccent: 5,
      breakdown: [
        { word: 'お先に', role: '礼貌副词', meaning: '先一步' },
        { word: '失礼します', role: '敬语表达', meaning: '告辞了 / 打扰了' },
        { word: 'お疲れ様でした', role: '道别致意', meaning: '辛苦了（下班/排练/自习结束必说）' },
      ],
      tip: '先走的人说「お先に失礼します」，留下的人回一句「お疲れ様でした」。',
    },
    {
      category: '口语与音乐兴趣',
      jp: 'イヤホン忘れた！今日一日どうやって過ごせばいいの？',
      kana: 'イヤホンわすれた！きょういちにちどうやってすごせばいいの？',
      romaji: 'Iyahon wasureta! Kyō ichinichi dōyatte sugoseba ii no?',
      zh: '忘带耳机了！今天这一天让我怎么过啊？',
      pitchKana: 'わすれた',
      pitchAccent: 0,
      breakdown: [
        { word: 'イヤホン', role: '外来词', meaning: '耳机（Earphone）' },
        { word: 'どうやって', role: '疑问方式', meaning: '怎么、用什么办法' },
        { word: '過ごせばいいの', role: '求助句型', meaning: '该怎么度过才好呢（ば形 + いい）' },
      ],
      tip: '遇到难题自言自语或问别人“该怎么办才好”，万能套用「どうすればいい？ / どうしたらいい？」。',
    },
    {
      category: '便利店与点餐',
      jp: 'すみません、お水をもう一杯いただけますか？',
      kana: 'すみません、おみずをもういっぱいいただけますか？',
      romaji: 'Sumimasen, omizu o mō ippai itadakemasu ka?',
      zh: '不好意思，可以再给我一杯水吗？',
      pitchKana: 'もういっぱい',
      pitchAccent: 1,
      breakdown: [
        { word: 'お水', role: '美化语', meaning: '凉水（日本餐厅免费冰水）' },
        { word: 'もう一杯(いっぱい)', role: '数量', meaning: '再来一杯（注意 1杯 发生促音半浊音便 いっぱい）' },
        { word: 'いただけますか', role: '郑重请求', meaning: '可以给我……吗（もらえますか 的自谦敬语）' },
      ],
      tip: '杯数音变规律：1杯(いっぱい)、2杯(にはい)、3杯(さんばい)，实战高频必记。',
    },
    {
      category: '问路与出行',
      jp: '改札を出て右に曲がると、すぐ目の前です。',
      kana: 'かいさつをでてみぎにまがると、すぐめのまえです。',
      romaji: 'Kaisatsu o dete migi ni magaru to, sugu me no mae desu.',
      zh: '出检票口往右拐，就在正前方。',
      pitchKana: 'みぎにまがると',
      pitchAccent: 0,
      breakdown: [
        { word: '改札を出て', role: '离开助词を', meaning: '走出检票口（离开某范围用 を）' },
        { word: '右に曲がると', role: '条件と', meaning: '向右一拐就会……（指路高频「〜と」）' },
        { word: 'すぐ目の前', role: '方位', meaning: '就在眼前/正对面' },
      ],
      tip: '指路三件套：まっすぐ行く（直走）、右/左に曲がる（右/左拐）、角を曲がる（在路口转弯）。',
    },
    {
      category: 'N5/N4 核心句型',
      jp: '寝る前に、毎日十分だけ音声を聴くことにしています。',
      kana: 'ねるまえに、まいにちじゅっぷんだけおんせいをきくことにしています。',
      romaji: 'Neru mae ni, mainichi juppun dake onsei o kiku koto ni shite imasu.',
      zh: '我规定自己每天睡前只听十分钟音频。',
      pitchKana: 'きくことにしています',
      pitchAccent: 0,
      breakdown: [
        { word: '寝る前に', role: '时间顺序', meaning: '睡觉之前（辞书形 + 前に）' },
        { word: '十分だけ', role: '限定助词', meaning: '仅仅十分钟（降低心理门槛）' },
        { word: 'ことにしています', role: '习惯句型', meaning: '坚持养成……的个人习惯' },
      ],
      tip: '「辞书形/ない形 + ことにしている」表示自己主动坚持的长期习惯，超级适合用来描述学习打卡！',
    },
  ];

  // ==================== 5. 字幕 (.srt/.vtt) 与歌词 (.lrc) 时间轴解析器 ====================
  function parseTimestampSec(str) {
    const clean = String(str || '').trim().replace(',', '.');
    const parts = clean.split(':').map((p) => parseFloat(p));
    if (parts.some((n) => !Number.isFinite(n))) return NaN;
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    return NaN;
  }

  /**
   * 解析标准 .srt / .vtt 字幕文件为可直接导入精听舞台的句子时间轴数组
   */
  function parseSubtitleText(rawText) {
    const text = String(rawText || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
    const blocks = text.split(/\n{2,}/);
    const out = [];
    const timeRe = /(\d{1,2}:\d{2}(?::\d{2})?[.,]\d{1,3})\s*-->\s*(\d{1,2}:\d{2}(?::\d{2})?[.,]\d{1,3})/;

    for (const block of blocks) {
      const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
      const tIdx = lines.findIndex((l) => timeRe.test(l));
      if (tIdx === -1) continue;
      const m = timeRe.exec(lines[tIdx]);
      const start = parseTimestampSec(m[1]);
      const end = parseTimestampSec(m[2]);
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
      const body = lines.slice(tIdx + 1).join(' / ').replace(/<[^>]+>/g, '').trim();
      out.push({
        start: Number(start.toFixed(3)),
        end: Number(end.toFixed(3)),
        note: body,
        hint: '来自导入字幕',
      });
    }
    return out;
  }

  /**
   * 解析 .lrc 歌词文件为带起止时间的句子数组（自动用下一行时间推算句尾）
   */
  function parseLrcText(rawText, totalDurationSec) {
    const text = String(rawText || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
    const tagRe = /\[(\d{1,2}):(\d{2}(?:\.\d{1,3})?)\]/g;
    const rawItems = [];

    for (const line of text.split('\n')) {
      const times = [];
      let m;
      tagRe.lastIndex = 0;
      while ((m = tagRe.exec(line)) !== null) {
        const sec = parseInt(m[1], 10) * 60 + parseFloat(m[2]);
        if (Number.isFinite(sec)) times.push(sec);
      }
      const lyric = line.replace(tagRe, '').trim();
      if (!lyric || times.length === 0) continue;
      for (const t of times) {
        rawItems.push({ start: t, note: lyric });
      }
    }

    rawItems.sort((a, b) => a.start - b.start);
    const out = [];
    for (let i = 0; i < rawItems.length; i++) {
      const start = rawItems[i].start;
      let end = i + 1 < rawItems.length
        ? Math.max(start + 0.5, rawItems[i + 1].start)
        : (totalDurationSec && totalDurationSec > start + 0.5 ? totalDurationSec : start + 4.0);
      // 单句上限保护（防止间奏把最后一句拉长到 40 秒）
      if (end - start > 14) end = start + 10;
      out.push({
        start: Number(start.toFixed(3)),
        end: Number(end.toFixed(3)),
        note: rawItems[i].note,
        hint: '来自导入歌词 LRC',
      });
    }
    return out;
  }

  /**
   * 自动识别文本格式并解析为时间轴句子（支持 SRT / VTT / LRC）
   */
  function parseTimedTranscript(rawText, totalDurationSec) {
    if (/-->/.test(rawText)) return parseSubtitleText(rawText);
    if (/\[\d{1,2}:\d{2}/.test(rawText)) return parseLrcText(rawText, totalDurationSec);
    return [];
  }

  // ==================== 6. 开放式内容包（Content Pack）校验、去重合并与 AI 造包模板 ====================
  function normalizeContentPack(raw) {
    const obj = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!obj || typeof obj !== 'object') throw new Error('内容包必须是 JSON 对象');
    const pack = {
      name: String(obj.name || '自定义扩展包').trim(),
      pitch: [],
      verbs: [],
      scenes: [],
    };

    if (Array.isArray(obj.pitch)) {
      for (const p of obj.pitch) {
        if (p && p.kana) {
          const acc = parseAccentValue(p.accent);
          pack.pitch.push({
            id: p.id ? String(p.id).trim() : '',
            kanji: String(p.kanji || p.kana).trim(),
            kana: String(p.kana).trim(),
            accent: acc,
            accentSource: acc === null
              ? (String(p.accentSource || 'unknown').trim() || 'unknown')
              : (String(p.accentSource || 'import').trim() || 'import'),
            meaning: String(p.meaning || '').trim(),
            group: String(p.group || '自定义导入').trim(),
            note: String(p.note || '').trim(),
            custom: true,
          });
        }
      }
    }

    if (Array.isArray(obj.verbs)) {
      for (const v of obj.verbs) {
        if (v && v.kana) {
          const kana = String(v.kana).trim();
          const grp = ['godan', 'ichidan', 'kuru', 'suru'].includes(v.group) ? v.group : guessVerbGroup(kana);
          // 试推导一次，确保不会混入非法词尾导致界面崩溃
          try {
            conjugateVerb(kana, grp);
            pack.verbs.push({
              kanji: String(v.kanji || kana).trim(),
              kana,
              group: grp,
              meaning: String(v.meaning || '').trim(),
              tip: String(v.tip || '').trim(),
              custom: true,
            });
          } catch (_) {
            // 跳过不合法假名词条
          }
        }
      }
    }

    if (Array.isArray(obj.scenes)) {
      for (const s of obj.scenes) {
        if (s && s.jp) {
          const jpText = String(s.jp).trim();
          const rawKana = s.kana != null ? String(s.kana).trim() : '';
          // P0-4：缺读音时允许留空，绝不通过删汉字伪造读音
          const hasExplicitKana = rawKana.length > 0 && !(containsKanji(jpText) && rawKana === jpText);
          const kana = hasExplicitKana ? rawKana : (!containsKanji(jpText) ? jpText : '');
          const kanaStatus = s.kanaStatus === 'verified' && kana
            ? 'verified'
            : (s.kanaVerified === true && kana ? 'verified' : 'unverified');
          const verifiedSpans = Array.isArray(s.verifiedSpans)
            ? s.verifiedSpans
              .filter((sp) => sp && sp.text && sp.reading)
              .map((sp) => ({
                id: String(sp.id || `sp_${sp.text}`),
                text: String(sp.text).trim(),
                reading: String(sp.reading).trim(),
                verified: sp.verified !== false,
              }))
            : [];
          const pAcc = parseAccentValue(s.pitchAccent);
          pack.scenes.push({
            id: s.id ? String(s.id).trim() : '',
            category: String(s.category || '自定义句卡').trim(),
            jp: jpText,
            kana,
            kanaStatus,
            verifiedSpans,
            romaji: String(s.romaji || '').trim(),
            zh: String(s.zh || '').trim(),
            pitchKana: s.pitchKana ? String(s.pitchKana).trim() : (kana ? kana.replace(/[、。！？!?]/g, '').slice(0, 10) : ''),
            pitchAccent: pAcc,
            breakdown: Array.isArray(s.breakdown) ? s.breakdown : [],
            tip: String(s.tip || '自定义导入句卡').trim(),
            custom: true,
          });
        }
      }
    }

    const total = pack.pitch.length + pack.verbs.length + pack.scenes.length;
    if (total === 0) throw new Error('内容包中未检测到有效的 pitch / verbs / scenes 条目');
    return pack;
  }

  /**
   * 将新内容包去重合并进用户扩展存储，返回新增计数
   */
  function mergeCustomPacks(existing, incomingRaw) {
    const incoming = normalizeContentPack(incomingRaw);
    const cur = {
      pitch: Array.isArray(existing && existing.pitch) ? existing.pitch.slice() : [],
      verbs: Array.isArray(existing && existing.verbs) ? existing.verbs.slice() : [],
      scenes: Array.isArray(existing && existing.scenes) ? existing.scenes.slice() : [],
    };

    let addedPitch = 0;
    let addedVerbs = 0;
    let addedScenes = 0;

    const existingPitchAll = [...PITCH_LEXICON, ...cur.pitch];
    const pitchExactKeys = new Set(existingPitchAll.map((x) => `${x.kanji}|${x.kana}|${x.accent === null || x.accent === undefined ? 'null' : x.accent}`));
    const knownWordKana = new Set(
      existingPitchAll
        .filter((x) => parseAccentValue(x.accent) !== null)
        .map((x) => `${x.kanji}|${x.kana}`)
    );
    for (const p of incoming.pitch) {
      const acc = parseAccentValue(p.accent);
      const wordKey = `${p.kanji}|${p.kana}`;
      const exactKey = `${wordKey}|${acc === null ? 'null' : acc}`;
      // P0-3：未知声调不覆盖也不在已有已知词条旁强插伪 0 型；如果库里已有明确声调的同词，则跳过未知占位条
      if (acc === null && knownWordKana.has(wordKey)) {
        continue;
      }
      if (!pitchExactKeys.has(exactKey)) {
        pitchExactKeys.add(exactKey);
        if (acc !== null) knownWordKana.add(wordKey);
        cur.pitch.unshift(Object.assign({}, p, { accent: acc }));
        addedPitch++;
      }
    }

    const verbKeys = new Set([...BUILTIN_VERBS, ...cur.verbs].map((x) => `${x.kanji}|${x.kana}`));
    for (const v of incoming.verbs) {
      const k = `${v.kanji}|${v.kana}`;
      if (!verbKeys.has(k)) {
        verbKeys.add(k);
        cur.verbs.unshift(v);
        addedVerbs++;
      }
    }

    const sceneKeys = new Set([...JP_SCENES, ...cur.scenes].map((x) => (x.id ? `id:${x.id}` : `jp:${x.jp}`)));
    for (const s of incoming.scenes) {
      const key = s.id ? `id:${s.id}` : `jp:${s.jp}`;
      if (!sceneKeys.has(key)) {
        sceneKeys.add(key);
        cur.scenes.unshift(s);
        addedScenes++;
      }
    }

    return {
      merged: cur,
      addedPitch,
      addedVerbs,
      addedScenes,
      addedTotal: addedPitch + addedVerbs + addedScenes,
    };
  }

  // 一键复制给任意 AI 生成新词包的标准提示词
  const AI_PACK_PROMPT = `请帮我生成一份用于 ひとこと（Hitokoto）导入的日语学习内容包（纯 JSON，不要加多余解释），主题是：【在这里填你想学的主题，例如：JLPT N4 高频生活口语 / 《孤独摇滚》经典台词 / 旅游购物 20 句】。

严格按以下 JSON 结构输出：
{
  "name": "内容包名称",
  "pitch": [
    { "kanji": "言葉", "kana": "ことば", "accent": 3, "meaning": "话语/词汇", "group": "主题名", "note": "3型尾高，接助词下降" }
  ],
  "verbs": [
    { "kanji": "探す", "kana": "さがす", "group": "godan", "meaning": "寻找", "tip": "五段す结尾，て形变 探して" }
  ],
  "scenes": [
    {
      "category": "主题名",
      "jp": "日本語の例文。",
      "kana": "にほんごのれいぶん。",
      "romaji": "Nihongo no reibun.",
      "zh": "自然中文释义。",
      "pitchKana": "れいぶん",
      "pitchAccent": 0,
      "breakdown": [
        { "word": "例文", "role": "名词", "meaning": "例句" }
      ],
      "tip": "中文语法拆解与易错提醒。"
    }
  ]
}`;

  /**
   * 远程订阅源规范化与更新插入（支持 https://、http:// 与同源 ./packs/ 路径）
   */
  function normalizeSubscriptionList(raw) {
    if (!Array.isArray(raw)) return [];
    const seen = new Set();
    const out = [];
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue;
      const url = String(item.url || '').trim();
      if (!/^(https?:\/\/|\.\/packs\/)/i.test(url)) continue;
      if (seen.has(url)) continue;
      seen.add(url);
      out.push({
        url,
        name: String(item.name || url.split('/').pop() || '远程内容包').trim(),
        lastSyncedAt: String(item.lastSyncedAt || ''),
        lastAdded: Number.isFinite(Number(item.lastAdded)) ? Number(item.lastAdded) : 0,
      });
    }
    return out;
  }

  function upsertSubscription(list, entry) {
    const clean = normalizeSubscriptionList(list);
    const url = String(entry && entry.url || '').trim();
    if (!/^(https?:\/\/|\.\/packs\/)/i.test(url)) {
      throw new Error('仅支持 https://、http:// 或内置 ./packs/ 开头的 JSON 地址');
    }
    const nextItem = {
      url,
      name: String(entry.name || url.split('/').pop() || '远程内容包').trim(),
      lastSyncedAt: String(entry.lastSyncedAt || ''),
      lastAdded: Number.isFinite(Number(entry.lastAdded)) ? Number(entry.lastAdded) : 0,
    };
    const idx = clean.findIndex((s) => s.url === url);
    if (idx >= 0) {
      clean[idx] = Object.assign({}, clean[idx], nextItem);
    } else {
      clean.unshift(nextItem);
    }
    return clean;
  }

  /**
   * 离线全库即时联想检索（当无在线代理或断网时兜底查词）
   */
  function searchOfflineLibrary(query, pitchList, verbList, sceneList) {
    const q = String(query || '').trim().toLowerCase();
    if (!q) return [];
    const results = [];
    const seen = new Set();

    for (const p of (pitchList || [])) {
      const hay = `${p.kanji} ${p.kana} ${p.meaning} ${p.group || ''} ${p.note || ''}`.toLowerCase();
      if (hay.includes(q)) {
        const key = `p:${p.kanji}|${p.kana}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const acc = parseAccentValue(p.accent);
        const accLabel = acc === null ? '声调待确认' : `${acc}型`;
        results.push({
          kind: 'pitch',
          word: p.kanji,
          reading: p.kana,
          accent: acc,
          gloss: `${p.meaning}（${accLabel}，${p.note || p.group || '声调词库'}）`,
          jlpt: '本机声调库',
          verbGroup: '',
        });
      }
    }
    for (const v of (verbList || [])) {
      const hay = `${v.kanji} ${v.kana} ${v.meaning} ${v.tip || ''}`.toLowerCase();
      if (hay.includes(q)) {
        const key = `v:${v.kanji}|${v.kana}`;
        if (seen.has(key)) continue;
        seen.add(key);
        results.push({
          kind: 'verb',
          word: v.kanji,
          reading: v.kana,
          gloss: `${v.meaning}（${v.tip || v.group}）`,
          jlpt: '本机动词库',
          verbGroup: v.group || '',
        });
      }
    }
    for (const s of (sceneList || [])) {
      const hay = `${s.jp} ${s.kana} ${s.romaji || ''} ${s.zh} ${s.tip || ''}`.toLowerCase();
      if (hay.includes(q)) {
        const key = `s:${s.jp}`;
        if (seen.has(key)) continue;
        seen.add(key);
        results.push({
          kind: 'scene',
          word: s.jp,
          reading: s.kana || '',
          gloss: s.zh,
          jlpt: s.category || '本机句卡',
          verbGroup: '',
        });
      }
    }
    return results.slice(0, 8);
  }

  /**
   * 为每张场景句卡生成稳定的音频绑定键（与 IndexedDB 关联）
   */
  function makeSceneClipKey(scene) {
    const jp = String(scene && scene.jp || '').trim();
    return jp ? `sc:${jp}` : '';
  }

  /**
   * 将精听主舞台当前句台词（支持单行日语或双行中日字幕）解析为场景句卡对象
   * P0-4：严格区分原文、完整读音与可批改答案，绝不通过删除汉字伪造残缺假名
   */
  function splitStageNoteToScene(noteText, hintText, sourceTitle) {
    const lines = String(noteText || '')
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    const jp = lines[0] || `${sourceTitle || '精听录音'} 收藏片段`;
    const zh = lines.length >= 2
      ? lines.slice(1).join(' / ')
      : (String(hintText || '').trim() || `摘自「${sourceTitle || '精听主舞台'}」的原声片段`);
    const hasKanji = containsKanji(jp);
    return {
      category: '精听原声收藏',
      jp,
      kana: hasKanji ? '' : jp,
      kanaStatus: 'unverified',
      verifiedSpans: [],
      romaji: '',
      zh,
      pitchKana: '',
      pitchAccent: null,
      breakdown: [],
      tip: String(hintText || '').trim() || `从精听舞台「${sourceTitle || '本地音频'}」切片收藏，支持慢放、盲听与送回舞台跟读。`,
    };
  }

  /**
   * 仅核对某个局部词块时，只将该范围标记为可自动听写，不自动确认整句 (P0-4)
   */
  function verifySceneSpan(scene, spanText, reading) {
    const target = String(spanText || '').trim();
    const read = String(reading || '').trim();
    if (!scene || !target || !read) return scene;
    const prev = Array.isArray(scene.verifiedSpans) ? scene.verifiedSpans.slice() : [];
    const idx = prev.findIndex((x) => x.text === target);
    const nextItem = { id: `sp_${target}`, text: target, reading: read, verified: true };
    if (idx >= 0) prev[idx] = nextItem;
    else prev.push(nextItem);
    return Object.assign({}, scene, { verifiedSpans: prev });
  }

  /**
   * 修改原文或读音时，自动将受影响确认状态重置为待核对 (P0-4)
   */
  function updateSceneTextAndResetVerification(scene, nextJp, nextKana) {
    if (!scene) return scene;
    const jpChanged = nextJp !== undefined && String(nextJp).trim() !== String(scene.jp || '').trim();
    const kanaChanged = nextKana !== undefined && String(nextKana).trim() !== String(scene.kana || '').trim();
    const finalJp = nextJp !== undefined ? String(nextJp).trim() : String(scene.jp || '').trim();
    const finalKana = nextKana !== undefined ? String(nextKana).trim() : String(scene.kana || '').trim();
    let verifiedSpans = Array.isArray(scene.verifiedSpans) ? scene.verifiedSpans.slice() : [];
    if (jpChanged) {
      verifiedSpans = verifiedSpans.filter((sp) => sp && sp.text && finalJp.includes(sp.text));
    }
    return Object.assign({}, scene, {
      jp: finalJp,
      kana: finalKana,
      kanaStatus: (jpChanged || kanaChanged || !finalKana) ? 'unverified' : (scene.kanaStatus || 'unverified'),
      verifiedSpans,
    });
  }

  /**
   * 判断某句或某局部词块是否允许进入自动听写批改 (P0-4)
   */
  function isDictationEligible(scene, targetText) {
    if (!scene) return false;
    if (targetText) {
      const t = String(targetText).trim();
      const spans = Array.isArray(scene.verifiedSpans) ? scene.verifiedSpans : [];
      const hit = spans.find((sp) => sp && sp.verified && sp.text === t && sp.reading);
      if (hit) return true;
      return scene.kanaStatus === 'verified' && !!scene.kana && t === String(scene.jp || '').trim();
    }
    return scene.kanaStatus === 'verified' && !!scene.kana && !containsKanji(scene.kana);
  }

  /**
   * 精选有声句集（默认来自 js/curated-sentences.js：50 条 Tatoeba 真人原声 + 2 条补充合成示例）
   */
  const CURATED_V02_EXAMPLES = Array.isArray(CURATED_INPUT) ? CURATED_INPUT : [];

  /**
   * 关联 3 句引导组合（含入门 〜てる、约朋友见面实验组与进阶 ちゃう / どきゃ 组）
   */
  const GUIDED_SETS = Array.isArray(CURATED_INPUT && CURATED_INPUT.GUIDED_SETS)
    ? CURATED_INPUT.GUIDED_SETS
    : [];

  /**
   * 静态素材三维度标签显示名映射（scene / structure / interest）
   */
  const TAG_LABELS = CURATED_INPUT && CURATED_INPUT.TAG_LABELS && typeof CURATED_INPUT.TAG_LABELS === 'object'
    ? CURATED_INPUT.TAG_LABELS
    : { scene: {}, structure: {}, interest: {} };

  /**
   * 导出日语场景句卡或错题假名为 Anki UTF-8 BOM CSV
   */
  function exportJpCardsCsv(scenes) {
    const esc = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
    const rows = [['分类', '日语原句', '纯假名', '罗马音', '中文释义', '语法与易错解析'].map(esc).join(',')];
    for (const s of scenes) {
      rows.push([s.category, s.jp, s.kana, s.romaji, s.zh, s.tip].map(esc).join(','));
    }
    return '\uFEFF' + rows.join('\r\n');
  }

  /**
   * 五十音真人 MP3 暂缺拗音集合（v0.2 已由 Fukujinzuke 补录齐全，当前为空集）
   * 保留集合导出以便未来扩展新假名格时继续按项标注缺口
   */
  const MISSING_KANA_AUDIO = new Set([]);

  /**
   * 解析五十音条目对应的本地真人 MP3（复用关系：を -> wo.mp3，ぢ -> ji.mp3，づ -> zu.mp3）
   */
  function resolveKanaAudio(cell) {
    if (!cell || typeof cell !== 'object') {
      return { available: false, key: '', url: '', hira: '' };
    }
    const hira = String(cell.hira || '').trim();
    const rawRomaji = String(cell.romaji || '').trim().toLowerCase();
    const key = hira === 'を' ? 'wo' : rawRomaji;
    if (!key || MISSING_KANA_AUDIO.has(key)) {
      return { available: false, key, url: '', hira };
    }
    return {
      available: true,
      key,
      url: `./kana/audio/${key}.mp3`,
      hira,
    };
  }

  /**
   * 对浏览器 SpeechSynthesis 日语语音列表按离线可靠度排序：
   * 1. 本机离线语音（localService === true）绝对优先（Kyoko / Otoya / Haruka / Ayumi / Ichiro 等）
   * 2. 非 Google 的在线语音其次（如 Edge 微软神经语音 Nanami / Keita，国内可直连）
   * 3. Google 在线语音垫底（易受网络影响超时）
   * 4. 本次会话已失败过的语音自动沉底避坑
   */
  function getVoiceStableKey(v) {
    if (!v) return '';
    return String(v.voiceURI || `${v.name || ''}|${v.lang || ''}`);
  }

  function rankJaVoices(voices, failedVoiceKeys) {
    const list = Array.isArray(voices) ? voices : [];
    const failed = failedVoiceKeys instanceof Set ? failedVoiceKeys : new Set();
    const jaList = list.filter((v) => {
      if (!v) return false;
      const lang = String(v.lang || '').toLowerCase();
      const name = String(v.name || '');
      return lang.startsWith('ja') || /日本語|japanese/i.test(name);
    });
    const score = (v) => {
      const name = String(v.name || '');
      const key = getVoiceStableKey(v);
      let s = 0;
      if (v.localService === true) {
        s += 100;
        if (/kyoko|otoya|hattori|o-ren/i.test(name)) s += 30;
        else if (/haruka|ayumi|ichiro|sayaka/i.test(name)) s += 25;
        else s += 10;
      } else if (/google/i.test(name)) {
        s += 5;
      } else {
        s += 45;
        if (/nanami|keita|shiori|daichi|mayu|naoki|aoi/i.test(name)) s += 15;
      }
      if (v.default) s += 2;
      if (failed.has(key)) s -= 200;
      return s;
    };
    return jaList.slice().sort((a, b) => score(b) - score(a));
  }

  return {
    KANA_SEION_ROWS,
    KANA_DAKUON_ROWS,
    KANA_YOON_ROWS,
    PITCH_LEXICON,
    BUILTIN_VERBS,
    JP_SCENES,
    CURATED_V02_EXAMPLES,
    GUIDED_SETS,
    TAG_LABELS,
    AI_PACK_PROMPT,
    MISSING_KANA_AUDIO,
    resolveKanaAudio,
    getVoiceStableKey,
    rankJaVoices,
    getFlatKanaList,
    isKanaOnlyText,
    splitMorae,
    parseAccentValue,
    containsKanji,
    computePitchPattern,
    findLocalPitchCandidates,
    createPitchStateFromInput,
    createPitchStateFromLexiconItem,
    setPitchManualAccent,
    guessVerbGroup,
    conjugateVerb,
    parseSubtitleText,
    parseLrcText,
    parseTimedTranscript,
    normalizeContentPack,
    mergeCustomPacks,
    normalizeSubscriptionList,
    upsertSubscription,
    searchOfflineLibrary,
    makeSceneClipKey,
    splitStageNoteToScene,
    verifySceneSpan,
    updateSceneTextAndResetVerification,
    isDictationEligible,
    exportJpCardsCsv,
  };
});
