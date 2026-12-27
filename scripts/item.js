'use strict';
// 所有写入 data.json 的字段都经过这里清洗（AI 返回值与前端表单同样对待）
const R = require('../docs/js/rules');

const str = (v, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const oneOf = (v, list, fallback) => (list.includes(v) ? v : fallback);
const arr = (v) => (Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[,，、]/) : []);
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && R.toISO(R.parseISO(v)) === v;

function httpUrl(v) {
  const s = str(v, 2000);
  try { return ['http:', 'https:'].includes(new URL(s).protocol) ? s : ''; } catch { return ''; }
}


const num = (v, min, max) => {
  if (v === '' || v == null || typeof v === 'boolean') return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
};

function sanitize(input) {
  const b = input && typeof input === 'object' ? input : {};
  return {
    name_ja: str(b.name_ja, 100),
    area_ja: str(b.area_ja, 100),
    desc_zh: str(b.desc_zh, 600),
    category: oneOf(b.category, R.CATEGORIES, '体验·其他'),
    tags_zh: arr(b.tags_zh).map((t) => str(t, 20)).filter(Boolean).slice(0, 8),
    source: oneOf(b.source, R.SOURCES, '其他'),
    source_url: httpUrl(b.source_url),
    indoor_outdoor: oneOf(b.indoor_outdoor, ['indoor', 'outdoor', 'both'], 'both'),
    closed_day: str(b.closed_day, 100),
    travel_time_band: oneOf(b.travel_time_band, R.BANDS, 'any'),
    travel_hodogaya: oneOf(b.travel_hodogaya, R.BANDS, ''),
    travel_shibuya: oneOf(b.travel_shibuya, R.BANDS, ''),
    duration: oneOf(b.duration, Object.keys(R.DURATION_LABEL), ''),
    cost: num(b.cost, 0, 1000000),
    lat: num(b.lat, 20, 46),
    lon: num(b.lon, 122, 154),
    budget: oneOf(b.budget, Object.keys(R.BUDGET_LABEL), ''),
    moods: arr(b.moods).filter((m) => R.MOODS.includes(m)),
    start: isDate(str(b.start)) ? str(b.start) : '',
    deadline: isDate(str(b.deadline)) ? str(b.deadline) : '',
    status: oneOf(b.status, R.STATUSES, '没去过'),
    starred: b.starred === true,
    visited_date: isDate(str(b.visited_date)) ? str(b.visited_date) : '',
    review: str(b.review, 500),
    feedback_tags: arr(b.feedback_tags).filter((t) => R.FEEDBACK.includes(t)),
    hours: str(b.hours, 80),
    info_sources: (Array.isArray(b.info_sources) ? b.info_sources : [])
      .map((x) => ({ title: str(x && x.title, 120), url: httpUrl(x && x.url) })).filter((x) => x.url).slice(0, 3),
    info_checked: isDate(str(b.info_checked)) ? str(b.info_checked) : '',
  };
}

module.exports = { sanitize };
