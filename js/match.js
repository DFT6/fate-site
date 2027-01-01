/**
 * match.js —— 姻缘合婚（纯函数，无 DOM / 无网络 / 无第三方依赖）
 *
 * 三要素加权打分（0-100）：
 *   1) 生肖配对（民俗三合/六合/相冲/相害）—— 权重 40%
 *   2) 五行互补（双方八字五行分布的互补 / 相生 / 过旺相克）—— 权重 35%
 *   3) 星座配对 —— 权重 25%
 * 结果四舍五入取整，返回等级、优势（pros）、注意点（cons）与文字总结（detail）。
 */

import {
  SHENGXIAO_MATCH,
  SHENGXIAO_RELATION,
  SHENGXIAO_TO_ZHI,
  SHENGXIAO_TRAIT,
  CONSTELLATION_MATCH,
  CONSTELLATION_TRAIT,
  WUXING,
  WUXING_SHENG,
  WUXING_KE,
  WUXING_TRAIT,
} from './data.js';
import { getBazi, constellationOf } from './bazi.js';
import { getShengxiao, seededInt, seededPick } from './zodiac.js';

const WEIGHTS = { shengxiao: 0.4, wuxing: 0.35, constellation: 0.25 };

/* ------------------------------------------------------------------ *
 * 辅助
 * ------------------------------------------------------------------ */

/** 从人对象取生肖地支 */
function zhiOf(person) {
  let zhi = person.zhi;
  if (!zhi && person.shengxiao) zhi = SHENGXIAO_TO_ZHI[person.shengxiao];
  if (!zhi && person.year) zhi = getShengxiao(person.year).zhi;
  return zhi;
}

/** 从人对象取星座名 */
function constellationOfPerson(person) {
  if (person.constellation) return person.constellation;
  if (person.zodiac) return person.zodiac;
  if (person.birthday) {
    const m = String(person.birthday).match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
    if (m) return constellationOf(+m[2], +m[3]);
  }
  if (person.month && person.day) return constellationOf(+person.month, +person.day);
  return undefined;
}

/** 判断六合 / 三合 / 相冲 / 相害 */
export function zhiRelation(zhiA, zhiB) {
  if (!zhiA || !zhiB) return { type: '未知', label: '资料不足' };
  const R = SHENGXIAO_RELATION;
  if (R.he6.some(([a, b]) => (a === zhiA && b === zhiB) || (a === zhiB && b === zhiA))) {
    return { type: '六合', label: '六合相配' };
  }
  if (R.he3.some((g) => g.includes(zhiA) && g.includes(zhiB) && zhiA !== zhiB)) {
    return { type: '三合', label: '三合相配' };
  }
  if (R.chong.some(([a, b]) => (a === zhiA && b === zhiB) || (a === zhiB && b === zhiA))) {
    return { type: '相冲', label: '地支相冲' };
  }
  if (R.hai.some(([a, b]) => (a === zhiA && b === zhiB) || (a === zhiB && b === zhiA))) {
    return { type: '相害', label: '地支相害' };
  }
  if (R.xing.some((g) => g.length === 2 && ((g[0] === zhiA && g[1] === zhiB) || (g[0] === zhiB && g[1] === zhiA)))) {
    return { type: '相刑', label: '地支相刑' };
  }
  if (zhiA === zhiB) return { type: '同气', label: '同属一支' };
  return { type: '平和', label: '无特殊冲合' };
}

/** 生肖配对分（含关系修正） */
function scoreShengxiao(zhiA, zhiB) {
  const nameA = Object.keys(SHENGXIAO_TO_ZHI).find((k) => SHENGXIAO_TO_ZHI[k] === zhiA);
  const nameB = Object.keys(SHENGXIAO_TO_ZHI).find((k) => SHENGXIAO_TO_ZHI[k] === zhiB);
  let base = SHENGXIAO_MATCH[nameA]?.[nameB] ?? 60;
  const rel = zhiRelation(zhiA, zhiB);
  const bonus = { 六合: 4, 三合: 3, 同气: 0, 平和: 0, 相冲: -4, 相害: -3, 相刑: -3, 未知: 0 }[rel.type] ?? 0;
  return { score: clamp(base + bonus, 20, 100), rel, nameA, nameB, sxA: SHENGXIAO_TRAIT[nameA], sxB: SHENGXIAO_TRAIT[nameB] };
}

/** 五行互补分 */
function scoreWuxing(elementsA, elementsB) {
  const a = elementsA || {};
  const b = elementsB || {};
  const total = (o) => WUXING.reduce((s, k) => s + (o[k] || 0), 0) || 1;
  const pctA = Object.fromEntries(WUXING.map((k) => [k, ((a[k] || 0) / total(a)) * 100]));
  const pctB = Object.fromEntries(WUXING.map((k) => [k, ((b[k] || 0) / total(b)) * 100]));

  // 互补度：一方缺/弱、另一方旺的元素，视为「补益」
  let complement = 0;
  const helper = [];
  for (const el of WUXING) {
    const gapA = Math.max(0, 22 - pctA[el]);
    const gapB = Math.max(0, 22 - pctB[el]);
    if (gapA > 0 && pctB[el] >= 22) { complement += Math.min(gapA, 30); helper.push(`A方${el}弱，B方${el}旺，可相补`); }
    if (gapB > 0 && pctA[el] >= 22) { complement += Math.min(gapB, 30); helper.push(`B方${el}弱，A方${el}旺，可相补`); }
  }
  complement = Math.min(100, complement * 1.2);

  // 相生：一方日主五行正好生另一方
  const dmA = elementsA?.__dayMaster;
  const dmB = elementsB?.__dayMaster;
  let shengBonus = 0;
  if (dmA && dmB) {
    if (WUXING_SHENG[dmA] === dmB || WUXING_SHENG[dmB] === dmA) shengBonus = 12;
    if (WUXING_KE[dmA] === dmB || WUXING_KE[dmB] === dmA) shengBonus -= 10;
  }

  // 分布接近度（同频共振）+ 差异度（互补）折中
  const diff = WUXING.reduce((s, el) => s + Math.abs(pctA[el] - pctB[el]), 0) / 2; // 0-100
  const harmony = Math.max(0, 100 - diff * 0.55);
  const score = clamp(harmony * 0.7 + complement * 0.3 + shengBonus, 25, 100);
  return { score, helper, diff: Math.round(diff), pctA, pctB, dmA, dmB, shengBonus };
}

/** 星座配对分 */
function scoreConstellation(cA, cB) {
  if (!cA || !cB) return { score: 62, note: '星座资料不足，按中平计' };
  const base = CONSTELLATION_MATCH[cA]?.[cB] ?? 65;
  return { score: base, note: `${cA} × ${cB}` };
}

function clamp(n, lo = 0, hi = 100) { return Math.max(lo, Math.min(hi, Math.round(n))); }

/** 总分 -> 等级 */
export function levelOfScore(score) {
  if (score >= 88) return '天作之合';
  if (score >= 76) return '上等婚配';
  if (score >= 64) return '良缘可期';
  if (score >= 50) return '中等婚配';
  if (score >= 38) return '需多磨合';
  return '缘分较浅';
}

/* ------------------------------------------------------------------ *
 * 主函数：matchMarriage
 * ------------------------------------------------------------------ */

/**
 * 姻缘合婚
 * @param {{name?:string,year:number,month?:number,day?:number,hour?:number,gender?:'男'|'女',
 *          shengxiao?:string,zodiac?:string,constellation?:string}} personA
 * @param {object} personB 同 personA
 * @returns {{
 *   score:number, level:string, pros:string[], cons:string[], detail:string,
 *   breakdown:{shengxiao:number, wuxing:number, constellation:number},
 *   relations:{shengxiao:string, constellation:string},
 *   people:{a:{name:string,shengxiao:string,constellation:string,dayMaster?:string},
 *            b:{name:string,shengxiao:string,constellation:string,dayMaster?:string}}
 * }}
 */
export function matchMarriage(personA = {}, personB = {}) {
  const A = personA || {};
  const B = personB || {};

  const zhiA = zhiOf(A);
  const zhiB = zhiOf(B);
  const cA = constellationOfPerson(A);
  const cB = constellationOfPerson(B);

  // 只有在给了完整公历日期时才排八字，避免无谓报错
  const hasFull = (p) => Number.isFinite(+p.year) && Number.isFinite(+p.month) && Number.isFinite(+p.day);
  const baziA = hasFull(A) ? safeBazi(A) : null;
  const baziB = hasFull(B) ? safeBazi(B) : null;

  const elementsA = baziA ? { ...baziA.elements, __dayMaster: baziA.dayMaster.element } : undefined;
  const elementsB = baziB ? { ...baziB.elements, __dayMaster: baziB.dayMaster.element } : undefined;

  const sx = scoreShengxiao(zhiA, zhiB);
  const wx = (elementsA && elementsB)
    ? scoreWuxing(elementsA, elementsB)
    : { score: 64, helper: [], diff: 0, shengBonus: 0 };
  const co = scoreConstellation(cA, cB);

  const score = clamp(sx.score * WEIGHTS.shengxiao + wx.score * WEIGHTS.wuxing + co.score * WEIGHTS.constellation, 0, 100);
  const level = levelOfScore(score);

  const nameA = A.name || 'A方';
  const nameB = B.name || 'B方';
  const pros = [];
  const cons = [];

  // ---- 生肖 ----
  const relType = sx.rel.type;
  if (relType === '六合') pros.push(`${sx.nameA}与${sx.nameB}为「六合」之配，天生气场相合，彼此容易认同，遇事能互相体谅。`);
  else if (relType === '三合') pros.push(`${sx.nameA}与${sx.nameB}为「三合」之配，志趣相投，合作默契，适合共同规划长远。`);
  else if (relType === '同气') pros.push(`两人同属${sx.nameA}，性情相近，沟通成本低，容易一拍即合。`);
  else if (relType === '相冲') cons.push(`${sx.nameA}与${sx.nameB}为「六冲」，易在节奏与立场上正面对撞，遇分歧时宜先冷静再谈。`);
  else if (relType === '相害') cons.push(`${sx.nameA}与${sx.nameB}为「相害」，易生无谓的猜疑与心结，沟通需更坦诚。`);
  else if (relType === '相刑') cons.push(`${sx.nameA}与${sx.nameB}为「相刑」，各有坚持、老毛病易被触动，需守住底线与分寸。`);
  else pros.push(`${sx.nameA}与${sx.nameB}无冲无克，属平稳配对，日常相处不易起大波澜。`);

  if (sx.sxA && sx.sxB) pros.push(`性格上是「${sx.sxA}」遇上「${sx.sxB}」，一柔一刚、一动一静，若彼此欣赏，恰好互补。`);

  // ---- 五行 ----
  if (wx.helper && wx.helper.length) {
    pros.push(`五行互补明显：${wx.helper.slice(0, 2).join('；')}，一方之所短恰为另一方之所长。`);
  } else if (baziA && baziB) {
    if (wx.diff <= 30) pros.push(`双方八字五行分布相近（差异 ${wx.diff} 分），生活节奏与喜好容易同频。`);
    else cons.push(`双方五行结构差异较大（差异 ${wx.diff} 分），看待事物的方式不同，需要多解释、多换位。`);
  }
  if (wx.shengBonus > 0) pros.push(`双方日主五行相生，气机顺畅，长期相处能互相滋养、共同成长。`);
  if (wx.shengBonus < 0) cons.push(`双方日主五行相克，遇事易有强弱之争，宜约定沟通规则、避免情绪对撞。`);

  // ---- 星座 ----
  if (co.score >= 88) pros.push(`${co.note} 是公认的高默契组合，价值观与节奏都很合拍。`);
  else if (co.score >= 75) pros.push(`${co.note} 相处舒适，彼此欣赏对方的长处。`);
  else if (co.score < 60) cons.push(`${co.note} 性格差异较大，需要更多包容：一方重感受，一方重事实。`);

  // ---- 结构兜底：保证 pros / cons 至少各 2 条 ----
  const fillerPros = [
    '命理上看，二人并非相互消耗之配，只要愿意沟通，日子会越过越顺。',
    '再相合的两个人也需要经营：定期留出不被打扰的个人时间，关系更耐久。',
    '相处之道在于「求同存异」，把共同的事做扎实，缘分自会加深。',
  ];
  const fillerCons = [
    '再相合的两个人也需要边界感：定期留出不被打扰的个人时间，关系更耐久。',
    '情绪上来时先停三秒再开口，很多冲突其实都源于表达方式而非本意。',
    '金钱与家庭的分工宜提早说清，避免日后在大事上各执一词。',
  ];
  fillerPros.forEach((t) => { if (pros.length < 2) pros.push(t); });
  fillerCons.forEach((t) => { if (cons.length < 2) cons.push(t); });

  // ---- 确定性「相处建议」（同两人同日恒定） ----
  const seedKey = `${A.name || ''}|${A.year ?? ''}|${A.gender || ''}|${B.name || ''}|${B.year ?? ''}|${B.gender || ''}`;
  const tipsPool = [
    '每月安排一次「不带手机」的深聊，比礼物更能稳固感情。',
    '分歧出现时，先复述对方观点再表达自己的看法，能减少大半争执。',
    '共同的长期目标（旅行 / 存钱 / 健身）是最好的黏合剂。',
    '在金钱观上尽早达成共识，可以省掉往后八成的冲突。',
    '多在对方面前表达欣赏与感谢，正反馈能让关系持续回暖。',
    '保持各自的朋友圈与爱好，亲密而不黏腻才走得远。',
  ];
  const tip1 = seededPick(`${seedKey}|t1`, tipsPool);
  const tip2 = seededPick(`${seedKey}|t2`, tipsPool.filter((t) => t !== tip1));
  const harmonyIndex = seededInt(`${seedKey}|hi`, 60, 99);

  const detail = [
    `【合婚总评】${nameA}（${sx.nameA}·${cA || '未知星座'}）与${nameB}（${sx.nameB}·${cB || '未知星座'}）综合缘分 ${score} 分，属「${level}」。`,
    `【三要素】生肖配对 ${sx.score} 分（${sx.rel.label}）、五行互补 ${wx.score} 分、星座配对 ${co.score} 分，权重 4 : 3.5 : 2.5。`,
    `【感情基调】${level === '天作之合' || level === '上等婚配'
      ? '两人相处易有默契与共振，遇事能相互扶持，是难得的良缘；仍宜以诚相待，避免因熟悉而失了礼数。'
      : level === '良缘可期' || level === '中等婚配'
        ? '基础不错，但需要双方都愿意经营：把话说清楚、把事做实在，缘分自会日渐深厚。'
        : '配对上有明显的冲合之处，并非不合，而是需要更多耐心与方法，先解决沟通，再谈长远。'}`,
    `【相处建议】${tip1}；${tip2}`,
    `【缘分期许】本组配对的和合指数为 ${harmonyIndex}%，心中有数、彼此成全，便是最好的化解之法。`,
  ].join('');

  return {
    score,
    level,
    pros,
    cons,
    detail,
    breakdown: { shengxiao: sx.score, wuxing: wx.score, constellation: co.score },
    relations: { shengxiao: sx.rel.type, constellation: co.note },
    people: {
      a: { name: A.name || '', shengxiao: sx.nameA || '', constellation: cA || '', dayMaster: baziA?.dayMaster?.gan || '' },
      b: { name: B.name || '', shengxiao: sx.nameB || '', constellation: cB || '', dayMaster: baziB?.dayMaster?.gan || '' },
    },
  };
}

function safeBazi(p) {
  try {
    return getBazi(p);
  } catch {
    return null;
  }
}

export default { matchMarriage };
