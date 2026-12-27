'use strict';
// 订阅源（RSS / Atom / RSSHub）和可选的搜索服务（Tavily、SearXNG），只负责把原始材料取回来

const decode = (s) => String(s || '')
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'")
  .replace(/<[^>]*>/g, ' ')
  .replace(/&#(\d+);/g, (m, n) => String.fromCodePoint(Number(n) % 0x110000))
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
  .replace(/\s+/g, ' ').trim();

const tag = (block, name) => {
  const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i'));
  return m ? decode(m[1]) : '';
};

function parseFeed(xml) {
  return (xml.match(/<(item|entry)[\s>][\s\S]*?<\/\1>/g) || []).map((block) => ({
    title: tag(block, 'title'),
    url: tag(block, 'link') || decode((block.match(/<link[^>]*href="([^"]+)"/i) || [])[1]),
    text: (tag(block, 'description') || tag(block, 'summary') || tag(block, 'content')).slice(0, 300),
    date: tag(block, 'pubDate') || tag(block, 'dc:date') || tag(block, 'updated') || tag(block, 'published'),
  })).filter((e) => e.title && /^https?:\/\//i.test(e.url));
}

async function request(url, opts = {}) {
  const res = await fetch(url, { ...opts, signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error(`返回 ${res.status}`);
  return res;
}

async function readFeed(feed) {
  const url = feed.url.startsWith('rsshub:')
    ? (process.env.RSSHUB_BASE || 'http://127.0.0.1:1200') + feed.url.slice('rsshub:'.length)
    : feed.url;
  const res = await request(url, { headers: { 'User-Agent': 'Mozilla/5.0 (bento-life personal feed reader)' } });
  const all = parseFeed(await res.text());
  if (!all.length) throw new Error('没有读到任何条目');
  const words = feed.keywords ? new RegExp(feed.keywords) : null;
  // 只要最近两周发布的
  const since = Date.now() - 14 * 86400000;
  return all
    .filter((e) => !(Date.parse(e.date) < since))
    .filter((e) => !words || words.test(`${e.title} ${e.text}`))
    .slice(0, feed.max || 15);
}

const pick = (list) => (list || []).map((r) => ({ title: String(r.title || ''), url: String(r.url || ''), text: String(r.content || '').slice(0, 500) })).filter((e) => e.url).slice(0, 8);

async function tavily(query) {
  const res = await request(`${process.env.TAVILY_BASE || 'https://api.tavily.com'}/search`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.TAVILY_API_KEY.trim()}` },
    body: JSON.stringify({ query, search_depth: 'basic', max_results: 8 }),
  });
  return pick((await res.json()).results);
}

async function searxng(query) {
  const res = await request(`${process.env.SEARXNG_URL.replace(/\/+$/, '')}/search?format=json&language=ja&q=${encodeURIComponent(query)}`);
  return pick((await res.json()).results);
}

module.exports = { parseFeed, readFeed, tavily, searxng };
