/**
 * Cloudflare Pages Function：日语在线查词代理（GET /api/jp-lookup?q=...）
 * 通过 Git 或 Wrangler 部署至 Cloudflare Pages 后自动生效，
 * 让 iPhone 独立安装为桌面 App 后脱离电脑也能直接在线查词并一键收入离线库。
 */
const JISHO_API = 'https://jisho.org/api/v1/search/words?keyword=';

function detectVerbGroup(posList) {
  const joined = (posList || []).join(' ').toLowerCase();
  if (joined.includes('ichidan')) return 'ichidan';
  if (joined.includes('godan')) return 'godan';
  if (joined.includes('suru verb')) return 'suru';
  if (joined.includes('kuru verb')) return 'kuru';
  return '';
}

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*',
    },
  });
}

export async function onRequestGet(context) {
  const url = new URL(context.request.url);
  const query = (url.searchParams.get('q') || '').trim();
  if (!query) {
    return jsonResponse({ ok: false, error: 'missing query', items: [] }, 400);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const res = await fetch(`${JISHO_API}${encodeURIComponent(query)}`, {
      headers: { 'User-Agent': 'ShadowingPitchLab/1.0' },
      signal: controller.signal,
    });
    if (!res.ok) {
      return jsonResponse({ ok: false, error: `upstream ${res.status}`, items: [] }, 502);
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
    return jsonResponse({ ok: true, items }, 200);
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err && err.message ? err.message : err), items: [] }, 502);
  } finally {
    clearTimeout(timer);
  }
}
