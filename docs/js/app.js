'use strict';
/* 前端逻辑（原生 JS，无构建步骤）。用户内容一律用 textContent 写入，避免 XSS。 */
const R = window.Rules;
const $ = (s) => document.querySelector(s);

function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v == null) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'value') el.dataset.init = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c);
  if (attrs && attrs.value != null) el.value = attrs.value;
  return el;
}

const SVG = (body) => {
  const t = document.createElement('template');
  t.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
  return t.content.firstChild;
};
// 以下图标均为固定字符串
const DICE = '<rect x="4" y="4" width="16" height="16" rx="4"/><circle cx="9" cy="9" r=".8" fill="currentColor"/><circle cx="12" cy="12" r=".8" fill="currentColor"/><circle cx="15" cy="15" r=".8" fill="currentColor"/>';
const COPY = '<rect x="8" y="8" width="12" height="12" rx="3"/><path d="M16 5.5A2.5 2.5 0 0 0 13.500 4h-7A2.500 2.500 0 0 0 4 6.500v7A2.500 2.500 0 0 0 5.500 16"/>';

/* ---------- 基础 ---------- */
let items = [];
let config = { ai: false };
let weather = null;
const session = { rejected: new Set(), key: '' };

function store(key, val) {
  try {
    if (val === undefined) return JSON.parse(localStorage.getItem(key));
    localStorage.setItem(key, JSON.stringify(val));
  } catch { /* 隐私模式等情况下忽略 */ }
  return null;
}

const api = window.localApi; // 云端版没有服务器，数据读写在浏览器里完成

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  ($('#modal').open ? $('#modal') : document.body).append(t); // dialog 打开时要放进顶层
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
}

const linkLabel = (i) => (i.link_checked === false ? '搜索详细信息' : '查看详细页面');
const period = (i) => (i.start && i.deadline ? `${i.start} ～ ${i.deadline}` : i.deadline ? `到 ${i.deadline}` : i.start ? `${i.start} 起` : '');
const costText = (i) => { const c = R.costOf(i); return c == null ? '未记录' : c === 0 ? '免费' : `约 ¥${c}`; };
const placeQuery = (i) => `${i.name_ja} ${i.area_ja}`.trim();
const mapsUrl = (i) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(placeQuery(i))}`;

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // 局域网 http 访问时没有 clipboard API，退回旧方法
    const ta = h('textarea', { readonly: true, style: 'position:fixed;opacity:0' });
    ta.value = text;
    ($('#modal').open ? $('#modal') : document.body).append(ta);
    ta.select(); ta.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    ta.remove();
    if (!ok) return toast('复制失败，请长按文字手动复制');
  }
  toast(`已复制：${text}`);
}
const copyButton = (i) => h('button', { type: 'button', class: 'btn icon', 'aria-label': '复制店名和区域', title: '复制店名和区域', onclick: () => copyText(placeQuery(i)) }, SVG(COPY));

/* ---------- 时间 / 天气 ---------- */
let shownDay = '';
function tick() {
  const now = new Date();
  $('#time').textContent = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit', hour12: false }).format(now);
  const d = R.tokyoToday(now);
  if (R.toISO(d) === shownDay) return;
  const changed = shownDay !== '';
  shownDay = R.toISO(d);
  $('#date').textContent = `${d.getUTCFullYear()}年${d.getUTCMonth() + 1}月${d.getUTCDate()}日（${'日月火水木金土'[d.getUTCDay()]}）`;
  $('#lunar').textContent = R.lunar(d).text;
  for (const [id, label, name] of [['#jp-badge', 'JP', R.jpHoliday(d)], ['#cn-badge', 'CN', R.cnHoliday(d)]]) {
    $(id).hidden = !name;
    $(id).textContent = `${label} · ${name}`;
  }
  if (changed) { session.rejected.clear(); loadWeather(); }
}

const SUN = '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.500 1.500M17.500 17.500L19 19M19 5l-1.500 1.500M6.500 17.500L5 19"/>';
const CLOUD = '<path d="M7 18a4.500 4.500 0 0 1-.500-9 6 6 0 0 1 11.500 1.500 3.800 3.800 0 0 1-.500 7.500z"/>';
function weatherKind(code) {
  if (code === 0) return ['晴', SUN];
  if (code <= 2) return ['晴间多云', '<circle cx="8" cy="8" r="3"/><path d="M8 1.500v1.500M1.500 8H3M3.500 3.500l1 1M12.500 3.500l-1 1M10 20a3.500 3.500 0 0 1 0-7 5 5 0 0 1 9 1.500 2.800 2.800 0 0 1-.500 5.500z"/>'];
  if (code === 3) return ['阴', CLOUD];
  if (code <= 48) return ['雾', '<path d="M4 9h16M3 13h18M6 17h12"/>'];
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return ['雪', '<path d="M12 3v18M4 7.500l16 9M20 7.500l-16 9"/>'];
  if (code >= 95) return ['雷雨', '<path d="M7 15a4.500 4.500 0 0 1-.500-9 6 6 0 0 1 11.500 1.500 3.800 3.800 0 0 1-.500 7.500M13 12l-3 5h4l-3 5"/>'];
  return ['雨', '<path d="M7 15a4.500 4.500 0 0 1-.500-9 6 6 0 0 1 11.500 1.500 3.800 3.800 0 0 1-.500 7.500zM8 18l-1 3M13 18l-1 3M18 18l-1 3"/>'];
}

async function fetchWeather({ lat, lon }) {
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code&daily=precipitation_probability_max&timezone=Asia%2FTokyo&forecast_days=1`;
  const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error();
  const d = await res.json();
  return { temp: Math.round(d.current.temperature_2m), code: d.current.weather_code, precip: d.daily.precipitation_probability_max[0] };
}

async function loadWeather() {
  const box = $('#weather');
  try {
    weather = await fetchWeather({ lat: 35.4437, lon: 139.638 });
    const [label, icon] = weatherKind(weather.code);
    box.replaceChildren(
      h('div', { class: 'weather-now' }, SVG(icon), h('span', {}, `${weather.temp}°`)),
      h('div', { class: 'muted small' }, `横滨 · ${label}`),
      h('div', { class: 'muted small' }, weather.precip == null ? '降水概率 —' : `今日降水 ${weather.precip}%`),
    );
  } catch {
    weather = null;
    box.replaceChildren(h('button', { class: 'chip', onclick: loadWeather }, '天气获取失败 · 重试'));
  }
}

/* ---------- 目的地天气 ---------- */
const placeWeather = new Map();
async function destinationText(i) {
  if (i.travel_time_band === 'home') return weather ? `目的地天气（在家）：${weather.temp}° ${weatherKind(weather.code)[0]}` : '';
  let point = Number.isFinite(i.lat) && Number.isFinite(i.lon) ? i : null;
  if (!point && i.area_ja) point = await api(`/api/locate?q=${encodeURIComponent(i.area_ja)}`).catch(() => null);
  if (!point) return '目的地天气：查不到位置，请把区域填成车站名';
  const key = `${point.lat.toFixed(2)},${point.lon.toFixed(2)}`;
  let hit = placeWeather.get(key);
  if (!hit || Date.now() - hit.at > 30 * 60 * 1000) {
    try { hit = { at: Date.now(), data: await fetchWeather(point) }; placeWeather.set(key, hit); }
    catch { return '目的地天气：获取失败'; }
  }
  const w = hit.data;
  return `目的地天气：${w.temp}° ${weatherKind(w.code)[0]}${w.precip == null ? '' : ` · 降水 ${w.precip}%`}`;
}
function destinationLine(i) {
  const el = h('div', {}, '目的地天气：查询中…');
  destinationText(i).then((t) => { el.textContent = t; });
  return el;
}

/* ---------- 首页筛选 ---------- */
const DEFAULT_FILTERS = { origin: '横滨', originCoord: null, travel: 'any', duration: '', budget: '', mood: '', keyword: '', categories: [] };
const filters = { ...DEFAULT_FILTERS, ...(store('filters') || {}) };
// 旧版本保存过的选项在新版里不存在
if (['东京·涉谷', '不限'].includes(filters.origin)) filters.origin = '横滨';
if (filters.budget === 'treat') filters.budget = '';

const FILTER_ROWS = [
  { key: 'origin', label: '出发地', opts: Object.keys(R.STATIONS).map((s) => [s, s]), custom: '其他', hint: '车站名，如 戸塚' },
  { key: 'travel', label: '路程', opts: [['home', '在家/楼下'], ['30m', '30分钟内'], ['1h', '1小时内'], ['any', '不限路程']], hint: '分钟，如 45', number: [5, 600], show: (v) => `${v}分钟内` },
  { key: 'duration', label: '时长', opts: [['', '不限'], ...Object.entries(R.DURATION_LABEL)], hint: '小时，如 2', number: [0.5, 24], show: (v) => `${v}小时内` },
  { key: 'budget', label: '预算', opts: [['free', '免费'], ['1000', '¥1000内'], ['3000', '¥3000内'], ['5000', '¥5000内'], ['', '随缘']], hint: '日元，如 2000', number: [1, 1000000], show: (v) => `¥${v}内` },
  { key: 'mood', label: '心情', opts: [['', '都行'], ...R.MOODS.map((m) => [m, R.MOOD_LABEL[m]])], hint: '如 安静' },
  { key: 'categories', label: '类别', opts: R.CATEGORIES.map((c) => [c, c]), hint: '关键词，如 温泉' },
];
// 出发地：天王町 / 横滨 / 保土ヶ谷 / 其他
let originOpen = false;
let editing = '';

const chip = (label, on, onclick) => h('button', { type: 'button', class: 'chip', 'aria-pressed': String(on), onclick }, label);
const chipRow = (label, chips) => h('div', { class: 'filter-row' }, h('span', {}, label), h('div', { class: 'chips' }, chips));

function saveFilters() {
  originOpen = false;
  editing = '';
  store('filters', filters);
  $('#decide-msg').textContent = '';
  renderFilters();
}

function customInput(row) {
  const input = h('input', { class: 'chip-input', placeholder: row.hint, maxlength: 20, 'aria-label': `自定义${row.label}`, inputmode: row.number ? 'decimal' : 'text' });
  const apply = async () => {
    let v = input.value.trim();
    if (row.number) {
      const n = Number(v.normalize('NFKC'));
      if (!(n >= row.number[0] && n <= row.number[1])) return toast(`请输入 ${row.number[0]}～${row.number[1]} 之间的数字`);
      v = String(n);
    } else if (!v) { editing = ''; return renderFilters(); }
    if (row.key === 'categories') filters.keyword = v;
    else if (row.key === 'origin') {
      v = v.replace(/(駅|站)$/, '');
      filters.origin = v;
      filters.originCoord = null;
      if (!R.STATIONS[v]) {
        try { filters.originCoord = await api(`/api/locate?q=${encodeURIComponent(v)}`); }
        catch { toast('没查到这个车站：限定路程时会抽不到，可换个写法（用日文站名）'); }
      }
    } else filters[row.key] = v;
    saveFilters();
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) apply(); });
  setTimeout(() => input.focus(), 0);
  return [input, chip('确定', true, apply)];
}

function renderFilters() {
  const n = ['travel', 'duration', 'budget', 'mood'].filter((k) => filters[k] !== DEFAULT_FILTERS[k]).length + filters.categories.length + (filters.keyword ? 1 : 0);
  $('#filter-toggle').textContent = `${filters.origin}出发 · ${n ? `${n} 项筛选` : '不限条件'} ${$('#filters').classList.contains('open') ? '▴' : '▾'}`;
  $('#filters').replaceChildren(...FILTER_ROWS.map((row) => {
    const { key, label, opts } = row;
    const multi = key === 'categories';
    if (key === 'origin' && !originOpen) return chipRow(label, chip(`${filters.origin} ▾`, true, () => { originOpen = true; renderFilters(); }));
    const chips = opts.map(([v, text]) => chip(text, multi ? filters[key].includes(v) : filters[key] === v, () => {
      if (multi) filters[key] = filters[key].includes(v) ? filters[key].filter((x) => x !== v) : [...filters[key], v];
      else filters[key] = v;
      if (key === 'origin') filters.originCoord = null;
      saveFilters();
    }));
    const current = multi ? filters.keyword : filters[key];
    const isCustom = multi ? Boolean(current) : !opts.some(([v]) => v === current);
    if (editing === key) chips.push(...customInput(row));
    else chips.push(chip(isCustom ? `${row.show ? row.show(current) : current} ✎` : row.custom || '自定义', isCustom, () => { editing = key; renderFilters(); }));
    if (multi && filters.keyword && editing !== key) chips.push(chip('清除关键词', false, () => { filters.keyword = ''; saveFilters(); }));
    return chipRow(label, chips);
  }));
}

/* ---------- 盲盒 ---------- */
function syncSession() {
  const key = JSON.stringify(filters);
  if (key !== session.key) { session.key = key; session.rejected.clear(); }
}

async function decide(smart) {
  syncSession();
  const btn = $('#decide-btn');
  const msg = $('#decide-msg');
  msg.textContent = '';
  btn.disabled = true;
  try {
    let result;
    if (smart) {
      btn.textContent = '挑选中…';
      result = await api('/api/decide', { method: 'POST', json: { filters, weather, exclude: [...session.rejected] } });
    } else {
      result = R.draw(items, filters, { now: R.tokyoMinutes(), exclude: [...session.rejected] });
      if (result.item) {
        const rain = weather && weather.precip >= R.RAIN_THRESHOLD;
        result.text = result.item.desc_zh;
        result.weather_tip = rain ? `降水概率 ${weather.precip}%，记得带伞。` : '';
        result.notice = '纯随机抽取';
      }
    }
    if (result.item) return showResult(result, smart);
    msg.textContent = R.EMPTY_MESSAGE[result.reason];
    if (result.reason === 'exhausted') {
      session.rejected.clear();
      msg.textContent += '再点一次会重新开始。';
    }
    closeModal();
  } catch (e) {
    msg.textContent = e.message;
    toast(e.message);
  } finally {
    btn.disabled = false;
    btn.textContent = '帮我决定';
  }
}

function openModal(title, ...content) {
  const m = $('#modal');
  const t = $('#toast');
  document.body.append(t);
  $('#modal-body').replaceChildren(
    h('div', { class: 'sheet-head' }, h('h2', {}, title), h('button', { class: 'close', 'aria-label': '关闭', onclick: closeModal }, '✕')),
    h('div', { class: 'sheet' }, content),
  );
  if (!m.open) m.showModal();
  m.scrollTop = 0;
}
function closeModal() { if ($('#modal').open) $('#modal').close(); }

function showResult(result, smart) {
  const i = result.item;
  const closed = R.closedStatus(i, R.tokyoToday());
  const again = h('button', { class: 'btn', onclick: async () => {
    session.rejected.add(i.id);
    again.disabled = true;
    again.textContent = '换一个中…';
    await decide(smart);
    again.disabled = false;
    again.textContent = '换一个';
  } }, '换一个');
  const time = R.hoursStatus(i, R.tokyoMinutes());
  openModal('今日卡片',
    h('div', {}, h('div', { class: 'big-name' }, h('b', {}, i.name_ja)), h('div', { class: 'muted' }, i.area_ja)),
    h('p', {}, result.text),
    h('div', { class: 'note' },
      destinationLine(i),
      h('div', {}, `营业：${i.hours || '未记录'}${time.note ? `（${time.note}）` : ''}`),
      h('div', {}, `定休日：${i.closed_day || '未记录'}`),
      h('div', {}, `花费：${costText(i)}`),
      filters.origin && !R.STATIONS[filters.origin] && R.travelMinutes(i, filters) != null && i.travel_time_band !== 'home'
        && h('div', {}, `从${filters.origin}约 ${R.travelMinutes(i, filters)} 分钟（按直线距离粗估）`),
      result.moodIgnored && h('div', {}, `没有和「${filters.mood}」匹配的记录，这次没按心情筛。`),
      closed.note && h('div', {}, closed.note),
      result.weather_tip && h('div', {}, result.weather_tip),
      period(i) && h('div', {}, `日期：${period(i)}`)),
    result.notice && h('p', { class: 'muted small' }, result.notice),
    i.source_url && h('a', { class: 'btn', href: i.source_url, target: '_blank', rel: 'noopener noreferrer' }, linkLabel(i)),
    h('div', { class: 'actions' },
      again,
      h('a', { class: 'btn primary grow', href: mapsUrl(i), target: '_blank', rel: 'noopener' }, '就它了 → 地图'),
      copyButton(i)));
}

/* ---------- 收集箱 ---------- */
const view = { q: '', category: '全部', status: '全部', io: '', source: '' };
const INBOX_ROWS = [
  ['category', '分类', [['全部', '全部'], ...R.CATEGORIES.map((c) => [c, c])]],
  ['status', '状态', ['全部', '没去过', '去过', '下次再看', '想近期去⭐'].map((s) => [s, s])],
  ['io', '场景', [['', '不限'], ['indoor', '室内'], ['outdoor', '室外']]],
  ['source', '来源', [['', '不限'], ...R.SOURCES.map((s) => [s, s])]],
];

function renderInboxFilters() {
  const box = $('#inbox-filters');
  const scroll = [...box.querySelectorAll('.chips')].map((c) => c.scrollLeft);
  box.replaceChildren(...INBOX_ROWS.map(([key, label, opts]) =>
    chipRow(label, opts.map(([v, text]) => chip(text, view[key] === v, () => { view[key] = v; renderInboxFilters(); renderGrid(); })))));
  box.querySelectorAll('.chips').forEach((c, n) => { c.scrollLeft = scroll[n] || 0; });
}

function renderGrid() {
  const q = view.q.trim().toLowerCase();
  const list = items.filter((i) =>
    (view.category === '全部' || i.category === view.category)
    && (view.status === '全部' || (view.status === '想近期去⭐' ? i.starred : i.status === view.status))
    && (!view.io || i.indoor_outdoor === view.io || i.indoor_outdoor === 'both')
    && (!view.source || i.source === view.source)
    && (!q || [i.name_ja, i.area_ja, i.desc_zh, i.review, ...(i.tags_zh || [])].join(' ').toLowerCase().includes(q)))
    .sort((a, b) => Number(b.starred) - Number(a.starred) || String(b.created_at || '').localeCompare(String(a.created_at || '')));
  $('#masonry').replaceChildren(...list.map((i) => h('button', { class: 'tile', onclick: () => showDetail(i.id) },
    h('span', { class: 'tile-body' },
      h('span', { class: 'kicker' }, i.category),
      h('span', { class: 'name' }, i.name_ja),
      h('span', { class: 'area' }, i.area_ja),
      h('span', { class: 'desc' }, i.desc_zh),
      h('span', { class: 'area meta' }, [costText(i) === '未记录' ? '' : costText(i), R.DURATION_LABEL[i.duration], i.hours].filter(Boolean).join(' · ')),
      h('span', { class: 'marks' }, i.is_new && h('span', { class: 'badge' }, '新'), i.starred && h('span', { class: 'badge' }, '⭐ 心愿'), h('span', { class: 'badge' }, i.status), i.deadline && h('span', { class: 'badge' }, `至 ${i.deadline.slice(5).replace('-', '/')}`))))));
  $('#empty').hidden = list.length > 0;
}

function renderStats() {
  $('#stat-todo').textContent = items.filter((i) => i.status !== '去过').length;
  $('#stat-done').textContent = items.filter((i) => i.status === '去过').length;
  $('#stat-star').textContent = items.filter((i) => i.starred).length;
}

async function refresh() {
  items = await api('/api/items');
  renderStats();
  renderGrid();
}

/* ---------- 详情与闭环 ---------- */
async function update(id, patch) {
  const saved = await api(`/api/items/${encodeURIComponent(id)}`, { method: 'PUT', json: patch });
  await refresh();
  return saved;
}
const guard = (fn) => async (...args) => { try { await fn(...args); } catch (e) { toast(e.message); } };

function showDetail(id) {
  const i = items.find((x) => x.id === id);
  if (!i) return closeModal();
  const setStatus = guard(async (s) => {
    if (s === i.status) return;
    await update(i.id, { status: s });
    if (s === '去过') showReview(i.id); else showDetail(i.id);
  });
  const fact = (k, v) => v ? [h('dt', {}, k), h('dd', {}, v)] : null;
  const today = R.closedStatus(i, R.tokyoToday());
  openModal(i.category,
    h('div', {}, h('div', { class: 'big-name' }, h('b', {}, i.name_ja)), h('div', { class: 'muted' }, i.area_ja)),
    i.desc_zh && h('p', {}, i.desc_zh),
    h('div', { class: 'chips' },
      R.STATUSES.map((s) => chip(s, i.status === s, () => setStatus(s))),
      chip('⭐ 想近期去', i.starred, guard(async () => { await update(i.id, { starred: !i.starred }); showDetail(i.id); }))),
    h('dl', { class: 'facts' },
      [h('dt', {}, '天气'), h('dd', {}, destinationLine(i))],
      fact('场景', R.IO_LABEL[i.indoor_outdoor]),
      fact('营业时间', i.hours || '未记录'),
      fact('定休日', i.closed_day || '未记录'),
      fact('今天', today.note),
      fact('预计路程', `横滨出发 ${R.BAND_LABEL[i.travel_time_band]}`),
      fact('时长', R.DURATION_LABEL[i.duration]),
      fact('花费', costText(i)),
      fact('心情', (i.moods || []).map((m) => R.MOOD_LABEL[m]).join('、')),
      fact('标签', (i.tags_zh || []).join('、')),
      fact('来源', i.source),
      fact('日期', period(i))),
    (i.info_sources || []).length > 0 && h('div', { class: 'muted small' }, `联网查询于 ${i.info_checked}，参考：`,
      i.info_sources.map((x) => h('div', {}, h('a', { href: x.url, target: '_blank', rel: 'noopener noreferrer' }, x.title)))),
    (i.visited_date || i.review || (i.feedback_tags || []).length > 0) && h('div', { class: 'note' },
      i.visited_date && h('div', {}, `打卡日期：${i.visited_date}`),
      i.review && h('div', {}, i.review),
      h('div', { class: 'marks' }, (i.feedback_tags || []).map((t) => h('span', { class: 'badge' }, t))),
      h('button', { class: 'chip', onclick: () => showReview(i.id) }, '修改感想')),
    h('div', { class: 'actions' },
      h('a', { class: 'btn primary grow', href: mapsUrl(i), target: '_blank', rel: 'noopener' }, '在 Google Maps 打开'),
      copyButton(i)),
    h('div', { class: 'actions' },
      i.source_url && h('a', { class: 'btn grow', href: i.source_url, target: '_blank', rel: 'noopener noreferrer' }, linkLabel(i)),
      h('button', { class: 'btn grow', onclick: () => showForm(i) }, '编辑'),
      h('button', { class: 'btn danger', onclick: guard(async () => {
        if (!confirm(`以后不再显示「${i.name_ja}」？`)) return;
        await api(`/api/items/${encodeURIComponent(i.id)}`, { method: 'DELETE' });
        await refresh(); closeModal(); toast('不会再显示了');
      }) }, '不感兴趣')));
}

function showReview(id) {
  const i = items.find((x) => x.id === id);
  const tags = new Set(i.feedback_tags || []);
  const text = h('textarea', { rows: 2, maxlength: 200, placeholder: '一句话感想（可留空）' });
  text.value = i.review || '';
  const box = h('div', { class: 'chips' });
  const draw = () => box.replaceChildren(...R.FEEDBACK.map((t) => chip(t, tags.has(t), () => { tags.has(t) ? tags.delete(t) : tags.add(t); draw(); })));
  draw();
  openModal('打卡记录',
    h('p', {}, h('b', {}, i.name_ja), ` · ${i.visited_date}`),
    h('label', { class: 'field' }, '感想', text),
    box,
    h('div', { class: 'actions' },
      h('button', { class: 'btn', onclick: () => showDetail(id) }, '跳过'),
      h('button', { class: 'btn primary grow', onclick: guard(async () => {
        await update(id, { review: text.value, feedback_tags: [...tags] });
        showDetail(id); toast('记下了');
      }) }, '保存记录')));
}

/* ---------- 投喂 / 编辑表单 ---------- */
function detectSource(url) {
  if (/xiaohongshu\.com|xhslink\./i.test(url)) return '小红书';
  if (/instagram\.com/i.test(url)) return 'IG';
  if (/\/\/(www\.)?(x|twitter)\.com\//i.test(url)) return 'X';
  return '';
}

/* 一键识别：从粘贴的地图链接或分享文字里取店名和位置，全部在浏览器里完成 */
const GUESS = [
  ['甜品·咖啡', /カフェ|喫茶|珈琲|コーヒー|coffee|cafe|café|咖啡|ケーキ|スイーツ|パティスリー|甘味|ジェラート|ベーカリー|パン屋|甜品/i],
  ['美食', /ラーメン|らーめん|麺|鮨|寿司|すし|焼肉|焼鳥|焼き鳥|居酒屋|食堂|レストラン|ダイニング|そば|蕎麦|うどん|カレー|天ぷら|とんかつ|餃子|ビストロ|餐厅|拉面|料理|亭$/i],
  ['自然风景', /公園|庭園|海岸|ビーチ|山$|渓|滝|湖|植物園|牧場|花畑|岬|温泉郷/],
  ['人文风景', /美術館|博物館|神社|大社|神宮|寺$|院$|城$|城跡|記念館|ギャラリー|文学館|教会/],
  ['逛街·好物', /ストア|ショップ|書店|本屋|商店街|モール|百貨店|マーケット|雑貨|アウトレット|ロフト|ハンズ|store|shop/i],
];

function readShared(text) {
  const out = {};
  const url = (text.match(/https?:\/\/[^\s，。！）】"'<>]+/) || [])[0] || '';
  if (url) out.source_url = url;
  const decode = (v) => { try { return decodeURIComponent(v.replace(/\+/g, ' ')); } catch { return ''; } };
  const place = url.match(/\/maps\/place\/([^/@?]+)/) || url.match(/[?&](?:q|query)=([^&#]+)/);
  if (place) {
    const name = decode(place[1]);
    if (!/^-?[\d.]+,\s*-?[\d.]+$/.test(name)) out.name_ja = name;
  }
  const point = url.match(/!3d(-?[\d.]+)!4d(-?[\d.]+)/) || url.match(/@(-?[\d.]+),(-?[\d.]+)/);
  if (point) { out.lat = Number(point[1]); out.lon = Number(point[2]); }
  // 链接以外的文字：第一行当店名，像地址的那行当区域
  const lines = text.replace(/https?:\/\/\S+/g, '').split('\n').map((l) => l.trim()).filter(Boolean);
  if (!out.name_ja && lines[0]) out.name_ja = lines[0].slice(0, 100);
  const address = lines.slice(1).find((l) => /[都道府県市区町村]|駅/.test(l));
  if (address) out.area_ja = address.replace(/^〒?\s*\d{3}-?\d{4}\s*/, '').slice(0, 100);
  if (out.name_ja) out.category = (GUESS.find(([, re]) => re.test(out.name_ja)) || ['体验·其他'])[0];
  return out;
}

async function nearestStation(lat, lon) {
  try {
    const res = await fetch(`https://express.heartrails.com/api/json?method=getStations&x=${lon}&y=${lat}`, { signal: AbortSignal.timeout(5000) });
    const s = (await res.json()).response.station[0];
    return `${s.prefecture} ${s.name}駅`;
  } catch { return ''; }
}

function showForm(existing) {
  const cur = existing || { category: R.CATEGORIES[0], source: '其他', indoor_outdoor: 'both', travel_time_band: 'any', status: '没去过', moods: [], tags_zh: [] };
  const el = {};
  const field = (key, label, attrs = {}) => h('label', { class: 'field' }, label, (el[key] = h('input', { ...attrs, value: cur[key] ?? '' })));
  const select = (key, label, opts) => h('label', { class: 'field' }, label,
    (el[key] = h('select', {}, opts.map(([v, t]) => h('option', { value: v }, t)))), );
  const same = (list) => list.map((v) => [v, v]);
  const bands = Object.entries(R.BAND_LABEL);
  const unknown = [['', '未设置']];

  const moods = new Set(cur.moods || []);
  const moodBox = h('div', { class: 'chips' });
  const drawMoods = () => moodBox.replaceChildren(...R.MOODS.map((m) => chip(R.MOOD_LABEL[m], moods.has(m), () => { moods.has(m) ? moods.delete(m) : moods.add(m); drawMoods(); })));

  const desc = (el.desc_zh = h('textarea', { rows: 4, maxlength: 600 }));
  desc.value = cur.desc_zh || '';
  const star = h('input', { type: 'checkbox' });
  star.checked = Boolean(cur.starred);
  const raw = h('textarea', { rows: 4, placeholder: '粘贴文案和链接，或者只写一个店名…' });
  const error = h('p', { class: 'error', role: 'alert' });

  const fieldsBox = h('div', { class: 'sheet', style: 'padding:0' });
  const selects = [];
  const sel = (key, label, opts) => { const node = select(key, label, opts); selects.push(key); return node; };
  const more = h('div', { class: 'sheet', style: 'padding:0;margin-top:12px' });
  fieldsBox.append(
    field('name_ja', '店名 / 地名（必填）', { maxlength: 100, lang: 'ja' }),
    sel('category', '分类', same(R.CATEGORIES)),
    h('details', { open: Boolean(existing) }, h('summary', { class: 'btn' }, '更多选项（可以不填）'), more),
  );
  more.append(
    field('area_ja', '日文区域 / 车站', { maxlength: 100, lang: 'ja' }),
    h('label', { class: 'field' }, '简介', desc),
    field('hours', '营业时间', { placeholder: '11:00-21:30' }),
    h('div', { class: 'grid2' },
      sel('indoor_outdoor', '室内 / 室外', Object.entries(R.IO_LABEL)),
      field('closed_day', '定休日', { placeholder: '水曜 / 周一 / 不定休' }), sel('travel_time_band', '横滨出发', bands),
      sel('travel_hodogaya', '保土ヶ谷/天王町出发', [...unknown, ...bands]), field('cost', '人均花费（日元，0=免费）', { type: 'number', min: 0, inputmode: 'numeric' }),
      sel('duration', '时长', [...unknown, ...Object.entries(R.DURATION_LABEL)]), 
      sel('status', '状态', same(R.STATUSES)), sel('source', '来源', same(R.SOURCES)),
      field('deadline', '截止日期（可选）', { type: 'date' })),
    field('tags_zh', '标签（逗号分隔）'),
    h('div', { class: 'field' }, '适合的心情', moodBox),
    field('source_url', '原帖链接 source_url（可选）', { type: 'url', placeholder: 'https://' }),
    h('label', { class: 'check' }, star, '想近期去 ⭐'),
  );
  drawMoods();
  const fill = (data) => {
    for (const key of Object.keys(el)) {
      if (data[key] === undefined) continue;
      el[key].value = data[key] === null ? '' : Array.isArray(data[key]) ? data[key].join('、') : data[key];
    }
  };
  fill(cur);
  for (const key of selects) if (!el[key].value && el[key].options[0].value) el[key].selectedIndex = 0;

  let coords = null;
  let checked = null; // 联网查到的来源，随表单一起保存
  const lookupBtn = h('button', { type: 'button', class: 'btn', disabled: !config.search, onclick: async () => {
    error.textContent = '';
    lookupBtn.disabled = true; lookupBtn.textContent = '联网查询中，约需十几秒…';
    try {
      const out = await api('/api/lookup', { method: 'POST', json: { name_ja: el.name_ja.value, area_ja: el.area_ja.value } });
      fill(out);
      checked = { info_sources: out.info_sources, info_checked: out.info_checked };
      toast(out.info_sources.length ? '查好了，核对后保存' : '查好了，但没有给出来源，请自行核对');
    } catch (e) { error.textContent = e.message; }
    lookupBtn.disabled = false; lookupBtn.textContent = '联网更新简介与营业时间';
  } }, '联网更新简介与营业时间');
  const linkFromRaw = () => {
    const url = (raw.value.match(/https?:\/\/[^\s，。！）】"'<>]+/) || [])[0];
    if (url && !el.source_url.value) el.source_url.value = url;
    const src = detectSource(url || '');
    if (src) el.source.value = src;
  };
  raw.addEventListener('change', linkFromRaw);

  const parseBtn = h('button', { type: 'button', class: 'btn primary', disabled: !config.ai, onclick: async () => {
    error.textContent = '';
    if (!raw.value.trim()) { error.textContent = '请先粘贴文案'; return; }
    parseBtn.disabled = true; parseBtn.textContent = '整理并联网查询中…';
    try {
      const out = await api('/api/parse', { method: 'POST', json: { text: raw.value } });
      const keep = { source_url: el.source_url.value };
      delete out.source_url;
      fill(out);
      fill(keep);
      moods.clear(); (out.moods || []).forEach((m) => moods.add(m)); drawMoods();
      linkFromRaw();
      coords = { lat: out.lat, lon: out.lon };
      checked = { info_sources: out.info_sources || [], info_checked: out.info_checked || '' };
      toast(out.notice || '解析好了，检查一下再保存');
    } catch (e) { error.textContent = e.message; }
    parseBtn.disabled = false; parseBtn.textContent = 'AI 智能解析';
  } }, 'AI 智能解析');

  const shared = h('textarea', { rows: 3, placeholder: '粘贴 Google 地图链接，或店名＋链接' });
  const hint = h('p', { class: 'muted small', role: 'status' });
  const pass = h('input', { type: 'password', autocomplete: 'current-password' });
  const passBox = h('label', { class: 'field' }, '密码（只需填一次，朋友不用填）', pass);
  passBox.hidden = !config.remote || config.hasPassword;
  const share = h('input', { type: 'checkbox' });
  share.checked = Boolean(existing && existing.shared);
  const aiFill = async () => {
    quickBtn.disabled = true; quickBtn.textContent = 'AI 查找中，最长约一分钟…';
    try {
      const out = await api('/api/identify', { method: 'POST', json: { text: shared.value.trim(), password: pass.value.trim() } });
      config.hasPassword = true; passBox.hidden = true;
      const text = (v) => (typeof v === 'string' ? v : '');
      el.name_ja.value = text(out.name_ja);
      el.area_ja.value = text(out.area_ja);
      if (R.CATEGORIES.includes(out.category)) el.category.value = out.category;
      el.desc_zh.value = [out.cuisine && `【主打】${out.cuisine}`, text(out.desc_zh), out.address && `地址：${out.address}`].filter(Boolean).join('\n').slice(0, 600);
      el.hours.value = text(out.hours);
      el.closed_day.value = text(out.closed_day);
      const num = (v) => (v === null || v === '' || v === undefined || !Number.isFinite(Number(v)) || Number(v) < 0 ? null : Math.round(Number(v)));
      el.cost.value = num(out.cost) ?? '';
      if (R.DURATION_LABEL[out.duration]) el.duration.value = out.duration;
      moods.clear(); (Array.isArray(out.moods) ? out.moods : []).filter((m) => R.MOODS.includes(m)).forEach((m) => moods.add(m)); drawMoods();
      el.tags_zh.value = Array.isArray(out.tags_zh) ? out.tags_zh.join('、') : '';
      if (['indoor', 'outdoor', 'both'].includes(out.indoor_outdoor)) el.indoor_outdoor.value = out.indoor_outdoor;
      if (out.source_url) el.source_url.value = out.source_url;
      coords = Number.isFinite(out.lat) && Number.isFinite(out.lon) ? { lat: out.lat, lon: out.lon } : null;
      // 优先用 AI 估的电车时间，没有就按直线距离粗算
      const band = (m) => (m <= 30 ? '30m' : m <= 60 ? '1h' : 'any');
      const yokohama = num(out.minutes_yokohama) ?? (coords ? R.estimateMinutes(R.STATIONS['横滨'], coords) : null);
      const hodogaya = num(out.minutes_hodogaya);
      el.travel_time_band.value = yokohama == null ? 'any' : band(yokohama);
      el.travel_hodogaya.value = hodogaya == null ? '' : band(hodogaya);
      more.parentElement.open = true;
      const times = [yokohama != null && `横滨约 ${yokohama} 分钟`, hodogaya != null && `保土ヶ谷约 ${hodogaya} 分钟`].filter(Boolean).join('，');
      hint.textContent = `填好了。${times ? `${times}。` : ''}路程和花费是 AI 估算的，营业时间可能过时，核对后保存。`;
    } catch (e) {
      hint.textContent = e.message;
      if (e.message === '密码不对' || e.message === '请先填写密码') { config.hasPassword = false; passBox.hidden = false; }
    }
    quickBtn.disabled = false; quickBtn.textContent = '一键识别';
  };
  const quickBtn = h('button', { type: 'button', class: 'btn primary', onclick: async () => {
    error.textContent = ''; hint.textContent = '';
    const got = readShared(shared.value.trim());
    if (!shared.value.trim()) { hint.textContent = '请先粘贴链接或店名'; return; }
    if (got.source_url) el.source_url.value = got.source_url;
    if (config.remote) return aiFill();
    coords = got.lat != null ? { lat: got.lat, lon: got.lon } : null;
    if (got.source_url) el.source_url.value = got.source_url;
    if (!got.name_ja) { hint.textContent = '这种短链接里读不出店名。请在下面填一下店名，链接已经记下了。'; el.name_ja.focus(); return; }
    el.name_ja.value = got.name_ja;
    el.category.value = got.category;
    el.area_ja.value = got.area_ja || '';
    if (coords) {
      const min = R.estimateMinutes(R.STATIONS['横滨'], coords);
      el.travel_time_band.value = min <= 30 ? '30m' : min <= 60 ? '1h' : 'any';
      quickBtn.disabled = true;
      if (!el.area_ja.value) el.area_ja.value = await nearestStation(coords.lat, coords.lon);
      quickBtn.disabled = false;
    }
    hint.textContent = `识别到：${got.name_ja}（${got.category}）${el.area_ja.value ? ` · ${el.area_ja.value}` : ''}。分类是按名字猜的，不对就改一下。`;
  } }, '一键识别');
  const quick = h('div', { class: 'sheet', style: 'padding:0' }, h('label', { class: 'field' }, '一键识别', shared), passBox, quickBtn, hint);

  const saveBtn = h('button', { type: 'submit', class: 'btn primary grow' }, existing ? '保存修改' : '确认保存');
  const form = h('form', { class: 'sheet', style: 'padding:0', novalidate: true, onsubmit: async (ev) => {
    ev.preventDefault();
    error.textContent = '';
    if (!el.name_ja.value.trim()) { error.textContent = '请填写店名/地名'; el.name_ja.focus(); return; }
    saveBtn.disabled = true;
    try {
      const body = Object.fromEntries(Object.entries(el).map(([k, node]) => [k, node.value.trim()]));
      body.moods = [...moods];
      if (coords) Object.assign(body, coords);
      if (checked) Object.assign(body, checked);
      if (existing && R.costOf(existing) === 0 && body.cost !== '0') body.budget = '';
      body.starred = star.checked;
      const saved = existing
        ? await update(existing.id, body)
        : await api('/api/items', { method: 'POST', json: body });
      let shareError = '';
      if (config.remote && share.checked !== Boolean(existing && existing.shared) || (share.checked && existing)) {
        try {
          await api('/api/share', { method: 'POST', json: { item: saved, on: share.checked, password: pass.value.trim() } });
        } catch (e) {
          shareError = e.message;
          if (e.message === '密码不对') config.hasPassword = false;
        }
      }
      await refresh();
      if (saved.status === '去过' && (!existing || existing.status !== '去过')) showReview(saved.id);
      else if (existing) showDetail(saved.id);
      else closeModal();
      toast(shareError ? `已保存在本机，但公开设置没成功：${shareError}` : '已保存');
    } catch (e) { error.textContent = e.message; saveBtn.disabled = false; }
  } }, fieldsBox,
    config.remote && h('label', { class: 'check' }, share, '公开给朋友'),
    existing && config.remote && !config.hasPassword && passBox,
    error, h('div', { class: 'actions' },
    h('button', { type: 'button', class: 'btn', onclick: () => (existing ? showDetail(existing.id) : closeModal()) }, '取消'), saveBtn));

  openModal(existing ? '编辑灵感' : '投喂灵感',
    !existing && quick,
    !existing && config.ai && h('label', { class: 'field' }, '原始文案', raw),
    !existing && config.ai && parseBtn,
    !existing && config.ai && h('p', { class: 'muted small' }, config.ai ? '会按店名联网查简介和营业时间；不会打开你贴的链接。' : '未配置 AI Key，直接在下面手动填写即可。'),
    !existing && config.ai && h('hr', { class: 'divider' }),
    existing && config.search && lookupBtn,
    form);
}

/* ---------- 路由与主题 ---------- */
function route() {
  const inbox = location.hash === '#inbox';
  $('#home').hidden = inbox;
  $('#inbox').hidden = !inbox;
  window.scrollTo(0, 0);
}
const openInbox = () => { location.hash = 'inbox'; };

function applyTheme(mode) {
  if (mode === 'auto') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = mode;
  document.querySelectorAll('[data-theme-set]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.themeSet === mode)));
  document.querySelector('meta[name="theme-color"]').content = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
}

async function init() {
  $('#dice-btn').append(SVG(DICE));
  $('#filter-toggle').addEventListener('click', () => {
    $('#filter-toggle').setAttribute('aria-expanded', String($('#filters').classList.toggle('open')));
    renderFilters();
  });
  $('#decide-btn').addEventListener('click', () => decide(true));
  $('#dice-btn').addEventListener('click', () => decide(false));
  document.querySelectorAll('[data-action="add"]').forEach((b) => b.addEventListener('click', () => showForm(null)));
  $('#inbox-entry').addEventListener('click', openInbox);
  $('#inbox-entry').addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openInbox(); } });
  $('#back-btn').addEventListener('click', () => { location.hash = ''; });
  $('#search').addEventListener('input', (e) => { view.q = e.target.value; renderGrid(); });
  document.querySelectorAll('[data-theme-set]').forEach((b) => b.addEventListener('click', () => {
    try { localStorage.setItem('theme', b.dataset.themeSet); } catch { /* 忽略 */ }
    applyTheme(b.dataset.themeSet);
  }));
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyTheme(document.documentElement.dataset.theme || 'auto'));
  window.addEventListener('hashchange', () => { closeModal(); route(); });

  applyTheme(document.documentElement.dataset.theme || 'auto');
  route();
  renderFilters();
  renderInboxFilters();
  tick();
  setInterval(tick, 1000);
  loadWeather();
  setInterval(loadWeather, 30 * 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { tick(); loadWeather(); refresh().catch(() => {}); } });
  try {
    [config] = await Promise.all([api('/api/config'), refresh()]);
  } catch (e) { toast(e.message); }
}
init();
