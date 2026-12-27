/**
 * 语调叠影精听复读工坊：v0.2 离线 FSRS 调度、七类学习实体、旧版迁移与完整备份核心（纯逻辑，零构建）
 * 锁定算法实现：ts-fsrs@6.0.1（默认参数，目标保持率 90%）
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    const fsrsLib = require('./vendor/ts-fsrs-6.0.1.umd.js');
    const jpCore = require('./jp-core.js');
    module.exports = factory(fsrsLib, jpCore);
  } else {
    root.ShadowStudyCore = factory(root.FSRS, root.ShadowJpCore);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (FSRS_LIB, JP) {
  'use strict';

  const SCHEMA_VERSION = 2;
  const FSRS_LIB_VERSION = 'ts-fsrs@6.0.1';
  const DEFAULT_RETENTION = 0.9;
  const DEFAULT_DAILY_NEW_LIMIT = 5;
  const DEFAULT_BATCH_SIZE = 3;

  function createScheduler() {
    if (!FSRS_LIB || typeof FSRS_LIB.fsrs !== 'function') {
      throw new Error('缺少离线 FSRS 库（js/vendor/ts-fsrs-6.0.1.umd.js）');
    }
    const params = FSRS_LIB.generatorParameters({
      request_retention: DEFAULT_RETENTION,
      enable_fuzz: false,
    });
    return FSRS_LIB.fsrs(params);
  }

  const scheduler = createScheduler();

  const RATING_MAP = {
    again: FSRS_LIB.Rating.Again,
    hard: FSRS_LIB.Rating.Hard,
    good: FSRS_LIB.Rating.Good,
    easy: FSRS_LIB.Rating.Easy,
  };

  const RATING_LABELS = {
    again: '忘记',
    hard: '困难',
    good: '记得',
    easy: '轻松',
  };

  function createStableId(prefix) {
    const p = String(prefix || 'id');
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `${p}_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
    }
    const rand = Math.random().toString(36).slice(2, 10);
    return `${p}_${Date.now().toString(36)}_${rand}`;
  }

  function deterministicHash(str) {
    let h = 2166136261;
    const s = String(str || '');
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36);
  }

  function toDate(val) {
    if (val instanceof Date) return new Date(val.getTime());
    if (typeof val === 'number' || typeof val === 'string') {
      const d = new Date(val);
      if (!Number.isNaN(d.getTime())) return d;
    }
    return new Date();
  }

  function serializeFsrsCard(c) {
    if (!c) return null;
    return {
      due: toDate(c.due).toISOString(),
      stability: Number(c.stability) || 0,
      difficulty: Number(c.difficulty) || 0,
      elapsed_days: Number(c.elapsed_days) || 0,
      scheduled_days: Number(c.scheduled_days) || 0,
      learning_steps: Number(c.learning_steps) || 0,
      reps: Number(c.reps) || 0,
      lapses: Number(c.lapses) || 0,
      state: Number(c.state) || 0,
      last_review: c.last_review ? toDate(c.last_review).toISOString() : null,
    };
  }

  function hydrateFsrsCard(s) {
    if (!s) return FSRS_LIB.createEmptyCard(new Date());
    const out = {
      due: toDate(s.due),
      stability: Number(s.stability) || 0,
      difficulty: Number(s.difficulty) || 0,
      elapsed_days: Number(s.elapsed_days) || 0,
      scheduled_days: Number(s.scheduled_days) || 0,
      learning_steps: Number(s.learning_steps) || 0,
      reps: Number(s.reps) || 0,
      lapses: Number(s.lapses) || 0,
      state: Number(s.state) || 0,
    };
    if (s.last_review) out.last_review = toDate(s.last_review);
    return out;
  }

  function createEmptyStudyState() {
    return {
      schemaVersion: SCHEMA_VERSION,
      algorithmVersion: FSRS_LIB_VERSION,
      materials: [],
      clips: [],
      scenes: [],
      points: [],
      cards: [],
      reviewLogs: [],
      shadowRecords: [],
      migrations: {
        legacyV1Done: false,
        migratedAt: null,
        stats: null,
      },
    };
  }

  function cloneState(st) {
    return JSON.parse(JSON.stringify(st || createEmptyStudyState()));
  }

  function getLocalDayKey(date) {
    const d = toDate(date);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  /**
   * 仅收藏片段：保留素材、独立切片与句卡（允许同文不同出处共存，绝不自动创建复习卡）(A03 / A09)
   */
  function addCollectionScene(state, payload) {
    const next = cloneState(state);
    const nowIso = new Date().toISOString();
    const materialId = payload.materialId || createStableId('mat');
    const clipId = payload.clipId || createStableId('clip');
    const sceneId = payload.sceneId || createStableId('sc');

    let mat = next.materials.find((m) => m.materialId === materialId);
    if (!mat) {
      mat = {
        materialId,
        title: String(payload.title || '个人精听素材').trim(),
        sourceType: String(payload.sourceType || 'user_import'),
        audioType: String(payload.audioType || 'user_import'),
        sourceCredit: String(payload.sourceCredit || '').trim(),
        license: String(payload.license || '').trim(),
        packId: String(payload.packId || '').trim(),
        packVersion: String(payload.packVersion || '').trim(),
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      next.materials.unshift(mat);
    } else {
      mat.updatedAt = nowIso;
    }

    let clip = next.clips.find((c) => c.clipId === clipId);
    if (!clip && payload.hasAudio !== false) {
      clip = {
        clipId,
        materialId,
        startSec: Number(payload.startSec) || 0,
        endSec: Number(payload.endSec) || Number(payload.durationSec) || 0,
        durationSec: Number(payload.durationSec) || 0,
        mimeType: String(payload.mimeType || 'audio/wav'),
        audioType: String(payload.audioType || 'user_import'),
        storageStatus: String(payload.storageStatus || 'persisted'),
        legacyClipKey: String(payload.legacyClipKey || ''),
        audioUrl: String(payload.audioUrl || ''),
        createdAt: nowIso,
      };
      next.clips.unshift(clip);
    }

    const jpText = String(payload.jp || '').trim();
    const hasKanji = JP ? JP.containsKanji(jpText) : /[\u4e00-\u9faf]/.test(jpText);
    const rawKana = payload.kana != null ? String(payload.kana).trim() : '';
    const safeKana = rawKana && !(hasKanji && rawKana === jpText) ? rawKana : (!hasKanji ? jpText : '');

    const scene = {
      sceneId,
      materialId,
      clipId: clip ? clip.clipId : (payload.clipId || ''),
      jp: jpText,
      kana: safeKana,
      kanaStatus: payload.kanaStatus === 'verified' && safeKana ? 'verified' : 'unverified',
      verifiedSpans: Array.isArray(payload.verifiedSpans) ? payload.verifiedSpans : [],
      romaji: String(payload.romaji || '').trim(),
      zh: String(payload.zh || '').trim(),
      notes: String(payload.notes || payload.tip || '').trim(),
      category: String(payload.category || '我的收藏').trim(),
      chunks: Array.isArray(payload.chunks) ? payload.chunks : [],
      bookmarked: payload.bookmarked !== false,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    next.scenes.unshift(scene);

    return { state: next, material: mat, clip, scene };
  }

  /**
   * 修改某条句卡字幕/笔记（不影响同文另一来源的句卡，修改原文同步重置待核对状态）(A03 / A05)
   */
  function updateSceneItem(state, sceneId, patch) {
    const next = cloneState(state);
    const sc = next.scenes.find((s) => s.sceneId === sceneId);
    if (!sc) return { state: next, scene: null };
    const jpChanged = patch.jp !== undefined && String(patch.jp).trim() !== sc.jp;
    const kanaChanged = patch.kana !== undefined && String(patch.kana).trim() !== sc.kana;
    if (patch.jp !== undefined) sc.jp = String(patch.jp).trim();
    if (patch.kana !== undefined) sc.kana = String(patch.kana).trim();
    if (patch.zh !== undefined) sc.zh = String(patch.zh).trim();
    if (patch.notes !== undefined) sc.notes = String(patch.notes).trim();
    if (jpChanged || kanaChanged) {
      sc.kanaStatus = patch.kanaStatus === 'verified' && sc.kana ? 'verified' : 'unverified';
      if (jpChanged) {
        sc.verifiedSpans = (sc.verifiedSpans || []).filter((sp) => sp && sp.text && sc.jp.includes(sp.text));
      }
    } else if (patch.kanaStatus) {
      sc.kanaStatus = patch.kanaStatus;
    }
    if (Array.isArray(patch.verifiedSpans)) {
      sc.verifiedSpans = patch.verifiedSpans;
    }
    sc.updatedAt = new Date().toISOString();
    return { state: next, scene: sc };
  }

  /**
   * 取消收藏与删除音频分离 (A09 / 03节)
   */
  function unbookmarkScene(state, sceneId) {
    const next = cloneState(state);
    const sc = next.scenes.find((s) => s.sceneId === sceneId);
    if (sc) {
      sc.bookmarked = false;
      sc.updatedAt = new Date().toISOString();
    }
    return { state: next, scene: sc || null };
  }

  function getClipDeletionImpact(state, clipId) {
    if (!clipId) return { scenes: [], cards: [] };
    const scenes = (state.scenes || []).filter((s) => s.clipId === clipId);
    const cards = (state.cards || []).filter((c) => !c.archived && c.clipId === clipId);
    return { scenes, cards };
  }

  /**
   * 建卡前查重：同目标与同练习方向优先提示补充例句或打开已有卡 (A09)
   */
  function findDuplicateCards(state, targetText, direction) {
    const t = String(targetText || '').trim().toLowerCase();
    const dir = direction || 'audio_recall';
    if (!t) return [];
    const pointsById = new Map((state.points || []).map((p) => [p.pointId, p]));
    return (state.cards || []).filter((c) => {
      if (c.archived || c.direction !== dir) return false;
      const pt = pointsById.get(c.pointId);
      const cand = String((pt && pt.targetText) || c.highlightText || '').trim().toLowerCase();
      return cand === t;
    });
  }

  /**
   * 为已有知识点补充新例句来源（不重复建卡）
   */
  function appendExampleToPoint(state, pointId, exampleLink) {
    const next = cloneState(state);
    const pt = next.points.find((p) => p.pointId === pointId);
    if (!pt) return { state: next, point: null };
    pt.exampleLinks = Array.isArray(pt.exampleLinks) ? pt.exampleLinks : [];
    const exists = pt.exampleLinks.some((e) => e.sceneId === exampleLink.sceneId && e.clipId === exampleLink.clipId);
    if (!exists) {
      pt.exampleLinks.push({
        sceneId: String(exampleLink.sceneId || ''),
        clipId: String(exampleLink.clipId || ''),
        materialId: String(exampleLink.materialId || ''),
        jp: String(exampleLink.jp || ''),
        zh: String(exampleLink.zh || ''),
        startSec: Number(exampleLink.startSec) || 0,
        endSec: Number(exampleLink.endSec) || 0,
      });
    }
    return { state: next, point: pt };
  }

  /**
   * 从原声句卡/选区创建 1 张原声盲听复习卡 (A09 / A10)
   * 若无音频则拒绝生成无法播放的盲听卡（仅允许存入资料库知识点）
   */
  function createReviewCard(state, payload, now) {
    const nowDate = toDate(now);
    const nowIso = nowDate.toISOString();
    const direction = payload.direction || 'audio_recall';
    const targetText = String(payload.targetText || '').trim();
    if (!targetText) {
      return { ok: false, reason: 'missing_target', state };
    }
    if (direction === 'audio_recall') {
      const resolvedAudioType = String(payload.audioType || 'user_import');
      const resolvedAudioKind = String(payload.audioKind || '');
      if (
        resolvedAudioType === 'synthetic_temp'
        || resolvedAudioKind === 'synthetic_demo'
        || resolvedAudioKind === 'unavailable'
      ) {
        return { ok: false, reason: 'synthetic_audio_not_allowed', state };
      }
      if (!payload.clipId && !payload.audioSource) {
        return { ok: false, reason: 'missing_audio', state };
      }
    }

    const next = cloneState(state);
    const accentVal = JP ? JP.parseAccentValue(payload.accent) : null;
    const pointId = payload.pointId || createStableId('pt');
    let pt = next.points.find((p) => p.pointId === pointId);
    if (!pt) {
      pt = {
        pointId,
        targetText,
        reading: String(payload.reading || '').trim(),
        readingStatus: payload.readingStatus === 'verified' && payload.reading ? 'verified' : 'unverified',
        accent: accentVal,
        accentSource: accentVal === null ? 'unknown' : String(payload.accentSource || 'user'),
        meaning: String(payload.meaning || '').trim(),
        usageNote: String(payload.usageNote || '').trim(),
        contrastNote: String(payload.contrastNote || '').trim(),
        exampleLinks: [],
        createdAt: nowIso,
      };
      next.points.unshift(pt);
    }

    if (payload.sceneId || payload.clipId) {
      const exists = pt.exampleLinks.some((e) => e.sceneId === payload.sceneId && e.clipId === payload.clipId);
      if (!exists) {
        pt.exampleLinks.push({
          sceneId: String(payload.sceneId || ''),
          clipId: String(payload.clipId || ''),
          materialId: String(payload.materialId || ''),
          jp: String(payload.sentenceJp || ''),
          zh: String(payload.sentenceZh || ''),
          startSec: Number(payload.startSec) || 0,
          endSec: Number(payload.endSec) || 0,
        });
      }
    }

    const cardId = createStableId('card');
    const emptyFsrs = serializeFsrsCard(FSRS_LIB.createEmptyCard(nowDate));
    const card = {
      cardId,
      pointId: pt.pointId,
      sceneId: String(payload.sceneId || ''),
      clipId: String(payload.clipId || ''),
      materialId: String(payload.materialId || ''),
      direction,
      prompt: String(payload.prompt || `听原声，回忆「${targetText}」在这句话里的意思或用法。`).trim(),
      answer: String(payload.answer || payload.meaning || '').trim(),
      highlightText: targetText,
      sentenceJp: String(payload.sentenceJp || '').trim(),
      sentenceKana: String(payload.sentenceKana || '').trim(),
      sentenceKanaStatus: String(payload.sentenceKanaStatus || 'unverified'),
      sentenceZh: String(payload.sentenceZh || '').trim(),
      explanation: String(payload.explanation || payload.usageNote || '').trim(),
      contrastTip: String(payload.contrastTip || payload.contrastNote || '').trim(),
      sourceTitle: String(payload.sourceTitle || '').trim(),
      audioType: String(payload.audioType || 'user_import'),
      fsrsState: emptyFsrs,
      createdAt: nowIso,
      archived: false,
    };
    next.cards.unshift(card);

    return { ok: true, state: next, point: pt, card };
  }

  /**
   * 撤销建卡（不影响原收藏与原声切片）(A09)
   */
  function undoCreateCard(state, cardId) {
    const next = cloneState(state);
    const idx = next.cards.findIndex((c) => c.cardId === cardId);
    if (idx < 0) return { ok: false, state: next };
    const removed = next.cards[idx];
    next.cards.splice(idx, 1);
    const stillUsed = next.cards.some((c) => c.pointId === removed.pointId);
    if (!stillUsed) {
      next.points = next.points.filter((p) => p.pointId !== removed.pointId);
    }
    return { ok: true, state: next, removedCard: removed };
  }

  /**
   * 统计当日有效（未撤销）首次学习新卡数
   */
  function countTodayNewLearned(reviewLogs, now) {
    const dayKey = getLocalDayKey(now);
    const seen = new Set();
    for (const log of (reviewLogs || [])) {
      if (!log || log.undone) continue;
      if (getLocalDayKey(log.reviewedAt) !== dayKey) continue;
      const beforeStateVal = log.beforeState ? Number(log.beforeState.state) : -1;
      if (beforeStateVal === FSRS_LIB.State.New) {
        seen.add(log.cardId);
      }
    }
    return seen.size;
  }

  /**
   * 统计当日有效复习总次数（兼容传入 reviewLogs 数组或整个 studyState）
   */
  function countTodayEffectiveReviews(reviewLogs, now) {
    const dayKey = getLocalDayKey(now);
    const list = Array.isArray(reviewLogs)
      ? reviewLogs
      : (reviewLogs && Array.isArray(reviewLogs.reviewLogs) ? reviewLogs.reviewLogs : []);
    let n = 0;
    for (const log of list) {
      if (!log || log.undone) continue;
      if (getLocalDayKey(log.reviewedAt) === dayKey) n++;
    }
    return n;
  }

  /**
   * 构建到期与新卡队列（绝不为凑满 3 张而把未到期卡提前调度）(A08 / A10)
   */
  function buildReviewQueue(state, now, opts) {
    const nowDate = toDate(now);
    const o = opts || {};
    const dailyNewLimit = Math.max(0, Number.isFinite(Number(o.dailyNewLimit)) ? Math.trunc(Number(o.dailyNewLimit)) : DEFAULT_DAILY_NEW_LIMIT);
    const batchSize = Math.max(1, Number.isFinite(Number(o.batchSize)) ? Math.trunc(Number(o.batchSize)) : DEFAULT_BATCH_SIZE);
    const activeCards = (state && Array.isArray(state.cards) ? state.cards : []).filter((c) => !c.archived);

    const dueCards = [];
    const newCards = [];
    let futureCardsCount = 0;

    for (const card of activeCards) {
      const fs = card.fsrsState || serializeFsrsCard(FSRS_LIB.createEmptyCard(nowDate));
      if (Number(fs.state) === FSRS_LIB.State.New) {
        newCards.push(card);
      } else {
        const dueDate = toDate(fs.due);
        if (dueDate.getTime() <= nowDate.getTime()) {
          dueCards.push(card);
        } else {
          futureCardsCount++;
        }
      }
    }

    dueCards.sort((a, b) => toDate(a.fsrsState.due).getTime() - toDate(b.fsrsState.due).getTime());
    newCards.sort((a, b) => toDate(a.createdAt).getTime() - toDate(b.createdAt).getTime());

    const todayNewLearned = countTodayNewLearned(state.reviewLogs, nowDate);
    const remainingNewQuota = Math.max(0, dailyNewLimit - todayNewLearned);
    const allowedNewCards = newCards.slice(0, remainingNewQuota);

    // 到期卡永远优先，未到期卡绝不提前进入队列
    const queue = [...dueCards, ...allowedNewCards];
    const batchCards = queue.slice(0, batchSize);

    // 计算未到期卡片中最早的一条真实到期时间（无未到期卡时严格为 null，绝不伪造“明天”）
    let nextDueAt = null;
    for (const card of activeCards) {
      const fs = card.fsrsState || {};
      if (Number(fs.state) === FSRS_LIB.State.New) continue;
      const dueDate = toDate(fs.due);
      if (dueDate.getTime() > nowDate.getTime()) {
        if (!nextDueAt || dueDate.getTime() < toDate(nextDueAt).getTime()) {
          nextDueAt = dueDate.toISOString();
        }
      }
    }

    return {
      dueCount: dueCards.length,
      newTotalCount: newCards.length,
      newAvailableCount: allowedNewCards.length,
      futureCardsCount,
      nextDueAt,
      todayNewLearned,
      dailyNewLimit,
      todayReviews: countTodayEffectiveReviews(state.reviewLogs, nowDate),
      totalEligible: queue.length,
      queue,
      batchCards,
    };
  }

  function formatIntervalHuman(fromDate, toDateVal) {
    const diffMs = Math.max(0, toDate(toDateVal).getTime() - toDate(fromDate).getTime());
    const mins = Math.round(diffMs / 60000);
    if (mins < 60) return `${Math.max(1, mins)} 分钟`;
    const hours = Math.round(mins / 60);
    if (hours < 24) return `${hours} 小时`;
    const days = Math.round(hours / 24);
    if (days < 30) return `${days} 天`;
    const months = (days / 30).toFixed(1).replace(/\.0$/, '');
    return `${months} 个月`;
  }

  function previewRatingIntervals(card, now) {
    const nowDate = toDate(now);
    const hydrated = hydrateFsrsCard(card && card.fsrsState);
    const out = {};
    for (const key of ['again', 'hard', 'good', 'easy']) {
      const res = scheduler.next(hydrated, nowDate, RATING_MAP[key]);
      out[key] = {
        label: RATING_LABELS[key],
        due: res.card.due.toISOString(),
        intervalText: formatIntervalHuman(nowDate, res.card.due),
      };
    }
    return out;
  }

  /**
   * 执行四档自评并生成带前后状态快照的 ReviewLog（带 requestId 幂等防连点）(A10 / A11)
   */
  function rateReviewCard(state, cardId, ratingKey, now, requestId) {
    const ratingNum = RATING_MAP[ratingKey];
    if (!ratingNum) {
      return { ok: false, reason: 'invalid_rating', state };
    }
    const reqId = requestId ? String(requestId) : createStableId('req');
    const existingDup = (state.reviewLogs || []).find((l) => l && l.requestId === reqId);
    if (existingDup) {
      const existingCard = (state.cards || []).find((c) => c.cardId === existingDup.cardId) || null;
      return { ok: true, duplicate: true, state, card: existingCard, log: existingDup };
    }

    const next = cloneState(state);
    const card = next.cards.find((c) => c.cardId === cardId);
    if (!card) {
      return { ok: false, reason: 'card_not_found', state };
    }

    const nowDate = toDate(now);
    const beforeSnapshot = serializeFsrsCard(hydrateFsrsCard(card.fsrsState));
    const scheduled = scheduler.next(hydrateFsrsCard(beforeSnapshot), nowDate, ratingNum);
    const afterSnapshot = serializeFsrsCard(scheduled.card);

    card.fsrsState = afterSnapshot;
    const log = {
      logId: createStableId('log'),
      cardId: card.cardId,
      pointId: card.pointId,
      direction: card.direction,
      reviewedAt: nowDate.toISOString(),
      rating: ratingKey,
      ratingValue: ratingNum,
      beforeState: beforeSnapshot,
      afterState: afterSnapshot,
      algorithmVersion: FSRS_LIB_VERSION,
      undone: false,
      undoneAt: null,
      requestId: reqId,
    };
    next.reviewLogs.push(log);

    return { ok: true, duplicate: false, state: next, card, log };
  }

  /**
   * 撤销上次有效评分：恢复评分前到期时间、状态、队列与当日计数，并保留撤销标记供核对 (A11)
   */
  function undoReviewLog(state, targetLogId) {
    const next = cloneState(state);
    let log = null;
    if (targetLogId) {
      log = next.reviewLogs.find((l) => l.logId === targetLogId && !l.undone);
    } else {
      for (let i = next.reviewLogs.length - 1; i >= 0; i--) {
        if (!next.reviewLogs[i].undone) {
          log = next.reviewLogs[i];
          break;
        }
      }
    }
    if (!log) {
      return { ok: false, reason: 'no_undoable_log', state };
    }
    const card = next.cards.find((c) => c.cardId === log.cardId);
    if (!card) {
      return { ok: false, reason: 'card_not_found', state };
    }
    card.fsrsState = serializeFsrsCard(hydrateFsrsCard(log.beforeState));
    log.undone = true;
    log.undoneAt = new Date().toISOString();
    return { ok: true, state: next, card, undoneLog: log };
  }

  /**
   * 记录跟读练习（与复习评分彻底分离，绝不修改 FSRS 调度）(A10 / A13 / P0-1)
   * - 严禁将模拟示范（mock_demo / isDemo）或重复分析（相同 attemptId / reanalysis）计入个人跟读记录
   * - 严禁将空录音 / 0 时长录音计入个人跟读记录
   * - 有效真人录音或导入录音即使无法可靠评估，也允许保留 1 次尝试（reliable=false, contourSimilarity=null）
   * - 不修改、不删除已有历史记录
   */
  function appendShadowRecord(state, rec) {
    if (!rec || typeof rec !== 'object') {
      return { ok: false, reason: 'invalid_record', state };
    }
    const rawSource = String(rec.source || '').trim();
    if (rec.isDemo === true || rawSource === 'mock_demo' || rawSource === 'demo') {
      return { ok: false, reason: 'demo_not_recorded', state };
    }
    if (rec.isReanalysis === true || rawSource === 'reanalysis') {
      return { ok: false, reason: 'reanalysis_not_recorded', state };
    }
    const durationSec = Number(rec.durationSec) || 0;
    if (rec.empty === true || durationSec <= 0) {
      return { ok: false, reason: 'empty_recording', state };
    }

    const attemptId = String(rec.attemptId || '').trim();
    const existingRecords = Array.isArray(state && state.shadowRecords) ? state.shadowRecords : [];
    if (attemptId && existingRecords.some((r) => r && r.attemptId === attemptId)) {
      return { ok: false, reason: 'duplicate_attempt', state };
    }

    const source = rawSource === 'imported_audio' ? 'imported_audio' : 'mic_recording';
    const reliable = rec.reliable !== false;
    const sim = reliable && Number.isFinite(Number(rec.contourSimilarity))
      ? Number(rec.contourSimilarity)
      : null;

    const next = cloneState(state);
    const row = {
      shadowId: createStableId('sh'),
      attemptId,
      source,
      sourceLabel: String(rec.sourceLabel || '').trim(),
      clipId: String(rec.clipId || ''),
      sceneId: String(rec.sceneId || ''),
      recordedAt: new Date().toISOString(),
      savedAudioClipId: String(rec.savedAudioClipId || ''),
      contourSimilarity: sim,
      reliable,
      durationSec,
    };
    next.shadowRecords.unshift(row);
    if (next.shadowRecords.length > 200) next.shadowRecords.length = 200;
    return { ok: true, state: next, record: row };
  }

  /**
   * 轻量本地候选表达探测器（辅助在手机上快速点选口语缩约/结构，不代替用户手选）
   */
  const EXPRESSION_RULES = [
    { re: /[^\s、。！？]{1,5}(?:ちゃった|じゃった|ちゃう|じゃう|ちゃって|じゃって)/g, role: '口语缩约', note: '「〜てしまう」口语缩约（忍不住 / 不小心完成）' },
    { re: /[^\s、。！？]{1,5}(?:といた|とく|どいた|どく)/g, role: '口语缩约', note: '「〜ておく」口语缩约（提前做好准备）' },
    { re: /[^\s、。！？]{1,5}(?:なきゃいけない|なきゃ|ないとやばい|ないと)/g, role: '必须/条件缩约', note: '「〜なければいけない」口语缩约' },
    { re: /(?:先に)?(?:行ってて|待ってて|食べてて|見てて|帰ってて)/g, role: '行动方向缩约', note: '「〜ていて」在口语中省略了假名「い」，留意动作执行者' },
    { re: /[^\s、。！？]{1,6}ば[^\s、。！？]{1,6}ほど/g, role: '程度变化结构', note: '「〜ば〜ほど」表示越……越……' },
    { re: /[^\s、。！？]{1,5}に(?:直接)?聞[くいた]/g, role: '助词搭配', note: '「人 + に + 聞く」向某人打听/询问' },
    { re: /[^\s、。！？]{1,5}に遅れ[^\s、。！？]{0,4}/g, role: '助词搭配', note: '「〜に遅れる」迟到对象用助词 に' },
    { re: /(?:今日|一日|世界中|今年)中(?:に)?/g, role: '时间/范围后缀', note: '「〜中（じゅう）」在……之内 / 整个期间' },
    { re: /まさか[^\s、。！？]{1,10}なんて/g, role: '语气结构', note: '「まさか〜なんて」万万没想到竟然……' },
  ];

  function detectCandidateExpressions(jpText) {
    const s = String(jpText || '').trim();
    if (!s) return [];
    const seen = new Set();
    const hits = [];
    for (const rule of EXPRESSION_RULES) {
      rule.re.lastIndex = 0;
      let m;
      while ((m = rule.re.exec(s)) !== null) {
        const text = m[0].trim();
        if (!text || seen.has(text)) continue;
        seen.add(text);
        hits.push({ text, role: rule.role, note: rule.note });
      }
    }
    return hits.slice(0, 6);
  }

  /**
   * 计算首页 5 种状态（严格对齐定稿 02 节与 A08）
   */
  function computeHomeModel(state, prefs, env, now) {
    const q = buildReviewQueue(state, now, {
      dailyNewLimit: prefs && prefs.dailyNewLimit != null ? prefs.dailyNewLimit : DEFAULT_DAILY_NEW_LIMIT,
      batchSize: DEFAULT_BATCH_SIZE,
    });
    const hasRecent = !!(prefs && prefs.lastSession && prefs.lastSession.title);
    const hasAnyCards = (state.cards || []).some((c) => !c.archived);
    const hasHistory = (state.reviewLogs || []).length > 0 || (state.scenes || []).length > 0 || hasRecent;

    let mode = 'first_open';
    let primaryAction = 'listen_first';
    let primaryLabel = '听第一句示例';
    let secondaryHint = '无需导入文件或开麦，约 3 分钟先听懂一个词再听清整句';

    if (q.totalEligible > 0) {
      mode = 'due_ready';
      primaryAction = 'start_review';
      const batchN = q.batchCards.length;
      primaryLabel = batchN < DEFAULT_BATCH_SIZE
        ? `开始盲听，先练 ${batchN} 张`
        : `开始盲听，先练 ${DEFAULT_BATCH_SIZE} 张`;
      secondaryHint = q.dueCount > 0
        ? `当前到期 ${q.dueCount} 张，今日可学新卡 ${q.newAvailableCount} 张（不要求一次清空）`
        : `当前有 ${q.newAvailableCount} 张新卡待首次学习`;
    } else if (hasRecent) {
      mode = 'review_done';
      primaryAction = 'resume_listen';
      primaryLabel = '继续上次精听';
      secondaryHint = hasAnyCards
        ? `当前没有到期卡片，已入队新卡共 ${q.newTotalCount} 张（今日已学 ${q.todayNewLearned}/${q.dailyNewLimit}）`
        : '回到最近停下的那一句，听清卡住的地方再决定是否建卡';
    } else if (hasHistory) {
      mode = 'no_recent';
      primaryAction = 'listen_first';
      primaryLabel = '听第一句示例';
      secondaryHint = '暂无最近播放记录，可从精选示例开始或导入自己的原声素材';
    }

    const notices = [];
    if (env && env.online === false) {
      notices.push('当前处于离线状态：本地原声播放、跟读回听、复习与自评均可正常使用，仅在线查词与远程同步暂停。');
    }
    if (env && env.micPermission === 'denied') {
      notices.push('麦克风权限已关闭：不影响听原声、查看拆解与盲听自评，需要跟读时可在系统设置中开启。');
    }

    return {
      mode,
      primaryAction,
      primaryLabel,
      secondaryHint,
      queueInfo: q,
      hasRecent,
      lastSession: (prefs && prefs.lastSession) || null,
      notices,
    };
  }

  /**
   * 幂等迁移旧版 v1 数据（重复执行不增加副本，识别旧查词伪 0 型与残缺假名）(A04 / A06)
   */
  function migrateLegacyV1Data(currentState, legacyInput) {
    const next = cloneState(currentState);
    const input = legacyInput || {};
    const customPack = input.customPack || { pitch: [], verbs: [], scenes: [] };
    const clipMetaMap = input.clipMetaMap || new Map();

    let migratedScenes = 0;
    let cleanedUnknownAccents = 0;
    let flaggedUnverifiedKana = 0;

    // 1. 迁移旧自定义句卡（使用确定性 ID 保证多次运行幂等不重复）
    const existingSceneIds = new Set(next.scenes.map((s) => s.sceneId));
    const existingClipIds = new Set(next.clips.map((c) => c.clipId));
    const existingMatIds = new Set(next.materials.map((m) => m.materialId));

    for (const sc of (customPack.scenes || [])) {
      if (!sc || !sc.jp) continue;
      const jp = String(sc.jp).trim();
      const legacyKey = `sc:${jp}`;
      const h = deterministicHash(`${sc.category || ''}|${jp}`);
      const sceneId = `sc_leg_${h}`;
      const clipId = `clip_leg_${h}`;
      const materialId = `mat_leg_${h}`;

      if (existingSceneIds.has(sceneId)) continue;

      const legacyMeta = clipMetaMap instanceof Map ? clipMetaMap.get(legacyKey) : (clipMetaMap && clipMetaMap[legacyKey]);
      const hasKanji = JP ? JP.containsKanji(jp) : /[\u4e00-\u9faf]/.test(jp);
      let kana = String(sc.kana || '').trim();
      let kanaStatus = 'unverified';

      // 检测旧版删汉字导致的残缺假名
      if (hasKanji) {
        const strippedBug = jp.replace(/[^\u3040-\u30ffー]/g, '');
        if (!kana || kana === jp || kana === strippedBug) {
          kana = '';
          flaggedUnverifiedKana++;
        }
      }

      if (!existingMatIds.has(materialId)) {
        next.materials.push({
          materialId,
          title: String(sc.category || '旧版收藏迁移'),
          sourceType: 'legacy_v1',
          audioType: legacyMeta ? 'user_import' : 'none',
          sourceCredit: '从旧版句卡迁移',
          license: '',
          packId: '',
          packVersion: '',
          createdAt: (legacyMeta && legacyMeta.updatedAt) || new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
        existingMatIds.add(materialId);
      }

      if (legacyMeta && !existingClipIds.has(clipId)) {
        next.clips.push({
          clipId,
          materialId,
          startSec: 0,
          endSec: Number(legacyMeta.durationSec) || 0,
          durationSec: Number(legacyMeta.durationSec) || 0,
          mimeType: legacyMeta.mimeType || 'audio/wav',
          audioType: 'user_import',
          storageStatus: 'persisted',
          legacyClipKey: legacyKey,
          audioUrl: '',
          createdAt: legacyMeta.updatedAt || new Date().toISOString(),
        });
        existingClipIds.add(clipId);
      }

      next.scenes.push({
        sceneId,
        materialId,
        clipId: legacyMeta ? clipId : '',
        jp,
        kana,
        kanaStatus,
        verifiedSpans: [],
        romaji: String(sc.romaji || '').trim(),
        zh: String(sc.zh || '').trim(),
        notes: String(sc.tip || '').trim(),
        category: String(sc.category || '旧版收藏'),
        chunks: [],
        bookmarked: true,
        migratedFromLegacy: true,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      existingSceneIds.add(sceneId);
      migratedScenes++;
    }

    // 2. 修复旧 customPack.pitch 中的历史查词伪 0 型（保留真实平板型）
    const cleanedPitch = (customPack.pitch || []).map((p) => {
      if (!p) return p;
      const copy = Object.assign({}, p);
      const isLegacyLookupPlaceholder =
        copy.accent === 0 &&
        (String(copy.group || '') === '查词收藏' || String(copy.note || '').includes('在线查词收入')) &&
        copy.accentSource !== 'verified';
      if (isLegacyLookupPlaceholder) {
        copy.accent = null;
        copy.accentSource = 'unknown';
        cleanedUnknownAccents++;
      } else if (copy.accent === 0 && !copy.accentSource) {
        // 无法判断来源的历史 0 型：保留原值但提示复核
        copy.accentSource = 'legacy_unverified';
        copy.needsAccentReview = true;
      }
      return copy;
    });

    next.migrations = {
      legacyV1Done: true,
      migratedAt: next.migrations && next.migrations.migratedAt ? next.migrations.migratedAt : new Date().toISOString(),
      stats: {
        migratedScenes: ((next.migrations && next.migrations.stats && next.migrations.stats.migratedScenes) || 0) + migratedScenes,
        cleanedUnknownAccents,
        flaggedUnverifiedKana,
      },
    };

    return {
      state: next,
      cleanedCustomPack: Object.assign({}, customPack, { pitch: cleanedPitch }),
      migratedScenes,
      cleanedUnknownAccents,
      flaggedUnverifiedKana,
    };
  }

  /**
   * 个人完整数据备份与校验导入（明确区分于「导出内容包」）(A06)
   */
  function buildFullBackupPayload(state, audioEntriesBase64, prefs, customPack) {
    const st = cloneState(state);
    const clipsArr = Array.isArray(audioEntriesBase64) ? audioEntriesBase64 : [];
    return {
      format: 'shadow-pitch-lab-full-backup',
      schemaVersion: SCHEMA_VERSION,
      algorithmVersion: FSRS_LIB_VERSION,
      exportedAt: new Date().toISOString(),
      counts: {
        materials: st.materials.length,
        clips: st.clips.length,
        scenes: st.scenes.length,
        points: st.points.length,
        cards: st.cards.length,
        reviewLogs: st.reviewLogs.length,
        shadowRecords: st.shadowRecords.length,
        audioFiles: clipsArr.length,
      },
      prefs: prefs || {},
      customPack: customPack || { pitch: [], verbs: [], scenes: [] },
      state: st,
      audioFiles: clipsArr,
    };
  }

  function validateAndPreviewBackup(rawInput, currentState) {
    let parsed;
    try {
      parsed = typeof rawInput === 'string' ? JSON.parse(rawInput) : rawInput;
    } catch (_) {
      return { ok: false, error: '备份文件不是合法的 JSON，已中止导入且未改动原库。' };
    }
    if (!parsed || typeof parsed !== 'object' || parsed.format !== 'shadow-pitch-lab-full-backup') {
      return { ok: false, error: '这不是 ひとこと（Hitokoto）个人学习数据备份文件（若要导入词包请使用「导入内容包」）。' };
    }
    if (Number(parsed.schemaVersion) !== SCHEMA_VERSION) {
      return { ok: false, error: `不支持的备份版本号：${parsed.schemaVersion}` };
    }
    const st = parsed.state;
    if (!st || typeof st !== 'object' || !Array.isArray(st.scenes) || !Array.isArray(st.cards) || !Array.isArray(st.reviewLogs)) {
      return { ok: false, error: '备份内容损坏：缺少必要的卡片或历史字段，原库未受影响。' };
    }
    const audioFiles = Array.isArray(parsed.audioFiles) ? parsed.audioFiles : [];
    for (const af of audioFiles) {
      if (!af || typeof af.key !== 'string' || typeof af.base64 !== 'string') {
        return { ok: false, error: '备份中的音频条目结构损坏，已拒绝导入以保护原库。' };
      }
    }

    const curCardIds = new Set(((currentState && currentState.cards) || []).map((c) => c.cardId));
    const curSceneIds = new Set(((currentState && currentState.scenes) || []).map((s) => s.sceneId));
    const conflictCards = st.cards.filter((c) => curCardIds.has(c.cardId)).length;
    const conflictScenes = st.scenes.filter((s) => curSceneIds.has(s.sceneId)).length;

    return {
      ok: true,
      preview: {
        exportedAt: parsed.exportedAt || '',
        algorithmVersion: parsed.algorithmVersion || FSRS_LIB_VERSION,
        materials: (st.materials || []).length,
        scenes: st.scenes.length,
        points: (st.points || []).length,
        cards: st.cards.length,
        reviewLogs: st.reviewLogs.length,
        effectiveLogs: st.reviewLogs.filter((l) => !l.undone).length,
        undoneLogs: st.reviewLogs.filter((l) => l.undone).length,
        audioFiles: audioFiles.length,
        conflictCards,
        conflictScenes,
      },
      payload: parsed,
    };
  }

  // ==================== v0.3 音频来源分级与引导练习纯逻辑判定（零副作用，与 FSRS 严格隔离） ====================
  const REAL_AUDIO_KINDS = new Set(['real_human', 'cached_real_human']);

  function isRealAudioKind(audioKind) {
    return REAL_AUDIO_KINDS.has(String(audioKind || ''));
  }

  function canAudioKindUnlockGuidedComprehension(audioKind) {
    return isRealAudioKind(audioKind);
  }

  function canAudioKindCreateRecallCard(audioKind) {
    return isRealAudioKind(audioKind);
  }

  /**
   * 统一归类示例句音频解析结果：
   * - cached_real_human：本地缓存（内存或 AudioStore 非合成切片）的真人原声
   * - real_human：实时网络获取成功的真人原声
   * - synthetic_demo：固有合成示范句（仅允许示范试听，不可参与原声听懂统计或建卡）
   * - unavailable：真人原声获取失败（404/断网等），严禁回退为合成示范音
   */
  function classifyExampleAudioResolution(exampleObj, probe, opts) {
    const o = opts || {};
    const ex = exampleObj || {};
    const p = probe || {};
    const requireReal = !!o.requireReal;
    const isDeclaredReal = ex.audioType === 'real_human' || (!!ex.audioUrl && ex.audioType !== 'synthetic_temp');

    if (p.cachedRealBlob) {
      return {
        ok: true,
        blob: p.cachedRealBlob,
        audioKind: 'cached_real_human',
        isReal: true,
        isCached: true,
        canUnlockComprehension: true,
        canCreateRecallCard: true,
        reason: 'ok',
        httpStatus: 0,
      };
    }

    if (p.fetchedRealBlob && isDeclaredReal) {
      return {
        ok: true,
        blob: p.fetchedRealBlob,
        audioKind: 'real_human',
        isReal: true,
        isCached: false,
        canUnlockComprehension: true,
        canCreateRecallCard: true,
        reason: 'ok',
        httpStatus: Number(p.httpStatus) || 200,
      };
    }

    if (isDeclaredReal) {
      return {
        ok: false,
        blob: null,
        audioKind: 'unavailable',
        isReal: false,
        isCached: false,
        canUnlockComprehension: false,
        canCreateRecallCard: false,
        reason: p.fetchReason || 'real_audio_unavailable',
        httpStatus: Number(p.httpStatus) || 0,
      };
    }

    if (!requireReal && p.syntheticBlob) {
      return {
        ok: true,
        blob: p.syntheticBlob,
        audioKind: 'synthetic_demo',
        isReal: false,
        isCached: false,
        canUnlockComprehension: false,
        canCreateRecallCard: false,
        reason: 'synthetic_demo_only',
        httpStatus: 0,
      };
    }

    return {
      ok: false,
      blob: null,
      audioKind: requireReal ? 'unavailable' : 'synthetic_demo',
      isReal: false,
      isCached: false,
      canUnlockComprehension: false,
      canCreateRecallCard: false,
      reason: requireReal ? 'real_audio_required' : 'audio_unavailable',
      httpStatus: Number(p.httpStatus) || 0,
    };
  }

  function evaluateGuidedPlaySuccess(session, snapshot, runtime) {
    if (!session || !snapshot || !runtime) {
      return { accepted: false, reason: 'missing_context' };
    }
    if (snapshot.reqId !== runtime.currentReqId) {
      return { accepted: false, reason: 'stale_request' };
    }
    if (session.sessionId !== snapshot.sessionId) {
      return { accepted: false, reason: 'session_changed' };
    }
    if (session.materialId !== snapshot.materialId) {
      return { accepted: false, reason: 'sentence_changed' };
    }
    if (session.step !== snapshot.step) {
      return { accepted: false, reason: 'step_changed' };
    }
    if (!canAudioKindUnlockGuidedComprehension(snapshot.audioKind)) {
      return { accepted: false, reason: 'non_real_audio' };
    }
    if (snapshot.step === 'listen') {
      return { accepted: true, field: 'listenPlayed' };
    }
    if (snapshot.step === 'relisten') {
      if (snapshot.peekOpen || runtime.currentPeekOpen || snapshot.peekSeq !== runtime.currentPeekSeq) {
        return { accepted: false, reason: 'peek_invalidated' };
      }
      return { accepted: true, field: 'relistenPlayedClean' };
    }
    return { accepted: false, reason: 'non_gated_step' };
  }

  function canCommitGuidedFirstRating(session) {
    return !!(session && session.step === 'listen' && session.listenPlayed === true);
  }

  function canCommitGuidedBlindRelisten(session, guidedPeekOpen) {
    return !!(session && session.step === 'relisten' && !guidedPeekOpen && session.relistenPlayedClean === true);
  }

  /**
   * 统一更新引导单句记录：
   * - 保留 firstRating 作为历史自评
   * - 后续有效再听判断（relisten_got_it / relisten_with_hint / relisten_fuzzy）优先决定最终态
   * - 已借助提示理解后再次独立盲听失败（relisten_fuzzy）保留 assisted=true，确保本轮与今日累计一致
   */
  function applyGuidedOutcomeTransition(prevRec, action) {
    const prev = prevRec && typeof prevRec === 'object' ? Object.assign({}, prevRec) : {};
    const act = action && typeof action === 'object' ? action : {};
    const type = String(act.type || '');
    const cardAddedId = prev.cardAddedId || '';

    if (type === 'first_rate' || type === 'revise_first') {
      const rating = ['understood', 'partial', 'missed'].includes(act.rating) ? act.rating : null;
      return {
        firstRating: rating,
        relistenRating: null,
        breakthrough: false,
        assisted: false,
        skipped: false,
        dropped: false,
        cardAddedId,
      };
    }

    if (type === 'relisten_got_it') {
      const firstRating = act.firstRating !== undefined ? act.firstRating : (prev.firstRating || null);
      const isBreakthrough = firstRating !== 'understood';
      return {
        firstRating,
        relistenRating: 'got_it',
        breakthrough: isBreakthrough,
        assisted: false,
        skipped: false,
        dropped: false,
        cardAddedId,
      };
    }

    if (type === 'relisten_with_hint') {
      const firstRating = act.firstRating !== undefined ? act.firstRating : (prev.firstRating || null);
      return {
        firstRating,
        relistenRating: 'with_hint',
        breakthrough: false,
        assisted: true,
        skipped: false,
        dropped: false,
        cardAddedId,
      };
    }

    if (type === 'relisten_fuzzy') {
      const firstRating = act.firstRating !== undefined ? act.firstRating : (prev.firstRating || null);
      const keepAssisted = prev.assisted === true || prev.relistenRating === 'with_hint';
      return {
        firstRating,
        relistenRating: 'still_fuzzy',
        breakthrough: false,
        assisted: keepAssisted,
        skipped: false,
        dropped: false,
        cardAddedId,
      };
    }

    if (type === 'drop') {
      if (prev.breakthrough === true || prev.assisted === true) {
        return prev;
      }
      return {
        firstRating: prev.firstRating || null,
        relistenRating: prev.relistenRating || 'still_fuzzy',
        breakthrough: false,
        assisted: false,
        skipped: false,
        dropped: true,
        cardAddedId,
      };
    }

    if (type === 'skip') {
      if (prev.firstRating || prev.relistenRating || prev.breakthrough || prev.assisted) {
        return prev;
      }
      return {
        firstRating: null,
        relistenRating: null,
        breakthrough: false,
        assisted: false,
        skipped: true,
        dropped: false,
        cardAddedId,
      };
    }

    return prev;
  }

  /**
   * 统一判定单句最终状态、Step 4 反馈文案与小结标签（jp-ui.js 与 study-core.js 唯一真源）
   */
  function resolveGuidedSentenceOutcome(rec, cardAddedHere) {
    const added = !!cardAddedHere;
    if (!rec || typeof rec !== 'object') {
      return {
        outcomeKey: 'unpracticed',
        practiced: false,
        breakthrough: false,
        assisted: false,
        canRetryBlind: false,
        statusText: '本轮未练',
        feedbackHeadline: '',
        feedbackSubline: '',
      };
    }

    const isBreakthrough = rec.breakthrough === true;
    const isAssisted = !isBreakthrough && (rec.assisted === true || rec.relistenRating === 'with_hint');
    const isPracticed = !rec.skipped && !!(rec.firstRating || rec.relistenRating || isBreakthrough || isAssisted);

    if (!isPracticed && rec.skipped) {
      return {
        outcomeKey: 'skipped',
        practiced: false,
        breakthrough: false,
        assisted: false,
        canRetryBlind: false,
        statusText: added ? '已加入复习' : '已跳过',
        feedbackHeadline: '',
        feedbackSubline: '',
      };
    }

    if (isBreakthrough) {
      return {
        outcomeKey: 'breakthrough',
        practiced: true,
        breakthrough: true,
        assisted: false,
        canRetryBlind: false,
        statusText: added ? '听懂并已加入复习' : '撤提示后听懂',
        feedbackHeadline: '这句已经听出来了',
        feedbackSubline: '刚才还没完全听清，撤掉提示后独立再听已经抓住了。这部分只计入撤提示听懂，不改动盲听复习间隔。',
      };
    }

    if (isAssisted && rec.relistenRating === 'still_fuzzy') {
      return {
        outcomeKey: 'assisted_blind_fuzzy',
        practiced: true,
        breakthrough: false,
        assisted: true,
        canRetryBlind: true,
        statusText: added ? '借助提示并已加入复习' : '借助提示理解（独立盲听仍需练）',
        feedbackHeadline: '已借助提示看懂，独立盲听仍需练习',
        feedbackSubline: '这句仍保留在「借助提示理解」记录中（与今日统计一致，不计入撤提示听懂）；撤掉提示后的独立听辨还不稳，建议加入盲听复习或再遮住听一次。',
      };
    }

    if (isAssisted) {
      return {
        outcomeKey: 'assisted',
        practiced: true,
        breakthrough: false,
        assisted: true,
        canRetryBlind: true,
        statusText: added ? '借助提示并已加入复习' : '借助提示理解',
        feedbackHeadline: '借助提示已经看懂了',
        feedbackSubline: '这句是对照原文理解的，已单独记为「借助提示理解」，不计入撤提示听懂；可以收进盲听复习，或点下方重新遮住再听一次。',
      };
    }

    // 后续有效再听判断优先于首次自评（保留 firstRating === 'understood' 历史，但不覆盖本次模糊结论）
    if (rec.relistenRating === 'still_fuzzy') {
      if (rec.firstRating === 'understood' && !rec.dropped) {
        return {
          outcomeKey: 'relisten_fuzzy_after_understood',
          practiced: true,
          breakthrough: false,
          assisted: false,
          canRetryBlind: true,
          statusText: added ? '再听仍模糊，已加入复习' : '再听仍模糊',
          feedbackHeadline: '遮住提示再听后，还是有点模糊',
          feedbackSubline: '首次自评虽然觉得听懂了，但撤掉提示独立再听时仍有卡壳，已按本次再听结果记录。可以把关键词块收进盲听复习，或重新遮住再听一次。',
        };
      }
      const isDrop = rec.dropped === true;
      return {
        outcomeKey: isDrop ? 'dropped' : 'still_fuzzy',
        practiced: true,
        breakthrough: false,
        assisted: false,
        canRetryBlind: true,
        statusText: added ? '已加入复习' : (isDrop ? '暂先放下' : '再听仍模糊'),
        feedbackHeadline: '暂时还有点模糊也没关系',
        feedbackSubline: '可以把卡住的这个词块收进盲听复习隔天再听，也可以直接先放下换下一句。',
      };
    }

    if (rec.firstRating === 'understood') {
      const confirmedByRelisten = rec.relistenRating === 'got_it';
      return {
        outcomeKey: 'understood',
        practiced: true,
        breakthrough: false,
        assisted: false,
        canRetryBlind: false,
        statusText: added ? '本来就听懂，已加入复习' : '本来就听懂',
        feedbackHeadline: '意思已经对上了',
        feedbackSubline: confirmedByRelisten
          ? '遮住提示独立再听也确认听懂了，可以直接去下一句，或者去跟读打磨语调。'
          : '这句你本来就能听懂，可以直接去下一句，或者去跟读打磨语调。',
      };
    }

    return {
      outcomeKey: 'practiced',
      practiced: isPracticed,
      breakthrough: false,
      assisted: false,
      canRetryBlind: true,
      statusText: added ? '已加入复习' : '已听过',
      feedbackHeadline: '暂时还有点模糊也没关系',
      feedbackSubline: '可以把卡住的这个词块收进盲听复习隔天再听，也可以直接先放下换下一句。',
    };
  }

  function computeGuidedRoundSummary(setMaterialIds, sessionResults, activeCardIds) {
    const ids = Array.isArray(setMaterialIds) ? setMaterialIds : [];
    const results = sessionResults && typeof sessionResults === 'object' ? sessionResults : {};
    const activeSet = activeCardIds instanceof Set ? activeCardIds : new Set(Array.isArray(activeCardIds) ? activeCardIds : []);

    let practiced = 0;
    let breakthrough = 0;
    let assisted = 0;
    let added = 0;
    const items = [];

    for (const matId of ids) {
      const rec = results[matId] && typeof results[matId] === 'object' ? results[matId] : null;
      const cardAddedHere = !!(rec && rec.cardAddedId && activeSet.has(rec.cardAddedId));
      const outcome = resolveGuidedSentenceOutcome(rec, cardAddedHere);

      if (outcome.practiced) practiced += 1;
      if (outcome.breakthrough) breakthrough += 1;
      if (outcome.assisted) assisted += 1;
      if (cardAddedHere) added += 1;

      items.push({
        materialId: matId,
        outcomeKey: outcome.outcomeKey,
        practiced: outcome.practiced,
        breakthrough: outcome.breakthrough,
        assisted: outcome.assisted,
        cardAddedHere,
        statusText: outcome.statusText,
      });
    }

    return {
      total: ids.length,
      practiced,
      breakthrough,
      assisted,
      added,
      items,
    };
  }

  function isSameMaterialSet(orderA, orderB) {
    if (!Array.isArray(orderA) || !Array.isArray(orderB) || orderA.length !== orderB.length) return false;
    const setB = new Set(orderB);
    if (setB.size !== orderB.length) return false;
    const seen = new Set();
    for (const id of orderA) {
      if (!setB.has(id) || seen.has(id)) return false;
      seen.add(id);
    }
    return true;
  }

  /**
   * 取得当前引导会话应使用的句序（优先保留进行中旧轮的 orderIds 快照，否则使用组当前配置顺序）
   */
  function getGuidedSessionOrderIds(setObj, gs) {
    const canonical = setObj && Array.isArray(setObj.materialIds) ? setObj.materialIds.slice() : [];
    if (gs && Array.isArray(gs.orderIds) && isSameMaterialSet(gs.orderIds, canonical)) {
      return gs.orderIds.slice();
    }
    return canonical;
  }

  /**
   * 组内调序后的旧会话安全恢复（纯函数，先用 setId + materialId 定位，绝不先按旧 index 覆盖 materialId）
   * - 已有合法 orderIds：沿用原轮顺序并按 materialId 对齐 index
   * - 升级前旧会话无 orderIds 且 materialId 仍在本组：
   *   若直接切到新顺序会导致跳过未练句或重练已练句，则优先锁定匹配的 legacyOrders（否则用已练+当前+未练保底），
   *   让进行中的旧轮按原顺序完整收尾；新开轮次自动使用最新配置顺序
   * - 若旧 materialId 已失效：安全回退到新顺序第 1 句，并清空与原句绑定的播放资格与临时状态
   */
  function reconcileGuidedSession(setObj, gs) {
    const canonical = setObj && Array.isArray(setObj.materialIds) ? setObj.materialIds.slice() : [];
    if (!gs || canonical.length === 0) {
      return { session: gs, orderIds: canonical, repaired: false, fallbackReset: false, usingLegacyOrder: false };
    }
    const next = JSON.parse(JSON.stringify(gs));
    const legacyList = Array.isArray(setObj.legacyOrders)
      ? setObj.legacyOrders.filter((ord) => isSameMaterialSet(ord, canonical))
      : [];
    const curMatId = String(next.materialId || '').trim();
    const rawIndex = Number.isFinite(Number(next.index)) ? Math.trunc(Number(next.index)) : 0;

    // 1. 小结态：仅补齐 orderIds 供小结列表按当轮顺序展示，不重开步骤
    if (next.step === 'summary') {
      let summaryOrder = canonical;
      if (Array.isArray(next.orderIds) && isSameMaterialSet(next.orderIds, canonical)) {
        summaryOrder = next.orderIds.slice();
      } else if (curMatId) {
        const hitLegacy = legacyList.find((ord) => ord[ord.length - 1] === curMatId);
        if (hitLegacy && canonical[canonical.length - 1] !== curMatId) {
          summaryOrder = hitLegacy.slice();
        }
      }
      next.orderIds = summaryOrder;
      next.index = Math.max(0, Math.min(summaryOrder.length - 1, rawIndex));
      if (!curMatId || !summaryOrder.includes(curMatId)) {
        next.materialId = summaryOrder[next.index] || summaryOrder[0];
      }
      const usingLegacyOrder = summaryOrder.some((id, idx) => id !== canonical[idx]);
      return { session: next, orderIds: summaryOrder, repaired: false, fallbackReset: false, usingLegacyOrder };
    }

    // 2. 旧 materialId 已失效或缺失：安全回退到新顺序第 1 句并清空所有与原句绑定的播放资格
    if (!curMatId || !canonical.includes(curMatId)) {
      next.orderIds = canonical.slice();
      next.index = 0;
      next.materialId = canonical[0];
      next.step = 'listen';
      next.firstRating = null;
      next.relistenRating = null;
      next.listenPlayed = false;
      next.relistenPlayedClean = false;
      next.usedHint = false;
      next.cardAddedId = '';
      next.cardAddedTarget = '';
      next.inProgress = true;
      return { session: next, orderIds: next.orderIds, repaired: true, fallbackReset: true, usingLegacyOrder: false };
    }

    // 3. 已有合法 orderIds 快照：直接沿用并按 materialId 锁定精确 index（不改动步骤与播放态）
    if (Array.isArray(next.orderIds) && isSameMaterialSet(next.orderIds, canonical)) {
      const idx = next.orderIds.indexOf(curMatId);
      const changed = idx !== rawIndex;
      next.index = idx;
      const usingLegacyOrder = next.orderIds.some((id, i) => id !== canonical[i]);
      return { session: next, orderIds: next.orderIds.slice(), repaired: changed, fallbackReset: false, usingLegacyOrder };
    }

    // 4. 升级前无 orderIds 的进行中旧轮：优先保留原轮顺序不漏句、不重练
    const newIdx = canonical.indexOf(curMatId);
    const results = next.results && typeof next.results === 'object' ? next.results : {};
    const doneIds = new Set(Object.keys(results).filter((id) => canonical.includes(id) && id !== curMatId));

    // 判断若直接切去 canonical 是否会把旧轮已练句甩到后面，或把未练句甩到前面跳过
    const newOrderHasConflict = (rawIndex !== newIdx)
      || [...doneIds].some((id) => canonical.indexOf(id) > newIdx)
      || canonical.slice(0, newIdx).some((id) => !doneIds.has(id));

    let chosenOrder = canonical.slice();
    if (newOrderHasConflict) {
      const matchedLegacy = legacyList.find((ord) => ord[rawIndex] === curMatId);
      if (matchedLegacy) {
        chosenOrder = matchedLegacy.slice();
      } else {
        // 无预置旧序时的保底顺序：已练句在前 + 当前句 + 未练句在后，确保零漏句、不重练
        const doneBefore = canonical.filter((id) => id !== curMatId && doneIds.has(id));
        const remainingAfter = canonical.filter((id) => id !== curMatId && !doneIds.has(id));
        chosenOrder = [...doneBefore, curMatId, ...remainingAfter];
      }
    }

    next.orderIds = chosenOrder;
    next.index = chosenOrder.indexOf(curMatId);
    const usingLegacyOrder = chosenOrder.some((id, i) => id !== canonical[i]);
    return {
      session: next,
      orderIds: chosenOrder.slice(),
      repaired: usingLegacyOrder || next.index !== rawIndex,
      fallbackReset: false,
      usingLegacyOrder,
    };
  }

  /**
   * 从自由精听切回引导模式时的目标组与会话保留策略（纯函数）
   * 解决同一句跨多个引导组（如 バス停で待ってるよ。）时，按数组顺序命中首个匹配组冲掉原会话的问题：
   * 1. 若已有引导会话所属组包含 curFreeId：
   *    - 未结束且仍是同一句：原样保留原组、当前步骤与播放态（preserve）
   *    - 未结束且为同组另一句：保留原组 setId、sessionId 与 results，切到该句（switch_in_set）
   *    - 已到小结页：优先回到原组开新会话（start_matched），不跳去其他组
   * 2. 若 curFreeId 不在原组内，但在其他引导组内：切到首个匹配组（start_matched）
   * 3. 其余情况（非引导句或空值）：回到现有会话（fallback_existing）
   */
  function resolveGuidedReturnTarget(guidedSets, prevGs, curFreeId) {
    const sets = Array.isArray(guidedSets) ? guidedSets : [];
    const freeId = String(curFreeId || '').trim();
    const prevSet = prevGs && prevGs.setId ? sets.find((s) => s && s.id === prevGs.setId) || null : null;
    const prevActive = !!(prevGs && prevSet && prevGs.inProgress && prevGs.step !== 'summary');
    const prevOrderIds = prevSet ? getGuidedSessionOrderIds(prevSet, prevGs) : [];

    if (freeId && prevSet && prevOrderIds.length > 0) {
      const idxInPrev = prevOrderIds.indexOf(freeId);
      if (idxInPrev >= 0) {
        if (prevActive && prevGs.materialId === freeId) {
          return {
            action: 'preserve',
            setId: prevSet.id,
            index: idxInPrev,
            reason: 'same_active_sentence',
          };
        }
        if (prevActive) {
          return {
            action: 'switch_in_set',
            setId: prevSet.id,
            index: idxInPrev,
            reason: 'same_active_set',
          };
        }
        const canonicalIdx = (prevSet.materialIds || []).indexOf(freeId);
        return {
          action: 'start_matched',
          setId: prevSet.id,
          index: canonicalIdx >= 0 ? canonicalIdx : 0,
          reason: 'same_previous_set',
        };
      }
    }

    if (freeId) {
      for (const s of sets) {
        if (!s || !Array.isArray(s.materialIds)) continue;
        const idx = s.materialIds.indexOf(freeId);
        if (idx >= 0) {
          return {
            action: 'start_matched',
            setId: s.id,
            index: idx,
            reason: 'first_matched_set',
          };
        }
      }
    }

    return {
      action: 'fallback_existing',
      setId: prevSet ? prevSet.id : (sets[0] ? sets[0].id : ''),
      index: prevGs && Number.isFinite(prevGs.index) ? prevGs.index : 0,
      reason: 'no_guided_match',
    };
  }

  /**
   * 按配置顺序循环选择下一组（A -> B -> C -> A），确保每个引导组都能自然到达
   */
  function getNextGuidedSet(guidedSets, currentSetId) {
    const sets = Array.isArray(guidedSets) ? guidedSets.filter(Boolean) : [];
    if (sets.length === 0) return null;
    const idx = sets.findIndex((s) => s.id === currentSetId);
    if (idx < 0) return sets[0];
    return sets[(idx + 1) % sets.length];
  }

  /**
   * 从自由精听切回引导模式时的完整会话恢复与盲听资格校验（纯函数）
   * - 同句返回时保留 setId / sessionId / materialId / index / step / firstRating / listenPlayed / results / cardAddedId / cardAddedTarget
   * - 若切换期间在自由精听展示过原文、译文或提示（exposedHintDuringFree = true），
   *   则必须使 relistenPlayedClean 失效（置 false）并标 usedHint = true，防止绕过撤提示后的独立播放门槛
   */
  function applyGuidedReturnTransition(guidedSets, prevGs, curFreeId, opts) {
    const o = opts || {};
    const decision = resolveGuidedReturnTarget(guidedSets, prevGs, curFreeId);
    if (decision.action === 'preserve' && prevGs) {
      const nextSession = JSON.parse(JSON.stringify(prevGs));
      nextSession.inProgress = true;
      let relistenInvalidated = false;
      if (o.exposedHintDuringFree) {
        if (nextSession.relistenPlayedClean || nextSession.step === 'relisten') {
          nextSession.relistenPlayedClean = false;
          nextSession.usedHint = true;
          relistenInvalidated = true;
        }
      }
      return {
        action: 'preserve',
        setId: decision.setId,
        index: decision.index,
        reason: decision.reason,
        session: nextSession,
        relistenInvalidated,
      };
    }
    return {
      action: decision.action,
      setId: decision.setId,
      index: decision.index,
      reason: decision.reason,
      session: null,
      relistenInvalidated: false,
    };
  }

  /**
   * 口头题尝试记录转移（纯函数，独立于听力统计与 FSRS）：
   * - 跳过（skipped）不增加尝试次数 count，仅记录本轮跳过标记
   * - 有效自评（spoken / with_ref / not_yet）同一轮次内改选不重复累加，新轮次才 +1
   */
  function applyOralAttemptRecord(prevRecord, payload) {
    const p = payload || {};
    const status = String(p.status || '');
    const setId = String(p.setId || (prevRecord && prevRecord.setId) || '');
    const sessionId = String(p.sessionId || '');
    const nowIso = String(p.updatedAt || new Date().toISOString());
    const prevCount = prevRecord && Number.isFinite(Number(prevRecord.count))
      ? Math.max(0, Math.trunc(Number(prevRecord.count)))
      : 0;

    if (status === 'skipped') {
      return {
        status: prevRecord && ['spoken', 'with_ref', 'not_yet'].includes(prevRecord.status)
          ? prevRecord.status
          : 'skipped',
        setId,
        sessionId: prevRecord && prevRecord.sessionId ? String(prevRecord.sessionId) : '',
        lastSkippedSessionId: sessionId,
        updatedAt: nowIso,
        count: prevCount,
      };
    }

    if (!['spoken', 'with_ref', 'not_yet'].includes(status)) {
      return prevRecord ? Object.assign({}, prevRecord) : null;
    }

    const sameRoundRated = !!(
      prevRecord
      && prevRecord.sessionId
      && sessionId
      && prevRecord.sessionId === sessionId
      && ['spoken', 'with_ref', 'not_yet'].includes(prevRecord.status)
    );

    return {
      status,
      setId,
      sessionId,
      lastSkippedSessionId: prevRecord && prevRecord.lastSkippedSessionId === sessionId
        ? ''
        : String((prevRecord && prevRecord.lastSkippedSessionId) || ''),
      updatedAt: nowIso,
      count: sameRoundRated ? Math.max(1, prevCount) : (prevCount + 1),
    };
  }

  return {
    SCHEMA_VERSION,
    FSRS_LIB_VERSION,
    DEFAULT_RETENTION,
    DEFAULT_DAILY_NEW_LIMIT,
    DEFAULT_BATCH_SIZE,
    RATING_LABELS,
    createStableId,
    deterministicHash,
    createEmptyStudyState,
    serializeFsrsCard,
    hydrateFsrsCard,
    getLocalDayKey,
    addCollectionScene,
    updateSceneItem,
    unbookmarkScene,
    getClipDeletionImpact,
    findDuplicateCards,
    appendExampleToPoint,
    createReviewCard,
    undoCreateCard,
    countTodayNewLearned,
    countTodayEffectiveReviews,
    buildReviewQueue,
    formatIntervalHuman,
    previewRatingIntervals,
    rateReviewCard,
    undoReviewLog,
    appendShadowRecord,
    detectCandidateExpressions,
    computeHomeModel,
    migrateLegacyV1Data,
    buildFullBackupPayload,
    validateAndPreviewBackup,
    isRealAudioKind,
    canAudioKindUnlockGuidedComprehension,
    canAudioKindCreateRecallCard,
    classifyExampleAudioResolution,
    evaluateGuidedPlaySuccess,
    canCommitGuidedFirstRating,
    canCommitGuidedBlindRelisten,
    applyGuidedOutcomeTransition,
    resolveGuidedSentenceOutcome,
    computeGuidedRoundSummary,
    getGuidedSessionOrderIds,
    reconcileGuidedSession,
    resolveGuidedReturnTarget,
    getNextGuidedSet,
    applyGuidedReturnTransition,
    applyOralAttemptRecord,
  };
});
