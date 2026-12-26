/**
 * 语调叠影精听复读工坊：零外部音频依赖的共振峰语调示范合成器
 * 开箱内置 3 套精听/跟读示范素材（日语高低音调 / 英语升降调 / 视唱音准阶梯），
 * 直接合成带有清晰语音基频轮廓、共振峰音色与句间停顿的 PCM 波形。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ShadowDemoSynth = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SAMPLE_RATE = 24000;

  /**
   * 简单二阶共振峰滤波器（双线性谐振峰），赋予合成波形近似元音人声的温暖音色
   */
  function applyFormantBank(input, sr, f1, f2) {
    const out = new Float32Array(input.length);
    const runBand = (freq, q, gain) => {
      const w0 = (2 * Math.PI * freq) / sr;
      const alpha = Math.sin(w0) / (2 * q);
      const b0 = alpha;
      const b2 = -alpha;
      const a0 = 1 + alpha;
      const a1 = -2 * Math.cos(w0);
      const a2 = 1 - alpha;
      let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
      for (let i = 0; i < input.length; i++) {
        const x0 = input[i];
        const y0 = (b0 * x0 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
        x2 = x1; x1 = x0; y2 = y1; y1 = y0;
        out[i] += y0 * gain;
      }
    };
    runBand(f1, 4.5, 0.72);
    runBand(f2, 6.0, 0.42);
    // 叠加一点基频直通，保持清晰基频能量便于 YIN 追踪
    for (let i = 0; i < input.length; i++) {
      out[i] = out[i] * 0.72 + input[i] * 0.28;
    }
    return out;
  }

  /**
   * 合成单句由若干音节组成的共振峰语音波形
   * syllables: [{ dur, fStart, fEnd, vowel: [F1, F2], gap }]
   */
  function synthPhrase(syllables, sr) {
    let totalSamples = 0;
    for (const s of syllables) {
      totalSamples += Math.round((s.dur + (s.gap || 0.03)) * sr);
    }
    const raw = new Float32Array(totalSamples);
    let cursor = 0;
    let phase = 0;

    for (const s of syllables) {
      const n = Math.round(s.dur * sr);
      const seg = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const u = i / Math.max(1, n - 1);
        // 余弦平滑频率滑移，贴近真实人类声带运动
        const smoothU = 0.5 - 0.5 * Math.cos(Math.PI * u);
        const f = s.fStart + (s.fEnd - s.fStart) * smoothU;
        // 轻微自然颤音 (5.2 Hz)
        const vib = 1 + 0.004 * Math.sin(2 * Math.PI * 5.2 * (i / sr));
        phase += (2 * Math.PI * f * vib) / sr;
        // 拟声门脉冲谐波（基频 + 2~5次谐波柔和衰减）
        const glottal =
          Math.sin(phase) * 0.62 +
          Math.sin(phase * 2) * 0.34 +
          Math.sin(phase * 3) * 0.18 +
          Math.sin(phase * 4) * 0.09 +
          Math.sin(phase * 5) * 0.04;
        // 平滑起止音包络
        const atk = Math.min(1, i / (sr * 0.025));
        const rel = Math.min(1, (n - 1 - i) / (sr * 0.035));
        seg[i] = glottal * atk * rel * 0.45;
      }
      const v = s.vowel || [650, 1400];
      const shaped = applyFormantBank(seg, sr, v[0], v[1]);
      for (let i = 0; i < n && cursor + i < raw.length; i++) {
        raw[cursor + i] = shaped[i];
      }
      cursor += Math.round((s.dur + (s.gap || 0.03)) * sr);
    }
    return raw;
  }

  const V = {
    a: [730, 1180],
    e: [530, 1840],
    i: [310, 2250],
    o: [490, 920],
    u: [350, 860],
  };

  const DEMO_PACKS = [
    {
      id: 'jp-pitch',
      title: '示范 1：日语高低音调（Pitch Accent）',
      mode: 'relative',
      phrases: [
        {
          note: 'あめ（雨，1型头高 HL） vs あめ（飴，0型平板 LH）',
          hint: '前词高起急降（雨），后词低起平升（飴）',
          syllables: [
            { dur: 0.24, fStart: 255, fEnd: 248, vowel: V.a, gap: 0.02 },
            { dur: 0.28, fStart: 178, fEnd: 168, vowel: V.e, gap: 0.22 },
            { dur: 0.24, fStart: 176, fEnd: 185, vowel: V.a, gap: 0.02 },
            { dur: 0.32, fStart: 238, fEnd: 242, vowel: V.e, gap: 0.05 },
          ],
        },
        {
          note: 'おはようございます（低-高-高-高-降）',
          hint: '第一拍「お」低起，中段稳在高音，句尾「ます」平缓下降',
          syllables: [
            { dur: 0.16, fStart: 175, fEnd: 182, vowel: V.o, gap: 0.01 },
            { dur: 0.20, fStart: 235, fEnd: 242, vowel: V.a, gap: 0.01 },
            { dur: 0.22, fStart: 242, fEnd: 240, vowel: V.o, gap: 0.02 },
            { dur: 0.24, fStart: 236, fEnd: 228, vowel: V.a, gap: 0.02 },
            { dur: 0.24, fStart: 222, fEnd: 186, vowel: V.i, gap: 0.02 },
            { dur: 0.26, fStart: 178, fEnd: 162, vowel: V.u, gap: 0.05 },
          ],
        },
        {
          note: 'にほんご（日本語，平板 0型 LHHH）',
          hint: '「に」低起后一路稳在高平调，不提前掉下来',
          syllables: [
            { dur: 0.18, fStart: 172, fEnd: 180, vowel: V.i, gap: 0.01 },
            { dur: 0.22, fStart: 234, fEnd: 240, vowel: V.o, gap: 0.01 },
            { dur: 0.20, fStart: 240, fEnd: 238, vowel: V.o, gap: 0.01 },
            { dur: 0.30, fStart: 236, fEnd: 232, vowel: V.o, gap: 0.05 },
          ],
        },
        {
          note: 'ほんとうですか？（真的吗？疑问句尾上扬）',
          hint: '前段起伏平稳，最后一个音节「か」迅速上挑',
          syllables: [
            { dur: 0.20, fStart: 185, fEnd: 228, vowel: V.o, gap: 0.01 },
            { dur: 0.24, fStart: 230, fEnd: 226, vowel: V.o, gap: 0.02 },
            { dur: 0.20, fStart: 214, fEnd: 196, vowel: V.e, gap: 0.02 },
            { dur: 0.32, fStart: 196, fEnd: 292, vowel: V.a, gap: 0.05 },
          ],
        },
      ],
    },
    {
      id: 'en-intonation',
      title: '示范 2：英语重音节奏与升降调',
      mode: 'relative',
      phrases: [
        {
          note: 'Really? Are you sure about that?（一般疑问升调）',
          hint: '先扬后落再在句尾果断抬高，感受升调曲线',
          syllables: [
            { dur: 0.32, fStart: 165, fEnd: 252, vowel: V.i, gap: 0.14 },
            { dur: 0.20, fStart: 178, fEnd: 184, vowel: V.a, gap: 0.02 },
            { dur: 0.26, fStart: 215, fEnd: 205, vowel: V.u, gap: 0.02 },
            { dur: 0.24, fStart: 186, fEnd: 192, vowel: V.a, gap: 0.02 },
            { dur: 0.34, fStart: 194, fEnd: 278, vowel: V.a, gap: 0.05 },
          ],
        },
        {
          note: 'I think that is a GREAT idea.（聚焦重音峰 + 陈述降调）',
          hint: '重音落在 GREAT 达到全句最高峰，随后平稳收落',
          syllables: [
            { dur: 0.22, fStart: 172, fEnd: 182, vowel: V.a, gap: 0.02 },
            { dur: 0.22, fStart: 186, fEnd: 190, vowel: V.i, gap: 0.02 },
            { dur: 0.34, fStart: 228, fEnd: 268, vowel: V.e, gap: 0.02 },
            { dur: 0.26, fStart: 224, fEnd: 185, vowel: V.i, gap: 0.02 },
            { dur: 0.30, fStart: 182, fEnd: 145, vowel: V.a, gap: 0.05 },
          ],
        },
        {
          note: 'Wait a minute, let me check.（逗号半扬 + 句末收降）',
          hint: '逗号处小幅度微挑，后半句自然下降收尾',
          syllables: [
            { dur: 0.24, fStart: 210, fEnd: 235, vowel: V.e, gap: 0.02 },
            { dur: 0.26, fStart: 192, fEnd: 212, vowel: V.i, gap: 0.14 },
            { dur: 0.22, fStart: 195, fEnd: 202, vowel: V.e, gap: 0.02 },
            { dur: 0.32, fStart: 204, fEnd: 152, vowel: V.e, gap: 0.05 },
          ],
        },
      ],
    },
    {
      id: 'vocal-pitch',
      title: '示范 3：视唱练耳音高阶梯（绝对音准）',
      mode: 'absolute',
      phrases: [
        {
          note: 'C4 - D4 - E4 - G4 - E4（五声上行回落）',
          hint: '切至「绝对音准」模式，试着跟唱每阶音高对齐蓝线',
          syllables: [
            { dur: 0.34, fStart: 261.63, fEnd: 261.63, vowel: V.a, gap: 0.03 },
            { dur: 0.34, fStart: 293.66, fEnd: 293.66, vowel: V.e, gap: 0.03 },
            { dur: 0.34, fStart: 329.63, fEnd: 329.63, vowel: V.i, gap: 0.03 },
            { dur: 0.38, fStart: 392.00, fEnd: 392.00, vowel: V.o, gap: 0.03 },
            { dur: 0.42, fStart: 329.63, fEnd: 329.63, vowel: V.a, gap: 0.05 },
          ],
        },
        {
          note: 'C4 - E4 - G4 - C5（大三和弦琶音）',
          hint: '大三度、纯五度到高八度稳住气息不偏低',
          syllables: [
            { dur: 0.36, fStart: 261.63, fEnd: 261.63, vowel: V.a, gap: 0.03 },
            { dur: 0.36, fStart: 329.63, fEnd: 329.63, vowel: V.e, gap: 0.03 },
            { dur: 0.36, fStart: 392.00, fEnd: 392.00, vowel: V.o, gap: 0.03 },
            { dur: 0.50, fStart: 523.25, fEnd: 523.25, vowel: V.a, gap: 0.05 },
          ],
        },
      ],
    },
  ];

  /**
   * 合成整套示范音频，返回完整单声道 PCM、采样率及精准预标注句子列表
   */
  function buildDemoPack(packId) {
    const pack = DEMO_PACKS.find((p) => p.id === packId) || DEMO_PACKS[0];
    const pauseSec = 0.65;
    const pauseSamples = Math.round(pauseSec * SAMPLE_RATE);
    const leadSamples = Math.round(0.25 * SAMPLE_RATE);

    const chunks = [new Float32Array(leadSamples)];
    const segments = [];
    let cursor = leadSamples;

    pack.phrases.forEach((ph) => {
      const wav = synthPhrase(ph.syllables, SAMPLE_RATE);
      const start = Math.max(0, (cursor / SAMPLE_RATE) - 0.06);
      const end = (cursor + wav.length) / SAMPLE_RATE + 0.06;
      segments.push({
        start: Number(start.toFixed(3)),
        end: Number(end.toFixed(3)),
        note: ph.note,
        hint: ph.hint,
      });
      chunks.push(wav);
      chunks.push(new Float32Array(pauseSamples));
      cursor += wav.length + pauseSamples;
    });

    const totalLen = chunks.reduce((acc, c) => acc + c.length, 0);
    const pcm = new Float32Array(totalLen);
    let pos = 0;
    for (const c of chunks) {
      pcm.set(c, pos);
      pos += c.length;
    }

    return {
      id: pack.id,
      title: pack.title,
      mode: pack.mode,
      sampleRate: SAMPLE_RATE,
      samples: pcm,
      presetSegments: segments,
    };
  }

  /**
   * 基于原声基频轨迹生成可控“跨男女声/带轻微句尾偏差”的模拟跟读 PCM，
   * 方便无麦克风设备或首次体验时直接检验跨音域归一化叠影与诊断能力
   */
  function synthesizeMockFromTrack(refTrack, sampleRate, opts) {
    const cfg = Object.assign({
      pitchShiftSemi: -7.0,   // 整体降 7 半音（模拟低沉男声跟读高音女声）
      tailDriftSemi: -1.4,    // 模拟句尾略微没抬够的小偏差
      speedFactor: 1.04,      // 语速微调
    }, opts || {});

    const sr = sampleRate || SAMPLE_RATE;
    const pts = refTrack.points || [];
    const dur = Math.max(0.4, (refTrack.duration || 1.2) / cfg.speedFactor);
    const total = Math.round(dur * sr);
    const raw = new Float32Array(total);
    if (pts.length < 2) return raw;

    const t0 = pts[0].t;
    const tSpan = Math.max(0.1, pts[pts.length - 1].t - t0);
    let phase = 0;

    for (let i = 0; i < total; i++) {
      const u = i / total;
      const idxF = u * (pts.length - 1);
      const lo = Math.floor(idxF);
      const hi = Math.min(pts.length - 1, lo + 1);
      const frac = idxF - lo;
      const pLo = pts[lo];
      const pHi = pts[hi];

      if (!Number.isFinite(pLo.midi) || !Number.isFinite(pHi.midi)) continue;
      let midi = pLo.midi + (pHi.midi - pLo.midi) * frac + cfg.pitchShiftSemi;
      // 后 30% 加入轻微可控语调漂移
      if (u > 0.70) {
        midi += cfg.tailDriftSemi * ((u - 0.70) / 0.30);
      }
      const hz = Math.max(82, Math.min(520, 440 * Math.pow(2, (midi - 69) / 12)));
      phase += (2 * Math.PI * hz) / sr;
      const amp = Math.min(0.42, Math.max(0.12, (pLo.rms + pHi.rms) * 1.1));
      const env = Math.min(1, i / (sr * 0.03), (total - 1 - i) / (sr * 0.04));
      raw[i] = (Math.sin(phase) * 0.65 + Math.sin(phase * 2) * 0.25 + Math.sin(phase * 3) * 0.1) * amp * env;
    }
    return applyFormantBank(raw, sr, 580, 1450);
  }

  /**
   * 按日语 Mora 拍数组与高低音调数组 ('H' / 'L') 实时合成标准声调曲线波形，
   * 支持从「日语高低音调器」一键送入「精听主舞台」进行真实开口跟读与叠影打分！
   */
  function buildCustomPitchPractice(label, morae, levels, particleLevel, hint) {
    const HIGH_HZ = 250;
    const LOW_HZ = 178;
    const vowelByMora = (m) => {
      if (/[あかさたなはまやらわがざだばぱゃァカサタナハマヤラワガザダバパャ]$/.test(m)) return V.a;
      if (/[いきしちにひみりぎじぢびぴィキシチニヒミリギジヂビピ]$/.test(m)) return V.i;
      if (/[うくすつぬふむゆるぐずづぶぷゅゥクスツヌフムユルグズヅブプュ]$/.test(m)) return V.u;
      if (/[えけせてねへめれげぜでべぺェケセテネヘメレゲゼデベペ]$/.test(m)) return V.e;
      return V.o;
    };

    const syllables = [];
    for (let i = 0; i < morae.length; i++) {
      const m = morae[i];
      const lv = levels[i] === 'H' ? HIGH_HZ : LOW_HZ;
      const nextLv = i + 1 < levels.length ? (levels[i + 1] === 'H' ? HIGH_HZ : LOW_HZ) : lv;
      // 促音っ停顿无声，独立留出清晰顿挫间隙
      if (m === 'っ' || m === 'ッ') {
        syllables.push({ dur: 0.04, fStart: lv, fEnd: lv, vowel: V.u, gap: 0.14 });
      } else {
        syllables.push({
          dur: 0.21,
          fStart: lv,
          fEnd: lv * 0.92 + nextLv * 0.08,
          vowel: vowelByMora(m),
          gap: 0.015,
        });
      }
    }
    // 若传入后续助词「が」的高低，追加一拍尾音清晰体现尾高 vs 平板差异
    if (particleLevel) {
      const pHz = particleLevel === 'H' ? HIGH_HZ : LOW_HZ;
      syllables.push({ dur: 0.22, fStart: pHz, fEnd: pHz * 0.96, vowel: V.a, gap: 0.04 });
    }

    const lead = new Float32Array(Math.round(0.20 * SAMPLE_RATE));
    const body = synthPhrase(syllables, SAMPLE_RATE);
    const tail = new Float32Array(Math.round(0.28 * SAMPLE_RATE));
    const pcm = new Float32Array(lead.length + body.length + tail.length);
    pcm.set(lead, 0);
    pcm.set(body, lead.length);
    pcm.set(tail, lead.length + body.length);

    return {
      id: `jp-pitch-custom:${morae.join('')}`,
      title: `日语声调精练：${label}`,
      mode: 'relative',
      sampleRate: SAMPLE_RATE,
      samples: pcm,
      presetSegments: [{
        start: 0.12,
        end: Number(((lead.length + body.length) / SAMPLE_RATE + 0.08).toFixed(3)),
        note: `${label}（${morae.join(' / ')}${particleLevel ? ' + が' : ''}）`,
        hint: hint || '跟着红色原声台阶曲线开口跟读，看你的绿色曲线是否同步升降',
      }],
    };
  }

  return {
    DEMO_PACKS,
    buildDemoPack,
    synthesizeMockFromTrack,
    buildCustomPitchPractice,
  };
});
