/**
 * divination.js —— 每日一卦 / 抽签（确定性伪随机）
 *
 * 同一人（name）+ 同一日（date）+ 同一模式（mode）抽到的结果恒定，
 * 换日或换名才会变化；使用 FNV-1a 哈希 + mulberry32，跨进程结果一致。
 */

import {
  GUA_64,
  QIAN_24,
  GUA_YI,
  GUA_JI,
} from './data.js';
import { hashCode, mulberry32, normalizeDate } from './zodiac.js';

/** 由 key 生成可复现的随机流 */
function rngFor(key) {
  return mulberry32(hashCode(String(key)));
}

/** 取 n 个不重复的元素 */
function pickUnique(rng, pool, n) {
  const copy = [...pool];
  const out = [];
  while (out.length < n && copy.length) {
    const i = Math.floor(rng() * copy.length) % copy.length;
    out.push(copy.splice(i, 1)[0]);
  }
  return out;
}

/** 吉凶等级 -> 分数区间 */
const LEVEL_SCORE = { 大吉: [88, 99], 吉: [78, 90], 中吉: [68, 82], 平: [55, 70], 小凶: [42, 58], 凶: [30, 46] };

/** 抽签等级 -> 分数区间 */
const QIAN_SCORE = {
  上上签: [90, 100], 上签: [78, 92], 中签: [58, 76], 中下签: [42, 60], 下签: [28, 44],
};

/**
 * 抽卦 / 抽签
 * @param {{name?:string, date?:string|Date|{year,month,day}, mode?:'gua'|'qian',
 *          question?:string, nonce?:number|string}} input
 * @returns {{
 *   mode:'gua'|'qian', date:string, name:string, question:string,
 *   title:string, level:string, score:number,
 *   text:string, xiang:string, yi:string[], ji:string[],
 *   advice:string, meta:{number?:number, level?:string, no?:string}
 * }}
 */
export function draw(input = {}) {
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  const question = typeof input.question === 'string' ? input.question.trim() : '';
  const dateStr = normalizeDate(input.date);
  const mode = input.mode === 'qian' ? 'qian' : 'gua';
  // nonce 用于「再抽一次」等场景，正常同人同日不传，保证结果稳定
  const nonce = input.nonce === undefined || input.nonce === null ? '' : String(input.nonce);
  const key = `${mode}|${name || '无名'}|${dateStr}|${question}|${nonce}`;
  const rng = rngFor(key);

  if (mode === 'qian') {
    const idx = Math.floor(rng() * QIAN_24.length) % QIAN_24.length;
    const q = QIAN_24[idx];
    const [lo, hi] = QIAN_SCORE[q.level] || [55, 75];
    const score = lo + Math.floor(rng() * (hi - lo + 1));
    const yi = pickUnique(rng, GUA_YI, 2 + (score >= 70 ? 1 : 0));
    const ji = pickUnique(rng, GUA_JI, 2 + (score < 55 ? 1 : 0));
    const good = score >= 76;
    const bad = score < 50;
    const advice = good
      ? '签意向好，宜顺势而为、把握眼前机缘，切忌骄傲自满，福气守得住才长久。'
      : bad
        ? '签意提示暂有阻滞，宜低调守成、先处理手边之事，待时运回转再图进取。'
        : '签意平稳，进退皆可，宜按本分行事，少欲则心安，心安则事顺。';
    return {
      mode,
      date: dateStr,
      name,
      question,
      title: `${q.no} · ${q.title}`,
      level: q.level,
      score,
      text: q.text,
      xiang: q.title,
      yi,
      ji,
      advice,
      meta: { no: q.no, level: q.level, index: idx + 1 },
    };
  }

  const idx = Math.floor(rng() * GUA_64.length) % GUA_64.length;
  const gua = GUA_64[idx];
  const [lo, hi] = LEVEL_SCORE[gua.level] || [55, 75];
  const score = lo + Math.floor(rng() * (hi - lo + 1));
  const yi = pickUnique(rng, GUA_YI, 2 + (score >= 70 ? 1 : 0));
  const ji = pickUnique(rng, GUA_JI, 2 + (score < 55 ? 1 : 0));
  const good = score >= 70;
  const bad = score < 50;
  const advice = good
    ? '卦象示以顺境，宜积极布局、趁势推进；同时守正持中，方能长久得吉。'
    : bad
      ? '卦象示以阻滞，宜按兵勿动、修养内功，切忌勉强行事，静待转机自来。'
      : '卦象示以中道，宜缓步图之、兼顾取舍，不冒进亦不拖延，自然渐入佳境。';
  return {
    mode,
    date: dateStr,
    name,
    question,
    title: gua.name,
    level: gua.level,
    score,
    text: gua.text,
    xiang: gua.xiang,
    yi,
    ji,
    advice,
    meta: { number: idx + 1, level: gua.level, index: idx },
  };
}

/** 抽卦（固定 mode） */
export function drawGua(input = {}) {
  return draw({ ...input, mode: 'gua' });
}

/** 抽签（固定 mode） */
export function drawQian(input = {}) {
  return draw({ ...input, mode: 'qian' });
}

/** 今日卦象（无输入兜底：用日期作为唯一种子） */
export function dailyGua(date) {
  return draw({ name: '每日一卦', date, mode: 'gua' });
}

/** 六十四卦列表（供前端展示/检索） */
export function listGua() {
  return GUA_64.map((g, i) => ({ number: i + 1, name: g.name, level: g.level }));
}

/** 二十四签列表 */
export function listQian() {
  return QIAN_24.map((q) => ({ no: q.no, title: q.title, level: q.level }));
}

export default { draw, drawGua, drawQian, dailyGua, listGua, listQian };
