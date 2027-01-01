/**
 * bazi.js —— 八字四柱排盘（纯函数，无 DOM / 无网络 / 无第三方依赖）
 *
 * 算法说明（民俗近似法，仅供娱乐展示）：
 *  - 年柱：以「立春」为岁首（近似取 2 月 4 日；由于立春在公历 2/3~2/5 之间浮动，
 *          额外用简化太阳黄经公式校正，见 liChunDay）。
 *  - 月柱：以十二「节」为界（小寒、立春、惊蛰……近似日期表 + 校正），
 *          干支按五虎遁起月，寅月为岁首之月。
 *  - 日柱：儒略日数 (JDN) 求干支，基准 1949-10-01 为「甲子日」。
 *  - 时柱：五鼠遁由日干起时干；23:00 及以后按「子时属次日」处理（俗家通行）。
 */

import {
  TIAN_GAN,
  DI_ZHI,
  GAN_WUXING,
  GAN_YINYANG,
  GAN_IMAGERY,
  ZHI_WUXING,
  ZHI_YINYANG,
  ZHI_SHENGXIAO,
  ZHI_CANGGAN,
  ZHI_HOUR_RANGE,
  WUXING,
  WUXING_SHENG,
  WUXING_KE,
  WUXING_TRAIT,
  JIE_APPROX_DAY,
  MONTH_ZHI,
  WUHU_DUN,
  WUSHU_DUN,
  XIU_28,
  CONSTELLATIONS,
  nayinOf,
} from './data.js';
export const ELEMENTS = WUXING;

/* ------------------------------------------------------------------ *
 * 通用工具
 * ------------------------------------------------------------------ */

/** 取模（保证非负） */
const mod = (n, m) => ((n % m) + m) % m;

/**
 * 公历 -> 儒略日数（整数 JDN，正午制）
 * @param {number} y 年
 * @param {number} m 月 1-12
 * @param {number} d 日 1-31
 */
export function toJDN(y, m, d) {
  const a = Math.floor((14 - m) / 12);
  const yy = y + 4800 - a;
  const mm = m + 12 * a - 3;
  return d + Math.floor((153 * mm + 2) / 5) + 365 * yy
    + Math.floor(yy / 4) - Math.floor(yy / 100) + Math.floor(yy / 400) - 32045;
}

/** 儒略日数 -> 公历 {year, month, day} */
export function fromJDN(jdn) {
  const a = jdn + 32044;
  const b = Math.floor((4 * a + 3) / 146097);
  const c = a - Math.floor(146097 * b / 4);
  const dd = Math.floor((4 * c + 3) / 1461);
  const e = c - Math.floor(1461 * dd / 4);
  const m = Math.floor((5 * e + 2) / 153);
  const day = e - Math.floor((153 * m + 2) / 5) + 1;
  const month = m + 3 - 12 * Math.floor(m / 10);
  const year = 100 * b + dd - 4800 + Math.floor(m / 10);
  return { year, month, day };
}

/** 某年某月「节」的近似日期（简化太阳黄经校正，误差约 ±1 天） */
export function jieDay(year, month) {
  const m = Math.min(12, Math.max(1, Math.trunc(+month || 1)));
  return JIE_APPROX_DAY[m].day;
}

/** 取某年某月的节气信息 {name, day, zhi} */
export function jieInfo(year, month) {
  const m = Math.min(12, Math.max(1, Math.trunc(+month || 1)));
  const j = JIE_APPROX_DAY[m];
  return { name: j.name, day: jieDay(year, m), zhi: j.zhi };
}

/** 立春近似日（返回 1-28 之间的日号） */
export function liChunDay(year) {
  const table = { 2020: 4, 2021: 3, 2022: 4, 2023: 4, 2024: 4, 2025: 3, 2026: 4, 2027: 4, 2028: 4, 2029: 3, 2030: 4 };
  if (table[year]) return table[year];
  // 简化回归：立春在 2 月 3-5 日之间随 4 年闰周小幅摆动
  const day = 4 + Math.round(0.2422 * ((year % 4) - 0.5));
  return Math.min(5, Math.max(3, day));
}

/** 是否已过立春（用于判定八字年柱所属年份） */
function pastLiChun(year, month, day) {
  if (month > 2) return true;
  if (month < 2) return false;
  // 年柱与月柱共用同一「节」数据，保证 2 月边界只有一处真源
  return day >= jieInfo(year, 2).day;
}

/** 输入校验与归一化 */
function normalizeInput(input = {}) {
  const now = new Date();
  const year = Number.isFinite(+input.year) ? Math.trunc(+input.year) : now.getFullYear();
  const month = Number.isFinite(+input.month) ? Math.trunc(+input.month) : now.getMonth() + 1;
  const day = Number.isFinite(+input.day) ? Math.trunc(+input.day) : now.getDate();
  let hour = input.hour;
  if (hour === null || hour === undefined || hour === '' || Number.isNaN(+hour)) hour = 12;
  hour = Math.trunc(+hour);
  if (year < 1900 || year > 2100) throw new RangeError('年份需在 1900-2100 之间');
  if (month < 1 || month > 12) throw new RangeError('月份需在 1-12 之间');
  const dim = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day < 1 || day > dim) throw new RangeError(`日期需在 1-${dim} 之间`);
  if (hour < 0 || hour > 23) throw new RangeError('小时需在 0-23 之间');
  return {
    year, month, day, hour: mod(hour, 24),
    gender: normalizeGender(input.gender),
    name: typeof input.name === 'string' ? input.name.trim() : '',
  };
}

/** 性别归一：兼容 男/女、male/female、m/f 等写法 */
export function normalizeGender(gender) {
  const g = String(gender ?? '').trim().toLowerCase();
  if (['女', 'female', 'f', 'woman', 'girl', '2'].includes(g)) return '女';
  return '男';
}

/** 由小时得时支索引（子=0 … 亥=11）
 *  子时 23:00-00:59（h=23、h=0），丑时 01:00-02:59（h=1、h=2），
 *  寅时 03:00-04:59（h=3、h=4）…… 亥时 21:00-22:59（h=21、h=22）
 */
export function hourToZhiIndex(hour) {
  const h = mod(Math.trunc(+hour), 24);
  if (h === 23 || h === 0) return 0;          // 子时
  return Math.floor((h + 1) / 2) % 12;        // 丑时起每两小时一支
}

/** 日主（日干）旺衰：基于月令得令 + 同党比助 */
function judgeDayXuShuai(dayGan, monthZhi, ganList, zhiList) {
  const me = GAN_WUXING[dayGan];
  const monthEl = ZHI_WUXING[monthZhi];
  let support = 0;
  let total = 0;
  // 月令权重最高
  const monthSupport = monthEl === me ? 3 : (WUXING_SHENG[monthEl] === me ? 1.5 : -1.5);
  support += monthSupport; total += 3;
  // 天干（不含日干）
  for (const g of ganList) {
    if (g === dayGan) continue;
    const el = GAN_WUXING[g];
    const s = el === me ? 1 : (WUXING_SHENG[el] === me ? 0.6 : -0.6);
    support += s; total += 1;
  }
  // 地支（藏干本气加权 1.5）
  for (const z of zhiList) {
    const el = ZHI_WUXING[z];
    const s = el === me ? 1.5 : (WUXING_SHENG[el] === me ? 0.9 : -0.9);
    support += s; total += 1.5;
  }
  const ratio = support / total;
  if (ratio > 0.35) return { level: '偏旺', ratio: Number(ratio.toFixed(2)), hint: '日主气力充沛，宜用克泄耗以取平衡。' };
  if (ratio < -0.35) return { level: '偏弱', ratio: Number(ratio.toFixed(2)), hint: '日主气力不足，宜用生扶比助以增强。' };
  return { level: '中和', ratio: Number(ratio.toFixed(2)), hint: '日主厚薄适中，五行流通，属于平稳格局。' };
}

/* ------------------------------------------------------------------ *
 * 主函数：getBazi
 * ------------------------------------------------------------------ */

/**
 * 公历转八字四柱
 * @param {{year:number,month:number,day:number,hour?:number,gender?:'男'|'女',name?:string}} input
 * @returns {{
 *   name:string, gender:string,
 *   solar:{year:number,month:number,day:number,hour:number},
 *   lunarHint:{jieqi:string,chineseMonth:string},
 *   zodiac:string, constellation:string, xiuyou:string,
 *   pillars:{year:{gan,zhi,ganElement,zhiElement,zhiShengxiao,hidden:string[],nayin},
 *            month:any, day:any, hour:any},
 *   elements:{金:number,木:number,水:number,火:number,土:number},
 *   elementsDetail:{金:number,木:number,水:number,火:number,土:number},
 *   elementsPct:Record<string,number>,
 *   dayMaster:{gan:string,element:string,yinyang:string,imagery:string},
 *   strength:{level:string,ratio:number,hint:string},
 *   strongest:string, weakest:string, missing:string[],
 *   summary:string
 * }}
 */
export function getBazi(input = {}) {
  const p = normalizeInput(input);

  // ---------- 年柱 ----------
  const baziYear = pastLiChun(p.year, p.month, p.day) ? p.year : p.year - 1;
  const yearGanIdx = mod(baziYear - 4, 10);
  const yearZhiIdx = mod(baziYear - 4, 12);

  // ---------- 月柱（以「节」为界） ----------
  // 节气月序号：寅=0 卯=1 … 丑=11；
  // 2 月立春后即寅月(0)，此后每月一换；1 月小寒后为子月(10)，小寒前仍是亥月(11)。
  const jie = jieInfo(p.year, p.month);
  let monthSerial;
  if (p.month === 1) {
    monthSerial = p.day >= jie.day ? 10 : 11;
  } else {
    monthSerial = p.day >= jie.day ? p.month - 2 : mod(p.month - 3, 12);
  }

  const monthZhi = MONTH_ZHI[monthSerial];
  const wuhuBase = WUHU_DUN[TIAN_GAN[yearGanIdx]];
  const monthGanIdx = mod(wuhuBase + monthSerial, 10);

  // ---------- 日柱（儒略日） ----------
  let jdn = toJDN(p.year, p.month, p.day);
  // 23 点后按次日日柱（子时属次日）
  if (p.hour >= 23) jdn += 1;
  const dayOffset = mod(jdn - toJDN(1949, 10, 1), 60);
  const dayGanIdx = mod(dayOffset, 10);
  const dayZhiIdx = mod(dayOffset, 12);

  // ---------- 时柱（五鼠遁） ----------
  const hourZhiIdx = hourToZhiIndex(p.hour);
  const wushuBase = WUSHU_DUN[TIAN_GAN[dayGanIdx]];
  const hourGanIdx = mod(wushuBase + hourZhiIdx, 10);

  const mkPillar = (gi, zi) => {
    const gan = TIAN_GAN[gi];
    const zhi = DI_ZHI[zi];
    return {
      gan,
      zhi,
      ganElement: GAN_WUXING[gan],
      zhiElement: ZHI_WUXING[zhi],
      zhiYinyang: ZHI_YINYANG[zhi],
      zhiShengxiao: ZHI_SHENGXIAO[zhi],
      hidden: [...ZHI_CANGGAN[zhi]],
      nayin: nayinOf(findJiaziIndex(gan, zhi)),
      hourRange: ZHI_HOUR_RANGE[zhi],
    };
  };

  const pillars = {
    year: mkPillar(yearGanIdx, yearZhiIdx),
    month: mkPillar(monthGanIdx, monthSerialToZhiIdx(monthZhi)),
    day: mkPillar(dayGanIdx, dayZhiIdx),
    hour: mkPillar(hourGanIdx, hourZhiIdx),
  };

  // ---------- 五行统计 ----------
  const elements = { 金: 0, 木: 0, 水: 0, 火: 0, 土: 0 };
  const elementScore = { 金: 0, 木: 0, 水: 0, 火: 0, 土: 0 };
  for (const key of ['year', 'month', 'day', 'hour']) {
    const pl = pillars[key];
    elements[pl.ganElement] += 1;
    elements[pl.zhiElement] += 1;
    elementScore[pl.ganElement] += 1;
    elementScore[pl.zhiElement] += 1;
    // 藏干计 0.5 权重（本气 0.6，余气 0.3），只影响强弱判断
    pl.hidden.forEach((g, i) => {
      elementScore[GAN_WUXING[g]] += i === 0 ? 0.6 : 0.3;
    });
  }
  const totalPct = WUXING.reduce((s, k) => s + elementScore[k], 0);
  const elementsPct = Object.fromEntries(
    WUXING.map((k) => [k, totalPct === 0 ? 0 : Math.round((elementScore[k] / totalPct) * 100)]),
  );
  const elementsDetail = Object.fromEntries(WUXING.map((k) => [k, Number(elementScore[k].toFixed(1))]));

  const sortedEl = [...WUXING].sort((a, b) => elementScore[b] - elementScore[a] || WUXING.indexOf(a) - WUXING.indexOf(b));
  const strongest = sortedEl[0];
  const weakest = sortedEl[sortedEl.length - 1];
  const missing = WUXING.filter((k) => elements[k] === 0);

  // ---------- 日主与旺衰 ----------
  const dayGan = TIAN_GAN[dayGanIdx];
  const dayMaster = {
    gan: dayGan,
    element: GAN_WUXING[dayGan],
    yinyang: GAN_YINYANG[dayGan],
    imagery: GAN_IMAGERY[dayGan],
  };
  const zhiList = [pillars.year.zhi, pillars.month.zhi, pillars.day.zhi, pillars.hour.zhi];
  const ganList = [pillars.year.gan, pillars.month.gan, pillars.day.gan, pillars.hour.gan];
  const strength = judgeDayXuShuai(dayGan, pillars.month.zhi, ganList, zhiList);

  // ---------- 星座 / 星宿 ----------
  const constellation = constellationOf(p.month, p.day);
  const xiuyou = XIU_28[mod(jdn, 28)];

  // ---------- 结语 ----------
  const mTrait = WUXING_TRAIT[dayMaster.element];
  const sheng = WUXING_SHENG[strongest];
  const ke = WUXING_KE[weakest];
  const parts = [
    `${p.name ? p.name + '，' : ''}您的四柱为「${pillars.year.gan}${pillars.year.zhi}年 ${pillars.month.gan}${pillars.month.zhi}月 ${pillars.day.gan}${pillars.day.zhi}日 ${pillars.hour.gan}${pillars.hour.zhi}时」，生肖${pillars.year.zhiShengxiao}，星座${constellation}。`,
    `日主为${dayGan}${dayMaster.element}（${dayMaster.yinyang}），${dayMaster.imagery}，性近「${mTrait.trait}」，五行对应${mTrait.color}，留意${mTrait.organ}。`,
    `五行分布以${strongest}最盛、${weakest}最弱${missing.length ? `，其中${missing.join('、')}偏缺` : '，五行俱全'}；${strength.level === '偏旺' ? '身强' : strength.level === '偏弱' ? '身弱' : '中和之局'}，${strength.hint}`,
    `取用上可借${sheng}之生扶、以${ke}为调候，日常亲近${WUXING_TRAIT[sheng].color}配色与${WUXING_DIRECTION_CN(sheng)}方位，有助于气机流通。`,
  ];

  return {
    name: p.name,
    gender: p.gender,
    solar: { year: p.year, month: p.month, day: p.day, hour: p.hour },
    lunarHint: {
      jieqi: jie.name,
      jieqiPassed: p.day >= jie.day,
      chineseMonth: chineseMonthName(monthZhi),
      baziYear,
    },
    zodiac: pillars.year.zhiShengxiao,
    constellation,
    xiuyou,
    pillars,
    elements,
    elementsDetail,
    elementsPct,
    dayMaster,
    strength,
    strongest,
    weakest,
    missing,
    summary: parts.join(''),
  };
}

/** 五行 -> 方位中文 */
function WUXING_DIRECTION_CN(el) {
  return { 木: '东方', 火: '南方', 土: '中宫', 金: '西方', 水: '北方' }[el] || '中宫';
}

/** 节气月地支 -> 农历月名 */
function chineseMonthName(zhi) {
  const map = {
    寅: '正月', 卯: '二月', 辰: '三月', 巳: '四月', 午: '五月', 未: '六月',
    申: '七月', 酉: '八月', 戌: '九月', 亥: '十月', 子: '十一月', 丑: '十二月',
  };
  return map[zhi] || '';
}

/** 节气月地支 -> 地支索引 */
function monthSerialToZhiIdx(zhi) {
  return DI_ZHI.indexOf(zhi);
}

/** 由干支反查六十甲子序号（0-59） */
function findJiaziIndex(gan, zhi) {
  const gi = TIAN_GAN.indexOf(gan);
  const zi = DI_ZHI.indexOf(zhi);
  for (let k = 0; k < 60; k++) {
    if (k % 10 === gi && k % 12 === zi) return k;
  }
  return 0;
}

/** 公历日期 -> 星座名（含边界日） */
export function constellationOf(month, day) {
  for (const c of CONSTELLATIONS) {
    const [sm, sd] = c.start;
    const [em, ed] = c.end;
    if (sm <= em) {
      if ((month === sm && day >= sd) || (month === em && day <= ed)) return c.name;
    } else {
      // 跨年星座（摩羯座）
      if ((month === sm && day >= sd) || (month === em && day <= ed)) return c.name;
    }
  }
  return '摩羯座';
}

export default { getBazi, toJDN, fromJDN, constellationOf };
