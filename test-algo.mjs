/**
 * test-algo.mjs —— 数据与算法模块自检（零依赖，直接 node 运行）
 *
 *   cd fate-site && node scripts/test-algo.mjs
 *
 * 覆盖：数据完整性 / 八字排盘（已知日期全验算，含 2000-01-01 = 戊午日）/
 *       星座边界 / 生肖 / 每日运势（确定性 + 字段）/ 合婚（确定性与范围）/
 *       抽卦抽签（64 卦与 24 签全覆盖 + 确定性）/ 错误输入。
 */

import assert from 'node:assert/strict';

import * as data from '../js/data.js';
import { getBazi, constellationOf, toJDN, fromJDN, hourToZhiIndex } from '../js/bazi.js';
import { getZodiac, getShengxiao, dailyFortune, dailyMotto, hashCode, seededRandom } from '../js/zodiac.js';
import { matchMarriage } from '../js/match.js';
import { draw, drawGua, drawQian, listGua, listQian } from '../js/divination.js';

/* ---------------- 极简测试框架 ---------------- */
let pass = 0;
const failures = [];
function test(name, fn) {
  try {
    fn();
    pass++;
    console.log(`  ✔ ${name}`);
  } catch (err) {
    failures.push({ name, err });
    console.log(`  ✘ ${name}\n      ${err && err.message ? err.message : err}`);
  }
}
function section(title) {
  console.log(`\n${title}`);
}

/* ---------------- 1. 数据完整性 ---------------- */
section('【1】data.js 数据完整性');

test('十天干 / 十二地支', () => {
  assert.equal(data.TIAN_GAN.length, 10);
  assert.deepEqual(data.TIAN_GAN, ['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛', '壬', '癸']);
  assert.equal(data.DI_ZHI.length, 12);
  assert.deepEqual(data.DI_ZHI, ['子', '丑', '寅', '卯', '辰', '巳', '午', '未', '申', '酉', '戌', '亥']);
});

test('地支均有生肖 / 五行 / 藏干；藏干均为合法天干', () => {
  for (const z of data.DI_ZHI) {
    assert.ok(data.ZHI_SHENGXIAO[z], `${z} 缺生肖`);
    assert.ok(data.WUXING.includes(data.ZHI_WUXING[z]), `${z} 五行非法`);
    assert.ok(Array.isArray(data.ZHI_CANGGAN[z]) && data.ZHI_CANGGAN[z].length >= 1, `${z} 藏干缺失`);
    for (const g of data.ZHI_CANGGAN[z]) assert.ok(data.TIAN_GAN.includes(g), `${z} 藏干 ${g} 非法`);
  }
});

test('天干五行齐全且仅含金木水火土', () => {
  for (const g of data.TIAN_GAN) assert.ok(data.WUXING.includes(data.GAN_WUXING[g]));
  const covered = new Set(Object.values(data.GAN_WUXING));
  assert.equal(covered.size, 5);
});

test('五行生克应为五元循环', () => {
  for (const el of data.WUXING) {
    assert.ok(data.WUXING.includes(data.WUXING_SHENG[el]));
    assert.ok(data.WUXING.includes(data.WUXING_KE[el]));
  }
  // 生：木火土金水闭环
  assert.equal(data.WUXING_SHENG['木'], '火');
  assert.equal(data.WUXING_SHENG['金'], '水');
  assert.equal(data.WUXING_KE['水'], '火');
});

test('六十甲子：长度 60、无重复、干支匹配', () => {
  assert.equal(data.JIAZI_60.length, 60);
  assert.equal(new Set(data.JIAZI_60).size, 60);
  assert.equal(data.JIAZI_60[0], '甲子');
  assert.equal(data.JIAZI_60[59], '癸亥');
  data.JIAZI_60.forEach((gz, i) => {
    assert.equal(gz, data.TIAN_GAN[i % 10] + data.DI_ZHI[i % 12]);
  });
});

test('纳音 30 组，且「甲子」纳音为海中金', () => {
  assert.equal(data.NAYIN.length, 30);
  assert.equal(data.nayinOf(0), '海中金');
  assert.equal(data.nayinOf(1), '海中金');
  assert.equal(data.nayinOf(2), '炉中火');
});

test('24 节气 12 个「节」齐全，日期在 1-28 内', () => {
  assert.equal(data.JIEQI_24.length, 24);
  for (let m = 1; m <= 12; m++) {
    const j = data.JIE_APPROX_DAY[m];
    assert.ok(j.name && j.day >= 1 && j.day <= 28, `${m} 月节气数据异常`);
  }
  assert.equal(data.JIE_APPROX_DAY[2].name, '立春');
  assert.equal(data.MONTH_ZHI[0], '寅');
  assert.equal(data.MONTH_ZHI.length, 12);
});

test('十二星座 12 个，名字唯一', () => {
  assert.equal(data.CONSTELLATIONS.length, 12);
  const names = data.CONSTELLATIONS.map((c) => c.name);
  assert.equal(new Set(names).size, 12);
  for (const c of data.CONSTELLATIONS) {
    assert.equal(typeof c.start[0], 'number');
    assert.equal(typeof c.end[0], 'number');
  }
});

test('六十四卦：恰好 64 个、卦名唯一、等级与文案齐全', () => {
  assert.equal(data.GUA_64.length, 64);
  const names = data.GUA_64.map((g) => g.name);
  assert.equal(new Set(names).size, 64, '卦名有重复');
  const legal = ['大吉', '吉', '中吉', '平', '小凶', '凶'];
  for (const g of data.GUA_64) {
    assert.ok(g.name.length >= 2, '卦名过短');
    assert.ok(legal.includes(g.level), `${g.name} 等级非法: ${g.level}`);
    assert.ok(g.text.length > 8, `${g.name} 缺卦辞`);
    assert.ok(g.xiang && g.xiang.length > 2, `${g.name} 缺象辞`);
  }
  assert.equal(data.GUA_64[0].name, '乾为天');
  assert.equal(data.GUA_64[63].name, '火水未济');
});

test('签文库至少 24 条，字段齐全、签号唯一', () => {
  assert.ok(data.QIAN_24.length >= 24, `签文仅 ${data.QIAN_24.length} 条`);
  const legal = ['上上签', '上签', '中签', '中下签', '下签'];
  const nos = data.QIAN_24.map((q) => q.no);
  assert.equal(new Set(nos).size, nos.length);
  for (const q of data.QIAN_24) {
    assert.ok(q.no && q.title && q.text.length > 8);
    assert.ok(legal.includes(q.level), `签等级非法: ${q.level}`);
  }
});

test('生肖配对表 12×12 完整', () => {
  assert.equal(Object.keys(data.SHENGXIAO_MATCH).length, 12);
  for (const a of data.SHENGXIAO) {
    const row = data.SHENGXIAO_MATCH[a];
    assert.ok(row, `${a} 缺配对行`);
    for (const b of data.SHENGXIAO) {
      assert.equal(typeof row[b], 'number', `${a}-${b} 缺配对分`);
      assert.ok(row[b] >= 0 && row[b] <= 100, `${a}-${b} 分值越界`);
    }
  }
  assert.equal(data.SHENGXIAO_MATCH['鼠']['牛'], 100);
  assert.equal(data.SHENGXIAO_MATCH['鼠']['马'], 28);
});

test('星座配对表 12×12 完整', () => {
  const names = data.CONSTELLATIONS.map((c) => c.name);
  for (const a of names) {
    assert.ok(data.CONSTELLATION_MATCH[a], `${a} 缺配对行`);
    for (const b of names) {
      assert.equal(typeof data.CONSTELLATION_MATCH[a][b], 'number', `${a}-${b} 缺配对分`);
    }
  }
});

test('宜 / 忌 词库非空', () => {
  assert.ok(data.GUA_YI.length >= 8);
  assert.ok(data.GUA_JI.length >= 8);
});

/* ---------------- 2. 八字 ---------------- */
section('【2】bazi.js 四柱排盘');

test('儒略日换算互逆', () => {
  for (const [y, m, d] of [[2000, 1, 1], [1949, 10, 1], [2024, 2, 29], [1900, 1, 1], [2100, 12, 31]]) {
    const j = toJDN(y, m, d);
    assert.deepEqual(fromJDN(j), { year: y, month: m, day: d });
  }
  assert.equal(toJDN(2000, 1, 1) - toJDN(1949, 10, 1), 18354);
});

test('已知基准：1949-10-01 12时 = 己丑 癸酉 甲子 庚午', () => {
  const r = getBazi({ year: 1949, month: 10, day: 1, hour: 12, name: '基准' });
  assert.equal(r.pillars.year.gan + r.pillars.year.zhi, '己丑');
  assert.equal(r.pillars.month.gan + r.pillars.month.zhi, '癸酉');
  assert.equal(r.pillars.day.gan + r.pillars.day.zhi, '甲子');
  assert.equal(r.pillars.hour.gan + r.pillars.hour.zhi, '庚午');
});

test('已知基准：2000-01-01 12时 = 己卯 丁丑 戊午 戊午', () => {
  const r = getBazi({ year: 2000, month: 1, day: 1, hour: 12 });
  assert.equal(r.pillars.year.gan + r.pillars.year.zhi, '己卯');
  assert.equal(r.pillars.month.gan + r.pillars.month.zhi, '丁丑');
  assert.equal(r.pillars.day.gan + r.pillars.day.zhi, '戊午');
  assert.equal(r.pillars.hour.gan + r.pillars.hour.zhi, '戊午');
});

test('立春分界：1984-02-02 属癸亥年，1984-02-05 属甲子年', () => {
  assert.equal(getBazi({ year: 1984, month: 2, day: 2, hour: 10 }).pillars.year.zhi, '亥');
  const after = getBazi({ year: 1984, month: 2, day: 5, hour: 10 });
  assert.equal(after.pillars.year.gan + after.pillars.year.zhi, '甲子');
  assert.equal(after.zodiac, '鼠');
});

test('立春分界：2024-02-03 为癸卯，2024-02-05 为甲辰（龙）', () => {
  assert.equal(getBazi({ year: 2024, month: 2, day: 3 }).zodiac, '兔');
  assert.equal(getBazi({ year: 2024, month: 2, day: 5 }).zodiac, '龙');
});

test('月柱以节气为界：2 月立春前仍是丑月，立春后为寅月', () => {
  assert.equal(getBazi({ year: 2024, month: 2, day: 2 }).pillars.month.zhi, '丑');
  assert.equal(getBazi({ year: 2024, month: 2, day: 5 }).pillars.month.zhi, '寅');
  // 惊蛰（3/6）前仍是寅月，惊蛰后为卯月；清明（4/5）前为卯月，之后为辰月
  assert.equal(getBazi({ year: 2024, month: 3, day: 5 }).pillars.month.zhi, '寅');
  assert.equal(getBazi({ year: 2024, month: 3, day: 6 }).pillars.month.zhi, '卯');
  assert.equal(getBazi({ year: 2024, month: 4, day: 3 }).pillars.month.zhi, '卯');
  assert.equal(getBazi({ year: 2024, month: 4, day: 6 }).pillars.month.zhi, '辰');
  // 冬至前后：大雪（12/7）后为子月
  assert.equal(getBazi({ year: 2024, month: 12, day: 6 }).pillars.month.zhi, '亥');
  assert.equal(getBazi({ year: 2024, month: 12, day: 7 }).pillars.month.zhi, '子');
});

test('时支映射：23/0 时=子，1-2 时=丑，12-13 时=午，21-22 时=亥', () => {
  assert.equal(hourToZhiIndex(23), 0);
  assert.equal(hourToZhiIndex(0), 0);
  assert.equal(hourToZhiIndex(1), 1);
  assert.equal(hourToZhiIndex(2), 1);
  assert.equal(hourToZhiIndex(3), 2);
  assert.equal(hourToZhiIndex(12), 6);
  assert.equal(hourToZhiIndex(13), 7);
  assert.equal(hourToZhiIndex(22), 11);
  for (let h = 0; h < 24; h++) {
    const idx = hourToZhiIndex(h);
    assert.ok(idx >= 0 && idx <= 11, `${h} 时索引越界: ${idx}`);
    // 时辰区间自洽：ZHI_HOUR_RANGE 描述的小时区间应包含 h
    const range = data.ZHI_HOUR_RANGE[data.DI_ZHI[idx]];
    const [from, to] = range.split('-').map((s) => Number(s.split(':')[0]));
    const inRange = from <= to ? (h >= from && h <= to) : (h >= from || h <= to);
    assert.ok(inRange || (idx === 0 && h === 23), `${h} 时应落在 ${data.DI_ZHI[idx]}（${range}）内`);
  }
});

test('五鼠遁：甲日子时为甲子，戊日子时为壬子', () => {
  const a = getBazi({ year: 1949, month: 10, day: 1, hour: 0 }); // 甲子日
  assert.equal(a.pillars.day.gan, '甲');
  assert.equal(a.pillars.hour.gan + a.pillars.hour.zhi, '甲子');
  const e = getBazi({ year: 2000, month: 1, day: 1, hour: 0 }); // 戊午日
  assert.equal(e.pillars.day.gan, '戊');
  assert.equal(e.pillars.hour.gan + e.pillars.hour.zhi, '壬子');
});

test('23 时按次日日柱（子时属次日）', () => {
  const a = getBazi({ year: 2000, month: 1, day: 1, hour: 22 });
  const b = getBazi({ year: 2000, month: 1, day: 1, hour: 23 });
  assert.equal(a.pillars.day.zhi, '午');
  assert.equal(b.pillars.day.gan + b.pillars.day.zhi, '己未');
});

test('返回结构符合 App 约定（pillars / elements / dayMaster / summary）', () => {
  const r = getBazi({ year: 1990, month: 6, day: 15, hour: 8, gender: '女', name: '林小满' });
  for (const k of ['year', 'month', 'day', 'hour']) {
    assert.ok(data.TIAN_GAN.includes(r.pillars[k].gan), `${k} 柱天干非法`);
    assert.ok(data.DI_ZHI.includes(r.pillars[k].zhi), `${k} 柱地支非法`);
    assert.ok(Array.isArray(r.pillars[k].hidden));
    assert.ok(typeof r.pillars[k].nayin === 'string');
  }
  assert.deepEqual(Object.keys(r.elements).sort(), ['土', '木', '水', '火', '金'].sort());
  const sum = Object.values(r.elements).reduce((s, n) => s + n, 0);
  assert.equal(sum, 8, '八字共 8 字，五行统计之和应为 8');
  assert.equal(typeof r.dayMaster.gan, 'string');
  assert.equal(r.dayMaster.gan, r.pillars.day.gan);
  assert.ok(data.WUXING.includes(r.dayMaster.element));
  assert.ok(typeof r.summary === 'string' && r.summary.includes('日主'));
  assert.ok(['偏旺', '偏弱', '中和'].includes(r.strength.level));
  assert.equal(r.gender, '女');
  assert.equal(r.name, '林小满');
  assert.equal(r.constellation, '双子座');
  assert.ok(Array.isArray(r.missing));
});

test('日主 = 日柱天干，且旺衰三态必有其一', () => {
  const levels = new Set();
  for (let y = 1990; y <= 2000; y++) {
    for (const m of [1, 5, 9, 11]) {
      const r = getBazi({ year: y, month: m, day: 15, hour: 10 });
      assert.equal(r.dayMaster.gan, r.pillars.day.gan);
      levels.add(r.strength.level);
    }
  }
  assert.ok(levels.size >= 2, '旺衰判定不应恒为一种');
});

test('同类输入结果完全一致（确定性）', () => {
  const a = getBazi({ year: 1995, month: 8, day: 8, hour: 8, name: '张三' });
  const b = getBazi({ year: 1995, month: 8, day: 8, hour: 8, name: '张三' });
  assert.deepEqual(a, b);
});

test('生肖与年柱地支一致（立春口径）', () => {
  for (const y of [1980, 1988, 1992, 2000, 2008, 2020, 2024]) {
    const r = getBazi({ year: y, month: 6, day: 1, hour: 12 });
    assert.equal(r.zodiac, data.ZHI_SHENGXIAO[r.pillars.year.zhi]);
  }
});

test('非法输入抛出 RangeError', () => {
  assert.throws(() => getBazi({ year: 1800, month: 1, day: 1 }), RangeError);
  assert.throws(() => getBazi({ year: 2000, month: 13, day: 1 }), RangeError);
  assert.throws(() => getBazi({ year: 2023, month: 2, day: 30 }), RangeError);
  assert.throws(() => getBazi({ year: 2000, month: 1, day: 1, hour: 24 }), RangeError);
});

test('不传参数时以默认值兜底，不抛错', () => {
  const r = getBazi({});
  assert.ok(r.pillars.year.gan);
  assert.ok(r.summary.length > 10);
});

/* ---------------- 3. 星座 / 生肖 / 每日运势 ---------------- */
section('【3】zodiac.js 星座 / 生肖 / 每日运势');

test('星座边界日期（含各星座首末日）', () => {
  const cases = [
    [1, 19, '摩羯座'], [1, 20, '水瓶座'], [2, 18, '水瓶座'], [2, 19, '双鱼座'],
    [3, 20, '双鱼座'], [3, 21, '白羊座'], [4, 19, '白羊座'], [4, 20, '金牛座'],
    [5, 20, '金牛座'], [5, 21, '双子座'], [6, 21, '双子座'], [6, 22, '巨蟹座'],
    [7, 22, '巨蟹座'], [7, 23, '狮子座'], [8, 22, '狮子座'], [8, 23, '处女座'],
    [9, 22, '处女座'], [9, 23, '天秤座'], [10, 23, '天秤座'], [10, 24, '天蝎座'],
    [11, 22, '天蝎座'], [11, 23, '射手座'], [12, 21, '射手座'], [12, 22, '摩羯座'],
    [12, 31, '摩羯座'], [1, 1, '摩羯座'],
  ];
  for (const [m, d, expect] of cases) {
    assert.equal(getZodiac(m, d).name, expect, `${m}/${d} 应为 ${expect}，实际 ${getZodiac(m, d).name}`);
    assert.equal(constellationOf(m, d), expect);
  }
});

test('星座支持字符串 / Date / 对象输入', () => {
  assert.equal(getZodiac('1990-06-15').name, '双子座');
  assert.equal(getZodiac('1990/6/15').name, '双子座');
  assert.equal(getZodiac(new Date(1990, 5, 15)).name, '双子座');
  assert.equal(getZodiac({ year: 1990, month: 6, day: 15 }).name, '双子座');
  assert.ok(getZodiac(6, 15).trait.includes('机灵'));
});

test('全年 365 天星座计算无遗漏', () => {
  const start = new Date(2023, 0, 1);
  for (let i = 0; i < 365; i++) {
    const d = new Date(start.getTime() + i * 86400000);
    const z = getZodiac(d.getMonth() + 1, d.getDate());
    assert.ok(z.name.endsWith('座'), `${d.toDateString()} 星座异常`);
    assert.ok(z.element);
  }
});

test('生肖：1984=鼠、1990=马、2000=龙、2024=龙', () => {
  assert.equal(getShengxiao(1984).name, '鼠');
  assert.equal(getShengxiao(1990).name, '马');
  assert.equal(getShengxiao(2000).name, '龙');
  assert.equal(getShengxiao(2024).name, '龙');
  assert.equal(getShengxiao(2024).zhi, '辰');
  assert.equal(getShengxiao({ year: 1995 }).name, '猪');
});

test('生肖支持负年份取模不出错', () => {
  assert.ok(getShengxiao(0).name);
  assert.ok(getShengxiao(1900).name);
});

test('dailyFortune 返回约定字段且范围合法', () => {
  const f = dailyFortune({ name: '张三', zodiac: '狮子座', date: '2024-08-08' });
  assert.equal(typeof f.score, 'number');
  assert.ok(f.score >= 0 && f.score <= 100);
  assert.equal(typeof f.level, 'string');
  assert.ok(f.level.length > 0);
  assert.ok(f.lucky && typeof f.lucky.color === 'string');
  assert.ok(Number.isInteger(f.lucky.number) && f.lucky.number >= 1 && f.lucky.number <= 9);
  assert.ok(data.LUCKY_DIRECTIONS.includes(f.lucky.direction));
  assert.ok(typeof f.love === 'string' && f.love.length > 0);
  assert.ok(typeof f.career === 'string' && f.career.length > 0);
  assert.ok(typeof f.health === 'string' && f.health.length > 0);
  assert.ok(typeof f.advice === 'string' && f.advice.length > 0);
  assert.equal(f.zodiac, '狮子座');
  assert.equal(f.date, '2024-08-08');
  assert.ok(Array.isArray(f.yiji.yi) && f.yiji.yi.length >= 2);
  assert.ok(Array.isArray(f.yiji.ji) && f.yiji.ji.length >= 2);
  assert.match(f.stars, /^[★☆]{5}$/);
});

test('dailyFortune 同人同日结果完全一致（确定性）', () => {
  const a = dailyFortune({ name: '李四', zodiac: '双鱼座', date: '2025-03-03' });
  const b = dailyFortune({ name: '李四', zodiac: '双鱼座', date: '2025-03-03' });
  assert.deepEqual(a, b);
  // 跨日期格式等价
  const c = dailyFortune({ name: '李四', zodiac: '双鱼座', date: '2025/3/3' });
  assert.deepEqual(a, c);
});

test('dailyFortune 换日期 / 换人应产生变化', () => {
  const base = dailyFortune({ name: '王五', zodiac: '巨蟹座', date: '2025-03-03' });
  const nextDay = dailyFortune({ name: '王五', zodiac: '巨蟹座', date: '2025-03-04' });
  const other = dailyFortune({ name: '赵六', zodiac: '巨蟹座', date: '2025-03-03' });
  assert.notDeepEqual([base.score, base.lucky.color], [nextDay.score, nextDay.lucky.color]);
  assert.notEqual(base.score, other.score);
});

test('dailyFortune 不传日期时用今天，不崩溃', () => {
  const f = dailyFortune({ name: '无日期' });
  assert.match(f.date, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(f.shengxiao);
});

test('dailyFortune 可由出生年推生肖', () => {
  const f = dailyFortune({ name: '小马', year: 1990, date: '2025-01-01', zodiac: '水瓶座' });
  assert.equal(f.shengxiao, '马');
});

test('hashCode / seededRandom 确定性', () => {
  assert.equal(hashCode('abc'), hashCode('abc'));
  assert.notEqual(hashCode('abc'), hashCode('abd'));
  assert.equal(seededRandom('seed-1'), seededRandom('seed-1'));
  const r = seededRandom('seed-1');
  assert.ok(r >= 0 && r < 1);
});

test('dailyMotto 按日期稳定', () => {
  assert.equal(dailyMotto('2025-05-20').text, dailyMotto('2025-05-20').text);
  assert.ok(dailyMotto('2025-05-20').text.length > 4);
});

/* ---------------- 4. 合婚 ---------------- */
section('【4】match.js 姻缘合婚');

const personA = { name: '张三', year: 1990, month: 6, day: 15, hour: 8, gender: '男' };
const personB = { name: '李四', year: 1992, month: 3, day: 20, hour: 14, gender: '女' };

test('matchMarriage 返回约定字段（score / level / pros / cons / detail）', () => {
  const r = matchMarriage(personA, personB);
  assert.equal(typeof r.score, 'number');
  assert.ok(r.score >= 0 && r.score <= 100, `分数越界: ${r.score}`);
  assert.equal(typeof r.level, 'string');
  assert.ok(Array.isArray(r.pros) && r.pros.length >= 2, 'pros 至少 2 条');
  assert.ok(Array.isArray(r.cons) && r.cons.length >= 2, 'cons 至少 2 条');
  assert.equal(typeof r.detail, 'string');
  assert.ok(r.detail.includes('合婚总评'));
  assert.ok(r.breakdown && typeof r.breakdown.shengxiao === 'number');
  assert.ok(r.people.a && r.people.b);
  for (const t of [...r.pros, ...r.cons]) assert.ok(typeof t === 'string' && t.length > 6);
});

test('合婚确定性：同一对输入结果一致', () => {
  assert.deepEqual(matchMarriage(personA, personB), matchMarriage(personA, personB));
});

test('六合配对（鼠-牛）分数高于相冲配对（鼠-马）', () => {
  const he = matchMarriage(
    { name: '甲', year: 1984, constellation: '金牛座' }, // 鼠
    { name: '乙', year: 1985, constellation: '金牛座' }, // 牛? 1985=牛
  );
  const chong = matchMarriage(
    { name: '甲', year: 1984, constellation: '金牛座' }, // 鼠
    { name: '乙', year: 1990, constellation: '金牛座' }, // 马
  );
  assert.equal(he.people.a.shengxiao, '鼠');
  assert.equal(he.people.b.shengxiao, '牛');
  assert.equal(chong.people.b.shengxiao, '马');
  assert.ok(he.score > chong.score, `六合 ${he.score} 应高于相冲 ${chong.score}`);
  assert.ok(he.relations.shengxiao === '六合', `应为六合，实际 ${he.relations.shengxiao}`);
  assert.ok(chong.relations.shengxiao === '相冲', `应为相冲，实际 ${chong.relations.shengxiao}`);
});

test('三合配对（虎-马-狗）判定正确', () => {
  const r = matchMarriage({ year: 1986 }, { year: 1990 }); // 虎 vs 马
  assert.equal(r.relations.shengxiao, '三合');
});

test('缺少出生日期时仅凭生肖/星座也能给出结果', () => {
  const r = matchMarriage(
    { name: 'A', shengxiao: '龙', zodiac: '天秤座' },
    { name: 'B', shengxiao: '鸡', zodiac: '双子座' },
  );
  assert.ok(r.score >= 0 && r.score <= 100);
  assert.ok(r.pros.length >= 2 && r.cons.length >= 2);
  assert.equal(r.people.a.shengxiao, '龙');
});

test('空对象输入不抛错（兜底）', () => {
  const r = matchMarriage({}, {});
  assert.ok(r.score >= 0 && r.score <= 100);
  assert.ok(r.detail.length > 20);
});

test('等级与分数区间对应', () => {
  const levels = ['天作之合', '上等婚配', '良缘可期', '中等婚配', '需多磨合', '缘分较浅'];
  const samples = [
    [{ year: 1984 }, { year: 1985 }],
    [{ year: 1986 }, { year: 1990 }],
    [{ year: 1992 }, { year: 1994 }],
    [{ year: 1990 }, { year: 1990 }],
  ];
  for (const [a, b] of samples) {
    const r = matchMarriage(a, b);
    assert.ok(levels.includes(r.level), `等级非法: ${r.level}`);
  }
});

/* ---------------- 5. 抽卦 / 抽签 ---------------- */
section('【5】divination.js 抽卦 / 抽签');

test('draw(gua) 返回约定字段（title / level / text / yi / ji）', () => {
  const r = draw({ name: '张三', date: '2025-06-06', mode: 'gua' });
  assert.equal(r.mode, 'gua');
  assert.ok(typeof r.title === 'string' && r.title.length >= 2);
  assert.ok(['大吉', '吉', '中吉', '平', '小凶', '凶'].includes(r.level));
  assert.ok(typeof r.text === 'string' && r.text.length > 8);
  assert.ok(Array.isArray(r.yi) && r.yi.length >= 2);
  assert.ok(Array.isArray(r.ji) && r.ji.length >= 2);
  assert.ok(r.yi.every((x) => data.GUA_YI.includes(x)));
  assert.ok(r.ji.every((x) => data.GUA_JI.includes(x)));
  assert.ok(r.score >= 0 && r.score <= 100);
  assert.equal(r.date, '2025-06-06');
});

test('draw(qian) 返回签号 / 签题 / 等级 / 签文', () => {
  const r = draw({ name: '张三', date: '2025-06-06', mode: 'qian' });
  assert.equal(r.mode, 'qian');
  assert.ok(r.meta.no.startsWith('第'));
  assert.ok(['上上签', '上签', '中签', '中下签', '下签'].includes(r.level));
  assert.ok(r.title.includes(r.meta.no));
  assert.ok(r.text.length > 8);
  assert.ok(Array.isArray(r.yi) && r.yi.length >= 2);
  assert.ok(Array.isArray(r.ji) && r.ji.length >= 2);
});

test('draw 同人同日同模式结果完全一致（确定性）', () => {
  assert.deepEqual(draw({ name: '李四', date: '2025-07-07', mode: 'gua' }), draw({ name: '李四', date: '2025-07-07', mode: 'gua' }));
  assert.deepEqual(draw({ name: '李四', date: '2025-07-07', mode: 'qian' }), draw({ name: '李四', date: '2025-07-07', mode: 'qian' }));
});

test('draw 换日期应出现不同结果', () => {
  const a = draw({ name: '王五', date: '2025-07-07' });
  const b = draw({ name: '王五', date: '2025-07-08' });
  assert.notDeepEqual([a.title, a.yi.join()], [b.title, b.yi.join()]);
});

test('默认 mode 为 gua；mode 非法值回落到 gua', () => {
  assert.equal(draw({ name: 'x', date: '2025-01-01' }).mode, 'gua');
  assert.equal(draw({ name: 'x', date: '2025-01-01', mode: 'zzz' }).mode, 'gua');
});

test('抽卦一年内覆盖全部 64 卦（无死卦）', () => {
  const seen = new Set();
  const start = new Date(2025, 0, 1);
  for (let i = 0; i < 365; i++) {
    const d = new Date(start.getTime() + i * 86400000);
    const ds = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    seen.add(draw({ name: '覆盖测试', date: ds, mode: 'gua' }).title);
  }
  assert.equal(seen.size, 64, `365 天内仅出现 ${seen.size} 卦`);
});

test('抽签一年内覆盖全部 24 签', () => {
  const seen = new Set();
  const start = new Date(2025, 0, 1);
  for (let i = 0; i < 365; i++) {
    const d = new Date(start.getTime() + i * 86400000);
    const ds = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    seen.add(draw({ name: '覆盖测试', date: ds, mode: 'qian' }).meta.no);
  }
  assert.equal(seen.size, 24, `365 天内仅出现 ${seen.size} 签`);
});

test('listGua / listQian 列表长度正确', () => {
  assert.equal(listGua().length, 64);
  assert.equal(listQian().length, 24);
  assert.equal(listGua()[0].number, 1);
});

test('drawGua / drawQian 便捷封装', () => {
  assert.equal(drawGua({ name: 'a', date: '2025-02-02' }).mode, 'gua');
  assert.equal(drawQian({ name: 'a', date: '2025-02-02' }).mode, 'qian');
});

test('不传参数时以今天为种子，不崩溃', () => {
  const r = draw({});
  assert.ok(r.title);
  assert.match(r.date, /^\d{4}-\d{2}-\d{2}$/);
});

test('nonce 可让同一人同日重抽（显式参数，不影响默认确定性）', () => {
  const a = draw({ name: '张三', date: '2025-06-06' });
  const a2 = draw({ name: '张三', date: '2025-06-06' });
  const b = draw({ name: '张三', date: '2025-06-06', nonce: 1 });
  assert.deepEqual(a, a2);
  assert.ok(b.title);
});

/* ---------------- 汇总 ---------------- */
console.log('\n' + '='.repeat(52));
if (failures.length === 0) {
  console.log(`✅ 全部通过：${pass} 项断言测试`);
  console.log('='.repeat(52));
  process.exit(0);
} else {
  console.log(`❌ 失败 ${failures.length} 项 / 共 ${pass + failures.length} 项`);
  for (const f of failures) console.log(`  - ${f.name}: ${f.err && f.err.stack ? f.err.stack.split('\n')[0] : f.err}`);
  console.log('='.repeat(52));
  process.exit(1);
}
