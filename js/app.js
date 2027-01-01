/**
 * 天机阁 · 前端交互层（ES module）
 * ------------------------------------------------------------------
 * 职责：
 *   1. 视图切换（hash 路由 + 顶部导航 + 键盘左右键）
 *   2. 表单构建与校验（姓名非空、公历日期合法且在合理范围内）
 *   3. 调用算法模块并渲染结果（对返回字段做全面容错 / null 安全）
 *   4. localStorage 记住上次输入
 *   5. 抽签动画
 *
 * 说明：本文件不修改 js/ 下的算法模块，只通过 ESM import 调用；
 *      若算法模块缺失，会退化为友好的错误卡片而不是白屏。
 */

/* ==================================================================
 * 0. 常量
 * ================================================================== */

const MIN_YEAR = 1900;
const MAX_YEAR = 2100;
const MAX_NAME_LEN = 16;
const STORAGE_KEY = 'fate-site:inputs:v1';
const CALL_TIMEOUT_MS = 4000;

/** 十二时辰（值取起始小时，交给算法模块自行判断） */
const HOUR_OPTIONS = [
  { value: '0', label: '子时　23:00–00:59' },
  { value: '1', label: '丑时　01:00–02:59' },
  { value: '3', label: '寅时　03:00–04:59' },
  { value: '5', label: '卯时　05:00–06:59' },
  { value: '7', label: '辰时　07:00–08:59' },
  { value: '9', label: '巳时　09:00–10:59' },
  { value: '11', label: '午时　11:00–12:59' },
  { value: '13', label: '未时　13:00–14:59' },
  { value: '15', label: '申时　15:00–16:59' },
  { value: '17', label: '酉时　17:00–18:59' },
  { value: '19', label: '戌时　19:00–20:59' },
  { value: '21', label: '亥时　21:00–22:59' }
];

const HOUR_ITEMS = [{ value: '', label: '未知 / 不便告知' }, ...HOUR_OPTIONS];

const MONTH_ITEMS = Array.from({ length: 12 }, (_, i) => ({ value: i + 1, label: `${i + 1} 月` }));

const GENDER_LABEL = { male: '男', female: '女', other: '不便透露' };

const ELEMENT_ORDER = ['金', '木', '水', '火', '土'];
const ELEMENT_CLASS = { 金: 'el-jin', 木: 'el-mu', 水: 'el-shui', 火: 'el-huo', 土: 'el-tu' };

const PILLAR_KEYS = [
  ['year', '年柱'],
  ['month', '月柱'],
  ['day', '日柱'],
  ['hour', '时柱']
];

const VIEW_IDS = ['home', 'bazi', 'match', 'fortune', 'divination'];
const VIEW_TITLES = {
  home: '天机阁 · 命理占卜',
  bazi: '八字排盘 · 天机阁',
  match: '姻缘合婚 · 天机阁',
  fortune: '今日运势 · 天机阁',
  divination: '抽签求卦 · 天机阁'
};

/* ==================================================================
 * 1. 算法模块动态加载
 * ================================================================== */

const ALGO_MODULES = [
  { key: 'bazi', file: './bazi.js', fn: 'getBazi' },
  { key: 'match', file: './match.js', fn: 'matchMarriage' },
  { key: 'zodiac', file: './zodiac.js', fn: 'dailyFortune' },
  { key: 'divination', file: './divination.js', fn: 'draw' }
];

/** 已加载成功的模块命名空间：algo.bazi.getBazi 等 */
const algo = Object.create(null);
const algoErrors = [];
let algoLoadPromise = null;

async function loadAlgoModules() {
  const settled = await Promise.all(
    ALGO_MODULES.map(async (mod) => {
      try {
        const namespace = await import(mod.file);
        if (typeof namespace[mod.fn] !== 'function') {
          throw new Error(`${mod.file} 未导出函数 ${mod.fn}()`);
        }
        return { key: mod.key, exports: namespace };
      } catch (error) {
        return { key: mod.key, error: error instanceof Error ? error.message : String(error) };
      }
    })
  );

  for (const item of settled) {
    if (item.error) {
      if (!algoErrors.includes(item.error)) algoErrors.push(item.error);
    } else {
      algo[item.key] = item.exports;
    }
  }
  return algo;
}

function ensureAlgoLoaded() {
  if (!algoLoadPromise) algoLoadPromise = loadAlgoModules();
  return algoLoadPromise;
}

/** 取模块导出函数；不可用时抛出可读错误 */
async function requireFn(key, fnName) {
  await ensureAlgoLoaded();
  const fn = algo[key]?.[fnName];
  if (typeof fn !== 'function') {
    const err = new Error('算法模块暂不可用，请稍后再试。');
    err.code = 'ALGO_UNAVAILABLE';
    throw err;
  }
  return fn;
}

function moduleErrorDetail() {
  return algoErrors.length ? `模块加载失败：${algoErrors.join('；')}` : '';
}

function renderModuleStatus() {
  const el = document.getElementById('module-status');
  if (!el) return;
  const missing = ALGO_MODULES.filter((m) => !algo[m.key]);
  if (missing.length === 0) {
    el.textContent = '算法模块已就绪';
    window.setTimeout(() => {
      el.textContent = '';
      el.hidden = true;
    }, 2600);
    return;
  }
  el.hidden = false;
  el.textContent = '提示：以下算法模块未能加载 → ' + missing.map((m) => m.file).join('、');
}

/* ==================================================================
 * 2. 通用工具：DOM / 格式化 / 容错
 * ================================================================== */

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

/**
 * 创建元素的小工具。
 * attrs 支持：class / text / style(对象) / dataset(对象) / onXxx(函数) / 其它 HTML 属性。
 */
function h(tag, attrs, ...children) {
  const node = document.createElement(tag);
  if (attrs && typeof attrs === 'object') {
    for (const [name, value] of Object.entries(attrs)) {
      if (value === null || value === undefined || value === false) continue;
      if (name === 'class') node.className = value;
      else if (name === 'text') node.textContent = String(value);
      else if (name === 'style' && typeof value === 'object') Object.assign(node.style, value);
      else if (name === 'dataset' && typeof value === 'object') Object.assign(node.dataset, value);
      else if (name.startsWith('on') && typeof value === 'function') {
        node.addEventListener(name.slice(2).toLowerCase(), value);
      } else node.setAttribute(name, String(value));
    }
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** 安全取字符串（对象会尝试读 name，不会出现 "[object Object]"） */
function str(value, fallback = '') {
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'string') {
    const t = value.trim();
    return t.length ? t : fallback;
  }
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : fallback;
  if (typeof value === 'boolean') return value ? '是' : '否';
  if (typeof value === 'object') {
    const inner = value.name ?? value.title ?? value.text ?? value.label ?? value.value;
    if (typeof inner === 'string' || typeof inner === 'number') return str(inner, fallback);
  }
  return fallback;
}

/** 安全取文本列表（兼容裸字符串、分隔符字符串、数组、对象） */
function toTextList(value) {
  if (value === null || value === undefined) return [];
  if (typeof value === 'string') {
    return value
      .split(/[\n\r、,，;；|/]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  if (Array.isArray(value)) {
    return value
      .map((item) => {
        if (item === null || item === undefined) return '';
        if (typeof item === 'string' || typeof item === 'number') return str(item);
        if (isObj(item)) return str(item.text ?? item.name ?? item.title ?? item.desc);
        return '';
      })
      .filter(Boolean);
  }
  if (isObj(value)) return Object.values(value).map((v) => str(v)).filter(Boolean);
  return [];
}

/** 把任意值规整成 0-100 的整数分数；无法解析返回 null */
function toScore(value) {
  let n = value;
  if (isObj(n)) n = n.score ?? n.value ?? n.total;
  if (typeof n === 'string') n = Number.parseFloat(n);
  if (typeof n !== 'number' || !Number.isFinite(n)) return null;
  return Math.max(0, Math.min(100, Math.round(n)));
}

/**
 * 把「爱情 / 事业 / 健康」统一成 { text, score }。
 * 算法层可能返回字符串，也可能返回对象，两种都兼容。
 */
function normalizeAspect(value) {
  if (value === null || value === undefined) return { text: '', score: null };
  if (typeof value === 'string' || typeof value === 'number') return { text: str(value), score: null };
  if (Array.isArray(value)) return { text: toTextList(value).join('；'), score: null };
  if (isObj(value)) {
    const text =
      str(value.text) ||
      str(value.desc) ||
      str(value.description) ||
      str(value.content) ||
      str(value.detail) ||
      str(value.advice) ||
      toTextList(value.list).join('；');
    const score = toScore(value.score ?? value.value ?? value.points);
    return { text, score };
  }
  return { text: '', score: null };
}

/** 吉凶等级 → 颜色类名 */
function levelClass(level, score) {
  const text = str(level);
  // 「小凶」含「小」字，必须排在「吉」之前判断，避免被误判为吉色
  if (/上上|大吉|极佳|特优|上签|excellent|great/i.test(text)) return 'level-great';
  if (/凶|下下|下签|不宜|不顺|poor|bad/i.test(text)) return 'level-low';
  if (/吉|上|良|不错|good/.test(text)) return 'level-good';
  if (/中|平|normal|fair|average/i.test(text)) return 'level-mid';
  if (score !== null) {
    if (score >= 85) return 'level-great';
    if (score >= 70) return 'level-good';
    if (score >= 55) return 'level-mid';
    return 'level-low';
  }
  return 'level-mid';
}

/** 等级文字 → 近似分数（无 score 字段时用于补星级） */
function levelScoreHint(level) {
  const text = str(level);
  if (/上上|大吉|极佳|特优/.test(text)) return 92;
  if (/大凶|极差/.test(text)) return 26;
  if (/凶|波折|不顺|不宜/.test(text)) return 44;
  if (/小吉|上吉|良|不错|可期/.test(text)) return 78;
  if (/吉/.test(text)) return 70;
  if (/中|平/.test(text)) return 62;
  return null;
}

/**
 * 星级展示：
 * - 星数由 score 优先决定；
 * - 星级字符优先取算法层自带（已按四舍五入给出），否则按分数换算。
 */
function starsNode(score, starText) {
  const given = Array.isArray(starText) ? starText.join('') : str(starText);
  const filled = /[★☆]/.test(given) ? (given.match(/★/g) || []).length : null;
  const whole =
    filled !== null
      ? Math.max(0, Math.min(5, filled))
      : score === null
        ? 0
        : Math.max(0, Math.min(5, Math.round(score / 20)));
  const wrap = h('span', {
    class: 'stars',
    role: 'img',
    'aria-label':
      score === null && filled === null ? '暂无星级' : `${whole} 星，满分 5 星${score === null ? '' : `（${score} 分）`}`
  });
  for (let i = 0; i < 5; i += 1) {
    wrap.append(h('span', { class: i < whole ? null : 'off', 'aria-hidden': 'true', text: '★' }));
  }
  return wrap;
}

/** 淡入卡片（错峰延迟） */
function fadeCard(className, delayMs, ...children) {
  const card = h('section', { class: `${className} fade-in` }, ...children);
  card.style.setProperty('--delay', `${Math.min(delayMs, 600)}ms`);
  return card;
}

function cardTitle(text, icon) {
  return h(
    'h3',
    { class: 'card-title' },
    icon ? h('span', { class: 'card-icon', 'aria-hidden': 'true', text: icon }) : null,
    text
  );
}

const blockTitle = (text) => h('h4', { class: 'block-title' }, text);

const emptyState = (text) => h('p', { class: 'empty-state', text });

function errorCard(message, detail) {
  return fadeCard(
    'card card-error',
    0,
    cardTitle('推演未成', '✕'),
    h('p', { class: 'error-text', text: str(message, '推演过程中出现未知问题，请稍后重试。') }),
    detail ? h('p', { class: 'result-meta', text: str(detail) }) : null
  );
}

/** 本地时区 YYYY-MM-DD */
function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function todayLabel() {
  const d = new Date();
  const week = ['日', '一', '二', '三', '四', '五', '六'][d.getDay()];
  return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日 · 星期${week}`;
}

/** 带超时保护的同步/异步调用，避免算法异常把界面挂住 */
function callWithTimeout(fn, args, ms = CALL_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      const err = new Error('推演超时，请稍后重试。');
      err.code = 'TIMEOUT';
      reject(err);
    }, ms);

    const finish = (cb) => (value) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      cb(value);
    };

    Promise.resolve()
      .then(() => fn(...args))
      .then(finish(resolve), finish(reject));
  });
}

/* ==================================================================
 * 3. 日期与校验
 * ================================================================== */

function daysInMonth(year, month) {
  if (!Number.isInteger(month) || month < 1 || month > 12) return 31;
  const y = Number.isInteger(year) ? year : 2000;
  return new Date(y, month, 0).getDate();
}

function validateBirthDate(year, month, day, label = '出生日期') {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return { ok: false, message: `请完整选择${label}` };
  }
  if (year < MIN_YEAR || year > MAX_YEAR) {
    return { ok: false, message: `${label}年份需在 ${MIN_YEAR}—${MAX_YEAR} 之间` };
  }
  if (month < 1 || month > 12) return { ok: false, message: `${label}的月份无效` };
  const maxDay = daysInMonth(year, month);
  if (day < 1 || day > maxDay) {
    return { ok: false, message: `${year} 年 ${month} 月只有 ${maxDay} 天，请重新选择${label}` };
  }
  const now = new Date();
  const target = new Date(year, month - 1, day);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (target.getTime() > today.getTime()) return { ok: false, message: `${label}不能晚于今天` };
  return { ok: true, message: '', value: { year, month, day } };
}

function validateName(raw, label = '姓名') {
  const name = str(raw);
  if (!name) return { ok: false, message: `请填写${label}` };
  if (name.length > MAX_NAME_LEN) return { ok: false, message: `${label}最多 ${MAX_NAME_LEN} 个字符` };
  return { ok: true, message: '', value: name };
}

const genderLabelOf = (value) => GENDER_LABEL[value] || '未注明';

function hourLabelOf(value) {
  if (value === null || value === undefined || value === '') return '时辰未知';
  const found = HOUR_OPTIONS.find((o) => Number(o.value) === Number(value));
  return found ? found.label.split('　')[0] : `${value} 时`;
}

/* ==================================================================
 * 4. localStorage 记忆
 * ================================================================== */

const store = {
  available: (() => {
    try {
      const probe = '__fate_probe__';
      window.localStorage.setItem(probe, '1');
      window.localStorage.removeItem(probe);
      return true;
    } catch {
      return false;
    }
  })(),

  read() {
    if (!this.available) return {};
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return isObj(parsed) ? parsed : {};
    } catch {
      return {};
    }
  },

  write(patch) {
    if (!this.available) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...this.read(), ...patch }));
    } catch {
      /* 配额满或隐私模式下静默失败 */
    }
  }
};

/** 收集表单当前值 */
function readForm(form) {
  const out = {};
  for (const el of form.elements) {
    if (!el || !el.name) continue;
    if (el.type === 'submit' || el.type === 'reset' || el.type === 'button') continue;
    out[el.name] = el.value;
  }
  return out;
}

/** 回填保存值（只写存在的单值控件，跳过 radio 组等集合） */
function applyForm(form, values) {
  if (!isObj(values)) return;
  for (const [name, value] of Object.entries(values)) {
    if (value === null || value === undefined) continue;
    const el = form.elements.namedItem(name);
    // namedItem 在 radio 组时会返回 RadioNodeList；用「有没有 value 字符串」来区分更稳
    if (!el || typeof el.value !== 'string' && typeof el.value !== 'number') continue;
    el.value = String(value);
  }
}

/* ==================================================================
 * 5. 表单控件构建
 * ================================================================== */

/** 年/月/日 三级联动绑定表 */
const dayBindings = [];

function fillOptions(select, items, keepValue = true) {
  if (!select) return;
  const current = keepValue ? select.value : '';
  select.textContent = '';
  for (const item of items) {
    select.append(h('option', { value: String(item.value), text: item.label }));
  }
  // 真实浏览器的 options 是 HTMLOptionsCollection（有 length / 索引）；用 children 兜底更稳妥
  const all = select.options && select.options.length ? select.options : select.children;
  if (current && Array.from(all || []).some((o) => o.value === current)) {
    select.value = current;
  }
}

/** 依据 年/月 重建某个日期组的「日」下拉，并把越界日期夹回合法范围 */
function rebuildDayOptions(binding) {
  const { year, month, day } = binding;
  if (!day) return;
  const y = Number.parseInt(year?.value ?? '', 10);
  const m = Number.parseInt(month?.value ?? '', 10);
  const count = daysInMonth(Number.isInteger(y) ? y : null, m);
  const current = Number.parseInt(day.value, 10);

  fillOptions(day, Array.from({ length: count }, (_, i) => ({ value: i + 1, label: `${i + 1} 日` })));

  // 统一写成字符串，避免 value 与实际选项不一致（如 2 月 30 日、11 月 31 日）
  let next;
  if (Number.isInteger(current) && current >= 1 && current <= count) next = current;
  else if (Number.isInteger(current)) next = count; // 越界 → 夹到月末
  else next = Math.min(today().getDate(), count); // 无有效值 → 今天，超出月份则用月末

  day.value = String(next);
}

const today = () => new Date();

function syncAllDaySelects() {
  for (const binding of dayBindings) rebuildDayOptions(binding);
}

function bindDateGroup(yearId, monthId, dayId) {
  const year = document.getElementById(yearId);
  const month = document.getElementById(monthId);
  const day = document.getElementById(dayId);

  fillOptions(month, MONTH_ITEMS);
  fillOptions(day, Array.from({ length: 31 }, (_, i) => ({ value: i + 1, label: `${i + 1} 日` })));

  const binding = { year, month, day };
  dayBindings.push(binding);

  const refresh = () => rebuildDayOptions(binding);
  year?.addEventListener('input', refresh);
  year?.addEventListener('change', refresh);
  month?.addEventListener('change', refresh);

  return binding;
}

function buildForms() {
  bindDateGroup('bazi-year', 'bazi-month', 'bazi-day');
  fillOptions(document.getElementById('bazi-hour'), HOUR_ITEMS);

  for (const side of ['a', 'b']) {
    bindDateGroup(`match-${side}-year`, `match-${side}-month`, `match-${side}-day`);
    fillOptions(document.getElementById(`match-${side}-hour`), HOUR_ITEMS);
  }

  bindDateGroup('fortune-year', 'fortune-month', 'fortune-day');

  // 月份/日期给一个温和的默认值，年份留空由用户填写
  const today = new Date();
  for (const binding of dayBindings) {
    if (binding.month && !binding.month.value) binding.month.value = String(today.getMonth() + 1);
    if (binding.year) binding.year.value = '';
  }
  syncAllDaySelects();
  for (const binding of dayBindings) {
    if (!binding.day || binding.day.value) continue;
    const count = binding.day.options ? binding.day.options.length : 31;
    binding.day.value = String(Math.max(1, Math.min(15, count)));
  }
}

/* ==================================================================
 * 6. 视图切换
 * ================================================================== */

let activeView = 'home';
let initialized = false;

const normalizeView = (name) => {
  const key = String(name || '').replace(/^#/, '').trim();
  return VIEW_IDS.includes(key) ? key : 'home';
};

function showView(name, opts = {}) {
  const target = normalizeView(name);
  activeView = target;

  for (const id of VIEW_IDS) {
    const section = document.getElementById(`view-${id}`);
    if (!section) continue;
    const isTarget = id === target;
    section.classList.toggle('is-active', isTarget);
    section.hidden = !isTarget;
  }

  for (const link of $$('[data-view-link]')) {
    if (link.dataset.viewLink === target) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }

  document.title = VIEW_TITLES[target] || VIEW_TITLES.home;

  if (opts.scroll !== false) {
    const main = document.getElementById('main');
    const top = Math.max(0, (main ? main.getBoundingClientRect().top : 0) + window.scrollY - 78);
    window.scrollTo({ top, behavior: opts.instant ? 'auto' : 'smooth' });
  }

  if (!opts.silent && initialized) {
    if (window.location.hash !== `#${target}`) {
      const url = `${window.location.pathname}${window.location.search}#${target}`;
      window.history.replaceState({ view: target }, '', url);
    }
  }
}

function installNavigation() {
  for (const link of $$('[data-view-link]')) {
    link.addEventListener('click', (event) => {
      event.preventDefault();
      showView(link.dataset.viewLink);
    });
  }
  for (const btn of $$('[data-nav]')) {
    btn.addEventListener('click', () => showView(btn.dataset.nav));
  }

  window.addEventListener('hashchange', () => showView(window.location.hash, { silent: true }));

  const nav = $('.site-nav');
  nav?.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    const links = $$('[data-view-link]');
    const index = links.findIndex((l) => l.dataset.viewLink === activeView);
    if (index < 0) return;
    event.preventDefault();
    const step = event.key === 'ArrowRight' ? 1 : -1;
    const next = links[(index + step + links.length) % links.length];
    next.focus();
    showView(next.dataset.viewLink);
  });
}

/* ==================================================================
 * 7. 渲染：八字排盘
 * ================================================================== */

function pillarCell(ganzhi, label) {
  const gan = str(ganzhi?.gan, '—');
  const zhi = str(ganzhi?.zhi, '—');
  const wuxing = str(ganzhi?.wuxing ?? ganzhi?.element);
  const tag = str(ganzhi?.name ?? ganzhi?.shengxiao ?? ganzhi?.zhiName);
  return h(
    'div',
    { class: `pillar${label === '日柱' ? ' is-daymaster' : ''}` },
    h('span', { class: 'pillar-name', text: label }),
    h(
      'span',
      { class: 'pillar-ganzhi', 'aria-label': `${label} ${gan}${zhi}` },
      h('span', { class: 'gan', 'aria-hidden': 'true', text: gan }),
      h('span', { class: 'zhi', 'aria-hidden': 'true', text: zhi })
    ),
    tag ? h('span', { class: 'pillar-tag', text: tag }) : null,
    wuxing ? h('span', { class: 'wuxing', text: wuxing }) : null
  );
}

function elementList(elements, pctMap) {
  const list = h('ul', { class: 'element-list' });
  const source = isObj(elements) ? elements : {};
  const pctSource = isObj(pctMap) ? pctMap : null;
  const values = ELEMENT_ORDER.map((name) => {
    const raw = source[name];
    const n = typeof raw === 'number' ? raw : Number.parseInt(str(raw, '0'), 10);
    const pctRaw = pctSource ? pctSource[name] : null;
    const pct = typeof pctRaw === 'number' ? pctRaw : Number.parseInt(str(pctRaw, ''), 10);
    return { name, count: Number.isFinite(n) ? Math.max(0, n) : 0, pct: Number.isFinite(pct) ? pct : null };
  });
  const total = values.reduce((sum, v) => sum + v.count, 0);
  const maxPct = Math.max(1, ...values.map((v) => (v.pct === null ? 0 : v.pct)));
  const maxCount = Math.max(1, ...values.map((v) => v.count));
  const usePct = values.some((v) => v.pct !== null);

  for (const item of values) {
    const pct = item.pct !== null ? item.pct : total > 0 ? Math.round((item.count / total) * 100) : 0;
    const width = Math.round(usePct ? (item.pct !== null ? (item.pct / maxPct) * 100 : 0) : (item.count / maxCount) * 100);
    const bar = h('div', {
      class: 'element-bar',
      role: 'img',
      'aria-label': `${item.name}：${item.count} 个，占 ${pct}%`
    });
    bar.append(h('span', { style: { width: `${width}%` } }));
    list.append(
      h(
        'li',
        { class: `element-row ${ELEMENT_CLASS[item.name] || ''}` },
        h('span', { class: 'element-name', text: item.name }),
        bar,
        h('span', { class: 'element-count', text: usePct ? `${pct}%` : `${item.count} 个` })
      )
    );
  }
  return list;
}

function summarizeElements(elements) {
  if (!isObj(elements)) return '';
  const counts = ELEMENT_ORDER.map((name) => ({
    name,
    count: Number.parseInt(str(elements[name], '0'), 10) || 0
  }));
  const max = Math.max(...counts.map((c) => c.count));
  const min = Math.min(...counts.map((c) => c.count));
  if (max === 0) return '五行未显，需再参其他条件。';
  if (max === min) return '五行分布均匀，气机平衡。';
  // 并列最多/最少时通常没有讨论「偏旺/偏弱」的意义，交给 strongest / weakest 字段说明
  const strong = counts.filter((c) => c.count === max).map((c) => c.name);
  const weak = counts.filter((c) => c.count === min).map((c) => c.name);
  const missing = counts.filter((c) => c.count === 0).map((c) => c.name);
  const parts = [];
  if (strong.length < ELEMENT_ORDER.length - 1) parts.push(`「${strong.join('、')}」偏旺`);
  if (weak.length < ELEMENT_ORDER.length - 1) parts.push(`「${weak.join('、')}」偏弱`);
  if (missing.length) parts.push(`「${missing.join('、')}」偏缺`);
  return parts.length ? `五行中${parts.join('，')}。` : '五行俱全，气机流通。';
}

/** 由算法返回的日主字段（可能是字符串，也可能是对象）拼出展示文案 */
function dayMasterTextOf(result, fallbackGan) {
  const dm = result?.dayMaster;
  const gan = str(dm) || str(dm?.gan) || str(fallbackGan);
  if (!gan) return '';
  const element = str(dm?.element);
  const yinyang = str(dm?.yinyang);
  const imagery = str(dm?.imagery);
  const head = `${gan}${element ? ` ${element}` : ''}${yinyang ? `（${yinyang}）` : ''}`;
  return imagery ? `日主为「${head}」——${imagery}。命盘中其余干支皆以此为参照论旺衰与喜忌。` : `日主为「${head}」，代表命盘中的「你」。`;
}

function renderBazi(result, input) {
  const panel = document.getElementById('bazi-result');
  if (!panel) return;
  panel.textContent = '';

  if (!isObj(result)) {
    panel.append(errorCard('算法未返回有效结果。'));
    return;
  }

  const pillars = isObj(result.pillars) ? result.pillars : {};
  const cards = [];

  // ---------- 命盘抬头 ----------
  const lunar = isObj(result.lunarHint) ? result.lunarHint : {};
  const badges = [];
  if (str(result.zodiac)) badges.push(`生肖 ${str(result.zodiac)}`);
  if (str(result.constellation)) badges.push(str(result.constellation));
  if (str(result.xiuyou)) badges.push(`星宿 ${str(result.xiuyou)}`);
  if (str(lunar.jieqi)) badges.push(`${str(lunar.jieqi)}${lunar.jieqiPassed === false ? '前' : '后'}`);

  const metaLine = h(
    'div',
    { class: 'bazi-meta' },
    h('span', null, h('strong', { text: input.name }), ' · 命盘'),
    h('span', { text: `${input.year} 年 ${input.month} 月 ${input.day} 日` }),
    h('span', { text: input.hour === null ? '时辰未知' : input.hourLabel }),
    h('span', { text: input.genderLabel })
  );
  const badgeRow = badges.length
    ? h('div', { class: 'chip-list', style: { marginTop: '10px' } }, badges.map((b) => h('span', { class: 'chip', text: b })))
    : null;
  cards.push(fadeCard('card result-card', 0, cardTitle('命盘', '乾'), metaLine, badgeRow));

  // ---------- 四柱 ----------
  const grid = h('div', { class: 'pillar-grid' });
  for (const [key, label] of PILLAR_KEYS) grid.append(pillarCell(pillars[key], label));
  cards.push(
    fadeCard(
      'card result-card',
      90,
      cardTitle('四柱干支', '柱'),
      str(result.summary) ? h('p', { class: 'result-lead', text: str(result.summary) }) : null,
      grid
    )
  );

  // ---------- 五行 ----------
  if (isObj(result.elements)) {
    const pct = isObj(result.elementsPct) ? result.elementsPct : null;
    const wrap = h('div', null, cardTitle('五行分布', '行'), elementList(result.elements, pct));
    const notes = [];
    const summaryText = summarizeElements(result.elements);
    if (summaryText) notes.push(summaryText);
    if (str(result.strongest) || str(result.weakest)) {
      notes.push(`最盛：${str(result.strongest, '—')}；最弱：${str(result.weakest, '—')}。`);
    }
    if (Array.isArray(result.missing) && result.missing.length) {
      notes.push(`五行偏缺：${result.missing.map((m) => str(m)).filter(Boolean).join('、')}。`);
    }
    if (notes.length) wrap.append(h('p', { class: 'form-hint', text: notes.join(' ') }));
    cards.push(fadeCard('card result-card', 180, wrap));
  }

  // ---------- 日主与旺衰 ----------
  const dayMasterText = dayMasterTextOf(result, pillars.day?.gan);
  const strength = isObj(result.strength) ? result.strength : {};
  if (dayMasterText || str(strength.level) || str(strength.hint)) {
    const wrap = h('div', null, cardTitle('日主 · 旺衰', '主'));
    if (dayMasterText) wrap.append(h('p', { class: 'result-lead', text: dayMasterText }));
    if (str(strength.level) || str(strength.hint)) {
      const ratio = typeof strength.ratio === 'number' && Number.isFinite(strength.ratio) ? strength.ratio : null;
      // 部分算法版本 ratio 暂为 0（占位），此时不展示百分比，避免出现误导性的 0%
      const pct = ratio === null ? null : Math.round(ratio <= 1 ? ratio * 100 : ratio);
      wrap.append(
        h(
          'p',
          { class: 'result-meta', style: { marginTop: '8px' } },
          '旺衰：',
          str(strength.level, '—'),
          pct !== null && pct > 0 ? `（支持度 ${Math.min(100, Math.max(0, pct))}%）` : '',
          str(strength.hint) ? `　${str(strength.hint)}` : ''
        )
      );
    }
    cards.push(fadeCard('card result-card', 250, wrap));
  }

  // ---------- 算法层额外提供的说明文字 ----------
  const extras = [];
  for (const [key, label] of [
    ['wuxing', '五行'],
    ['wangshuai', '旺衰'],
    ['advice', '建议']
  ]) {
    const value = result[key];
    const text = typeof value === 'string' ? value.trim() : isObj(value) ? str(value.text ?? value.summary ?? value.desc) : '';
    if (text) extras.push(`${label}：${text}`);
  }
  if (extras.length) {
    const list = h('ul', { class: 'tip-list' });
    for (const line of extras) list.append(h('li', { text: line }));
    cards.push(fadeCard('card result-card', 310, cardTitle('补充', '注'), list));
  }

  panel.append(...cards);
}

/* ==================================================================
 * 8. 渲染：姻缘合婚
 * ================================================================== */

function ringColor(score) {
  if (score === null) return 'rgba(200,162,90,0.35)';
  if (score >= 85) return '#d6b877';
  if (score >= 70) return '#9fc4a9';
  if (score >= 55) return '#9bb8cf';
  return '#c4443a';
}

function breakdownText(breakdown) {
  if (!isObj(breakdown)) return '';
  const labels = {
    zodiac: '生肖',
    shengxiao: '生肖',
    wuxing: '五行',
    element: '五行',
    star: '星座',
    constellation: '星座',
    xingzuo: '星座',
    sign: '星座'
  };
  const parts = [];
  for (const [key, value] of Object.entries(breakdown)) {
    const n = toScore(value);
    parts.push(`${labels[key] || key} ${n === null ? str(value, '—') : `${n} 分`}`);
  }
  return parts.length ? `分项：${parts.join(' · ')}` : '';
}

function renderMatch(result, a, b) {
  const panel = document.getElementById('match-result');
  if (!panel) return;
  panel.textContent = '';

  if (!isObj(result)) {
    panel.append(errorCard('算法未返回有效结果。'));
    return;
  }

  const score = toScore(result.score);
  const level = str(result.level, score === null ? '缘分待参' : '缘分已定');
  const cards = [];

  const ring = h(
    'div',
    {
      class: 'score-ring',
      role: 'img',
      'aria-label': score === null ? '契合度暂无' : `契合度 ${score} 分，满分 100 分`
    },
    h('span', { class: 'score-value' }, score === null ? '—' : String(score), score === null ? null : h('small', { text: '/100' })),
    h('span', { class: 'score-caption', text: '契合度' })
  );
  ring.style.setProperty('--pct', String(score === null ? 0 : score));
  ring.style.setProperty('--ring-color', ringColor(score));

  const side = h(
    'div',
    { class: 'score-side' },
    h('p', { class: 'result-meta', text: `${a.name}（${a.genderLabel}） × ${b.name}（${b.genderLabel}）` }),
    h('p', { class: 'score-level', style: { display: 'inline-block', marginTop: '10px' }, text: level }),
    score === null ? null : h('div', { style: { marginTop: '10px' } }, starsNode(score)),
    breakdownText(result.breakdown) ? h('p', { class: 'form-hint', text: breakdownText(result.breakdown) }) : null
  );

  cards.push(fadeCard('card result-card', 0, cardTitle('合婚总评', '缘'), h('div', { class: 'match-score' }, ring, side)));

  const pros = toTextList(result.pros);
  const cons = toTextList(result.cons);
  if (pros.length || cons.length) {
    cards.push(
      fadeCard(
        'card result-card',
        110,
        h(
          'div',
          { class: 'two-col' },
          h(
            'div',
            null,
            blockTitle('相合之处'),
            pros.length
              ? h('ul', { class: 'tip-list tip-pro' }, pros.map((t) => h('li', { text: t })))
              : emptyState('暂无特别相合之处')
          ),
          h(
            'div',
            null,
            blockTitle('需留意处'),
            cons.length
              ? h('ul', { class: 'tip-list tip-con' }, cons.map((t) => h('li', { text: t })))
              : emptyState('暂无特别需要留意之处')
          )
        )
      )
    );
  }

  const detailValue = result.detail ?? result.summary ?? result.comment;
  const detail = Array.isArray(detailValue) ? toTextList(detailValue).join('\n') : str(detailValue);
  if (detail) {
    cards.push(
      fadeCard(
        'card result-card',
        200,
        cardTitle('缘分细说', '述'),
        h('p', { class: 'result-lead', style: { whiteSpace: 'pre-wrap' }, text: detail })
      )
    );
  }

  panel.append(...cards);
}

/* ==================================================================
 * 9. 渲染：今日运势
 * ================================================================== */

function renderFortune(result, input) {
  const panel = document.getElementById('fortune-result');
  if (!panel) return;
  panel.textContent = '';

  if (!isObj(result)) {
    panel.append(errorCard('算法未返回有效结果。'));
    return;
  }

  const score = toScore(result.score);
  const level = str(result.level, score === null ? '平' : '');
  const cards = [];

  const zodiacName = str(result.zodiac) || str(input.zodiac);
  const shengxiaoName = str(result.shengxiao) || str(input.shengxiao);
  const labelBits = [
    zodiacName ? `星座：${zodiacName}` : '',
    shengxiaoName ? `生肖：${shengxiaoName}` : '',
    str(result.mood) ? `心境：${str(result.mood)}` : ''
  ].filter(Boolean);

  const head = h(
    'div',
    { class: 'fortune-head' },
    h(
      'div',
      null,
      h('p', { class: 'result-meta', text: `${input.name} · ${todayLabel()}` }),
      h('p', { class: 'result-meta', text: labelBits.join(' · ') || '今日签运' })
    ),
    h(
      'div',
      { class: 'fortune-score' },
      h('b', { text: score === null ? '—' : String(score) }),
      score === null ? null : h('span', { text: '分' }),
      h('span', { class: `score-level ${levelClass(level, score)}`, text: level || '平' })
    )
  );

  cards.push(
    fadeCard(
      'card result-card',
      0,
      cardTitle('今日总运', '运'),
      head,
      h('div', { style: { marginTop: '12px' } }, starsNode(score ?? levelScoreHint(level), str(result.stars)))
    )
  );

  const lucky = isObj(result.lucky) ? result.lucky : {};
  const swatchHex = str(lucky.colorHex ?? lucky.hex);
  const luckyItems = [
    { label: '幸运色', value: str(lucky.color), hex: /^#[0-9a-f]{3,8}$/i.test(swatchHex) ? swatchHex : '' },
    { label: '幸运数字', value: str(lucky.number) },
    { label: '幸运方位', value: str(lucky.direction) }
  ].filter((item) => item.value);

  if (luckyItems.length) {
    const grid = h('div', { class: 'lucky-grid' });
    for (const item of luckyItems) {
      grid.append(
        h(
          'div',
          { class: 'lucky-item' },
          h('span', { class: 'lucky-label', text: item.label }),
          h(
            'span',
            { class: 'lucky-value' },
            item.hex ? h('span', { class: 'swatch', style: { backgroundColor: item.hex } }) : null,
            item.value
          )
        )
      );
    }
    cards.push(fadeCard('card result-card', 100, cardTitle('今日吉象', '吉'), grid));
  }

  const aspects = [
    { key: 'love', label: '爱情' },
    { key: 'career', label: '事业' },
    { key: 'health', label: '健康' },
    { key: 'wealth', label: '财运' }
  ]
    .map((item) => ({ ...item, norm: normalizeAspect(result[item.key]) }))
    .filter((item) => item.norm.text || item.norm.score !== null);

  if (aspects.length) {
    const grid = h('div', { class: 'aspect-grid' });
    const detail = isObj(result.detail) ? result.detail : {};
    for (const item of aspects) {
      // 算法层的 love/career/health 是文案，对应的分值放在 detail.* 里
      const aspectScore = item.norm.score ?? toScore(detail[item.key]);
      grid.append(
        h(
          'article',
          { class: 'aspect' },
          h('h4', null, h('span', { text: item.label }), aspectScore === null ? null : h('em', { text: `${aspectScore} 分` })),
          aspectScore === null ? null : h('div', { style: { marginBottom: '8px' } }, starsNode(aspectScore)),
          h('p', { text: item.norm.text || '今日无特别提示' })
        )
      );
    }
    cards.push(fadeCard('card result-card', 180, cardTitle('分项运势', '参'), grid));
  }

  // 宜 / 忌（部分算法版本会返回 yiji 字段）
  const yiji = isObj(result.yiji) ? result.yiji : null;
  const yi = toTextList(yiji?.yi ?? result.yi);
  const ji = toTextList(yiji?.ji ?? result.ji);
  if (yi.length || ji.length) {
    cards.push(
      fadeCard(
        'card result-card',
        220,
        cardTitle('今日宜忌', '历'),
        h(
          'div',
          { class: 'yiji-grid', style: { marginTop: '4px', paddingTop: '0', borderTop: 'none' } },
          h(
            'section',
            { class: 'yiji yiji-yi' },
            h('h4', { text: '宜' }),
            yi.length ? h('ul', { class: 'chip-list' }, yi.map((t) => h('li', { class: 'chip', text: t }))) : h('p', { class: 'chip-empty', text: '今日无特别所宜' })
          ),
          h(
            'section',
            { class: 'yiji yiji-ji' },
            h('h4', { text: '忌' }),
            ji.length ? h('ul', { class: 'chip-list' }, ji.map((t) => h('li', { class: 'chip', text: t }))) : h('p', { class: 'chip-empty', text: '今日无特别所忌' })
          )
        )
      )
    );
  }

  const advice = str(result.advice) || toTextList(result.advice).join('；');
  if (advice) {
    cards.push(fadeCard('card result-card', 260, cardTitle('今日箴言', '言'), h('p', { class: 'advice-box', text: advice })));
  }

  panel.append(...cards);
}

/* ==================================================================
 * 10. 渲染：抽签求卦
 * ================================================================== */

function renderDivination(result, input) {
  const panel = document.getElementById('divination-result');
  if (!panel) return;
  panel.textContent = '';

  if (!isObj(result)) {
    panel.append(errorCard('算法未返回有效结果。'));
    return;
  }

  const title = str(result.title, input.mode === 'gua' ? '无名之卦' : '无名之签');
  const level = str(result.level, '平');
  const score = toScore(result.score);
  const text = str(result.text) || str(result.content) || str(result.desc) || '签文暂缺，静心自省亦可。';
  const xiang = str(result.xiang);
  const advice = str(result.advice);
  const yi = toTextList(result.yi);
  const ji = toTextList(result.ji);

  panel.append(
    h(
      'article',
      { class: 'sign-card fade-in' },
      h(
        'header',
        { class: 'sign-head' },
        h('p', { class: 'result-meta', text: `${input.name} · ${todayLabel()} · ${input.mode === 'gua' ? '起卦' : '摇签'}` }),
        h('h3', { class: 'sign-title', text: title }),
        h('span', { class: `sign-level ${levelClass(level, score)}`, text: level }),
        score === null ? null : h('p', { class: 'sign-score', text: `签运 ${score} / 100` })
      ),
      h('p', { class: 'sign-text', text }),
      xiang ? h('p', { class: 'sign-xiang', text: `象曰：${xiang}` }) : null,
      advice ? h('p', { class: 'advice-box sign-advice', text: advice }) : null,
      h(
        'div',
        { class: 'yiji-grid' },
        h(
          'section',
          { class: 'yiji yiji-yi' },
          h('h4', { text: '宜' }),
          yi.length ? h('ul', { class: 'chip-list' }, yi.map((t) => h('li', { class: 'chip', text: t }))) : h('p', { class: 'chip-empty', text: '今日无特别所宜' })
        ),
        h(
          'section',
          { class: 'yiji yiji-ji' },
          h('h4', { text: '忌' }),
          ji.length ? h('ul', { class: 'chip-list' }, ji.map((t) => h('li', { class: 'chip', text: t }))) : h('p', { class: 'chip-empty', text: '今日无特别所忌' })
        )
      ),
      h('span', { class: 'sign-seal', 'aria-hidden': 'true', text: '天机' })
    )
  );
}

/* ==================================================================
 * 11. 表单错误与忙碌态
 * ================================================================== */

function setFieldError(fieldId, message) {
  const field = document.getElementById(fieldId);
  if (!field) return;
  field.closest('.field')?.classList.toggle('is-invalid', Boolean(message));
  field.setAttribute('aria-invalid', message ? 'true' : 'false');
  const errId = field.getAttribute('aria-describedby');
  const errEl = errId ? document.getElementById(errId) : null;
  if (errEl) errEl.textContent = message || '';
}

function clearFieldErrors(form) {
  for (const el of form.querySelectorAll('.field.is-invalid')) el.classList.remove('is-invalid');
  for (const el of form.querySelectorAll('[aria-invalid="true"]')) el.setAttribute('aria-invalid', 'false');
  for (const el of form.querySelectorAll('.field-error')) el.textContent = '';
}

function focusFirstInvalid(form) {
  const target = form.querySelector('.field.is-invalid input, .field.is-invalid select');
  if (target) {
    target.focus({ preventScroll: false });
    return;
  }
  const errEl = form.querySelector('.field-error:not(:empty)');
  if (errEl) errEl.focus?.({ preventScroll: false });
}

/** 校验不通过时清掉旧的推演结果，避免旧结果与新的错误提示混淆 */
function clearResult(panelId) {
  const panel = document.getElementById(panelId);
  if (panel) panel.textContent = '';
  return !panel || panel.children.length === 0;
}

/** 提交按钮忙碌态：防重复提交 + 文案提示 */
function setBusy(button, busy, busyText) {
  if (!button) return;
  if (busy) {
    button.dataset.idleText = button.textContent.trim();
    button.textContent = busyText || '推演中…';
    button.setAttribute('aria-disabled', 'true');
    button.classList.add('is-busy');
  } else {
    if (button.dataset.idleText) button.textContent = button.dataset.idleText;
    button.removeAttribute('aria-disabled');
    button.classList.remove('is-busy');
  }
}

const isBusy = (button) => Boolean(button) && button.getAttribute('aria-disabled') === 'true';

/** 读取表单里的日期组（prefix 为空表示字段直接叫 year/month/day） */
function readDateGroup(form, prefix = '') {
  const get = (name) => form.elements.namedItem(prefix ? `${prefix}${name}` : name);
  return {
    year: Number.parseInt(get('Year')?.value ?? get('year')?.value ?? '', 10),
    month: Number.parseInt(get('Month')?.value ?? get('month')?.value ?? '', 10),
    day: Number.parseInt(get('Day')?.value ?? get('day')?.value ?? '', 10)
  };
}

const numberOrNull = (value) => (value === '' || value === null || value === undefined ? null : Number(value));

/* ==================================================================
 * 12. 表单提交：八字
 * ================================================================== */

async function handleBaziSubmit(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');
  if (isBusy(button)) return;

  clearFieldErrors(form);
  const data = readForm(form);

  let hasError = false;
  const nameCheck = validateName(data.name, '姓名');
  if (!nameCheck.ok) {
    setFieldError('bazi-name', nameCheck.message);
    hasError = true;
  }

  const date = readDateGroup(form);
  const dateCheck = validateBirthDate(date.year, date.month, date.day);
  if (!dateCheck.ok) {
    const errEl = document.getElementById('err-bazi-date');
    if (errEl) errEl.textContent = dateCheck.message;
    hasError = true;
  }

  if (hasError) {
    clearResult('bazi-result');
    focusFirstInvalid(form);
    return;
  }

  store.write({ bazi: data });

  const hour = numberOrNull(data.hour);
  const payload = {
    name: nameCheck.value,
    gender: str(data.gender, 'male'),
    year: date.year,
    month: date.month,
    day: date.day,
    hour
  };
  const view = {
    ...payload,
    genderLabel: genderLabelOf(payload.gender),
    hourLabel: hourLabelOf(hour)
  };

  const panel = document.getElementById('bazi-result');
  if (panel) panel.textContent = '';
  setBusy(button, true, '排盘中…');

  try {
    const getBazi = await requireFn('bazi', 'getBazi');
    const result = await callWithTimeout(getBazi, [{ ...payload }]);
    renderBazi(result, view);
  } catch (error) {
    if (panel) panel.append(errorCard(error?.message, moduleErrorDetail()));
  } finally {
    setBusy(button, false);
  }
}

/* ==================================================================
 * 13. 表单提交：合婚
 * ================================================================== */

async function handleMatchSubmit(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');
  if (isBusy(button)) return;

  clearFieldErrors(form);
  const data = readForm(form);
  const messages = [];

  const nameA = validateName(data.aName, '甲方姓名');
  const nameB = validateName(data.bName, '乙方姓名');
  if (!nameA.ok) messages.push(nameA.message);
  if (!nameB.ok) messages.push(nameB.message);

  const dateA = readDateGroup(form, 'a');
  const dateB = readDateGroup(form, 'b');
  const checkA = validateBirthDate(dateA.year, dateA.month, dateA.day, '甲方出生日期');
  const checkB = validateBirthDate(dateB.year, dateB.month, dateB.day, '乙方出生日期');
  if (!checkA.ok) messages.push(checkA.message);
  if (!checkB.ok) messages.push(checkB.message);

  const errEl = document.getElementById('err-match');
  if (messages.length) {
    if (errEl) errEl.textContent = messages.join('；');
    clearResult('match-result');
    focusFirstInvalid(form);
    return;
  }
  if (errEl) errEl.textContent = '';

  store.write({ match: data });

  const personA = {
    name: nameA.value,
    gender: str(data.aGender, 'male'),
    year: dateA.year,
    month: dateA.month,
    day: dateA.day,
    hour: numberOrNull(data.aHour)
  };
  const personB = {
    name: nameB.value,
    gender: str(data.bGender, 'female'),
    year: dateB.year,
    month: dateB.month,
    day: dateB.day,
    hour: numberOrNull(data.bHour)
  };

  const panel = document.getElementById('match-result');
  if (panel) panel.textContent = '';
  setBusy(button, true, '推演中…');

  try {
    const matchMarriage = await requireFn('match', 'matchMarriage');
    const result = await callWithTimeout(matchMarriage, [{ ...personA }, { ...personB }]);
    renderMatch(result, { ...personA, genderLabel: genderLabelOf(personA.gender) }, { ...personB, genderLabel: genderLabelOf(personB.gender) });
  } catch (error) {
    if (panel) panel.append(errorCard(error?.message, moduleErrorDetail()));
  } finally {
    setBusy(button, false);
  }
}

/* ==================================================================
 * 14. 表单提交：今日运势
 * ================================================================== */

async function handleFortuneSubmit(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');
  if (isBusy(button)) return;

  clearFieldErrors(form);
  const data = readForm(form);

  const nameCheck = validateName(data.name, '姓名');
  if (!nameCheck.ok) {
    setFieldError('fortune-name', nameCheck.message);
    clearResult('fortune-result');
    focusFirstInvalid(form);
    return;
  }

  const date = readDateGroup(form);
  const dateCheck = validateBirthDate(date.year, date.month, date.day);
  if (!dateCheck.ok) {
    const errEl = document.getElementById('err-fortune');
    if (errEl) errEl.textContent = dateCheck.message;
    clearResult('fortune-result');
    focusFirstInvalid(form);
    return;
  }

  store.write({ fortune: data });

  const panel = document.getElementById('fortune-result');
  if (panel) panel.textContent = '';
  setBusy(button, true, '推演中…');

  try {
    await ensureAlgoLoaded();
    const zodiacMod = algo.zodiac;
    if (typeof zodiacMod?.dailyFortune !== 'function') {
      throw Object.assign(new Error('算法模块暂不可用，请稍后再试。'), { code: 'ALGO_UNAVAILABLE' });
    }

    // 星座 / 生肖为辅助展示信息：缺失或抛错都不影响主流程
    let zodiacName = '';
    let shengxiao = '';
    try {
      if (typeof zodiacMod.getZodiac === 'function') zodiacName = str(zodiacMod.getZodiac(date.month, date.day));
    } catch {
      zodiacName = '';
    }
    try {
      if (typeof zodiacMod.getShengxiao === 'function') shengxiao = str(zodiacMod.getShengxiao(date.year));
    } catch {
      shengxiao = '';
    }

    const callArgs = {
      name: nameCheck.value,
      date: todayISO(),
      birthday: `${date.year}-${String(date.month).padStart(2, '0')}-${String(date.day).padStart(2, '0')}`,
      year: date.year,
      month: date.month,
      day: date.day,
      shengxiao
    };
    // 算法层内部会用 zodica 自行推算；传入空串反而会覆盖，故仅在取到值时传
    if (zodiacName) callArgs.zodiac = zodiacName;
    const result = await callWithTimeout(zodiacMod.dailyFortune, [callArgs]);
    renderFortune(result, { name: nameCheck.value, zodiac: zodiacName, shengxiao });
  } catch (error) {
    if (panel) panel.append(errorCard(error?.message, moduleErrorDetail()));
  } finally {
    setBusy(button, false);
  }
}

/* ==================================================================
 * 15. 表单提交：抽签求卦（带摇签动画）
 * ================================================================== */

const tubeEl = () => document.querySelector('.tube');
const stageEl = () => document.getElementById('divination-stage');
const captionEl = () => document.getElementById('stage-caption');

function setCaption(text) {
  const el = captionEl();
  if (el) el.textContent = text;
}

/** 播放摇签动画；返回 Promise，动画结束后 resolve */
function playShakeAnimation(ms = 1300) {
  const tube = tubeEl();
  const stage = stageEl();
  if (!tube) return Promise.resolve();

  tube.dataset.shaking = 'true';
  stage?.classList.add('is-drawing');
  setCaption('签筒摇动，灵机四起');

  return new Promise((resolve) => {
    window.setTimeout(() => {
      tube.dataset.shaking = 'false';
      stage?.classList.remove('is-drawing');
      setCaption('签已落定，且看分明');
      resolve();
    }, ms);
  });
}

const restoreCaptionIdle = () => setCaption('签筒静候');

async function handleDivinationSubmit(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');
  if (isBusy(button)) return;

  clearFieldErrors(form);
  const data = readForm(form);
  const errEl = document.getElementById('err-divination');
  if (errEl) errEl.textContent = '';

  const nameCheck = validateName(data.name, '求签人');
  if (!nameCheck.ok) {
    setFieldError('divination-name', nameCheck.message);
    clearResult('divination-result');
    focusFirstInvalid(form);
    return;
  }

  const mode = data.mode === 'gua' ? 'gua' : 'qian';
  store.write({ divination: data });

  const panel = document.getElementById('divination-result');
  if (panel) panel.textContent = '';
  const question = str(data.question);
  if (button) {
    button.setAttribute('aria-disabled', 'true');
    button.classList.add('is-busy');
  }

  // 算法调用与动画并行，保证至少完整播完一轮摇签
  const drawPromise = (async () => {
    const draw = await requireFn('divination', 'draw');
    const payload = { name: nameCheck.value, date: todayISO(), mode };
    if (question) payload.question = question;
    return callWithTimeout(draw, [payload]);
  })();

  const [, settled] = await Promise.all([
    playShakeAnimation(1400),
    drawPromise.then(
      (value) => ({ ok: true, value }),
      (error) => ({ ok: false, error })
    )
  ]);

  if (button) {
    button.removeAttribute('aria-disabled');
    button.classList.remove('is-busy');
  }

  if (settled.ok) {
    renderDivination(settled.value, { name: nameCheck.value, mode });
  } else {
    setCaption('签筒未应，再试一次');
    if (panel) panel.append(errorCard(settled.error?.message, moduleErrorDetail()));
    window.setTimeout(restoreCaptionIdle, 2400);
  }
}

/* ==================================================================
 * 16. 事件安装
 * ================================================================== */

function installForms() {
  const forms = [
    [document.getElementById('form-bazi'), 'bazi', handleBaziSubmit],
    [document.getElementById('form-match'), 'match', handleMatchSubmit],
    [document.getElementById('form-fortune'), 'fortune', handleFortuneSubmit],
    [document.getElementById('form-divination'), 'divination', handleDivinationSubmit]
  ];

  for (const [form, key, handler] of forms) {
    if (!form) continue;
    form.addEventListener('submit', handler);

    // 重置：清空表单、清掉记忆与结果，恢复默认下拉
    form.addEventListener('reset', () => {
      window.setTimeout(() => {
        clearFieldErrors(form);
        const saved = store.read();
        delete saved[key];
        store.write(saved);

        const panel = form.closest('.view')?.querySelector('.result-panel');
        if (panel) panel.textContent = '';
        if (key === 'divination') restoreCaptionIdle();
      }, 0);
    });

    // 输入即记忆（防抖 350ms）
    let timer = 0;
    form.addEventListener('input', () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => store.write({ [key]: readForm(form) }), 350);
    });
  }
}

/** 输入时即时清除已显示的错误 */
function installLiveValidation() {
  for (const id of ['bazi-name', 'fortune-name', 'divination-name', 'match-a-name', 'match-b-name']) {
    const el = document.getElementById(id);
    if (!el) continue;
    const errEl = document.getElementById(el.getAttribute('aria-describedby') || '');
    const wrap = el.closest('.field');
    el.addEventListener('input', () => {
      // 用户一动手就撤掉红框与提示；若内容仍为空，再次提交时才会重新提示
      if (wrap) wrap.classList.remove('is-invalid');
      el.setAttribute('aria-invalid', 'false');
      if (errEl) errEl.textContent = '';
    });
  }

  for (const id of ['bazi-year', 'fortune-year', 'match-a-year', 'match-b-year']) {
    document.getElementById(id)?.addEventListener('input', (event) => {
      const form = event.currentTarget.closest('form');
      const errEl = form?.querySelector('.field-error-block');
      if (errEl) errEl.textContent = '';
    });
  }
}

/** 首页卡片回车/空格也能触发主按钮 */
function installCardKeyboard() {
  for (const card of $$('.entry-card')) {
    card.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      const btn = card.querySelector('[data-nav]');
      if (!btn) return;
      event.preventDefault();
      btn.click();
    });
  }
}

function restoreSavedInputs() {
  const saved = store.read();
  const map = [
    ['form-bazi', saved.bazi],
    ['form-match', saved.match],
    ['form-fortune', saved.fortune],
    ['form-divination', saved.divination]
  ];
  for (const [id, values] of map) {
    const form = document.getElementById(id);
    if (!form || !isObj(values)) continue;
    try {
      applyForm(form, values);
    } catch {
      /* 个别字段不匹配时忽略 */
    }
  }
  // 年/月变化后重新生成日期选项，旧的越界日期（如 2 月 30 日）会被夹回合法范围
  syncAllDaySelects();
}

/* ==================================================================
 * 17. 启动
 * ================================================================== */

function init() {
  buildForms();
  installForms();
  installLiveValidation();
  installNavigation();
  installCardKeyboard();
  restoreSavedInputs();

  showView(normalizeView(window.location.hash), { scroll: false, silent: true });
  initialized = true;

  // 预加载算法模块，并更新页脚状态
  ensureAlgoLoaded().then(renderModuleStatus);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init, { once: true });
} else {
  init();
}

// 调试入口（不参与页面逻辑）
window.fateSiteApp = {
  showView,
  loadAlgoModules,
  get algo() {
    return algo;
  },
  get algoErrors() {
    return algoErrors.slice();
  },
  store
};
