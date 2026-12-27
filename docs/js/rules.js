/* 前后端共用的纯函数：东京时间、农历、节假日、定休日、抽取规则 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('../vendor/lunar.js').Solar);
  else root.Rules = factory(root.Solar);
})(this, function (Solar) {
  'use strict';

  const CATEGORIES = ['美食', '甜品·咖啡', '自然风景', '人文风景', '逛街·好物', '体验·其他'];
  const STATUSES = ['没去过', '去过', '下次再看'];
  const SOURCES = ['小红书', 'IG', 'X', 'Chrome', '其他'];
  const FEEDBACK = ['值得二刷', '一般', '下次避雷', '适合雨天'];
  const BANDS = ['home', '30m', '1h', 'any'];
  const BAND_LABEL = { home: '在家/楼下', '30m': '30 分钟内', '1h': '1 小时内', any: '1 小时以上' };
  const DURATION_LABEL = { '1h': '1小时', half: '半天', day: '一整天' };
  const BUDGET_LABEL = { free: '免费散步', treat: '吃点好的' };
  const MOODS = ['想放空', '想走走', '找点新鲜的'];
  const MOOD_LABEL = { 想放空: '放空', 想走走: '走走', 找点新鲜的: '新鲜' };
  // 预设出发车站（坐标为近似值，仅用于直线距离估算）
  const STATIONS = { 天王町: { lat: 35.4550, lon: 139.6010 }, 横滨: { lat: 35.4660, lon: 139.6223 }, 保土ヶ谷: { lat: 35.4475, lon: 139.5958 } };
  const BAND_MINUTES = { home: 15, '30m': 30, '1h': 60, any: Infinity };
  const DURATION_HOURS = { '1h': 1, half: 4, day: 8 };
  const IO_LABEL = { indoor: '室内', outdoor: '室外', both: '室内+室外' };
  const RAIN_THRESHOLD = 50;

  /* ---------- 日期（内部统一用 UTC 零点表示"东京的某一天"） ---------- */
  function tokyoToday(now) {
    const s = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now || new Date());
    return parseISO(s);
  }
  function parseISO(s) { const [y, m, d] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); }
  const toISO = (d) => d.toISOString().slice(0, 10);
  const addDays = (d, n) => new Date(d.getTime() + n * 86400000);
  const md = (d) => (d.getUTCMonth() + 1) * 100 + d.getUTCDate();

  /* ---------- 农历（lunar-javascript；浏览器内置 Intl 农历在 2027 年春节会差一天） ---------- */
  function lunar(date) {
    const l = Solar.fromYmd(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate()).getLunar();
    const leap = l.getMonth() < 0;
    return { month: Math.abs(l.getMonth()), day: l.getDay(), leap, text: `农历${l.getMonthInChinese()}月${l.getDayInChinese()}` };
  }

  /* ---------- 日本祝日（2022 年以后的现行法规；春分・秋分用近似公式） ---------- */
  const jpCache = {};
  function jpHolidays(y) {
    if (jpCache[y]) return jpCache[y];
    const map = new Map();
    const add = (m, d, n) => map.set(toISO(new Date(Date.UTC(y, m - 1, d))), n);
    const nthMon = (m, n) => 1 + ((8 - new Date(Date.UTC(y, m - 1, 1)).getUTCDay()) % 7) + (n - 1) * 7;
    const eq = (base) => Math.floor(base + 0.242194 * (y - 1980) - Math.floor((y - 1980) / 4));
    add(1, 1, '元日'); add(1, nthMon(1, 2), '成人の日'); add(2, 11, '建国記念の日'); add(2, 23, '天皇誕生日');
    add(3, eq(20.8431), '春分の日'); add(4, 29, '昭和の日'); add(5, 3, '憲法記念日'); add(5, 4, 'みどりの日');
    add(5, 5, 'こどもの日'); add(7, nthMon(7, 3), '海の日'); add(8, 11, '山の日'); add(9, nthMon(9, 3), '敬老の日');
    add(9, eq(23.2488), '秋分の日'); add(10, nthMon(10, 2), 'スポーツの日'); add(11, 3, '文化の日'); add(11, 23, '勤労感謝の日');
    const base = [...map.keys()].sort();
    for (const k of base) {
      const a = parseISO(k), mid = toISO(addDays(a, 1)), b = toISO(addDays(a, 2));
      if (!map.has(mid) && map.has(b) && addDays(a, 1).getUTCDay() !== 0) map.set(mid, '国民の休日');
    }
    for (const k of base) {
      let d = parseISO(k);
      if (d.getUTCDay() !== 0) continue;
      do { d = addDays(d, 1); } while (map.has(toISO(d)));
      map.set(toISO(d), '振替休日');
    }
    return (jpCache[y] = map);
  }
  const jpHoliday = (d) => jpHolidays(d.getUTCFullYear()).get(toISO(d)) || '';

  /* ---------- 中国节日（只标节日本身，不含每年另行公布的调休） ---------- */
  function cnHoliday(d) {
    const m = d.getUTCMonth() + 1, day = d.getUTCDate(), y = d.getUTCFullYear() % 100;
    const l = lunar(d), next = lunar(addDays(d, 1));
    if (next.month === 1 && next.day === 1 && !next.leap) return '除夕';
    if (!l.leap) {
      if (l.month === 1 && l.day <= 3) return '春节';
      const t = { '1-15': '元宵节', '5-5': '端午节', '7-7': '七夕', '8-15': '中秋节', '9-9': '重阳节' }[`${l.month}-${l.day}`];
      if (t) return t;
    }
    if (m === 1 && day === 1) return '元旦';
    if (m === 4 && day === Math.floor(y * 0.2422 + 4.81) - Math.floor(y / 4)) return '清明节';
    if (m === 5 && day === 1) return '劳动节';
    if (m === 10 && day <= 3) return '国庆节';
    return '';
  }

  /* ---------- 定休日 ---------- */
  const JA_WD = '日月火水木金土';
  const ZH_WD = { 日: 0, 天: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6 };
  const NUM = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5 };

  function weeklyRules(text) {
    const rules = [];
    const push = (days, index) => {
      const nth = text.slice(0, index).match(/第([1-5一二三四五](?:[・、,第]+[1-5一二三四五])*)\s*(?:、|の)?\s*(?:毎週)?$/);
      const weeks = nth ? (nth[1].match(/[1-5一二三四五]/g) || []).map((c) => NUM[c] || Number(c)) : null;
      days.forEach((wd) => rules.push({ wd, weeks }));
    };
    for (const m of text.matchAll(/((?:[月火水木金土日](?:曜日?)?[・、,\/和及と])*[月火水木金土日])曜/g)) {
      push([...m[1].replace(/曜日?/g, '')].filter((c) => JA_WD.includes(c)).map((c) => JA_WD.indexOf(c)), m.index);
    }
    for (const m of text.matchAll(/(?:周|週|星期|礼拜)([一二三四五六日天](?:[、・,\/和及](?:周|星期)?[一二三四五六日天])*)/g)) {
      push([...m[1]].filter((c) => c in ZH_WD).map((c) => ZH_WD[c]), m.index);
    }
    if (/土日/.test(text)) push([6, 0], 0);
    return rules;
  }

  function dateRanges(text) {
    const out = [];
    const re = /(\d{1,2})\s*(?:月|\/)\s*(\d{1,2})\s*日?(?:\s*[~～〜\-－至到]\s*(?:(\d{1,2})\s*(?:月|\/))?\s*(\d{1,2})\s*日?)?/g;
    for (const m of text.matchAll(re)) {
      const from = Number(m[1]) * 100 + Number(m[2]);
      const to = m[4] ? Number(m[3] || m[1]) * 100 + Number(m[4]) : from;
      out.push([from, to]);
    }
    return out;
  }

  function closedStatus(item, date) {
    const text = String(item.closed_day || '').trim();
    const res = { closed: false, note: '' };
    if (!text || /^(无休|無休|年中無休|全年无休|なし|无|無)$/.test(text)) return res;

    const v = md(date);
    if (dateRanges(text).some(([a, b]) => (a <= b ? v >= a && v <= b : v >= a || v <= b))) return { closed: true, note: `今天在休业期间（${text}）` };
    if (/年末年始|过年期间/.test(text)) {
      if (v === 1231 || v === 101) return { closed: true, note: '年末年始休业' };
      if (v >= 1228 || v <= 104) res.note = '年末年始期间，出发前请确认营业情况';
    }

    const rules = weeklyRules(text);
    const hit = (d) => rules.some((r) => r.wd === d.getUTCDay() && (!r.weeks || r.weeks.includes(Math.ceil(d.getUTCDate() / 7))));
    const shifts = /(祝|节假日|假日).{0,10}(翌|顺延|次日|第二天|振替)/.test(text);
    let closed = hit(date);
    if (shifts) {
      if (jpHoliday(date)) closed = false;
      else {
        for (let p = addDays(date, -1); jpHoliday(p); p = addDays(p, -1)) if (hit(p)) closed = true;
      }
    } else if (/(^|[・、,，\/\s])(祝日|祝)($|[・、,，\/\s）)])/.test(text) && jpHoliday(date)) closed = true;

    if (closed) return { closed: true, note: `今天定休（${text}）` };
    if (/不定休|不定期|要確認|要确认|未确认/.test(text)) res.note = '定休日不固定，出发前请确认';
    else if (!rules.length && !res.note && !/年末年始/.test(text) && !dateRanges(text).length) res.note = `定休信息：${text}`;
    return res;
  }

  /* ---------- 营业时间 ---------- */
  function tokyoMinutes(now) {
    const [h, m] = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .format(now || new Date()).split(':').map(Number);
    return h * 60 + m;
  }
  const clock = (n) => `${String(Math.floor(n / 60) % 24).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;

  /* state: open | later | over | unknown。支持 "11:00-21:30"、多段、跨午夜、"24小时" */
  function hoursStatus(item, now) {
    const text = String(item.hours || '').normalize('NFKC');
    if (/24\s*(小时|時間|h)/i.test(text)) return { state: 'open', note: '24 小时营业' };
    const ranges = [...text.matchAll(/(\d{1,2}):(\d{2})\s*[-~〜–—至到]\s*(?:翌|次日)?\s*(\d{1,2}):(\d{2})/g)].map((m) => {
      const a = m[1] * 60 + Number(m[2]);
      let b = m[3] * 60 + Number(m[4]);
      if (b <= a) b += 1440;
      return [a, b];
    }).sort((x, y) => x[0] - y[0]);
    if (!ranges.length || now == null) return { state: 'unknown', note: '' };
    // 离打烊不足 30 分钟视为来不及
    for (const [a, b] of ranges) {
      for (const t of [now, now + 1440]) if (t >= a && t < b - 30) return { state: 'open', note: `营业中，到 ${clock(b)}` };
    }
    const next = ranges.find(([a]) => a > now);
    return next ? { state: 'later', note: `${clock(next[0])} 开门` } : { state: 'over', note: '今天已结束营业' };
  }

  /* ---------- 抽取 ---------- */
  const hasCoord = (p) => p && Number.isFinite(p.lat) && Number.isFinite(p.lon);

  // 直线距离粗估电车耗时（分钟）
  function estimateMinutes(from, to) {
    if (!hasCoord(from) || !hasCoord(to)) return null;
    const rad = Math.PI / 180;
    const x = (to.lon - from.lon) * rad * Math.cos(((from.lat + to.lat) / 2) * rad);
    const y = (to.lat - from.lat) * rad;
    return Math.round(Math.sqrt(x * x + y * y) * 6371 * 2.5 + 10);
  }

  /* 返回从出发地过去的分钟数上限；null 表示无法判断 */
  function travelMinutes(item, f) {
    if (item.travel_time_band === 'home') return 0;
    if (f.origin === '横滨') return BAND_MINUTES[item.travel_time_band];
    // 天王町与保土ヶ谷相邻，共用同一档路程
    if (f.origin === '保土ヶ谷' || f.origin === '天王町') return BAND_MINUTES[item.travel_hodogaya || item.travel_time_band];
    return estimateMinutes(f.originCoord, item);
  }

  const costOf = (item) => (Number.isFinite(item.cost) ? item.cost : item.budget === 'free' ? 0 : null);
  const textOf = (i) => [i.name_ja, i.area_ja, i.desc_zh, i.category, ...(i.tags_zh || []), ...(i.moods || [])].join(' ').toLowerCase();

  function matches(item, f, today) {
    if (f.travel && f.travel !== 'any') {
      // travel: 'home' | '30m' | '1h' | 自定义分钟数
      const limit = BANDS.includes(f.travel) ? BAND_MINUTES[f.travel] : Number(f.travel);
      const need = travelMinutes(item, f);
      if (f.travel === 'home') { if (item.travel_time_band !== 'home') return false; }
      else if (need == null || need > limit) return false;
    }
    if (f.duration && item.duration) {
      if (DURATION_LABEL[f.duration]) { if (item.duration !== f.duration) return false; }
      else if (DURATION_HOURS[item.duration] > Number(f.duration)) return false;
    }
    if (f.budget) {
      const cost = costOf(item);
      if (f.budget === 'free') { if (cost !== 0) return false; }
      else if (cost != null && cost > Number(f.budget)) return false;
    }
    if (MOODS.includes(f.mood) && item.moods && item.moods.length && !item.moods.includes(f.mood)) return false;
    const cats = f.categories || [], word = String(f.keyword || '').trim().toLowerCase();
    if ((cats.length || word) && !cats.includes(item.category) && !(word && textOf(item).includes(word))) return false;
    if ((item.feedback_tags || []).includes('下次避雷')) return false;
    if (item.start && item.start > toISO(today)) return false;
    if (item.deadline && item.status !== '去过' && item.deadline < toISO(today)) return false;
    return true;
  }

  const rainFriendly = (i) => i.indoor_outdoor !== 'outdoor' || (i.feedback_tags || []).includes('适合雨天');

  /* opts: {today, precip, exclude:[], smart:boolean, random} */
  function draw(items, filters, opts) {
    const today = opts.today || tokyoToday();
    const exclude = new Set(opts.exclude || []);
    const random = opts.random || Math.random;
    const base = items.filter((i) => matches(i, filters, today));
    const dayOpen = base.filter((i) => !closedStatus(i, today).closed);
    const open = dayOpen.filter((i) => hoursStatus(i, opts.now).state !== 'over');
    let pool = open.filter((i) => !exclude.has(i.id));
    if (!pool.length) {
      const reason = open.length ? 'exhausted' : dayOpen.length ? 'hours' : base.length ? 'closed' : 'nomatch';
      return { item: null, reason, remaining: 0 };
    }
    // 自定义心情：有匹配就优先匹配项，没有就忽略并告知
    let moodIgnored = false;
    const custom = filters.mood && !MOODS.includes(filters.mood) ? filters.mood.toLowerCase() : '';
    if (custom) {
      const hit = pool.filter((i) => textOf(i).includes(custom));
      if (hit.length) pool = hit; else moodIgnored = true;
    }
    let rainMode = false, rainFallback = false;
    if (opts.smart) {
      if (opts.precip != null && opts.precip >= RAIN_THRESHOLD) {
        const dry = pool.filter(rainFriendly);
        if (dry.length) { pool = dry; rainMode = true; } else rainFallback = true;
      }
      for (const s of STATUSES_BY_PRIORITY) {
        const tier = pool.filter((i) => i.status === s);
        if (tier.length) { pool = tier; break; }
      }
    }
    const soon = toISO(addDays(today, 21));
    const weights = pool.map((i) => (i.starred ? 3 : 1) * (i.deadline && i.deadline <= soon ? 2 : 1));
    let r = random() * weights.reduce((a, b) => a + b, 0);
    let idx = 0;
    while (idx < pool.length - 1 && (r -= weights[idx]) >= 0) idx++;
    return { item: pool[idx], reason: '', remaining: open.filter((i) => !exclude.has(i.id)).length - 1, rainMode, rainFallback, moodIgnored };
  }
  const STATUSES_BY_PRIORITY = ['没去过', '下次再看', '去过'];

  const EMPTY_MESSAGE = {
    nomatch: '没有符合这些条件的地点，试着放宽一两个筛选。',
    closed: '符合条件的地点今天都休息，换个条件或改天再去。',
    hours: '这个时间，符合条件的地点都快打烊或已经关门了。明天再来，或放宽条件。',
    exhausted: '符合条件的都看过一遍了。',
  };

  return {
    CATEGORIES, STATUSES, SOURCES, FEEDBACK, BANDS, BAND_LABEL, DURATION_LABEL, BUDGET_LABEL, MOODS, IO_LABEL,
    RAIN_THRESHOLD, EMPTY_MESSAGE, tokyoToday, parseISO, toISO, addDays, lunar, jpHoliday, cnHoliday,
    closedStatus, matches, draw, tokyoMinutes, hoursStatus,
    MOOD_LABEL, STATIONS, estimateMinutes, travelMinutes, costOf,
  };
});
