/**
 * zodiac.js —— 星座 / 生肖 / 每日运势（纯函数，确定性伪随机）
 *
 * 所有「随机」结果均由 FNV-1a 哈希（名字 + 出生信息 + 日期 + 盐）派生，
 * 因此同一人同一天多次调用结果完全一致，跨进程、跨设备也一致。
 */

import {
  CONSTELLATIONS,
  CONSTELLATION_TRAIT,
  ZHI_SHENGXIAO,
  SHENGXIAO,
  SHENGXIAO_TRAIT,
  FORTUNE_LEVELS,
  LUCKY_COLORS,
  LUCKY_DIRECTIONS,
  LUCKY_ACTIVITIES,
  DIMENSION_TEXT,
  MOOD_TAGS,
  DI_ZHI,
} from './data.js';

/* ------------------------------------------------------------------ *
 * 确定性哈希与伪随机
 * ------------------------------------------------------------------ */

/** FNV-1a 32 位字符串哈希 */
export function hashCode(str) {
  let h = 0x811c9dc5;
  const s = String(str);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** mulberry32 伪随机数生成器 */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 由任意字符串生成 [0,1) 的确定性随机数（同一 key 永远同一值） */
export function seededRandom(key) {
  const rnd = mulberry32(hashCode(key));
  return rnd();
}

/** 确定性整数随机：min..max（含） */
export function seededInt(key, min, max) {
  return min + Math.floor(seededRandom(key) * (max - min + 1));
}

/** 确定性从数组中挑一项 */
export function seededPick(key, arr) {
  if (!Array.isArray(arr) || arr.length === 0) return undefined;
  return arr[Math.floor(seededRandom(key) * arr.length) % arr.length];
}

/* ------------------------------------------------------------------ *
 * 日期工具
 * ------------------------------------------------------------------ */

/**
 * 把各种日期输入归一为 'YYYY-MM-DD'
 * 支持：undefined（今天）、'2024-03-08'、'2024/3/8'、Date、{year,month,day}、时间戳
 */
export function normalizeDate(date) {
  if (date === undefined || date === null || date === '') {
    const now = new Date();
    return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
  }
  if (date instanceof Date && !Number.isNaN(date.getTime())) {
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
  }
  if (typeof date === 'object' && Number.isFinite(+date.year)) {
    return `${String(+date.year).padStart(4, '0')}-${pad2(+date.month)}-${pad2(+date.day)}`;
  }
  if (typeof date === 'number') {
    const d = new Date(date);
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }
  const m = String(date).trim().match(/^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})/);
  if (m) return `${m[1]}-${pad2(+m[2])}-${pad2(+m[3])}`;
  throw new TypeError(`无法识别的日期：${date}`);
}

function pad2(n) { return String(n).padStart(2, '0'); }

/** 'YYYY-MM-DD' -> {year,month,day} */
export function parseDate(str) {
  const s = normalizeDate(str);
  const [y, m, d] = s.split('-').map(Number);
  return { year: y, month: m, day: d };
}

/* ------------------------------------------------------------------ *
 * 星座
 * ------------------------------------------------------------------ */

/**
 * 公历日期转星座
 * @param {number|string|Date|{year,month,day}} monthOrDate 月份(1-12)，或日期对象/字符串
 * @param {number} [day]
 * @returns {{name:string, element:string, index:number, range:string, trait:string}}
 */
export function getZodiac(monthOrDate, day) {
  let month;
  let dayOfMonth;
  if (day === undefined || monthOrDate === null || typeof monthOrDate === 'object' || typeof monthOrDate === 'string') {
    const p = parseDate(monthOrDate ?? undefined);
    month = p.month;
    dayOfMonth = p.day;
  } else {
    month = Math.trunc(+monthOrDate);
    dayOfMonth = Math.trunc(+day);
  }
  if (!(month >= 1 && month <= 12)) throw new RangeError('月份需在 1-12 之间');
  if (!(dayOfMonth >= 1 && dayOfMonth <= 31)) throw new RangeError('日期需在 1-31 之间');

  // 用「从 1 月 1 日起的天数」比较边界，避免 12 月/1 月跨年判断
  const md = (month - 1) * 32 + dayOfMonth;
  let found = CONSTELLATIONS[0];
  for (const c of CONSTELLATIONS) {
    const [sm, sd] = c.start;
    const [em, ed] = c.end;
    const startKey = (sm - 1) * 32 + sd;
    const endKey = (em - 1) * 32 + ed;
    if (startKey <= endKey) {
      if (md >= startKey && md <= endKey) { found = c; break; }
    } else {
      // 跨年（摩羯座：12/22 - 1/19）
      if (md >= startKey || md <= endKey) { found = c; break; }
    }
  }
  return {
    name: found.name,
    element: found.element,
    index: CONSTELLATIONS.indexOf(found),
    range: `${found.start[0]}月${found.start[1]}日 - ${found.end[0]}月${found.end[1]}日`,
    trait: CONSTELLATION_TRAIT[found.name],
  };
}

export const getConstellation = getZodiac;

/* ------------------------------------------------------------------ *
 * 生肖
 * ------------------------------------------------------------------ */

/**
 * 取生肖。输入可以是出生年份（number），也可以是带 year 的对象。
 * 生肖以立春为界的民俗口径在 bazi.js 中按四柱年柱给出，此处按公逐年简化。
 * @param {number|{year:number}} yearOrInput
 * @returns {{name:string, zhi:string, index:number, trait:string}}
 */
export function getShengxiao(yearOrInput) {
  let year;
  if (typeof yearOrInput === 'object' && yearOrInput !== null) {
    year = +yearOrInput.year ?? +yearOrInput.baziYear;
  } else {
    year = +yearOrInput;
  }
  if (!Number.isFinite(year)) throw new TypeError('请提供有效的年份');
  year = Math.trunc(year);
  const idx = ((year - 4) % 12 + 12) % 12;
  const name = SHENGXIAO[idx];
  const zhi = DI_ZHI[idx];
  return { name, zhi, index: idx, trait: SHENGXIAO_TRAIT[name] };
}

/** 生肖 -> 地支 */
export function shengxiaoToZhi(name) {
  const idx = SHENGXIAO.indexOf(name);
  return idx >= 0 ? DI_ZHI[idx] : undefined;
}

/** 地支 -> 生肖 */
export function zhiToShengxiao(zhi) {
  return ZHI_SHENGXIAO[zhi];
}

/* ------------------------------------------------------------------ *
 * 每日运势
 * ------------------------------------------------------------------ */

/** 由分数取等级 */
export function levelOf(score) {
  const hit = FORTUNE_LEVELS.find((l) => score >= l.min);
  return hit || FORTUNE_LEVELS[FORTUNE_LEVELS.length - 1];
}

/** 按分数段取某个维度的文案（分数越高越积极） */
function dimText(kind, score, key) {
  const pool = DIMENSION_TEXT[kind];
  const bucket = score >= 72 ? 'high' : score >= 50 ? 'mid' : 'low';
  return seededPick(key, pool[bucket]);
}

/**
 * 今日运势（确定性伪随机：同一人 + 同一日期 -> 完全一致）
 * @param {{name?:string, zodiac?:string, date?:string|Date|{year,month,day},
 *          shengxiao?:string, bazi?:string}} input
 * @returns {{
 *   date:string, name:string, zodiac:string, shengxiao:string,
 *   score:number, level:string, stars:string,
 *   lucky:{color:string,number:number,direction:string,activity:string},
 *   love:string, career:string, health:string, wealth:string,
 *   advice:string, mood:string, yiji:{yi:string[],ji:string[]}
 * }}
 */
export function dailyFortune(input = {}) {
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  const dateStr = normalizeDate(input.date);
  const { year, month, day } = parseDate(dateStr);

  // 星座：优先用传入的，否则由日期推（日期只是当日，不具出生意义，仅作兜底）
  let zodiacName = input.zodiac;
  let zodiacObj = CONSTELLATIONS.find((c) => c.name === zodiacName);
  if (!zodiacObj) {
    zodiacObj = getZodiac(month, day);
    zodiacName = zodiacObj.name;
  }
  // 生肖：优先传入，否则由传入年份推，再退化为按日期年份
  let sxName = input.shengxiao;
  if (!sxName && Number.isFinite(+(input.year ?? input.birthYear))) {
    sxName = getShengxiao(+(input.year ?? input.birthYear)).name;
  }
  if (!sxName) sxName = getShengxiao(year).name;

  const seedBase = `${name}|${dateStr}|${zodiacName}|${sxName}`;

  const score = seededInt(`${seedBase}|score`, 45, 99);
  const level = levelOf(score).name;
  const starCount = Math.max(1, Math.min(5, Math.round(score / 20)));

  const luckyColor = seededPick(`${seedBase}|color`, LUCKY_COLORS);
  const luckyNumber = seededInt(`${seedBase}|num`, 1, 9);
  const luckyDirection = seededPick(`${seedBase}|dir`, LUCKY_DIRECTIONS);
  const activity = seededPick(`${seedBase}|act`, LUCKY_ACTIVITIES);

  // 各维度分数：以总分加减确定性偏移，确保与整体一致
  const loveScore = clamp(score + seededInt(`${seedBase}|love`, -22, 15));
  const careerScore = clamp(score + seededInt(`${seedBase}|career`, -20, 16));
  const healthScore = clamp(score + seededInt(`${seedBase}|health`, -18, 12));
  const wealthScore = clamp(score + seededInt(`${seedBase}|wealth`, -20, 18));

  const love = dimText('love', loveScore, `${seedBase}|lovetext`);
  const career = dimText('career', careerScore, `${seedBase}|careertext`);
  const health = dimText('health', healthScore, `${seedBase}|healthtext`);
  const wealth = wealthScore >= 72
    ? '财运有起色，可变现的灵感或机会出现，宜稳中取利。'
    : wealthScore >= 50
      ? '财运平稳，宜记账节流，不做无把握的投入。'
      : '财运偏弱，宜守不宜攻，谨防冲动消费与轻信他人。';

  const mood = seededPick(`${seedBase}|mood`, MOOD_TAGS);
  const yi = [];
  const ji = [];
  const actPool = [...LUCKY_ACTIVITIES];
  for (let i = 0; i < 2; i++) {
    yi.push(actPool.splice(seededInt(`${seedBase}|yi${i}`, 0, actPool.length - 1), 1)[0]);
  }
  const avoidPool = ['熬夜', '争执', '冲动消费', '拖延', '妄下判断', '过度饮酒', '临时变卦', '轻信他人'];
  for (let i = 0; i < 2; i++) {
    ji.push(avoidPool.splice(seededInt(`${seedBase}|ji${i}`, 0, avoidPool.length - 1), 1)[0]);
  }

  return {
    date: dateStr,
    name,
    zodiac: zodiacName,
    shengxiao: sxName,
    score,
    level,
    stars: '★'.repeat(starCount) + '☆'.repeat(5 - starCount),
    lucky: { color: luckyColor, number: luckyNumber, direction: luckyDirection, activity },
    love,
    career,
    health,
    wealth,
    advice: levelOf(score).advice,
    mood,
    yiji: { yi, ji },
    detail: {
      love: loveScore,
      career: careerScore,
      health: healthScore,
      wealth: wealthScore,
    },
  };
}

function clamp(n) { return Math.max(1, Math.min(100, Math.round(n))); }

/** 今日一句话签语（用于首页点缀） */
export function dailyMotto(date) {
  const dateStr = normalizeDate(date);
  const pool = [
    '静以修身，俭以养德。',
    '事缓则圆，言迟则贵。',
    '不积跬步，无以至千里。',
    '心宽一寸，路宽一丈。',
    '但行好事，莫问前程。',
    '知止而后有定，定而后能静。',
    '祸兮福之所倚，福兮祸之所伏。',
    '地势坤，君子以厚德载物。',
    '穷则变，变则通，通则久。',
    '君子藏器于身，待时而动。',
    '知人者智，自知者明。',
    '积善之家，必有余庆。',
  ];
  return { date: dateStr, text: seededPick(`motto|${dateStr}`, pool) };
}

export default { getZodiac, getShengxiao, dailyFortune, dailyMotto };
