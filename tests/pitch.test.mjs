import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Core = require('../js/pitch-core.js');
const Demo = require('../js/demo-synth.js');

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

console.log('=== 语调叠影精听复读工坊：核心声学算法测试 ===');

test('1. YIN 基频追踪精度（220 Hz 与 330 Hz 纯音及谐波误差 < 0.8%）', () => {
  const sr = 24000;
  const makeTone = (freq) => {
    const buf = new Float32Array(Math.round(sr * 0.4));
    for (let i = 0; i < buf.length; i++) {
      const t = i / sr;
      buf[i] = 0.5 * Math.sin(2 * Math.PI * freq * t) + 0.25 * Math.sin(4 * Math.PI * freq * t);
    }
    return buf;
  };
  const t1 = Core.extractPitchTrack(makeTone(220), sr);
  const t2 = Core.extractPitchTrack(makeTone(330), sr);
  const f1 = t1.points.filter((p) => p.hz > 0).map((p) => p.hz);
  const f2 = t2.points.filter((p) => p.hz > 0).map((p) => p.hz);
  assert.ok(f1.length > 10 && f2.length > 10);
  const avg1 = f1.reduce((a, b) => a + b, 0) / f1.length;
  const avg2 = f2.reduce((a, b) => a + b, 0) / f2.length;
  assert.ok(Math.abs(avg1 - 220) / 220 < 0.008, `期望 220Hz，实测 ${avg1.toFixed(2)}Hz`);
  assert.ok(Math.abs(avg2 - 330) / 330 < 0.008, `期望 330Hz，实测 ${avg2.toFixed(2)}Hz`);
});

test('2. 自动能量停顿切句（VAD）能精准切出内置日语示范 4 句', () => {
  const pack = Demo.buildDemoPack('jp-pitch');
  const segs = Core.autoSegmentAudio(pack.samples, pack.sampleRate, { sensitivity: 0.55 });
  assert.equal(segs.length, 4, `期望切出 4 句，实测 ${segs.length} 句`);
  for (let i = 0; i < segs.length; i++) {
    assert.ok(segs[i].end > segs[i].start + 0.5);
    if (i > 0) assert.ok(segs[i].start >= segs[i - 1].end - 1e-6);
  }
});

test('3. 跨男女声相对语调 DTW 叠影：降 7 半音跟读获高分，反向语调获低分', () => {
  const sr = 24000;
  const makeSweep = (fStart, fEnd, durSec) => {
    const n = Math.round(sr * durSec);
    const out = new Float32Array(n);
    let ph = 0;
    for (let i = 0; i < n; i++) {
      const u = i / n;
      const f = fStart + (fEnd - fStart) * u;
      ph += (2 * Math.PI * f) / sr;
      out[i] = 0.45 * Math.sin(ph) + 0.2 * Math.sin(2 * ph);
    }
    return out;
  };

  // 原声（女声升调 200 -> 300 Hz，1.0s）
  const refTrack = Core.extractPitchTrack(makeSweep(200, 300, 1.0), sr);
  // 良好跟读（低沉男声降纯五度，同为升调 133.5 -> 200 Hz，稍慢 1.12s）
  const goodMaleTrack = Core.extractPitchTrack(makeSweep(133.5, 200, 1.12), sr);
  // 错误语调（反向降调 260 -> 150 Hz）
  const badTrack = Core.extractPitchTrack(makeSweep(260, 150, 1.0), sr);

  const goodRes = Core.comparePitchContours(refTrack, goodMaleTrack, 'relative');
  const badRes = Core.comparePitchContours(refTrack, badTrack, 'relative');

  assert.equal(goodRes.ok, true);
  assert.ok(goodRes.score >= 88, `跨男女声同走势应获高分，实测 ${goodRes.score}`);
  assert.ok(goodRes.correlation >= 0.9, `相关性应 >= 0.9，实测 ${goodRes.correlation}`);
  assert.ok(badRes.score <= 55, `反向语调应获低分，实测 ${badRes.score}`);
  assert.ok(badRes.score + 30 < goodRes.score);
});

test('4. 绝对音准模式：整体跑调降 7 半音应严格扣分', () => {
  const sr = 24000;
  const makeFlat = (f) => {
    const buf = new Float32Array(sr * 0.6);
    for (let i = 0; i < buf.length; i++) buf[i] = 0.5 * Math.sin(2 * Math.PI * f * i / sr);
    return buf;
  };
  const ref = Core.extractPitchTrack(makeFlat(329.63), sr);   // E4
  const exact = Core.extractPitchTrack(makeFlat(329.63), sr); // E4
  const off = Core.extractPitchTrack(makeFlat(220.0), sr);    // A3 (-7 semi)

  const exactRes = Core.comparePitchContours(ref, exact, 'absolute');
  const offRes = Core.comparePitchContours(ref, off, 'absolute');
  assert.ok(exactRes.score >= 92, `准音跟唱应 >= 92，实测 ${exactRes.score}`);
  assert.ok(offRes.score <= 55, `偏低 7 半音绝对模式应严扣，实测 ${offRes.score}`);
});

test('5. 模拟跟读合成器与 3 套内置示范素材均可完整提取并评分', () => {
  for (const meta of Demo.DEMO_PACKS) {
    const pack = Demo.buildDemoPack(meta.id);
    assert.ok(pack.samples.length > pack.sampleRate * 2);
    const seg0 = pack.presetSegments[0];
    const s0 = Math.floor(seg0.start * pack.sampleRate);
    const s1 = Math.min(pack.samples.length, Math.ceil(seg0.end * pack.sampleRate));
    const slice = pack.samples.subarray(s0, s1);
    const refTrack = Core.extractPitchTrack(slice, pack.sampleRate);
    const mockPcm = Demo.synthesizeMockFromTrack(refTrack, pack.sampleRate);
    const mockTrack = Core.extractPitchTrack(mockPcm, pack.sampleRate);
    const cmp = Core.comparePitchContours(refTrack, mockTrack, 'relative');
    assert.equal(cmp.ok, true, `示范 ${meta.id} 评分失败`);
    assert.ok(cmp.score >= 70 && cmp.alignedPoints.length >= 20, `示范 ${meta.id} 得分异常: ${cmp.score}`);
  }
});

test('6. 16-bit WAV 切片编解码往返校验与波形精度合法', () => {
  const pcm = new Float32Array(1200);
  for (let i = 0; i < pcm.length; i++) pcm[i] = Math.sin(i * 0.1) * 0.5;
  const wav = Core.encodeWav16(pcm, 24000);
  assert.equal(wav.length, 44 + 1200 * 2);
  const riff = String.fromCharCode(wav[0], wav[1], wav[2], wav[3]);
  const wave = String.fromCharCode(wav[8], wav[9], wav[10], wav[11]);
  assert.equal(riff, 'RIFF');
  assert.equal(wave, 'WAVE');
  const dec = Core.decodeWav16(wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.byteLength));
  assert.ok(dec && dec.sampleRate === 24000 && dec.samples.length === 1200);
  assert.ok(Math.abs(dec.samples[100] - pcm[100]) < 1e-3);
});

test('7. Anki UTF-8 BOM CSV 导出正确转义引号与中文', () => {
  const csv = Core.exportAnkiCsv('测试"真题"', [
    { start: 1.2, end: 3.8, note: 'Hello, "world"', lastDiagnosis: '语调自然', bestScore: 91, starred: true },
  ]);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes('"测试""真题"""'));
  assert.ok(csv.includes('"Hello, ""world"""'));
  assert.ok(csv.includes('"91 分"'));
  assert.ok(csv.includes('"难句"'));
});

test('8. 静音跟读边界：应安全返回 ok=false 与清晰提示而非 NaN', () => {
  const sr = 24000;
  const pack = Demo.buildDemoPack('en-intonation');
  const refTrack = Core.extractPitchTrack(pack.samples.subarray(0, sr * 2), sr);
  const silentTrack = Core.extractPitchTrack(new Float32Array(sr), sr);
  const res = Core.comparePitchContours(refTrack, silentTrack, 'relative');
  assert.equal(res.ok, false);
  assert.ok(res.diagnosis.includes('未检测到清晰跟读人声'));
});

console.log(`=== 完成：${passed}/8 项声学测试通过 ===`);
