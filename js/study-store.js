/**
 * 语调叠影精听复读工坊：v0.2 个人学习状态 IndexedDB 持久层（原子提交 + 真实保存状态反馈）
 * 严格区分：
 * - 设置项保留在 localStorage
 * - 个人素材、句卡、知识点、FSRS 复习卡与可撤销历史存入 IndexedDB
 * - 评分/撤销写入失败时明确抛出错误，绝不静默假装成功
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./study-core.js'));
  } else {
    root.ShadowStudyStore = factory(root.ShadowStudyCore);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (StudyCore) {
  'use strict';

  const DB_NAME = 'shadow_pitch_lab_study_v2';
  const DB_VERSION = 1;
  const STORE_NAME = 'study_state';
  const STATE_KEY = 'primary_v2';
  const TIMEOUT_MS = 2500;

  let dbPromise = null;
  let memState = null;
  let faultMode = null; // 仅测试模拟：null | 'idb_unavailable' | 'tx_error' | 'timeout'

  function openDb() {
    if (faultMode === 'idb_unavailable') return Promise.resolve(null);
    if (dbPromise) return dbPromise;
    if (typeof indexedDB === 'undefined') return Promise.resolve(null);
    dbPromise = new Promise((resolve) => {
      let done = false;
      const finish = (v) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (!v) dbPromise = null;
        resolve(v);
      };
      const timer = setTimeout(() => finish(null), TIMEOUT_MS);
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = (e) => {
          const db = e.target.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME, { keyPath: 'key' });
          }
        };
        req.onsuccess = () => finish(req.result);
        req.onerror = () => finish(null);
        req.onblocked = () => finish(null);
      } catch (_) {
        finish(null);
      }
    });
    return dbPromise;
  }

  async function loadState() {
    const db = await openDb();
    if (!db) {
      if (!memState) memState = StudyCore.createEmptyStudyState();
      return { state: memState, storage: 'memory', persisted: false };
    }
    return new Promise((resolve) => {
      let done = false;
      const finish = (val) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(val);
      };
      const timer = setTimeout(() => {
        const fallback = memState || StudyCore.createEmptyStudyState();
        finish({ state: fallback, storage: 'memory', persisted: false, reason: 'timeout' });
      }, TIMEOUT_MS);
      try {
        const tx = db.transaction([STORE_NAME], 'readonly');
        const req = tx.objectStore(STORE_NAME).get(STATE_KEY);
        req.onsuccess = () => {
          const row = req.result;
          const loaded = row && row.value ? row.value : StudyCore.createEmptyStudyState();
          memState = loaded;
          finish({ state: loaded, storage: 'idb', persisted: true });
        };
        req.onerror = () => finish({ state: memState || StudyCore.createEmptyStudyState(), storage: 'memory', persisted: false });
        tx.onabort = () => finish({ state: memState || StudyCore.createEmptyStudyState(), storage: 'memory', persisted: false });
      } catch (_) {
        finish({ state: memState || StudyCore.createEmptyStudyState(), storage: 'memory', persisted: false });
      }
    });
  }

  /**
   * 原子提交整个学习状态（保证评分事件与卡片新状态同事务提交；失败时不更新内存副本并明确返回失败）
   */
  async function commitState(nextState, opts) {
    const strict = !!(opts && opts.strict);
    if (faultMode === 'tx_error') {
      return { ok: false, status: 'failed', persisted: false, storage: 'none', reason: 'tx_error' };
    }
    if (faultMode === 'timeout') {
      return { ok: false, status: 'uncertain', persisted: false, storage: 'none', reason: 'timeout' };
    }
    if (faultMode === 'idb_unavailable') {
      if (strict) {
        return { ok: false, status: 'failed', persisted: false, storage: 'none', reason: 'idb_unavailable' };
      }
      memState = nextState;
      return { ok: true, status: 'memory_only', persisted: false, storage: 'memory', reason: 'idb_unavailable' };
    }

    const db = await openDb();
    if (!db) {
      if (strict) {
        return { ok: false, status: 'failed', persisted: false, storage: 'none', reason: 'idb_unavailable' };
      }
      memState = nextState;
      return { ok: true, status: 'memory_only', persisted: false, storage: 'memory', reason: 'idb_unavailable' };
    }

    return new Promise((resolve) => {
      let done = false;
      const finish = (res) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(res);
      };
      const timer = setTimeout(() => {
        finish({ ok: false, status: 'uncertain', persisted: false, storage: 'none', reason: 'timeout' });
      }, TIMEOUT_MS);

      try {
        const tx = db.transaction([STORE_NAME], 'readwrite');
        tx.objectStore(STORE_NAME).put({
          key: STATE_KEY,
          updatedAt: new Date().toISOString(),
          value: nextState,
        });
        tx.oncomplete = () => {
          memState = nextState;
          finish({ ok: true, status: 'persisted', persisted: true, storage: 'idb', reason: 'ok' });
        };
        tx.onerror = () => {
          const err = tx.error;
          const isQuota = err && (err.name === 'QuotaExceededError' || /quota/i.test(String(err.message || '')));
          finish({
            ok: false,
            status: 'failed',
            persisted: false,
            storage: 'none',
            reason: isQuota ? 'quota_exceeded' : 'tx_error',
          });
        };
        tx.onabort = () => {
          finish({ ok: false, status: 'failed', persisted: false, storage: 'none', reason: 'tx_abort' });
        };
      } catch (_) {
        finish({ ok: false, status: 'failed', persisted: false, storage: 'none', reason: 'tx_error' });
      }
    });
  }

  function _setFaultMode(mode) {
    faultMode = mode || null;
    if (mode === 'idb_unavailable') dbPromise = null;
  }

  function _resetMemory() {
    memState = null;
  }

  return {
    loadState,
    commitState,
    _setFaultMode,
    _resetMemory,
  };
});
