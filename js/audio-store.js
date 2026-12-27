/**
 * 语调叠影精听复读工坊：音频切片持久化仓库（IndexedDB，双表元数据/二进制分离）
 * P0-2 原则：
 * 1. 仅当 IndexedDB readwrite 事务真正触发 oncomplete，才返回 status='persisted' / persisted=true
 * 2. IndexedDB 不可用、报错、空间不足时明确返回 status='memory_only' 与原因
 * 3. 超时导致事务结果不明时返回 status='uncertain'，提供 verifyClipPersisted 供核对后再重试，避免重复写入
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ShadowAudioStore = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DB_NAME = 'shadow_pitch_lab_audio_v1';
  const DB_VERSION = 1;
  const META_STORE = 'clip_meta';
  const BLOB_STORE = 'clip_blobs';
  const DEFAULT_TIMEOUT_MS = 2500;

  const memMeta = new Map();
  const memBlobs = new Map();
  let dbPromise = null;
  let faultMode = null; // 仅用于测试模拟：null | 'idb_unavailable' | 'tx_error' | 'quota_exceeded' | 'timeout'

  function getIdbFactory() {
    if (faultMode === 'idb_unavailable') return null;
    if (typeof indexedDB === 'undefined') return null;
    return indexedDB;
  }

  function openDb(timeoutMs) {
    if (faultMode === 'idb_unavailable') return Promise.resolve(null);
    if (dbPromise) return dbPromise;
    const idb = getIdbFactory();
    if (!idb) {
      dbPromise = Promise.resolve(null);
      return dbPromise;
    }
    dbPromise = new Promise((resolve) => {
      let settled = false;
      const finish = (val) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (!val) dbPromise = null; // 失败时不永久缓存 null，允许后续重试
        resolve(val);
      };
      const timer = setTimeout(() => finish(null), timeoutMs || DEFAULT_TIMEOUT_MS);
      try {
        const req = idb.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = (e) => {
          const db = e.target.result;
          if (!db.objectStoreNames.contains(META_STORE)) {
            db.createObjectStore(META_STORE, { keyPath: 'key' });
          }
          if (!db.objectStoreNames.contains(BLOB_STORE)) {
            db.createObjectStore(BLOB_STORE, { keyPath: 'key' });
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

  function isQuotaError(err) {
    if (!err) return false;
    const name = String(err.name || '');
    const msg = String(err.message || '');
    return name === 'QuotaExceededError' || /quota/i.test(name) || /quota|space|storage/i.test(msg);
  }

  async function saveClip(key, blob, meta, opts) {
    if (!key || !blob) {
      return {
        status: 'failed',
        persisted: false,
        storage: 'none',
        reason: 'invalid_input',
        meta: null,
      };
    }

    const byteLength = typeof blob.size === 'number'
      ? blob.size
      : (blob && typeof blob.byteLength === 'number' ? blob.byteLength : 0);

    const m = {
      key: String(key),
      fileName: String((meta && meta.fileName) || '原声切片.wav'),
      durationSec: Number.isFinite(Number(meta && meta.durationSec)) ? Number(Number(meta.durationSec).toFixed(2)) : 0,
      mimeType: String((blob && blob.type) || (meta && meta.mimeType) || 'audio/wav'),
      audioType: String((meta && meta.audioType) || 'user_import'),
      byteLength,
      updatedAt: new Date().toISOString(),
    };

    // 先保留内存副本用于当前会话播放，但绝不凭内存副本报告“已保存到本机”
    memMeta.set(m.key, m);
    memBlobs.set(m.key, blob);

    if (faultMode === 'idb_unavailable') {
      return { status: 'memory_only', persisted: false, storage: 'memory', reason: 'idb_unavailable', meta: m };
    }
    if (faultMode === 'quota_exceeded') {
      return { status: 'memory_only', persisted: false, storage: 'memory', reason: 'quota_exceeded', meta: m };
    }
    if (faultMode === 'tx_error') {
      return { status: 'memory_only', persisted: false, storage: 'memory', reason: 'tx_error', meta: m };
    }
    if (faultMode === 'timeout') {
      return { status: 'uncertain', persisted: false, storage: 'memory', reason: 'timeout', meta: m };
    }

    const timeoutMs = (opts && opts.timeoutMs) || DEFAULT_TIMEOUT_MS;
    const db = await openDb(timeoutMs);
    if (!db) {
      return {
        status: 'memory_only',
        persisted: false,
        storage: 'memory',
        reason: 'idb_unavailable',
        meta: m,
      };
    }

    return new Promise((resolve) => {
      let settled = false;
      const finish = (res) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(res);
      };

      const timer = setTimeout(() => {
        finish({
          status: 'uncertain',
          persisted: false,
          storage: 'memory',
          reason: 'timeout',
          meta: m,
        });
      }, timeoutMs);

      try {
        const tx = db.transaction([META_STORE, BLOB_STORE], 'readwrite');
        tx.objectStore(META_STORE).put(m);
        tx.objectStore(BLOB_STORE).put({ key: m.key, blob });
        tx.oncomplete = () => {
          finish({
            status: 'persisted',
            persisted: true,
            storage: 'idb',
            reason: 'ok',
            meta: m,
          });
        };
        tx.onerror = () => {
          const err = tx.error;
          finish({
            status: 'memory_only',
            persisted: false,
            storage: 'memory',
            reason: isQuotaError(err) ? 'quota_exceeded' : 'tx_error',
            meta: m,
          });
        };
        tx.onabort = () => {
          const err = tx.error;
          finish({
            status: 'memory_only',
            persisted: false,
            storage: 'memory',
            reason: isQuotaError(err) ? 'quota_exceeded' : 'tx_abort',
            meta: m,
          });
        };
      } catch (err) {
        finish({
          status: 'memory_only',
          persisted: false,
          storage: 'memory',
          reason: isQuotaError(err) ? 'quota_exceeded' : 'tx_error',
          meta: m,
        });
      }
    });
  }

  /**
   * 绕过内存缓存，直接核对某切片是否已真正持久化在 IndexedDB 中
   */
  async function verifyClipPersisted(key) {
    if (!key) return { persisted: false, meta: null };
    const db = await openDb();
    if (!db) return { persisted: false, meta: null };
    return new Promise((resolve) => {
      let settled = false;
      const finish = (val) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(val);
      };
      const timer = setTimeout(() => finish({ persisted: false, meta: null, reason: 'timeout' }), DEFAULT_TIMEOUT_MS);
      try {
        const tx = db.transaction([META_STORE, BLOB_STORE], 'readonly');
        const reqMeta = tx.objectStore(META_STORE).get(String(key));
        const reqBlob = tx.objectStore(BLOB_STORE).get(String(key));
        let metaRes = null;
        let blobRes = null;
        reqMeta.onsuccess = () => { metaRes = reqMeta.result || null; };
        reqBlob.onsuccess = () => { blobRes = reqBlob.result || null; };
        tx.oncomplete = () => {
          const ok = !!(blobRes && blobRes.blob);
          finish({ persisted: ok, meta: ok ? (metaRes || { key: String(key) }) : null });
        };
        tx.onerror = () => finish({ persisted: false, meta: null });
        tx.onabort = () => finish({ persisted: false, meta: null });
      } catch (_) {
        finish({ persisted: false, meta: null });
      }
    });
  }

  async function getSingleClip(key) {
    if (!key) return null;
    const k = String(key);
    if (memBlobs.has(k)) {
      return { meta: memMeta.get(k) || { key: k }, blob: memBlobs.get(k) };
    }
    const db = await openDb();
    if (!db) return null;
    return new Promise((resolve) => {
      let settled = false;
      const finish = (val) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(val);
      };
      const timer = setTimeout(() => finish(null), DEFAULT_TIMEOUT_MS);
      try {
        const tx = db.transaction([META_STORE, BLOB_STORE], 'readonly');
        const reqMeta = tx.objectStore(META_STORE).get(k);
        const reqBlob = tx.objectStore(BLOB_STORE).get(k);
        let metaRes = null;
        let blobRes = null;
        reqMeta.onsuccess = () => { metaRes = reqMeta.result || null; };
        reqBlob.onsuccess = () => { blobRes = reqBlob.result || null; };
        tx.oncomplete = () => {
          if (blobRes && blobRes.blob) {
            memMeta.set(k, metaRes || { key: k });
            memBlobs.set(k, blobRes.blob);
            finish({ meta: metaRes || { key: k }, blob: blobRes.blob });
          } else {
            finish(null);
          }
        };
        tx.onerror = () => finish(null);
        tx.onabort = () => finish(null);
      } catch (_) {
        finish(null);
      }
    });
  }

  async function getClip(key, fallbackKeys) {
    const primary = await getSingleClip(key);
    if (primary) return primary;
    if (Array.isArray(fallbackKeys)) {
      for (const fk of fallbackKeys) {
        if (!fk || fk === key) continue;
        const found = await getSingleClip(fk);
        if (found) return found;
      }
    }
    return null;
  }

  async function deleteClip(key) {
    if (!key) return { deleted: false, storage: 'none' };
    const k = String(key);
    memMeta.delete(k);
    memBlobs.delete(k);
    const db = await openDb();
    if (!db) return { deleted: true, storage: 'memory' };
    return new Promise((resolve) => {
      let settled = false;
      const finish = (val) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(val);
      };
      const timer = setTimeout(() => finish({ deleted: false, storage: 'uncertain' }), DEFAULT_TIMEOUT_MS);
      try {
        const tx = db.transaction([META_STORE, BLOB_STORE], 'readwrite');
        tx.objectStore(META_STORE).delete(k);
        tx.objectStore(BLOB_STORE).delete(k);
        tx.oncomplete = () => finish({ deleted: true, storage: 'idb' });
        tx.onerror = () => finish({ deleted: false, storage: 'idb' });
        tx.onabort = () => finish({ deleted: false, storage: 'idb' });
      } catch (_) {
        finish({ deleted: false, storage: 'idb' });
      }
    });
  }

  async function listAllMeta() {
    const out = new Map(memMeta);
    const db = await openDb();
    if (!db) return out;
    return new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(out);
      };
      const timer = setTimeout(finish, DEFAULT_TIMEOUT_MS);
      try {
        const tx = db.transaction([META_STORE], 'readonly');
        const req = tx.objectStore(META_STORE).getAll();
        req.onsuccess = () => {
          const rows = Array.isArray(req.result) ? req.result : [];
          for (const r of rows) {
            if (r && r.key) {
              out.set(r.key, r);
              memMeta.set(r.key, r);
            }
          }
          finish();
        };
        req.onerror = finish;
        tx.onabort = finish;
      } catch (_) {
        finish();
      }
    });
  }

  async function listAllEntries() {
    const metaMap = await listAllMeta();
    const out = [];
    for (const [k, meta] of metaMap.entries()) {
      const rec = await getSingleClip(k);
      if (rec && rec.blob) {
        out.push({ key: k, meta: rec.meta || meta, blob: rec.blob });
      }
    }
    return out;
  }

  function clearMemoryCache() {
    memMeta.clear();
    memBlobs.clear();
  }

  function _setFaultMode(mode) {
    faultMode = mode || null;
    if (mode === 'idb_unavailable') dbPromise = null;
  }

  return {
    saveClip,
    verifyClipPersisted,
    getClip,
    deleteClip,
    listAllMeta,
    listAllEntries,
    clearMemoryCache,
    _setFaultMode,
  };
});
