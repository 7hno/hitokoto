/**
 * 语调叠影精听复读工坊：双层高清交互画布渲染器
 * 1. PitchOverlayView: 语调叠影对照图（原声蓝线 + 跟读翡翠绿叠影 + 偏差暖琥珀提示区 + 实时录音曲线 + 播放光针）
 * 2. WaveNavView: 全局波形与可拖拽 A/B 复读选区手柄（支持桌面鼠标与 iPhone 触屏拖拽微调）
 */
(function (root) {
  'use strict';

  const Core = root.ShadowPitchCore;

  function getPalette() {
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    const rootStyle = typeof getComputedStyle === 'function' ? getComputedStyle(document.documentElement) : null;
    const readVar = (name, fallback) => {
      if (!rootStyle) return fallback;
      const v = rootStyle.getPropertyValue(name).trim();
      return v || fallback;
    };
    const accent = readVar('--accent', isDark ? '#8AB3D1' : '#1E3A50');
    const accentSolid = readVar('--accent-solid', isDark ? '#264D6B' : '#1E3A50');
    const vermilion = readVar('--vermilion', isDark ? '#DF6A56' : '#C84B36');
    const teal = readVar('--teal', isDark ? '#6BBF9F' : '#2E6F5E');
    return isDark
      ? {
          bg: readVar('--bg-surface', '#1C1E21'),
          grid: 'rgba(235, 231, 222, 0.075)',
          zeroLine: 'rgba(235, 231, 222, 0.20)',
          text: '#9B978E',
          ink: '#EAE7E0',
          refLine: accent,
          refGlow: 'rgba(138, 179, 209, 0.14)',
          userLine: teal,
          userGlow: 'rgba(107, 191, 159, 0.14)',
          warnBand: 'rgba(223, 106, 86, 0.18)',
          cursor: vermilion,
          waveBar: 'rgba(155, 151, 142, 0.28)',
          waveActive: accent,
          segFill: 'rgba(138, 179, 209, 0.12)',
          segBorder: 'rgba(235, 231, 222, 0.12)',
          handleBg: accentSolid,
          handleText: '#F5F2EB',
        }
      : {
          bg: readVar('--bg-surface', '#FAF8F3'),
          grid: 'rgba(30, 58, 80, 0.07)',
          zeroLine: 'rgba(30, 58, 80, 0.20)',
          text: '#7D7A72',
          ink: '#262829',
          refLine: accent,
          refGlow: 'rgba(30, 58, 80, 0.10)',
          userLine: teal,
          userGlow: 'rgba(46, 111, 94, 0.11)',
          warnBand: 'rgba(200, 75, 54, 0.14)',
          cursor: vermilion,
          waveBar: 'rgba(125, 122, 114, 0.28)',
          waveActive: accent,
          segFill: 'rgba(30, 58, 80, 0.08)',
          segBorder: 'rgba(30, 58, 80, 0.14)',
          handleBg: accentSolid,
          handleText: '#FAF8F3',
        };
  }

  function setupCanvas(canvas, cssW, cssH) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(cssW * dpr));
    canvas.height = Math.max(1, Math.round(cssH * dpr));
    canvas.style.width = `${cssW}px`;
    canvas.style.height = `${cssH}px`;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return ctx;
  }

  /**
   * 渲染语调叠影主画布
   */
  function drawPitchOverlay(canvas, state) {
    const wrap = canvas.parentElement;
    const cssW = Math.max(280, (wrap && wrap.clientWidth) || 640);
    const cssH = Math.max(190, (wrap && wrap.clientHeight) || 240);
    const ctx = setupCanvas(canvas, cssW, cssH);
    const C = getPalette();

    ctx.clearRect(0, 0, cssW, cssH);
    ctx.fillStyle = C.bg;
    ctx.fillRect(0, 0, cssW, cssH);

    const pad = { l: 50, r: 16, t: 18, b: 26 };
    const plotW = cssW - pad.l - pad.r;
    const plotH = cssH - pad.t - pad.b;

    const seg = state.activeSegment;
    const refTrack = state.refTrack;
    const mode = state.compareMode === 'absolute' ? 'absolute' : 'relative';
    const key = mode === 'absolute' ? 'midi' : 'relSemi';

    // 纵轴刻度范围
    let yMin = -8;
    let yMax = 8;
    if (mode === 'absolute' && refTrack && refTrack.points.length > 0) {
      let lo = Infinity;
      let hi = -Infinity;
      for (const p of refTrack.points) {
        if (Number.isFinite(p.midi)) {
          if (p.midi < lo) lo = p.midi;
          if (p.midi > hi) hi = p.midi;
        }
      }
      if (state.compareResult && state.compareResult.ok && state.compareResult.mode === 'absolute') {
        for (const p of state.compareResult.alignedPoints) {
          if (p.userVal < lo) lo = p.userVal;
          if (p.userVal > hi) hi = p.userVal;
        }
      }
      if (Number.isFinite(lo) && Number.isFinite(hi)) {
        yMin = Math.floor(lo - 3);
        yMax = Math.ceil(hi + 3);
        if (yMax - yMin < 10) {
          const mid = 0.5 * (yMin + yMax);
          yMin = Math.floor(mid - 5);
          yMax = Math.ceil(mid + 5);
        }
      } else {
        yMin = 48;
        yMax = 72;
      }
    } else if (refTrack && refTrack.points.length > 0) {
      let maxAbs = 7;
      for (const p of refTrack.points) {
        if (Number.isFinite(p.relSemi)) maxAbs = Math.max(maxAbs, Math.abs(p.relSemi) + 1.5);
      }
      const bound = Math.min(14, Math.ceil(maxAbs));
      yMin = -bound;
      yMax = bound;
    }

    const tStart = seg ? seg.start : 0;
    const tEnd = seg ? Math.max(seg.start + 0.2, seg.end) : 1;
    const toX = (t) => pad.l + ((t - tStart) / (tEnd - tStart)) * plotW;
    const toY = (v) => pad.t + ((yMax - v) / (yMax - yMin)) * plotH;

    // 绘制淡水平网格与刻度
    ctx.font = '10.5px ui-monospace, SFMono-Regular, Consolas, monospace';
    ctx.lineWidth = 1;
    const gridSteps = 4;
    for (let i = 0; i <= gridSteps; i++) {
      const val = yMax - ((yMax - yMin) * i) / gridSteps;
      const gy = pad.t + (plotH * i) / gridSteps;
      const isZero = mode === 'relative' && Math.abs(val) < 0.05;
      ctx.strokeStyle = isZero ? C.zeroLine : C.grid;
      ctx.beginPath();
      ctx.moveTo(pad.l, gy);
      ctx.lineTo(pad.l + plotW, gy);
      ctx.stroke();

      ctx.fillStyle = C.text;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      const lbl = mode === 'absolute'
        ? Core.midiToNoteName(val)
        : (Math.abs(val) < 0.05 ? '基准 0' : `${val > 0 ? '+' : ''}${Math.round(val)}st`);
      ctx.fillText(lbl, pad.l - 7, gy);
    }

    // 底部时间轴起止刻度
    ctx.fillStyle = C.text;
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    ctx.fillText(Core.formatTime(tStart), pad.l, pad.t + plotH + 7);
    ctx.textAlign = 'center';
    ctx.fillText(`${(tEnd - tStart).toFixed(2)} s`, pad.l + plotW * 0.5, pad.t + plotH + 7);
    ctx.textAlign = 'right';
    ctx.fillText(Core.formatTime(tEnd), pad.l + plotW, pad.t + plotH + 7);

    // 1. 若有跟读 DTW 叠影结果，先在偏差 > 1.8 半音处绘制极淡琥珀提醒带
    const cmp = state.compareResult;
    if (cmp && cmp.ok && cmp.alignedPoints && cmp.alignedPoints.length > 1) {
      ctx.fillStyle = C.warnBand;
      const pts = cmp.alignedPoints;
      for (let i = 0; i < pts.length - 1; i++) {
        if (Math.abs(pts[i].diff) > 1.8 || Math.abs(pts[i + 1].diff) > 1.8) {
          const x0 = toX(pts[i].t);
          const x1 = toX(pts[i + 1].t);
          const ry0 = toY(pts[i].refVal);
          const ry1 = toY(pts[i + 1].refVal);
          const uy0 = toY(pts[i].userVal);
          const uy1 = toY(pts[i + 1].userVal);
          ctx.beginPath();
          ctx.moveTo(x0, ry0);
          ctx.lineTo(x1, ry1);
          ctx.lineTo(x1, uy1);
          ctx.lineTo(x0, uy0);
          ctx.closePath();
          ctx.fill();
        }
      }
    }

    // 2. 绘制原声语调蓝线（带柔和外晕，按静音自然断开）
    if (refTrack && refTrack.points.length > 0) {
      drawVoicedCurve(ctx, refTrack.points, (p) => p[key], toX, toY, C.refGlow, 8);
      drawVoicedCurve(ctx, refTrack.points, (p) => p[key], toX, toY, C.refLine, 2.8);
    }

    // 3. 实时录音动态翡翠绿轨迹 OR 录音后 DTW 对齐叠影绿线
    if (state.isRecording && state.livePitchPoints && state.livePitchPoints.length > 0) {
      const liveMed = state.liveMedianMidi || (refTrack ? refTrack.medianMidi : 60);
      const livePts = state.livePitchPoints.map((lp) => ({
        t: tStart + Math.min(tEnd - tStart, lp.elapsed),
        val: mode === 'absolute' ? lp.midi : (lp.midi - liveMed),
      }));
      drawVoicedCurve(ctx, livePts, (p) => p.val, toX, toY, C.userGlow, 7);
      drawVoicedCurve(ctx, livePts, (p) => p.val, toX, toY, C.userLine, 2.5);
    } else if (cmp && cmp.ok && cmp.alignedPoints && cmp.alignedPoints.length > 1) {
      drawAlignedUserCurve(ctx, cmp.alignedPoints, toX, toY, C.userGlow, 7);
      drawAlignedUserCurve(ctx, cmp.alignedPoints, toX, toY, C.userLine, 2.5);
    }

    // 4. 实时播放游标光针
    if (Number.isFinite(state.playTime) && state.playTime >= tStart && state.playTime <= tEnd) {
      const cx = toX(state.playTime);
      ctx.strokeStyle = C.cursor;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(cx, pad.t);
      ctx.lineTo(cx, pad.t + plotH);
      ctx.stroke();

      ctx.fillStyle = C.refLine;
      ctx.beginPath();
      ctx.arc(cx, pad.t + 3, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }

    return { pad, plotW, plotH, tStart, tEnd };
  }

  function drawVoicedCurve(ctx, points, getter, toX, toY, color, lineWidth) {
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    let penDown = false;
    let prevT = -999;
    for (const p of points) {
      const v = getter(p);
      if (!Number.isFinite(v) || (p.t - prevT > 0.14)) {
        penDown = false;
      }
      if (Number.isFinite(v)) {
        const px = toX(p.t);
        const py = toY(v);
        if (!penDown) {
          ctx.moveTo(px, py);
          penDown = true;
        } else {
          ctx.lineTo(px, py);
        }
        prevT = p.t;
      }
    }
    ctx.stroke();
  }

  function drawAlignedUserCurve(ctx, alignedPts, toX, toY, color, lineWidth) {
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    let penDown = false;
    let prevT = -999;
    for (const p of alignedPts) {
      if (!Number.isFinite(p.userVal) || (p.t - prevT > 0.22)) {
        penDown = false;
      }
      if (Number.isFinite(p.userVal)) {
        const px = toX(p.t);
        const py = toY(p.userVal);
        if (!penDown) {
          ctx.moveTo(px, py);
          penDown = true;
        } else {
          ctx.lineTo(px, py);
        }
        prevT = p.t;
      }
    }
    ctx.stroke();
  }

  /**
   * 渲染全局波形与可拖拽 A/B 选区手柄
   */
  function drawWaveNav(canvas, state) {
    const wrap = canvas.parentElement;
    const cssW = Math.max(280, (wrap && wrap.clientWidth) || 640);
    const cssH = 74;
    const ctx = setupCanvas(canvas, cssW, cssH);
    const C = getPalette();

    ctx.clearRect(0, 0, cssW, cssH);
    ctx.fillStyle = C.bg;
    ctx.fillRect(0, 0, cssW, cssH);

    const dur = Math.max(0.1, state.duration || 1);
    const padX = 12;
    const innerW = cssW - padX * 2;
    const toX = (t) => padX + (Math.max(0, Math.min(dur, t)) / dur) * innerW;
    const midY = cssH * 0.5;

    // 绘制所有句子的微弱分界线
    ctx.strokeStyle = C.segBorder;
    ctx.lineWidth = 1;
    (state.segments || []).forEach((s) => {
      const sx = toX(s.start);
      ctx.beginPath();
      ctx.moveTo(sx, 8);
      ctx.lineTo(sx, cssH - 8);
      ctx.stroke();
    });

    // 高亮当前 AB 句选区
    const seg = state.activeSegment;
    let ax = padX;
    let bx = padX + innerW;
    if (seg) {
      ax = toX(seg.start);
      bx = toX(seg.end);
      ctx.fillStyle = C.segFill;
      ctx.fillRect(ax, 2, Math.max(2, bx - ax), cssH - 4);
    }

    // 绘制对称波形条
    const peaks = state.wavePeaks;
    if (peaks && peaks.length > 0) {
      const barCount = Math.min(peaks.length, Math.floor(innerW / 2.2));
      const step = peaks.length / barCount;
      const barW = Math.max(1.2, (innerW / barCount) * 0.62);
      for (let i = 0; i < barCount; i++) {
        const p = peaks[Math.floor(i * step)];
        const x = padX + (i / barCount) * innerW;
        const h = Math.max(2, p * (cssH * 0.72));
        const inSeg = seg && x >= ax && x <= bx;
        ctx.fillStyle = inSeg ? C.waveActive : C.waveBar;
        ctx.fillRect(x, midY - h * 0.5, barW, h);
      }
    }

    // 当前句 A / B 拖拽手柄
    if (seg) {
      drawHandle(ctx, ax, cssH, 'A', C);
      drawHandle(ctx, bx, cssH, 'B', C);
    }

    // 全局播放光针
    if (Number.isFinite(state.playTime)) {
      const px = toX(state.playTime);
      ctx.strokeStyle = C.cursor;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(px, 2);
      ctx.lineTo(px, cssH - 2);
      ctx.stroke();
    }

    return { padX, innerW, dur, ax, bx };
  }

  function drawHandle(ctx, x, h, label, C) {
    ctx.strokeStyle = C.handleBg;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x, 2);
    ctx.lineTo(x, h - 2);
    ctx.stroke();

    const bw = 16;
    const bh = 16;
    const rx = Math.max(2, Math.min(ctx.canvas.clientWidth - bw - 2, x - bw * 0.5));
    ctx.fillStyle = C.handleBg;
    ctx.beginPath();
    ctx.roundRect(rx, 2, bw, bh, 5);
    ctx.fill();

    ctx.fillStyle = C.handleText;
    ctx.font = 'bold 10px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, rx + bw * 0.5, 10.5);
  }

  root.ShadowCanvasView = {
    drawPitchOverlay,
    drawWaveNav,
  };
})(window);
