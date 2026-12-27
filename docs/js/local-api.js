'use strict';
/* 代替原来的服务器：情报来自 data/feed.json，个人记录保存在本浏览器 */
(function () {
  const R = window.Rules;
  const KEY = 'bento-state';
  const load = () => {
    try { const s = JSON.parse(localStorage.getItem(KEY)); if (s && s.saved && s.hidden) return s; } catch { /* 忽略 */ }
    return { saved: {}, hidden: [] };
  };
  const persist = (s) => {
    try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { throw new Error('浏览器无法保存（可能是无痕模式）'); }
  };
  const httpUrl = (v) => (/^https?:\/\//i.test(String(v || '')) ? String(v) : '');
  let feed = [];

  async function loadFeed() {
    try {
      const res = await fetch(`data/feed.json?t=${Date.now()}`, { cache: 'no-store' });
      if (res.ok) feed = (await res.json()).items || [];
    } catch { /* 离线时沿用上次内容 */ }
  }

  // 收藏过或改过的条目保存完整副本，情报过期下架后仍然保留
  function items() {
    const s = load();
    const today = R.toISO(R.tokyoToday());
    const ids = new Set(feed.map((i) => i.id));
    const own = Object.values(s.saved).filter((i) => !ids.has(i.id));
    return own.concat(feed.filter((i) => !s.hidden.includes(i.id)).map((i) => s.saved[i.id] || i))
      .map((i) => ({ ...i, source_url: httpUrl(i.source_url), is_new: String(i.created_at || '').startsWith(today) }));
  }

  function normalize(body, old) {
    const item = { ...old, ...body };
    item.source_url = httpUrl(item.source_url);
    item.tags_zh = Array.isArray(item.tags_zh) ? item.tags_zh : String(item.tags_zh || '').split(/[,，、]/).map((t) => t.trim()).filter(Boolean);
    for (const k of ['cost', 'lat', 'lon']) item[k] = item[k] === '' || item[k] == null ? null : Number(item[k]);
    if (item.status === '去过' && old.status !== '去过') item.visited_date = R.toISO(R.tokyoToday());
    delete item.is_new;
    return item;
  }

  window.localApi = async function (url, opts = {}) {
    const method = opts.method || 'GET';
    const [path, query] = url.split('?');
    if (path === '/api/config') return { ai: false, search: false };
    if (path === '/api/items' && method === 'GET') { await loadFeed(); return items(); }
    if (path === '/api/locate') {
      const name = new URLSearchParams(query).get('q').replace(/(駅|站)$/, '');
      try {
        const res = await fetch(`https://express.heartrails.com/api/json?method=getStations&name=${encodeURIComponent(name)}`, { signal: AbortSignal.timeout(6000) });
        const list = (await res.json()).response.station;
        const hit = list.find((x) => x.prefecture === '神奈川県') || list.find((x) => x.prefecture === '東京都') || list[0];
        return { lat: Number(hit.y), lon: Number(hit.x) };
      } catch { throw new Error('没查到这个车站'); }
    }
    if (path === '/api/decide') {
      const { filters, weather, exclude } = opts.json;
      const precip = weather ? weather.precip : null;
      const result = R.draw(items(), filters, { today: R.tokyoToday(), now: R.tokyoMinutes(), precip, exclude, smart: true });
      if (!result.item) return result;
      const rainy = precip != null && precip >= R.RAIN_THRESHOLD;
      return {
        ...result,
        text: result.item.desc_zh,
        weather_tip: precip == null ? '' : rainy ? (result.rainFallback ? `降水概率 ${precip}%，记得带伞。` : `降水概率 ${precip}%，优先选了适合雨天的地方。`) : `降水概率 ${precip}%，适合出门。`,
        notice: '',
      };
    }
    const s = load();
    const id = decodeURIComponent(path.split('/')[3] || '');
    if (method === 'POST') {
      const item = normalize(opts.json, { id: `my-${Date.now()}`, status: '', created_at: new Date().toISOString() });
      s.saved[item.id] = item; persist(s); return item;
    }
    const old = items().find((i) => i.id === id);
    if (!old) throw new Error('条目不存在');
    if (method === 'DELETE') {
      delete s.saved[id];
      if (!s.hidden.includes(id)) s.hidden.push(id);
      persist(s); return null;
    }
    s.saved[id] = normalize(opts.json, old); persist(s); return s.saved[id];
  };
})();
