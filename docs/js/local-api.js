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
  let shared = [];
  let base = ''; // 中转服务网址，写在 config.json 里
  const PASS = 'bento-pass';
  const password = () => { try { return localStorage.getItem(PASS) || ''; } catch { return ''; } };

  async function loadShared() {
    try {
      const c = await (await fetch(`config.json?t=${Date.now()}`, { cache: 'no-store' })).json();
      base = httpUrl(String(c.api || '').trim()).replace(/\/+$/, '');
    } catch { base = ''; }
    if (!base) return;
    try {
      const res = await fetch(`${base}/shops`, { cache: 'no-store', signal: AbortSignal.timeout(8000) });
      if (res.ok) shared = ((await res.json()).items || []).map((i) => ({ tags_zh: [], moods: [], ...i, shared: true, status: '没去过' }));
    } catch { /* 连不上时沿用上次内容 */ }
  }

  // 需要密码的请求。输入过一次正确密码后记在本机
  async function remote(path, method, body, typed) {
    if (!base) throw new Error('还没有连接中转服务');
    const pass = typed || password();
    if (!pass) throw new Error('请先填写密码');
    let res;
    try {
      res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Password': encodeURIComponent(pass) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(120000) });
    } catch { throw new Error('连不上中转服务，请检查网络和 config.json 里的网址'); }
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) { try { localStorage.removeItem(PASS); } catch { /* 忽略 */ } }
    else { try { localStorage.setItem(PASS, pass); } catch { /* 忽略 */ } }
    if (!res.ok) throw new Error(data.error || `中转服务返回 ${res.status}`);
    return data;
  }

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
    const all = shared.concat(feed.filter((i) => !shared.some((x) => x.id === i.id)));
    const ids = new Set(all.map((i) => i.id));
    const own = Object.values(s.saved).filter((i) => !ids.has(i.id));
    return own.concat(all.filter((i) => !s.hidden.includes(i.id)).map((i) => s.saved[i.id] || i))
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
    if (path === '/api/config') { await loadShared(); return { ai: false, search: false, remote: Boolean(base), hasPassword: Boolean(password()) }; }
    if (path === '/api/items' && method === 'GET') { await Promise.all([loadFeed(), loadShared()]); return items(); }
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
    if (path === '/api/identify') return remote('/identify', 'POST', { text: opts.json.text }, opts.json.password);
    if (path === '/api/share') {
      const { item, on, password: typed } = opts.json;
      if (on) await remote('/shops', 'POST', item, typed);
      else await remote(`/shops/${encodeURIComponent(item.id)}`, 'DELETE', null, typed);
      shared = shared.filter((x) => x.id !== item.id);
      if (on) shared.unshift({ ...item, shared: true });
      const st = load();
      st.saved[item.id] = { ...item, shared: on };
      persist(st);
      return { ok: true };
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
      // 自己公开过的店，删除时一并从公开列表撤下
      if (old.shared && password()) {
        await remote(`/shops/${encodeURIComponent(id)}`, 'DELETE');
        shared = shared.filter((x) => x.id !== id);
      }
      delete s.saved[id];
      if (!s.hidden.includes(id)) s.hidden.push(id);
      persist(s); return null;
    }
    s.saved[id] = normalize(opts.json, old); persist(s); return s.saved[id];
  };
})();
