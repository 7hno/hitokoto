/**
 * 查词代理防滥用与缓存单元测试（functions/api/jp-lookup.js）
 */
import assert from 'node:assert/strict';
import { onRequestGet, __resetLookupInternalStateForTests } from '../functions/api/jp-lookup.js';

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`  PASS  ${name}`);
    passed++;
  } catch (err) {
    console.error(`  FAIL  ${name}\n`, err);
    process.exitCode = 1;
  }
}

function createMockEdgeCache() {
  const store = new Map();
  return {
    store,
    async match(req) {
      const key = typeof req === 'string' ? req : req.url;
      const hit = store.get(key);
      return hit ? hit.clone() : undefined;
    },
    async put(req, res) {
      const key = typeof req === 'string' ? req : req.url;
      store.set(key, res.clone());
    },
  };
}

function makeReq(query, headers = {}, base = 'https://hitokoto7.pages.dev') {
  const url = query === null ? `${base}/api/jp-lookup` : `${base}/api/jp-lookup?q=${encodeURIComponent(query)}`;
  return new Request(url, { method: 'GET', headers });
}

console.log('=== 查词代理防滥用（Cache API / 来源校验 / 429 限流）测试 ===');

const origFetch = globalThis.fetch;
const origCaches = globalThis.caches;

await test('1. 拒绝缺少 Origin 与 Referer 的直刷请求（403）', async () => {
  __resetLookupInternalStateForTests();
  const res = await onRequestGet({ request: makeReq('寝坊', {}), waitUntil() {} });
  assert.equal(res.status, 403);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), 'https://hitokoto7.pages.dev');
});

await test('2. 拒绝外站 Origin 与外站 Referer 白嫖请求（403）', async () => {
  __resetLookupInternalStateForTests();
  const r1 = await onRequestGet({
    request: makeReq('寝坊', { Origin: 'https://evil-site.example' }),
    waitUntil() {},
  });
  assert.equal(r1.status, 403);

  const r2 = await onRequestGet({
    request: makeReq('寝坊', { Referer: 'https://evil-site.example/demo' }),
    waitUntil() {},
  });
  assert.equal(r2.status, 403);

  // 即使 Origin 是允许的，伪造子域名或非本域也应拦截
  const r3 = await onRequestGet({
    request: makeReq('寝坊', { Referer: 'https://hitokoto7.pages.dev.evil.com/' }),
    waitUntil() {},
  });
  assert.equal(r3.status, 403);
});

await test('3. 放行 hitokoto7.pages.dev 并通过 Cache API 缓存，重复查询不打上游 Jisho', async () => {
  __resetLookupInternalStateForTests();
  const edgeCache = createMockEdgeCache();
  globalThis.caches = { default: edgeCache };

  let upstreamCalls = 0;
  globalThis.fetch = async () => {
    upstreamCalls++;
    return new Response(JSON.stringify({
      data: [{
        japanese: [{ word: '寝坊', reading: 'ねぼう' }],
        senses: [{ english_definitions: ['oversleeping'], parts_of_speech: ['Noun', 'Suru verb'] }],
        jlpt: ['jlpt-n4'],
      }],
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };

  const pending = [];
  const ctx = (req) => ({ request: req, waitUntil: (p) => pending.push(p) });

  const r1 = await onRequestGet(ctx(makeReq('寝坊', {
    Referer: 'https://hitokoto7.pages.dev/',
    'CF-Connecting-IP': '203.0.113.10',
  })));
  await Promise.all(pending);
  assert.equal(r1.status, 200);
  assert.equal(r1.headers.get('X-Lookup-Cache'), 'MISS');
  assert.match(r1.headers.get('Cache-Control') || '', /public/);
  const body1 = await r1.json();
  assert.equal(body1.ok, true);
  assert.equal(body1.items[0].word, '寝坊');
  assert.equal(body1.items[0].verbGroup, 'suru');
  assert.equal(upstreamCalls, 1);

  // 同一词（含前后空格归一化）第二次请求直接命中 Cache API，上游调用数仍为 1
  const r2 = await onRequestGet(ctx(makeReq('  寝坊  ', {
    Referer: 'https://hitokoto7.pages.dev/',
    'CF-Connecting-IP': '203.0.113.11',
  })));
  assert.equal(r2.status, 200);
  assert.equal(r2.headers.get('X-Lookup-Cache'), 'HIT-EDGE');
  const body2 = await r2.json();
  assert.equal(body2.items[0].reading, 'ねぼう');
  assert.equal(upstreamCalls, 1);
});

await test('4. 边缘缓存未命中时仍可命中实例内内存缓存，防止刷同一词打上游', async () => {
  __resetLookupInternalStateForTests();
  globalThis.caches = undefined;

  let upstreamCalls = 0;
  globalThis.fetch = async () => {
    upstreamCalls++;
    return new Response(JSON.stringify({
      data: [{
        japanese: [{ word: '駅', reading: 'えき' }],
        senses: [{ english_definitions: ['station'], parts_of_speech: ['Noun'] }],
        jlpt: ['jlpt-n5'],
      }],
    }), { status: 200 });
  };

  const r1 = await onRequestGet({
    request: makeReq('駅', { Origin: 'https://hitokoto7.pages.dev', 'CF-Connecting-IP': '198.51.100.1' }),
    waitUntil() {},
  });
  assert.equal(r1.status, 200);
  assert.equal(r1.headers.get('X-Lookup-Cache'), 'MISS');

  const r2 = await onRequestGet({
    request: makeReq('駅', { Origin: 'https://hitokoto7.pages.dev', 'CF-Connecting-IP': '198.51.100.2' }),
    waitUntil() {},
  });
  assert.equal(r2.status, 200);
  assert.equal(r2.headers.get('X-Lookup-Cache'), 'HIT-MEM');
  assert.equal(upstreamCalls, 1);
});

await test('5. 超长查询词返回 400；单 IP 每分钟超过 30 次返回 429 与 Retry-After', async () => {
  __resetLookupInternalStateForTests();
  globalThis.caches = undefined;
  globalThis.fetch = async () => new Response(JSON.stringify({ data: [] }), { status: 200 });

  const longRes = await onRequestGet({
    request: makeReq('あ'.repeat(80), { Referer: 'https://hitokoto7.pages.dev/', 'CF-Connecting-IP': '192.0.2.5' }),
    waitUntil() {},
  });
  assert.equal(longRes.status, 400);

  for (let i = 0; i < 30; i++) {
    const okRes = await onRequestGet({
      request: makeReq('雨', { Referer: 'https://hitokoto7.pages.dev/', 'CF-Connecting-IP': '192.0.2.99' }),
      waitUntil() {},
    });
    assert.equal(okRes.status, 200);
  }

  const limitedRes = await onRequestGet({
    request: makeReq('雨', { Referer: 'https://hitokoto7.pages.dev/', 'CF-Connecting-IP': '192.0.2.99' }),
    waitUntil() {},
  });
  assert.equal(limitedRes.status, 429);
  assert.ok(Number(limitedRes.headers.get('Retry-After')) >= 1);
});

globalThis.fetch = origFetch;
globalThis.caches = origCaches;

console.log(`=== 完成：${passed}/5 项查词代理防滥用测试通过 ===`);
