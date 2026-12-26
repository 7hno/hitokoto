/**
 * 语调叠影精听复读工坊：场景句卡真人音频持久化仓库（IndexedDB，双表元数据/二进制分离）
 * 支持桌面独立 App 与 iPhone Safari PWA 跨重启保存真人音频切片；
 * 带 onblocked/onabort 与超时保护，受限环境下自动平滑降级为内存 Map，永不挂死。
 */
(function (root) {
  'use strict';

  const DB_NAME = 'shadow_pitch_lab_audio_v1';
  const DB_VERSION = 1;
  const META_STORE = 'clip_meta';
  const BLOB_STORE = 'clip_blobs';
  const IDB_TIMEOUT_MS = 1000;

  const memMeta = new Map();
  const memBlobs = new Map();
  let dbPromise = null;

  function openDb() {
    if (dbPromise) return dbPromise;
    if (typeof indexedDB === 'undefined') {
      dbPromise = Promise.resolve(null);
      return dbPromise;
    }
    dbPromise = new Promise((resolve) => {
      let settled = false;
      const finish = (val) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(val);
      };
      const timer = setTimeout(() => finish(null), IDB_TIMEOUT_MS);
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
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

  async function saveClip(key, blob, meta) {
    if (!key || !blob) throw new Error('无效音频片段');
    const m = {
      key,
      fileName: String((meta && meta.fileName) || '真人原声.wav'),
      durationSec: Number.isFinite(Number(meta && meta.durationSec)) ? Number(Number(meta.durationSec).toFixed(2)) : 0,
      mimeType: String(blob.type || (meta && meta.mimeType) || 'audio/wav'),
      updatedAt: new Date().toISOString(),
    };
    memMeta.set(key, m);
    memBlobs.set(key, blob);

    const db = await openDb();
    if (!db) return m;
    return new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(m);
      };
      const timer = setTimeout(finish, IDB_TIMEOUT_MS);
      try {
        const tx = db.transaction([META_STORE, BLOB_STORE], 'readwrite');
        tx.objectStore(META_STORE).put(m);
        tx.objectStore(BLOB_STORE).put({ key, blob });
        tx.oncomplete = finish;
        tx.onerror = finish;
        tx.onabort = finish;
      } catch (_) {
        finish();
      }
    });
  }

  async function getClip(key) {
    if (!key) return null;
    if (memBlobs.has(key)) {
      return { meta: memMeta.get(key) || { key }, blob: memBlobs.get(key) };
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
      const timer = setTimeout(() => finish(null), IDB_TIMEOUT_MS);
      try {
        const tx = db.transaction([META_STORE, BLOB_STORE], 'readonly');
        const reqMeta = tx.objectStore(META_STORE).get(key);
        const reqBlob = tx.objectStore(BLOB_STORE).get(key);
        let metaRes = null;
        let blobRes = null;
        reqMeta.onsuccess = () => { metaRes = reqMeta.result || null; };
        reqBlob.onsuccess = () => { blobRes = reqBlob.result || null; };
        tx.oncomplete = () => {
          if (blobRes && blobRes.blob) {
            memMeta.set(key, metaRes || { key });
            memBlobs.set(key, blobRes.blob);
            finish({ meta: metaRes || { key }, blob: blobRes.blob });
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

  async function deleteClip(key) {
    if (!key) return;
    memMeta.delete(key);
    memBlobs.delete(key);
    const db = await openDb();
    if (!db) return;
    return new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(finish, IDB_TIMEOUT_MS);
      try {
        const tx = db.transaction([META_STORE, BLOB_STORE], 'readwrite');
        tx.objectStore(META_STORE).delete(key);
        tx.objectStore(BLOB_STORE).delete(key);
        tx.oncomplete = finish;
        tx.onerror = finish;
        tx.onabort = finish;
      } catch (_) {
        finish();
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
      const timer = setTimeout(finish, IDB_TIMEOUT_MS);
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

  root.ShadowAudioStore = {
    saveClip,
    getClip,
    deleteClip,
    listAllMeta,
  };
})(typeof window !== 'undefined' ? window : globalThis);
