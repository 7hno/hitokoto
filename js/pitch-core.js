/**
 * 语调叠影精听复读工坊：核心声学信号处理与语调比对引擎（纯 JS，零依赖）
 * 包含：
 * 1. 自适应能量停顿自动切句（VAD Auto Segmentation）
 * 2. 高精度 YIN 基频提取（CMNDF + 抛物线插值 + 中值平滑）
 * 3. 跨男女声半音归一化与带约束 DTW 语调叠影比对评分 + 中文口语诊断
 * 4. 16-bit PCM WAV 切片编码与 Anki UTF-8 CSV 卡片导出
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ShadowPitchCore = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

  function hzToMidi(hz) {
    if (!hz || hz <= 0) return NaN;
    return 69 + 12 * Math.log2(hz / 440);
  }

  function midiToNoteName(midi) {
    if (!Number.isFinite(midi)) return '--';
    const r = Math.round(midi);
    const name = NOTE_NAMES[((r % 12) + 12) % 12];
    const oct = Math.floor(r / 12) - 1;
    return `${name}${oct}`;
  }

  function median(arr) {
    if (!arr || arr.length === 0) return NaN;
    const s = arr.slice().sort((a, b) => a - b);
    const mid = Math.floor(s.length / 2);
    return s.length % 2 === 1 ? s[mid] : 0.5 * (s[mid - 1] + s[mid]);
  }

  function formatTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) return '00:00.0';
    const m = Math.floor(sec / 60);
    const s = sec - m * 60;
    const mStr = String(m).padStart(2, '0');
    const sStr = s.toFixed(1).padStart(4, '0');
    return `${mStr}:${sStr}`;
  }

  /**
   * 降采样单声道波形包络（用于快速高清绘制波形图）
   */
  function buildWaveformPeaks(samples, numBuckets) {
    const n = samples.length;
    const count = Math.max(1, Math.min(numBuckets, n));
    const peaks = new Float32Array(count);
    const step = n / count;
    for (let i = 0; i < count; i++) {
      const start = Math.floor(i * step);
      const end = Math.min(n, Math.floor((i + 1) * step) + 1);
      let maxAbs = 0;
      for (let j = start; j < end; j++) {
        const a = Math.abs(samples[j]);
        if (a > maxAbs) maxAbs = a;
      }
      peaks[i] = maxAbs;
    }
    return peaks;
  }

  /**
   * 1. 自动能量停顿切句（VAD Auto Pause Segmentation）
   * @param {Float32Array} samples 单声道音频 PCM
   * @param {number} sampleRate 采样率
   * @param {object} opts { sensitivity(0..1), minPauseSec, minSegSec, maxSegSec }
   */
  function autoSegmentAudio(samples, sampleRate, opts) {
    const cfg = Object.assign({
      sensitivity: 0.55,   // 0=保守少切, 1=灵敏多切
      minPauseSec: 0.30,   // 判定句间停顿的最短静音时长
      minSegSec: 0.42,     // 过滤极短噪声的最短句长
      maxSegSec: 12.0,     // 超过此时长自动在局部最静处辅助切分
      padSec: 0.08,        // 句首尾呼吸缓冲
    }, opts || {});

    const duration = samples.length / sampleRate;
    if (duration <= 0.1) return [];

    const frameLen = Math.max(128, Math.round(sampleRate * 0.02));
    const hopLen = Math.max(64, Math.round(sampleRate * 0.01));
    const numFrames = Math.max(1, Math.floor((samples.length - frameLen) / hopLen) + 1);
    const rms = new Float32Array(numFrames);

    for (let f = 0; f < numFrames; f++) {
      const base = f * hopLen;
      let sum = 0;
      for (let i = 0; i < frameLen; i++) {
        const v = samples[base + i];
        sum += v * v;
      }
      rms[f] = Math.sqrt(sum / frameLen);
    }

    // 自适应阈值：结合 15% 低位底噪与 90% 语音高位能量
    const sorted = Array.from(rms).sort((a, b) => a - b);
    const noiseFloor = sorted[Math.floor(sorted.length * 0.15)] || 0;
    const speechPeak = sorted[Math.floor(sorted.length * 0.92)] || 0.05;
    if (speechPeak < 1e-4) {
      return [{ start: 0, end: duration }];
    }

    // sensitivity 越高，静音门槛越高（更容易切开），同时最小停顿更短
    const relRatio = 0.04 + cfg.sensitivity * 0.14;
    const threshold = Math.max(noiseFloor * 1.8 + 0.002, noiseFloor + (speechPeak - noiseFloor) * relRatio);
    const minPauseFrames = Math.max(4, Math.round((cfg.minPauseSec * (1.35 - cfg.sensitivity * 0.65)) / (hopLen / sampleRate)));
    const minSegFrames = Math.max(6, Math.round(cfg.minSegSec / (hopLen / sampleRate)));

    // 标记有效发声帧并做短暂间隙桥接
    const active = new Uint8Array(numFrames);
    for (let i = 0; i < numFrames; i++) {
      active[i] = rms[i] >= threshold ? 1 : 0;
    }

    let i = 0;
    while (i < numFrames) {
      if (active[i] === 0) {
        let j = i;
        while (j < numFrames && active[j] === 0) j++;
        // 两端都是声音且中间静音短于最小停顿，视为句内气口，连接成同一句
        if (i > 0 && j < numFrames && (j - i) < minPauseFrames) {
          for (let k = i; k < j; k++) active[k] = 1;
        }
        i = j;
      } else {
        i++;
      }
    }

    // 提取连续段
    const rawSegs = [];
    i = 0;
    while (i < numFrames) {
      if (active[i] === 1) {
        let j = i;
        while (j < numFrames && active[j] === 1) j++;
        if ((j - i) >= minSegFrames) {
          const sSec = Math.max(0, (i * hopLen) / sampleRate - cfg.padSec);
          const eSec = Math.min(duration, ((j * hopLen + frameLen) / sampleRate) + cfg.padSec);
          rawSegs.push({ start: sSec, end: eSec });
        }
        i = j;
      } else {
        i++;
      }
    }

    if (rawSegs.length === 0) {
      return [{ start: 0, end: duration }];
    }

    // 防止相邻两句因 pad 重叠，居中切分边界
    for (let s = 1; s < rawSegs.length; s++) {
      if (rawSegs[s].start < rawSegs[s - 1].end) {
        const mid = 0.5 * (rawSegs[s - 1].end + rawSegs[s].start);
        rawSegs[s - 1].end = mid;
        rawSegs[s].start = mid;
      }
    }

    // 若存在超过 maxSegSec 的超长无停顿段，在局部能量谷底智能切分
    const finalSegs = [];
    for (const seg of rawSegs) {
      splitLongSegment(seg, rms, hopLen, sampleRate, cfg.maxSegSec, finalSegs);
    }
    return finalSegs;
  }

  function splitLongSegment(seg, rms, hopLen, sampleRate, maxSegSec, out) {
    if (seg.end - seg.start <= maxSegSec) {
      out.push({ start: Number(seg.start.toFixed(3)), end: Number(seg.end.toFixed(3)) });
      return;
    }
    // 在中间 35%..65% 范围内寻找能量最低点作为自然断点
    const midLo = seg.start + (seg.end - seg.start) * 0.35;
    const midHi = seg.start + (seg.end - seg.start) * 0.65;
    const fLo = Math.max(0, Math.floor((midLo * sampleRate) / hopLen));
    const fHi = Math.min(rms.length - 1, Math.ceil((midHi * sampleRate) / hopLen));
    let bestF = Math.floor((fLo + fHi) / 2);
    let minVal = Infinity;
    for (let f = fLo; f <= fHi; f++) {
      if (rms[f] < minVal) {
        minVal = rms[f];
        bestF = f;
      }
    }
    const splitT = (bestF * hopLen) / sampleRate;
    splitLongSegment({ start: seg.start, end: splitT }, rms, hopLen, sampleRate, maxSegSec, out);
    splitLongSegment({ start: splitT, end: seg.end }, rms, hopLen, sampleRate, maxSegSec, out);
  }

  /**
   * 2. YIN 单帧基频检测（带 CMNDF 与抛物线精修）
   */
  function yinDetectFrame(frame, sampleRate, minFreq, maxFreq, yinThreshold) {
    const W = Math.floor(frame.length / 2);
    const minTau = Math.max(2, Math.floor(sampleRate / maxFreq));
    const maxTau = Math.min(W - 2, Math.ceil(sampleRate / minFreq));
    if (maxTau <= minTau) return { hz: 0, conf: 0 };

    // 能量门限跳过静音
    let energy = 0;
    for (let i = 0; i < frame.length; i++) energy += frame[i] * frame[i];
    const rmsVal = Math.sqrt(energy / frame.length);
    if (rmsVal < 0.008) return { hz: 0, conf: 0 };

    const diff = new Float32Array(maxTau + 1);
    const cmndf = new Float32Array(maxTau + 1);
    cmndf[0] = 1;
    let runningSum = 0;

    for (let tau = 1; tau <= maxTau; tau++) {
      let sum = 0;
      for (let j = 0; j < W; j++) {
        const d = frame[j] - frame[j + tau];
        sum += d * d;
      }
      diff[tau] = sum;
      runningSum += sum;
      cmndf[tau] = runningSum > 1e-12 ? (sum * tau) / runningSum : 1;
    }

    // 寻找第一个低于阈值的局部谷底
    let bestTau = -1;
    const thresh = yinThreshold || 0.16;
    for (let tau = minTau; tau < maxTau; tau++) {
      if (cmndf[tau] < thresh) {
        while (tau + 1 < maxTau && cmndf[tau + 1] < cmndf[tau]) tau++;
        bestTau = tau;
        break;
      }
    }

    // 兜底：若都略高于严格阈值，取全局最清晰谷底（要求 < 0.28）
    if (bestTau === -1) {
      let minC = 0.28;
      for (let tau = minTau; tau < maxTau; tau++) {
        if (cmndf[tau] < minC && cmndf[tau] <= cmndf[tau - 1] && cmndf[tau] <= cmndf[tau + 1]) {
          minC = cmndf[tau];
          bestTau = tau;
        }
      }
    }

    if (bestTau === -1) return { hz: 0, conf: 0 };

    // 抛物线插值提高频率精度
    let betterTau = bestTau;
    if (bestTau > 1 && bestTau < maxTau) {
      const s0 = cmndf[bestTau - 1];
      const s1 = cmndf[bestTau];
      const s2 = cmndf[bestTau + 1];
      const denom = 2 * s1 - s2 - s0;
      if (Math.abs(denom) > 1e-12) {
        const delta = 0.5 * (s2 - s0) / denom;
        if (Math.abs(delta) < 1) betterTau = bestTau + delta;
      }
    }

    const hz = sampleRate / betterTau;
    if (hz < minFreq || hz > maxFreq) return { hz: 0, conf: 0 };
    return { hz, conf: Math.max(0, 1 - cmndf[bestTau]) };
  }

  /**
   * 提取一段音频的平滑语调基频轨迹
   * 返回 { points: [{ t, hz, midi, relSemi, rms }], medianMidi, duration, voicedRatio }
   */
  function extractPitchTrack(samples, sampleRate, opts) {
    const cfg = Object.assign({
      minFreq: 75,
      maxFreq: 580,
      frameSec: 0.04,
      hopSec: 0.015,
      yinThreshold: 0.16,
      startOffsetSec: 0,
    }, opts || {});

    // 若采样率过高（如 48kHz），自动 2x 抽取至 ~24kHz 加速 YIN 4倍且无损人声基频精度
    let workSamples = samples;
    let workRate = sampleRate;
    if (sampleRate >= 40000) {
      const halfLen = Math.floor(samples.length / 2);
      workSamples = new Float32Array(halfLen);
      for (let i = 0; i < halfLen; i++) {
        workSamples[i] = 0.5 * (samples[i * 2] + samples[i * 2 + 1]);
      }
      workRate = sampleRate / 2;
    }

    const frameLen = Math.max(256, Math.round(workRate * cfg.frameSec));
    const hopLen = Math.max(64, Math.round(workRate * cfg.hopSec));
    const numFrames = Math.max(0, Math.floor((workSamples.length - frameLen) / hopLen) + 1);

    // 动态音量底噪门限（屏蔽麦克风轻微底噪）
    const frameRms = new Float32Array(numFrames);
    let maxRms = 0;
    for (let f = 0; f < numFrames; f++) {
      const base = f * hopLen;
      let sum = 0;
      for (let i = 0; i < frameLen; i++) {
        const v = workSamples[base + i];
        sum += v * v;
      }
      const r = Math.sqrt(sum / frameLen);
      frameRms[f] = r;
      if (r > maxRms) maxRms = r;
    }
    const rmsGate = Math.max(0.006, maxRms * 0.075);

    const rawMidis = new Float32Array(numFrames);
    const points = new Array(numFrames);
    const frameBuf = new Float32Array(frameLen);

    for (let f = 0; f < numFrames; f++) {
      const base = f * hopLen;
      const t = cfg.startOffsetSec + (base + frameLen * 0.5) / workRate;
      if (frameRms[f] < rmsGate) {
        rawMidis[f] = NaN;
        points[f] = { t, hz: 0, midi: NaN, relSemi: NaN, rms: frameRms[f] };
        continue;
      }
      for (let i = 0; i < frameLen; i++) frameBuf[i] = workSamples[base + i];
      const det = yinDetectFrame(frameBuf, workRate, cfg.minFreq, cfg.maxFreq, cfg.yinThreshold);
      if (det.hz > 0) {
        const m = hzToMidi(det.hz);
        rawMidis[f] = m;
        points[f] = { t, hz: det.hz, midi: m, relSemi: NaN, rms: frameRms[f] };
      } else {
        rawMidis[f] = NaN;
        points[f] = { t, hz: 0, midi: NaN, relSemi: NaN, rms: frameRms[f] };
      }
    }

    // 孤立单帧杂点剔除 + 5点中值平滑（有效压制八度误跳与毛刺）
    const smoothMidis = new Float32Array(numFrames);
    for (let i = 0; i < numFrames; i++) {
      if (!Number.isFinite(rawMidis[i])) {
        smoothMidis[i] = NaN;
        continue;
      }
      const win = [];
      for (let k = -2; k <= 2; k++) {
        const idx = i + k;
        if (idx >= 0 && idx < numFrames && Number.isFinite(rawMidis[idx])) {
          win.push(rawMidis[idx]);
        }
      }
      smoothMidis[i] = win.length >= 2 ? median(win) : NaN;
    }

    // 轻度均值滤波使语调曲线更丝滑自然
    const voicedList = [];
    for (let i = 0; i < numFrames; i++) {
      if (!Number.isFinite(smoothMidis[i])) {
        points[i].midi = NaN;
        points[i].hz = 0;
        continue;
      }
      let acc = smoothMidis[i] * 2;
      let wSum = 2;
      if (i > 0 && Number.isFinite(smoothMidis[i - 1]) && Math.abs(smoothMidis[i - 1] - smoothMidis[i]) < 5) {
        acc += smoothMidis[i - 1];
        wSum += 1;
      }
      if (i + 1 < numFrames && Number.isFinite(smoothMidis[i + 1]) && Math.abs(smoothMidis[i + 1] - smoothMidis[i]) < 5) {
        acc += smoothMidis[i + 1];
        wSum += 1;
      }
      const sm = acc / wSum;
      points[i].midi = sm;
      points[i].hz = 440 * Math.pow(2, (sm - 69) / 12);
      voicedList.push(sm);
    }

    const medMidi = voicedList.length > 0 ? median(voicedList) : 60;
    for (let i = 0; i < numFrames; i++) {
      if (Number.isFinite(points[i].midi)) {
        points[i].relSemi = points[i].midi - medMidi;
      }
    }

    return {
      points,
      medianMidi: medMidi,
      duration: samples.length / sampleRate,
      voicedRatio: numFrames > 0 ? voicedList.length / numFrames : 0,
    };
  }

  /**
   * 3. 带约束 DTW 语调叠影比对与口语诊断
   * 支持两种模式：
   * - relative（默认，外语口语跟读）：各自减去中位音高，跨男女声只比抑扬顿挫走势与相对起伏
   * - absolute（练歌，音准模式）：直接对比绝对半音音高
   */
  function comparePitchContours(refTrack, userTrack, mode) {
    const compareMode = mode === 'absolute' ? 'absolute' : 'relative';
    const key = compareMode === 'absolute' ? 'midi' : 'relSemi';

    const refVoiced = [];
    refTrack.points.forEach((p, idx) => {
      if (Number.isFinite(p[key])) refVoiced.push({ idx, t: p.t, v: p[key] });
    });

    const userVoiced = [];
    userTrack.points.forEach((p, idx) => {
      if (Number.isFinite(p[key])) userVoiced.push({ idx, t: p.t, v: p[key] });
    });

    if (refVoiced.length < 4) {
      return {
        ok: false,
        score: 0,
        maeSemi: NaN,
        correlation: 0,
        speedRatio: 1,
        diagnosis: '原声片段有效人声太短，请微调 AB 选区再试',
        alignedPoints: [],
      };
    }

    if (userVoiced.length < 4) {
      return {
        ok: false,
        score: 0,
        maeSemi: NaN,
        correlation: 0,
        speedRatio: 1,
        diagnosis: '未检测到清晰跟读人声，请靠近麦克风重新录制',
        alignedPoints: [],
      };
    }

    // 有效发声时长比（剔除首尾静音后的真实语速比）
    const refSpan = Math.max(0.08, refVoiced[refVoiced.length - 1].t - refVoiced[0].t);
    const userSpan = Math.max(0.08, userVoiced[userVoiced.length - 1].t - userVoiced[0].t);
    const speedRatio = refSpan / userSpan; // >1 表示用户说得偏快，<1 偏慢

    // 均匀重采样至固定网格（最多 96 点）以兼顾高精度与毫秒级 DTW 性能
    const M = Math.min(96, Math.max(24, refVoiced.length));
    const N = Math.min(96, Math.max(24, userVoiced.length));
    const rSeq = resampleVoiced(refVoiced, M);
    const uSeq = resampleVoiced(userVoiced, N);

    // Sakoe-Chiba 带宽限制 DTW（允许局部 ±28% 语速弹性）
    const band = Math.max(8, Math.ceil(Math.max(M, N) * 0.28));
    const INF = 1e12;
    const dp = Array.from({ length: M }, () => new Float64Array(N).fill(INF));
    const back = Array.from({ length: M }, () => new Int8Array(N)); // 1=diag, 2=up, 3=left

    dp[0][0] = Math.abs(rSeq[0].v - uSeq[0].v);
    for (let i = 0; i < M; i++) {
      const centerJ = Math.round((i * (N - 1)) / Math.max(1, M - 1));
      const jLo = Math.max(0, centerJ - band);
      const jHi = Math.min(N - 1, centerJ + band);
      for (let j = jLo; j <= jHi; j++) {
        if (i === 0 && j === 0) continue;
        const cost = Math.abs(rSeq[i].v - uSeq[j].v);
        let best = INF;
        let dir = 0;
        if (i > 0 && j > 0 && dp[i - 1][j - 1] < best) {
          best = dp[i - 1][j - 1];
          dir = 1;
        }
        if (i > 0 && dp[i - 1][j] + 0.15 < best) {
          best = dp[i - 1][j] + 0.15;
          dir = 2;
        }
        if (j > 0 && dp[i][j - 1] + 0.15 < best) {
          best = dp[i][j - 1] + 0.15;
          dir = 3;
        }
        dp[i][j] = cost + best;
        back[i][j] = dir;
      }
    }

    // 回溯对齐路径，将用户语调投影回原声时间轴
    const path = [];
    let ci = M - 1;
    let cj = N - 1;
    while (ci > 0 || cj > 0) {
      path.push([ci, cj]);
      const d = back[ci][cj];
      if (d === 1) { ci--; cj--; }
      else if (d === 2) { ci--; }
      else if (d === 3) { cj--; }
      else break;
    }
    path.push([0, 0]);
    path.reverse();

    // 按原声采样点聚合对应的用户语调值
    const sumByI = new Float64Array(M);
    const cntByI = new Uint16Array(M);
    for (const [pi, pj] of path) {
      sumByI[pi] += uSeq[pj].v;
      cntByI[pi] += 1;
    }

    const alignedPoints = [];
    const rVals = [];
    const uVals = [];
    let absErrSum = 0;

    for (let i = 0; i < M; i++) {
      const uv = cntByI[i] > 0 ? sumByI[i] / cntByI[i] : uSeq[Math.min(N - 1, Math.round((i * N) / M))].v;
      const rv = rSeq[i].v;
      const diff = uv - rv;
      absErrSum += Math.abs(diff);
      rVals.push(rv);
      uVals.push(uv);
      alignedPoints.push({
        t: rSeq[i].t,
        refVal: rv,
        userVal: uv,
        diff,
      });
    }

    const maeSemi = absErrSum / M;
    const corr = pearsonCorr(rVals, uVals);

    // 综合打分（0..100）：半音误差占 58%、语调走势相关性占 30%、语速匹配占 12%
    const errScore = Math.max(0, 100 * Math.exp(-maeSemi / 3.4));
    const corrScore = Math.max(0, Math.min(100, (corr + 0.25) / 1.25 * 100));
    const speedErr = Math.abs(Math.log(Math.max(0.4, Math.min(2.5, speedRatio))));
    const speedScore = Math.max(0, 100 * Math.exp(-speedErr * 2.2));
    const totalScore = Math.round(Math.max(5, Math.min(100, errScore * 0.58 + corrScore * 0.30 + speedScore * 0.12)));

    const diagnosis = buildDiagnosis(alignedPoints, totalScore, maeSemi, corr, speedRatio, compareMode);

    return {
      ok: true,
      mode: compareMode,
      score: totalScore,
      maeSemi: Number(maeSemi.toFixed(2)),
      correlation: Number(corr.toFixed(2)),
      speedRatio: Number(speedRatio.toFixed(2)),
      diagnosis,
      alignedPoints,
    };
  }

  function resampleVoiced(arr, targetN) {
    const out = new Array(targetN);
    const last = arr.length - 1;
    for (let i = 0; i < targetN; i++) {
      const pos = targetN === 1 ? 0 : (i / (targetN - 1)) * last;
      const lo = Math.floor(pos);
      const hi = Math.min(last, lo + 1);
      const frac = pos - lo;
      out[i] = {
        t: arr[lo].t + (arr[hi].t - arr[lo].t) * frac,
        v: arr[lo].v + (arr[hi].v - arr[lo].v) * frac,
      };
    }
    return out;
  }

  function pearsonCorr(xs, ys) {
    const n = xs.length;
    if (n < 2) return 0;
    let mx = 0;
    let my = 0;
    for (let i = 0; i < n; i++) { mx += xs[i]; my += ys[i]; }
    mx /= n;
    my /= n;
    let num = 0;
    let dx = 0;
    let dy = 0;
    for (let i = 0; i < n; i++) {
      const a = xs[i] - mx;
      const b = ys[i] - my;
      num += a * b;
      dx += a * a;
      dy += b * b;
    }
    // 若原声与跟读本身都是平稳直音（方差极小），视为走势一致
    if (dx < 0.15 && dy < 0.15) return 0.9;
    if (dx < 1e-6 || dy < 1e-6) return 0;
    return num / Math.sqrt(dx * dy);
  }

  function buildDiagnosis(pts, score, mae, corr, speedRatio, mode) {
    const notes = [];
    const n = pts.length;
    const third = Math.max(1, Math.floor(n / 3));

    // 分前/中/尾三段统计误差方向
    let headBias = 0;
    let midBias = 0;
    let tailBias = 0;
    let tailAbs = 0;
    for (let i = 0; i < n; i++) {
      if (i < third) headBias += pts[i].diff;
      else if (i < n - third) midBias += pts[i].diff;
      else {
        tailBias += pts[i].diff;
        tailAbs += Math.abs(pts[i].diff);
      }
    }
    headBias /= third;
    midBias /= Math.max(1, n - 2 * third);
    tailBias /= third;
    tailAbs /= third;

    if (score >= 88) {
      notes.push(mode === 'absolute' ? '音准与起伏非常贴合' : '语调起伏高度贴合原声');
    } else if (corr < 0.35) {
      notes.push('整体抑扬走势与原声差异明显，注意句中重音峰与高低拐点');
    } else if (tailAbs > 1.8) {
      notes.push(tailBias < 0 ? '句尾语调偏低（建议尾音再抬高些）' : '句尾语调偏高（注意句末自然下落）');
    } else if (Math.abs(headBias) > 1.8) {
      notes.push(headBias > 0 ? '起调略偏高，开头可放松压低半音' : '起调略偏低，开头可更饱满抬起');
    } else if (Math.abs(midBias) > 1.6) {
      notes.push(midBias < 0 ? '中段重音峰值不够突出' : '中段起伏偏夸张，可稍微收平');
    } else {
      notes.push(`平均偏差约 ${mae.toFixed(1)} 半音，可多听两遍细抠拐点`);
    }

    if (speedRatio > 1.18) notes.push(`语速偏快 ${Math.round((speedRatio - 1) * 100)}%`);
    else if (speedRatio < 0.84) notes.push(`语速偏慢 ${Math.round((1 - speedRatio) * 100)}%`);

    return notes.join('；');
  }

  /**
   * 4. 纯前端 16-bit PCM 单声道 WAV 编码器（导出单句切片直接塞进 Anki）
   */
  function encodeWav16(samples, sampleRate) {
    const numSamples = samples.length;
    const buffer = new ArrayBuffer(44 + numSamples * 2);
    const view = new DataView(buffer);

    function writeStr(offset, str) {
      for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
    }

    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + numSamples * 2, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);       // PCM chunk size
    view.setUint16(20, 1, true);        // PCM format
    view.setUint16(22, 1, true);        // Mono
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, numSamples * 2, true);

    let offset = 44;
    for (let i = 0; i < numSamples; i++) {
      const s = Math.max(-1, Math.min(1, samples[i]));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      offset += 2;
    }
    return new Uint8Array(buffer);
  }

  /**
   * 纯 JS 16-bit PCM WAV 解码器（支持单声道/双声道及任意扩展块，绕开 AudioContext 硬件挂起）
   * 非 16-bit PCM WAV 返回 null，由调用方回退至 Web Audio decodeAudioData
   */
  function decodeWav16(arrayBuffer) {
    if (!arrayBuffer || arrayBuffer.byteLength < 44) return null;
    const view = new DataView(arrayBuffer);
    const readStr = (off) => String.fromCharCode(
      view.getUint8(off), view.getUint8(off + 1), view.getUint8(off + 2), view.getUint8(off + 3)
    );
    if (readStr(0) !== 'RIFF' || readStr(8) !== 'WAVE') return null;

    let audioFormat = 0;
    let numChannels = 0;
    let sampleRate = 0;
    let bitsPerSample = 0;
    let dataOffset = -1;
    let dataSize = 0;

    let pos = 12;
    while (pos + 8 <= arrayBuffer.byteLength) {
      const id = readStr(pos);
      const size = view.getUint32(pos + 4, true);
      const bodyStart = pos + 8;
      if (id === 'fmt ' && bodyStart + 16 <= arrayBuffer.byteLength) {
        audioFormat = view.getUint16(bodyStart, true);
        numChannels = view.getUint16(bodyStart + 2, true);
        sampleRate = view.getUint32(bodyStart + 4, true);
        bitsPerSample = view.getUint16(bodyStart + 14, true);
      } else if (id === 'data') {
        dataOffset = bodyStart;
        dataSize = Math.min(size, arrayBuffer.byteLength - bodyStart);
        break;
      }
      pos = bodyStart + size + (size % 2);
    }

    if (audioFormat !== 1 || bitsPerSample !== 16 || numChannels < 1 || sampleRate <= 0 || dataOffset < 0 || dataSize <= 0) {
      return null;
    }

    const frameBytes = numChannels * 2;
    const numFrames = Math.floor(dataSize / frameBytes);
    const mono = new Float32Array(numFrames);
    for (let i = 0; i < numFrames; i++) {
      const base = dataOffset + i * frameBytes;
      if (numChannels === 1) {
        mono[i] = view.getInt16(base, true) / 32768;
      } else {
        let sum = 0;
        for (let c = 0; c < numChannels; c++) {
          sum += view.getInt16(base + c * 2, true) / 32768;
        }
        mono[i] = sum / numChannels;
      }
    }
    return {
      samples: mono,
      sampleRate,
      duration: numFrames / sampleRate,
    };
  }

  /**
   * 5. 导出 Anki 兼容 UTF-8 BOM CSV 复习卡片
   */
  function exportAnkiCsv(sourceTitle, segments) {
    const esc = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
    const header = ['序号', '素材来源', '时间段', '台词/精听笔记', '语调提示/诊断', '最高得分', '是否难句'].map(esc).join(',');
    const rows = [header];
    segments.forEach((seg, idx) => {
      rows.push([
        idx + 1,
        sourceTitle || '本地音频',
        `${formatTime(seg.start)} - ${formatTime(seg.end)}`,
        seg.note || `句子 ${idx + 1}`,
        seg.lastDiagnosis || seg.hint || '',
        seg.bestScore != null ? `${seg.bestScore} 分` : '未跟读',
        seg.starred ? '难句' : '',
      ].map(esc).join(','));
    });
    // 带 UTF-8 BOM，确保 Excel 与 Anki 直接打开中文零乱码
    return '\uFEFF' + rows.join('\r\n');
  }

  return {
    hzToMidi,
    midiToNoteName,
    formatTime,
    buildWaveformPeaks,
    autoSegmentAudio,
    yinDetectFrame,
    extractPitchTrack,
    comparePitchContours,
    encodeWav16,
    decodeWav16,
    exportAnkiCsv,
  };
});
