/**
 * Cloudflare Pages Function：日语在线查词代理（GET /api/jp-lookup?q=...）
 * 防滥用策略：
 * 1. 双层缓存：优先命中 Cloudflare Cache API（caches.default）与实例内有界 LRU，重复查词不打上游 Jisho；
 * 2. 严格来源校验：生产环境仅接受 Origin / Referer 为 hitokoto7.pages.dev 的请求，拒绝外站盗刷与空来源直刷；
 * 3. 轻量 IP 限流：实例内按 CF-Connecting-IP 约 30 次/分钟返回 429（配合自定义域名时的 Cloudflare WAF 限流规则更佳）。
 */
const JISHO_API = 'https://jisho.org/api/v1/search/words?keyword=';
const PROD_ALLOWED_HOST = 'hitokoto7.pages.dev';
const PROD_ORIGIN = `https://${PROD_ALLOWED_HOST}`;
const LOCAL_DEV_HOSTS = new Set(['localhost', '127.0.0.1']);

const MAX_QUERY_LEN = 64;
const EDGE_TTL_FOUND_SEC = 60 * 60 * 24 * 7; // 查到结果：边缘缓存 7 天
const BROWSER_TTL_FOUND_SEC = 60 * 60 * 24;  // 浏览器缓存 1 天
const EDGE_TTL_EMPTY_SEC = 60 * 60;          // 无结果词：边缘缓存 1 小时，防垃圾词反复打上游
const MEM_CACHE_MAX = 500;
const MEM_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

const RATE_WINDOW_MS = 60 * 1000;
const RATE_MAX_PER_MIN = 30;
const RATE_TRACK_MAX_IPS = 2000;

// 实例内有界缓存与滑动窗口限流表（单实例热命中，不替代全局 WAF）
const memCache = new Map();
const ipHits = new Map();

function detectVerbGroup(posList) {
  const joined = (posList || []).join(' ').toLowerCase();
  if (joined.includes('ichidan')) return 'ichidan';
  if (joined.includes('godan')) return 'godan';
  if (joined.includes('suru verb')) return 'suru';
  if (joined.includes('kuru verb')) return 'kuru';
  return '';
}

function normalizeQuery(raw) {
  return String(raw || '').normalize('NFKC').trim().replace(/\s+/g, ' ');
}

function parseHostname(headerVal) {
  if (!headerVal) return '';
  try {
    return new URL(String(headerVal)).hostname.toLowerCase();
  } catch (_) {
    return '';
  }
}

function getAllowedHosts(requestUrl) {
  const reqHost = requestUrl.hostname.toLowerCase();
  if (LOCAL_DEV_HOSTS.has(reqHost)) {
    return new Set([PROD_ALLOWED_HOST, 'localhost', '127.0.0.1']);
  }
  return new Set([PROD_ALLOWED_HOST]);
}

function checkRequestSource(request, requestUrl) {
  const allowedHosts = getAllowedHosts(requestUrl);
  const originHeader = request.headers.get('Origin') || '';
  const refererHeader = request.headers.get('Referer') || '';

  if (!originHeader && !refererHeader) {
    return { allowed: false, corsOrigin: PROD_ORIGIN, reason: 'missing_source' };
  }

  let matchedOrigin = PROD_ORIGIN;
  if (originHeader) {
    const h = parseHostname(originHeader);
    if (!h || !allowedHosts.has(h)) {
      return { allowed: false, corsOrigin: PROD_ORIGIN, reason: 'forbidden_origin' };
    }
    try {
      matchedOrigin = new URL(originHeader).origin;
    } catch (_) {
      matchedOrigin = PROD_ORIGIN;
    }
  }

  if (refererHeader) {
    const h = parseHostname(refererHeader);
    if (!h || !allowedHosts.has(h)) {
      return { allowed: false, corsOrigin: PROD_ORIGIN, reason: 'forbidden_referer' };
    }
    if (!originHeader) {
      try {
        matchedOrigin = new URL(refererHeader).origin;
      } catch (_) {
        matchedOrigin = PROD_ORIGIN;
      }
    }
  }

  return { allowed: true, corsOrigin: matchedOrigin, reason: 'ok' };
}

function checkRateLimit(clientIp, nowMs) {
  const ip = String(clientIp || 'unknown');
  if (ipHits.size >= RATE_TRACK_MAX_IPS && !ipHits.has(ip)) {
    const firstKey = ipHits.keys().next().value;
    if (firstKey !== undefined) ipHits.delete(firstKey);
  }
  const list = (ipHits.get(ip) || []).filter((ts) => nowMs - ts < RATE_WINDOW_MS);
  if (list.length >= RATE_MAX_PER_MIN) {
    const oldest = list[0];
    const retryAfterSec = Math.max(1, Math.ceil((RATE_WINDOW_MS - (nowMs - oldest)) / 1000));
    ipHits.set(ip, list);
    return { allowed: false, remaining: 0, retryAfterSec };
  }
  list.push(nowMs);
  ipHits.set(ip, list);
  return { allowed: true, remaining: Math.max(0, RATE_MAX_PER_MIN - list.length), retryAfterSec: 0 };
}

function getMemCached(key, nowMs) {
  const entry = memCache.get(key);
  if (!entry) return null;
  if (nowMs >= entry.expiresAt) {
    memCache.delete(key);
    return null;
  }
  // 刷新 LRU 顺序
  memCache.delete(key);
  memCache.set(key, entry);
  return entry.payload;
}

function setMemCached(key, payload, ttlMs, nowMs) {
  if (memCache.size >= MEM_CACHE_MAX && !memCache.has(key)) {
    const oldestKey = memCache.keys().next().value;
    if (oldestKey !== undefined) memCache.delete(oldestKey);
  }
  memCache.set(key, { payload, expiresAt: nowMs + ttlMs });
}

function jsonResponse(payload, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: Object.assign({
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': PROD_ORIGIN,
      'Vary': 'Origin',
    }, extraHeaders),
  });
}

function buildCanonicalCacheRequest(normalizedQuery) {
  return new Request(`${PROD_ORIGIN}/api/jp-lookup?v=1&q=${encodeURIComponent(normalizedQuery)}`, {
    method: 'GET',
  });
}

function getDefaultEdgeCache() {
  try {
    if (typeof caches !== 'undefined' && caches && caches.default) {
      return caches.default;
    }
  } catch (_) {}
  return null;
}

export function __resetLookupInternalStateForTests() {
  memCache.clear();
  ipHits.clear();
}

export async function onRequestGet(context) {
  const request = context.request;
  const url = new URL(request.url);

  // 1. 来源校验：拒绝非 hitokoto7.pages.dev 来源与空来源直刷
  const sourceCheck = checkRequestSource(request, url);
  if (!sourceCheck.allowed) {
    return jsonResponse(
      { ok: false, error: 'forbidden origin', items: [] },
      403,
      { 'Access-Control-Allow-Origin': sourceCheck.corsOrigin },
    );
  }

  // 2. 查询词校验
  const query = normalizeQuery(url.searchParams.get('q'));
  if (!query) {
    return jsonResponse(
      { ok: false, error: 'missing query', items: [] },
      400,
      { 'Access-Control-Allow-Origin': sourceCheck.corsOrigin },
    );
  }
  if (query.length > MAX_QUERY_LEN) {
    return jsonResponse(
      { ok: false, error: 'query too long', items: [] },
      400,
      { 'Access-Control-Allow-Origin': sourceCheck.corsOrigin },
    );
  }

  // 3. 轻量 IP 限流（每分钟约 30 次，超限返回 429）
  const nowMs = Date.now();
  const clientIp = request.headers.get('CF-Connecting-IP')
    || (request.headers.get('X-Forwarded-For') || '').split(',')[0].trim()
    || 'unknown';
  const rate = checkRateLimit(clientIp, nowMs);
  if (!rate.allowed) {
    return jsonResponse(
      { ok: false, error: 'rate limit exceeded', items: [] },
      429,
      {
        'Access-Control-Allow-Origin': sourceCheck.corsOrigin,
        'Retry-After': String(rate.retryAfterSec),
      },
    );
  }

  // 4. 双层缓存：先查 Cloudflare Cache API，再查实例内内存缓存
  const cacheKeyReq = buildCanonicalCacheRequest(query);
  const edgeCache = getDefaultEdgeCache();
  if (edgeCache) {
    try {
      const cachedRes = await edgeCache.match(cacheKeyReq);
      if (cachedRes) {
        const clonedHeaders = new Headers(cachedRes.headers);
        clonedHeaders.set('Access-Control-Allow-Origin', sourceCheck.corsOrigin);
        clonedHeaders.set('Vary', 'Origin');
        clonedHeaders.set('X-Lookup-Cache', 'HIT-EDGE');
        return new Response(cachedRes.body, {
          status: cachedRes.status,
          headers: clonedHeaders,
        });
      }
    } catch (_) {}
  }

  const memHit = getMemCached(query, nowMs);
  if (memHit) {
    const isEmpty = !Array.isArray(memHit.items) || memHit.items.length === 0;
    return jsonResponse(memHit, 200, {
      'Access-Control-Allow-Origin': sourceCheck.corsOrigin,
      'Cache-Control': isEmpty
        ? `public, max-age=300, s-maxage=${EDGE_TTL_EMPTY_SEC}`
        : `public, max-age=${BROWSER_TTL_FOUND_SEC}, s-maxage=${EDGE_TTL_FOUND_SEC}`,
      'X-Lookup-Cache': 'HIT-MEM',
    });
  }

  // 5. 回源请求 Jisho（6 秒超时保护）
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const res = await fetch(`${JISHO_API}${encodeURIComponent(query)}`, {
      headers: { 'User-Agent': 'HitokotoLookup/1.0' },
      signal: controller.signal,
    });
    if (!res.ok) {
      return jsonResponse(
        { ok: false, error: `upstream ${res.status}`, items: [] },
        502,
        { 'Access-Control-Allow-Origin': sourceCheck.corsOrigin },
      );
    }
    const raw = await res.json();
    const items = [];
    for (const entry of (raw.data || []).slice(0, 6)) {
      const jpList = entry.japanese || [];
      if (!jpList.length) continue;
      const word = jpList[0].word || jpList[0].reading || '';
      const reading = jpList[0].reading || word;
      const senses = entry.senses || [];
      const glossList = senses.length ? (senses[0].english_definitions || []).slice(0, 3) : [];
      const posList = senses.length ? (senses[0].parts_of_speech || []) : [];
      const jlptList = entry.jlpt || [];
      const jlpt = jlptList.length ? String(jlptList[0]).replace('jlpt-', '').toUpperCase() : '';
      items.push({
        word,
        reading,
        gloss: glossList.join('; '),
        jlpt,
        pos: posList.slice(0, 2).join(', '),
        verbGroup: detectVerbGroup(posList),
      });
    }

    const payload = { ok: true, items };
    const isEmpty = items.length === 0;
    const cacheControl = isEmpty
      ? `public, max-age=300, s-maxage=${EDGE_TTL_EMPTY_SEC}`
      : `public, max-age=${BROWSER_TTL_FOUND_SEC}, s-maxage=${EDGE_TTL_FOUND_SEC}`;

    setMemCached(query, payload, isEmpty ? EDGE_TTL_EMPTY_SEC * 1000 : MEM_CACHE_TTL_MS, nowMs);

    const outRes = jsonResponse(payload, 200, {
      'Access-Control-Allow-Origin': sourceCheck.corsOrigin,
      'Cache-Control': cacheControl,
      'X-Lookup-Cache': 'MISS',
    });

    if (edgeCache) {
      // 写入 Cloudflare Cache API 的副本不携带 Vary: Origin，避免边缘缓存拒存或匹配失效
      const cacheableRes = new Response(JSON.stringify(payload), {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': cacheControl,
        },
      });
      const putPromise = edgeCache.put(cacheKeyReq, cacheableRes).catch(() => {});
      if (typeof context.waitUntil === 'function') {
        context.waitUntil(putPromise);
      } else {
        await putPromise;
      }
    }

    return outRes;
  } catch (err) {
    return jsonResponse(
      { ok: false, error: String(err && err.message ? err.message : err), items: [] },
      502,
      { 'Access-Control-Allow-Origin': sourceCheck.corsOrigin },
    );
  } finally {
    clearTimeout(timer);
  }
}
