/**
 * 语调叠影精听复读工坊：录音会话与系统音频路由释放控制器（P0-1）
 * 设计原则：
 * 1. 录音使用独立 AudioContext，不与播放/解码复用；退出任意路径均强制断开节点、停止全部音轨并 close()
 * 2. 通过单调会话令牌与互斥状态防重入，拦截“离开页面/取消后才返回的麦克风授权”
 * 3. 绑定 visibilitychange / pagehide / beforeunload / freeze 与 track.ended，后台不自动重开麦
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ShadowAudioSession = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function createAudioSessionController(deps) {
    const cfg = deps || {};
    const getMediaDevices = cfg.getMediaDevices || (() => (typeof navigator !== 'undefined' ? navigator.mediaDevices : null));
    const createAudioContext = cfg.createAudioContext || (() => {
      const AC = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
      return AC ? new AC() : null;
    });
    const isHidden = cfg.isHidden || (() => (typeof document !== 'undefined' ? !!document.hidden : false));
    const setTimer = cfg.setTimer || ((fn, ms) => setTimeout(fn, ms));
    const clearTimer = cfg.clearTimer || ((id) => clearTimeout(id));
    const setTicker = cfg.setTicker || ((fn, ms) => setInterval(fn, ms));
    const clearTicker = cfg.clearTicker || ((id) => clearInterval(id));
    const nowPerf = cfg.nowPerf || (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));

    let status = 'idle'; // 'idle' | 'acquiring' | 'recording'
    let sessionToken = 0;
    let recCtx = null;
    let recStream = null;
    let recSource = null;
    let recNode = null;
    let recSilentGain = null;
    let recChunks = [];
    let recSampleRate = 24000;
    let recStartPerf = 0;
    let liveTimer = null;
    let autoStopTimer = null;
    let trackEndedHandlers = [];
    let activeCallbacks = null;
    let lastReleaseReason = '';

    function stopStreamTracks(stream) {
      if (!stream || typeof stream.getTracks !== 'function') return;
      const tracks = stream.getTracks();
      for (const t of tracks) {
        try { t.enabled = false; } catch (_) {}
        try { t.stop(); } catch (_) {}
      }
    }

    function detachTrackListeners() {
      for (const item of trackEndedHandlers) {
        try {
          if (item.track && typeof item.track.removeEventListener === 'function') {
            item.track.removeEventListener('ended', item.fn);
          }
        } catch (_) {}
      }
      trackEndedHandlers = [];
    }

    function releaseResources(reason) {
      sessionToken += 1;
      status = 'idle';
      lastReleaseReason = reason || 'release';

      if (liveTimer != null) { clearTicker(liveTimer); liveTimer = null; }
      if (autoStopTimer != null) { clearTimer(autoStopTimer); autoStopTimer = null; }

      detachTrackListeners();

      if (recNode) {
        try { recNode.onaudioprocess = null; } catch (_) {}
        try { recNode.disconnect(); } catch (_) {}
        recNode = null;
      }
      if (recSilentGain) {
        try { recSilentGain.disconnect(); } catch (_) {}
        recSilentGain = null;
      }
      if (recSource) {
        try { recSource.disconnect(); } catch (_) {}
        recSource = null;
      }
      if (recStream) {
        stopStreamTracks(recStream);
        recStream = null;
      }
      if (recCtx) {
        const ctxToClose = recCtx;
        recCtx = null;
        try {
          if (typeof ctxToClose.close === 'function' && ctxToClose.state !== 'closed') {
            const p = ctxToClose.close();
            if (p && typeof p.catch === 'function') p.catch(() => {});
          }
        } catch (_) {}
      }

      if (typeof cfg.onRelease === 'function') {
        try { cfg.onRelease(lastReleaseReason); } catch (_) {}
      }
    }

    async function start(opts) {
      const o = opts || {};
      if (status !== 'idle') {
        return { ok: false, reason: 'busy' };
      }
      if (isHidden()) {
        return { ok: false, reason: 'page_hidden' };
      }

      const mediaDevices = getMediaDevices();
      if (!mediaDevices || typeof mediaDevices.getUserMedia !== 'function') {
        return { ok: false, reason: 'unsupported' };
      }

      if (typeof cfg.onBeforeStart === 'function') {
        try { cfg.onBeforeStart(); } catch (_) {}
      }

      const myToken = ++sessionToken;
      status = 'acquiring';
      activeCallbacks = o;

      let stream = null;
      try {
        stream = await mediaDevices.getUserMedia({
          audio: {
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: true,
          },
        });
      } catch (err) {
        if (myToken === sessionToken) {
          releaseResources('permission_denied');
        }
        return {
          ok: false,
          reason: 'permission_denied',
          error: err && err.message ? err.message : String(err || ''),
        };
      }

      // 关键防竞态：如果授权在用户离开页面、切素材或主动取消后才返回，立即停止音轨不启动录音
      if (myToken !== sessionToken || status !== 'acquiring' || isHidden()) {
        stopStreamTracks(stream);
        if (myToken === sessionToken) {
          releaseResources('cancelled_during_acquire');
        }
        return { ok: false, reason: 'cancelled_during_acquire' };
      }

      try {
        const ctx = createAudioContext();
        if (!ctx) {
          throw new Error('当前环境不支持 AudioContext');
        }
        recCtx = ctx;
        recStream = stream;
        recSampleRate = Number(ctx.sampleRate) || 24000;
        recChunks = [];
        recStartPerf = nowPerf();

        if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
          try { await ctx.resume(); } catch (_) {}
        }

        if (myToken !== sessionToken || isHidden()) {
          releaseResources('cancelled_during_resume');
          return { ok: false, reason: 'cancelled_during_resume' };
        }

        recSource = ctx.createMediaStreamSource(stream);
        recNode = ctx.createScriptProcessor(2048, 1, 1);
        recSilentGain = typeof ctx.createGain === 'function' ? ctx.createGain() : null;
        if (recSilentGain && recSilentGain.gain) {
          recSilentGain.gain.value = 0;
        }

        status = 'recording';

        // 监听系统抢占麦克风（如来电、Siri、其他 App）
        if (typeof stream.getTracks === 'function') {
          for (const tr of stream.getTracks()) {
            const onEnded = () => {
              if (myToken === sessionToken && status === 'recording') {
                cancel('track_ended');
              }
            };
            if (typeof tr.addEventListener === 'function') {
              tr.addEventListener('ended', onEnded);
              trackEndedHandlers.push({ track: tr, fn: onEnded });
            }
          }
        }

        recNode.onaudioprocess = (ev) => {
          if (status !== 'recording' || myToken !== sessionToken) return;
          const input = ev.inputBuffer.getChannelData(0);
          const copy = new Float32Array(input.length);
          copy.set(input);
          recChunks.push(copy);
          if (typeof o.onFrame === 'function') {
            try {
              o.onFrame(copy, recSampleRate, (nowPerf() - recStartPerf) / 1000);
            } catch (_) {}
          }
        };

        recSource.connect(recNode);
        if (recSilentGain) {
          recNode.connect(recSilentGain);
          recSilentGain.connect(ctx.destination);
        } else {
          recNode.connect(ctx.destination);
        }

        if (typeof o.onLiveTick === 'function') {
          liveTimer = setTicker(() => {
            if (status === 'recording') {
              try { o.onLiveTick(); } catch (_) {}
            }
          }, o.liveTickMs || 60);
        }

        const maxMs = Math.max(2000, Number(o.maxDurationMs) || 12000);
        autoStopTimer = setTimer(() => {
          if (status === 'recording' && myToken === sessionToken) {
            stop('auto_timeout');
          }
        }, maxMs);

        if (typeof o.onStarted === 'function') {
          try { o.onStarted({ sampleRate: recSampleRate }); } catch (_) {}
        }

        return { ok: true, sampleRate: recSampleRate };
      } catch (err) {
        // 确保拿到 stream 但初始化节点抛错时彻底释放音轨与上下文
        stopStreamTracks(stream);
        releaseResources('init_error');
        return {
          ok: false,
          reason: 'init_error',
          error: err && err.message ? err.message : String(err || ''),
        };
      }
    }

    function stop(reason) {
      if (status === 'acquiring') {
        return cancel(reason || 'cancelled_while_acquiring');
      }
      if (status !== 'recording') {
        return { ok: false, reason: 'not_recording', pcm: null, sampleRate: recSampleRate };
      }

      const chunksSnapshot = recChunks.slice();
      const srSnapshot = recSampleRate;
      const cbs = activeCallbacks;
      recChunks = [];
      activeCallbacks = null;

      releaseResources(reason || 'manual_stop');

      const totalLen = chunksSnapshot.reduce((acc, c) => acc + c.length, 0);
      const merged = new Float32Array(totalLen);
      let pos = 0;
      for (const c of chunksSnapshot) {
        merged.set(c, pos);
        pos += c.length;
      }

      const result = {
        ok: true,
        reason: reason || 'manual_stop',
        pcm: merged,
        sampleRate: srSnapshot,
        totalSamples: totalLen,
      };
      if (cbs && typeof cbs.onStopped === 'function') {
        try { cbs.onStopped(result); } catch (_) {}
      }
      return result;
    }

    function cancel(reason) {
      const wasActive = status !== 'idle';
      const cbs = activeCallbacks;
      recChunks = [];
      activeCallbacks = null;
      releaseResources(reason || 'cancelled');
      if (wasActive && cbs && typeof cbs.onCancelled === 'function') {
        try { cbs.onCancelled({ reason: reason || 'cancelled' }); } catch (_) {}
      }
      return { ok: true, wasActive, reason: reason || 'cancelled' };
    }

    function handlePageLeave(reason) {
      const hadActivity = status !== 'idle';
      cancel(reason || 'page_leave');
      if (typeof cfg.onPageLeave === 'function') {
        try { cfg.onPageLeave(reason || 'page_leave', hadActivity); } catch (_) {}
      }
    }

    function attachWindowLifecycle(win, doc) {
      const w = win || (typeof window !== 'undefined' ? window : null);
      const d = doc || (typeof document !== 'undefined' ? document : null);
      const disposers = [];

      if (d && typeof d.addEventListener === 'function') {
        const onVis = () => {
          if (d.hidden) {
            handlePageLeave('visibility_hidden');
          }
          // 切回前台绝不自动重新开麦
        };
        const onFreeze = () => handlePageLeave('page_freeze');
        d.addEventListener('visibilitychange', onVis);
        d.addEventListener('freeze', onFreeze);
        disposers.push(() => {
          d.removeEventListener('visibilitychange', onVis);
          d.removeEventListener('freeze', onFreeze);
        });
      }

      if (w && typeof w.addEventListener === 'function') {
        const onPageHide = () => handlePageLeave('pagehide');
        const onBeforeUnload = () => handlePageLeave('beforeunload');
        w.addEventListener('pagehide', onPageHide);
        w.addEventListener('beforeunload', onBeforeUnload);
        disposers.push(() => {
          w.removeEventListener('pagehide', onPageHide);
          w.removeEventListener('beforeunload', onBeforeUnload);
        });
      }

      return () => {
        for (const fn of disposers) fn();
      };
    }

    return {
      start,
      stop,
      cancel,
      handlePageLeave,
      attachWindowLifecycle,
      getState: () => ({
        status,
        isRecording: status === 'recording',
        isAcquiring: status === 'acquiring',
        hasActiveStream: !!recStream,
        hasActiveContext: !!recCtx,
        lastReleaseReason,
      }),
    };
  }

  return {
    createAudioSessionController,
  };
});
