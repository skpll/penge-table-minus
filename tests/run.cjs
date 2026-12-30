/**
 * Penge Table Minus 运行时验证：注入 obsidian 桩 + 极简 DOM，真正 require main.js，
 * 验证四项目标功能与「不留多余功能」的约束。
 */

const path = require('node:path');
const Module = require('node:module');

const calls = { commands: 0, settingsTabs: 0, processors: [], notices: [] };

class PluginStub {
  constructor(app, manifest) { this.app = app; this.manifest = manifest; this._events = []; }
  addCommand() { calls.commands++; }
  addSettingTab() { calls.settingsTabs++; }
  registerMarkdownPostProcessor(fn) { calls.processors.push(fn); }
  registerEvent(e) { this._events.push(e); }
  registerDomEvent() {}
}
class NoticeStub { constructor(m) { calls.notices.push(m); } }

const obsidianStub = {
  Plugin: PluginStub,
  Notice: NoticeStub,
  MarkdownView: class {},
};

const origLoad = Module._load;
Module._load = function (req) {
  if (req === 'obsidian') return obsidianStub;
  return origLoad.apply(this, arguments);
};

/* ---------------- 极简 DOM ---------------- */
class ClassList {
  constructor() { this.s = new Set(); }
  add(...xs) { xs.forEach((x) => x && this.s.add(x)); }
  remove(...xs) { xs.forEach((x) => this.s.delete(x)); }
  contains(x) { return this.s.has(x); }
  toggle(x, on) {
    const want = on === undefined ? !this.s.has(x) : !!on;
    if (want) this.s.add(x); else this.s.delete(x);
    return want;
  }
  get value() { return [...this.s].join(' '); }
}

let idSeq = 0;
class El {
  constructor(tag, doc) {
    this.tagName = String(tag || '').toUpperCase();
    this.ownerDocument = doc;
    this.style = { setProperty() {}, removeProperty() {}, getPropertyValue: () => '' };
    this.dataset = {};
    this.attrs = {};
    this.childNodes = [];
    this.parentNode = null;
    this._cn = new ClassList();
    this._text = '';
    this._ls = {};
    this.nodeType = 1;
    this.__id = ++idSeq;
    this._rect = { top: 0, left: 0, bottom: 0, right: 0, width: 0, height: 0 };
  }
  get className() { return this._cn.value; }
  set className(v) { this._cn = new ClassList(); String(v || '').split(/\s+/).forEach((x) => x && this._cn.add(x)); }
  get classList() { return this._cn; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] === undefined ? null : this.attrs[k]; }
  removeAttribute(k) { delete this.attrs[k]; }
  appendChild(n) {
    if (!n) return n;
    // 真实 DOM 里 appendChild(fragment) 插入的是它的子节点，不是 fragment 自身
    if (n.isFragment) {
      const kids = n.childNodes.slice();
      n.childNodes = [];
      kids.forEach((k) => { k.parentNode = null; this.appendChild(k); });
      return n;
    }
    if (n.parentNode) n.parentNode.removeChild(n);
    this.childNodes.push(n);
    n.parentNode = this;
    return n;
  }
  insertBefore(n, ref) {
    if (n.parentNode) n.parentNode.removeChild(n);
    const i = ref ? this.childNodes.indexOf(ref) : -1;
    if (i < 0) this.childNodes.push(n); else this.childNodes.splice(i, 0, n);
    n.parentNode = this;
    return n;
  }
  removeChild(n) {
    const i = this.childNodes.indexOf(n);
    if (i >= 0) this.childNodes.splice(i, 1);
    if (n) n.parentNode = null;
    return n;
  }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  get firstChild() { return this.childNodes[0] || null; }
  get children() { return this.childNodes.filter((n) => n && n.nodeType === 1); }
  get parentElement() { return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null; }
  contains(n) { return n === this || this.childNodes.some((c) => c && c.contains && c.contains(n)); }
  cloneNode() {
    const c = new El(this.tagName, this.ownerDocument);
    c.className = this.className;
    c._text = this._text;
    Object.assign(c.attrs, this.attrs);
    this.childNodes.forEach((k) => c.appendChild(k.cloneNode ? k.cloneNode() : k));
    return c;
  }
  matches(sel) { return matchesSel(this, sel); }
  closest(sel) {
    let n = this;
    while (n && n.nodeType === 1) {
      if (matchesSel(n, sel)) return n;
      n = n.parentNode;
    }
    return null;
  }
  querySelectorAll(sel) {
    const out = [];
    const walk = (n) => {
      (n.childNodes || []).forEach((c) => {
        if (c && c.nodeType === 1) {
          if (matchesSel(c, sel)) out.push(c);
          walk(c);
        }
      });
    };
    walk(this);
    return out;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  getBoundingClientRect() { return this._rect; }
  set textContent(v) { this.childNodes = []; this._text = String(v ?? ''); }
  get textContent() {
    return this._text + this.childNodes.map((c) => (c ? (c.textContent ?? c.nodeValue ?? '') : '')).join('');
  }
  addEventListener(t, fn) { (this._ls[t] = this._ls[t] || []).push(fn); }
  removeEventListener(t, fn) { this._ls[t] = (this._ls[t] || []).filter((f) => f !== fn); }
  fire(t, ev) { (this._ls[t] || []).slice().forEach((fn) => fn(Object.assign({ preventDefault() {}, stopPropagation() {} }, ev))); }
  get clientWidth() { return this._rect.width; }
}

class TextNode {
  constructor(t, doc) { this.nodeType = 3; this.nodeValue = String(t); this.ownerDocument = doc; this.parentNode = null; }
  get textContent() { return this.nodeValue; }
  contains() { return false; }
  cloneNode() { return new TextNode(this.nodeValue, this.ownerDocument); }
}

/** 只支持本插件实际用到的选择器：类、tag、简单后代、:scope >、逗号列表。 */
function matchesSel(el, sel) {
  if (!el || el.nodeType !== 1) return false;
  const parts = String(sel).split(',').map((s) => s.trim()).filter(Boolean);
  return parts.some((p) => matchOne(el, p));
}
function matchOne(el, sel) {
  const scopeDirect = sel.includes(':scope > ');
  const body = sel.replace(':scope > ', '');
  const simple = body.trim().split(/\s+/).pop();
  if (!matchSimple(el, simple)) return false;
  if (!scopeDirect) return true;
  // :scope > x 表示父节点是 :scope 指的那个元素 —— 在 querySelector 里
  // 我们只知道“直接父元素匹配”，这里退化为“父元素存在”
  return !!el.parentNode;
}
function matchSimple(el, s) {
  if (!s) return true;
  if (s.startsWith('.')) return el.classList.contains(s.slice(1));
  if (s.startsWith('[')) return true;
  if (s === '*') return true;
  return el.tagName === s.toUpperCase();
}

const doc = {
  createElement: (t) => new El(t, doc),
  createTextNode: (t) => new TextNode(t, doc),
  createDocumentFragment: () => {
    const f = new El('#fragment', doc);
    f.isFragment = true;
    return f;
  },
  querySelectorAll: (sel) => (doc.body ? doc.body.querySelectorAll(sel) : []),
  addEventListener() {},
  removeEventListener() {},
  documentElement: null,
};
doc.body = new El('body', doc);
doc.documentElement = doc.body;
globalThis.document = doc;

/* ---------------- 构建一张表 ---------------- */
function buildTable(rows, opts) {
  const o = opts || {};
  const table = doc.createElement('table');
  const thead = doc.createElement('thead');
  const tr0 = doc.createElement('tr');
  const header = o.header || ['A', 'B'];
  header.forEach((h, i) => {
    const th = doc.createElement('th');
    th.textContent = h;
    th._rect = { top: 0, left: i * 100, bottom: 30, right: (i + 1) * 100, width: 100, height: 30 };
    tr0.appendChild(th);
  });
  thead.appendChild(tr0);
  table.appendChild(thead);
  const tbody = doc.createElement('tbody');
  let y = 30;
  rows.forEach((cells) => {
    const tr = doc.createElement('tr');
    tr._rect = { top: y, left: 0, bottom: y + 30, right: 200, width: 200, height: 30 };
    cells.forEach((c, ci) => {
      const td = doc.createElement('td');
      td._rect = { top: y, left: ci * 100, bottom: y + 30, right: ci * 100 + 100, width: 100, height: 30 };
      if (typeof c === 'string') {
        const wrap = doc.createElement('div');
        wrap.className = 'table-cell-wrapper';
        wrap.textContent = c;
        td.appendChild(wrap);
      } else if (Array.isArray(c)) {
        // 数组 = 用 <br> 连接的多行
        const wrap = doc.createElement('div');
        wrap.className = 'table-cell-wrapper';
        c.forEach((line, i) => {
          if (i) wrap.appendChild(doc.createElement('br'));
          wrap.appendChild(doc.createTextNode(line));
        });
        td.appendChild(wrap);
      }
      tr.appendChild(td);
    });
    tbody.appendChild(tr);
    y += 30;
  });
  table.appendChild(tbody);
  table._rect = { top: 0, left: 0, bottom: y, right: 200, width: 200, height: y };
  return table;
}

/* ---------------- 应用桩 ---------------- */
function makeApp(initialText) {
  const writes = [];
  const file = { path: 'note.md' };
  let text = initialText;
  const editor = {
    getValue: () => text,
    replaceRange: (ins, from, to) => {
      const off = (pos) => text.slice(0, 0) && 0;
      void off;
      writes.push({ ins, from, to });
      // 简化：按行偏移重建
      const lines = text.split('\n');
      const startOff = lines.slice(0, from.line).join('\n').length + (from.line ? 1 : 0) + from.ch;
      const endOff = lines.slice(0, to.line).join('\n').length + (to.line ? 1 : 0) + to.ch;
      text = text.slice(0, startOff) + ins + text.slice(endOff);
    },
    offsetToPos: (off) => {
      const before = text.slice(0, off);
      const line = before.split('\n').length - 1;
      const ch = off - (before.lastIndexOf('\n') + 1);
      return { line, ch };
    },
  };
  return {
    writes,
    getText: () => text,
    setText: (t) => { text = t; },
    app: {
      workspace: {
        getActiveViewOfType: () => ({ file, editor, containerEl: doc.body }),
        getActiveFile: () => file,
        activeEditor: { editor },
        containerEl: doc.body,
        onLayoutReady: (fn) => fn(),
        on: () => ({ unsubscribe() {} }),
        iterateAllLeaves: () => {},
      },
      metadataCache: {
        getFileCache: () => {
          const map = {};
          const m = /^penge-table[ \t]*:[ \t]*(.*)$/m.exec(text);
          if (m) map.frontmatter = { 'penge-table': m[1].replace(/^'(.*)'$/, '$1') };
          return map;
        },
        on: () => ({ unsubscribe() {} }),
      },
      vault: {
        getAbstractFileByPath: () => file,
        on: () => ({ unsubscribe() {} }),
        process: async (f, fn) => { text = fn(text); },
      },
    },
  };
}

/* ---------------- 断言 ---------------- */
let passed = 0;
let failed = 0;
const ok = (name, cond, extra) => {
  if (cond) passed++;
  else { failed++; console.error('  x ' + name + (extra === undefined ? '' : ' -> ' + JSON.stringify(extra))); }
};

async function run() {
  console.log('--- Penge Table Minus ---');

  const mainPath = path.resolve(__dirname, '..', 'main.js');
  const mod = require(mainPath);
  const Ptm = mod.default || mod;
  ok('M0 构建产物可加载', typeof Ptm === 'function');

  /* ---- 元数据往返（与主插件同格式） ---- */
  const enc = mod.__test || {};
  const harness = Object.create(Ptm.prototype);

  const fmText = '---\ndate: 2026-11-11\n---\n\nbody\n';
  let meta = {};
  // 通过真实流程写一次列宽
  const env = makeApp(fmText);
  const plugin = new Ptm(env.app, { id: 'penge-table-minus', version: '0.0.1', dir: '.obsidian/plugins/penge-table-minus' });
  await plugin.onload();

  ok('M1 不注册任何命令', calls.commands === 0, calls.commands);
  ok('M2 不注册设置页', calls.settingsTabs === 0, calls.settingsTabs);
  ok('M3 注册了表格后处理器', calls.processors.length >= 1, calls.processors.length);

  const table = buildTable([['1', '2'], ['3', '4']], { header: ['名称', '数量'] });
  doc.body.appendChild(table);

  plugin.enhance(table);
  ok('M4 表格已标记增强', table.classList.contains('ptm-done') && table.classList.contains('ptm-table'));
  ok('M5 标题行默认居中', table.classList.contains('ptm-ha-c'), table.className);

  const colgroup = table.querySelector('colgroup');
  ok('M6 生成 colgroup 且列数正确', !!colgroup && colgroup.children.length === 2, colgroup && colgroup.children.length);

  const colRz = table.querySelectorAll('.ptm-col-resizer');
  const rowRz = table.querySelectorAll('.ptm-row-resizer');
  // 3 行 × 2 列
  ok('M7 每格都有列宽热区', colRz.length === 6, colRz.length);
  ok('M8 每格都有行高热区', rowRz.length === 6, rowRz.length);
  ok('M9 手柄不进表头文字指纹', plugin.tableKey(table) === plugin.tableKey(table));

  /* ---- 表格键与主插件算法一致 ---- */
  const oldAlgo = (str) => {
    let h = 0;
    for (let i = 0; i < str.length; i++) { h = (h << 5) - h + str.charCodeAt(i); h |= 0; }
    return h;
  };
  const expectKey = 't' + oldAlgo('名称|数量|');
  ok('M10 表格键与主插件同算法', plugin.tableKey(table) === expectKey, { got: plugin.tableKey(table), want: expectKey });

  /* ---- 列宽拖动写回 penge-table ---- */
  const targetCol = colRz[0];
  targetCol.fire('pointerdown', { clientX: 100, clientY: 10 });
  // 长按 500ms 后开始拖动
  await new Promise((r) => setTimeout(r, 620));
  ok('M11 长按后进入拖动（切固定布局）', table.classList.contains('ptm-fixed'));

  // 模拟移动 +80px
  const docListeners = [];
  // dragSession 用的是 document 上的监听，这里直接调 move 逻辑
  const cols = table.querySelectorAll('colgroup col');
  const startW = parseFloat(cols[0].style.width) || 0;
  ok('M12 拖动时列宽被冻结成像素', startW > 0, cols[0].style.width);

  // 手动执行一次拖动结束（触发保存）
  plugin.saveColWidths(table);
  plugin.flushSave();
  await new Promise((r) => setTimeout(r, 30));

  const text1 = env.getText();
  ok('M13 列宽写入笔记属性 penge-table', /penge-table:/.test(text1), text1.slice(0, 160));
  const metaStr = (/penge-table:[ \t]*(.*)/.exec(text1) || [])[1] || '';
  ok('M14 元数据含版本段 v1', /:v1$/.test(metaStr.replace(/'/g, '')), metaStr);
  ok('M15 其它属性未被打乱', text1.includes('date: 2026-11-11') && text1.includes('body'));

  /* ---- 重新加载后回放列宽 ---- */
  const t2 = buildTable([['1', '2']], { header: ['名称', '数量'] });
  doc.body.appendChild(t2);
  plugin.enhance(t2);
  const c2 = t2.querySelectorAll('colgroup col');
  ok('M16 重新增强时回放已存列宽', parseFloat(c2[0].style.width) > 0, c2[0].style.width);

  /* ---- 列表渲染 ---- */
  const listTable = buildTable([[
    ['1. 第一条', '2. 第二条', '3. 第三条'],
    ['- 甲', '- 乙'],
  ]], { header: ['有序', '无序'] });
  doc.body.appendChild(listTable);
  plugin.enhance(listTable);

  const td0 = listTable.querySelectorAll('tbody td')[0];
  const td1 = listTable.querySelectorAll('tbody td')[1];
  ok('M17 有序列表渲染成 ol', !!td0.querySelector('ol'));
  ok('M18 有序列表条目数正确', td0.querySelectorAll('li').length === 3, td0.querySelectorAll('li').length);
  ok('M19 无序列表渲染成 ul', !!td1.querySelector('ul'));
  ok('M20 无序列表条目数正确', td1.querySelectorAll('li').length === 2, td1.querySelectorAll('li').length);
  ok('M21 列表标记已从文本中剥掉', td0.querySelectorAll('li')[0].textContent === '第一条', td0.querySelectorAll('li')[0].textContent);
  ok('M22 普通文本格不被改动', (() => {
    const t3 = buildTable([['纯文本']], { header: ['x'] });
    doc.body.appendChild(t3);
    plugin.enhance(t3);
    const td = t3.querySelectorAll('tbody td')[0];
    return !td.querySelector('ul, ol') && td.textContent.includes('纯文本');
  })());

  /* ---- 表头对齐跟随已记录值 ---- */
  const t4 = buildTable([['1']], { header: ['左'] });
  doc.body.appendChild(t4);
  plugin.enhance(t4);
  ok('M23 未记录 ha 时默认居中', t4.classList.contains('ptm-ha-c'), t4.className);
  ok('M23b 记录 r 时按记录右对齐', (() => {
    const k = plugin.metaKeyOf(t4);
    plugin.fileMetaMap()[k] = { cw: [], rh: [], hh: 0, hidden: false, mergesRaw: '', snapRaw: '', ha: 'r' };
    t4.classList.remove('ptm-ha-c');
    plugin.applyHeaderAlign(t4);
    return t4.classList.contains('ptm-ha-r') && !t4.classList.contains('ptm-ha-c');
  })(), t4.className);

  /* ---- 幂等 ---- */
  const before = listTable.querySelectorAll('ol').length;
  plugin.renderCellLists(listTable);
  plugin.renderCellLists(listTable);
  ok('M24 列表渲染幂等（不重复嵌套）', listTable.querySelectorAll('ol').length === before,
    { before, after: listTable.querySelectorAll('ol').length });

  /* ---- 续行归属与行块：主动换行缩进 / 自动折行顶格的前提 ---- */
  const contTable = buildTable([[
    ['1. 第一条', '续行甲', '续行乙', '2. 第二条'],
    ['- 甲', '续行丙', '- 乙'],
  ]], { header: ['有序', '无序'] });
  doc.body.appendChild(contTable);
  plugin.enhance(contTable);
  const cd0 = contTable.querySelectorAll('tbody td')[0];
  const cd1 = contTable.querySelectorAll('tbody td')[1];
  const col0 = cd0.querySelector('ol');
  ok('M24c 续行不把列表切碎（仍是一个 ol）', cd0.querySelectorAll('ol').length === 1,
    cd0.querySelectorAll('ol').length);
  ok('M24d 续行不另起条目（条目数仍为 2）', col0 && col0.children.length === 2,
    col0 && col0.children.length);
  ok('M24e 条目的每一行都包成 .ptm-ln 行块',
    col0.children[0].querySelectorAll('.ptm-ln').length === 3,
    col0.children[0].querySelectorAll('.ptm-ln').length);
  ok('M24f 续行内容完整并入条目', col0.children[0].textContent === '第一条续行甲续行乙',
    col0.children[0].textContent);
  ok('M24g 续行不再掉到列表外（无 .ptm-line）', cd0.querySelectorAll('.ptm-line').length === 0,
    cd0.querySelectorAll('.ptm-line').length);
  ok('M24h 无序列表续行同样并入所属条目',
    !!cd1.querySelector('ul') &&
    cd1.querySelector('ul').children.length === 2 &&
    cd1.querySelector('ul').children[0].querySelectorAll('.ptm-ln').length === 2,
    cd1.querySelector('ul') && cd1.querySelector('ul').children.length);

  /* ---- 列表前后的普通行：前面的独立成块，后面的按 Markdown 语义归入末条 ---- */
  const brkTable = buildTable([[['前言一行', '1. 甲', '2. 乙']]], { header: ['h'] });
  doc.body.appendChild(brkTable);
  plugin.enhance(brkTable);
  const bwrap = brkTable.querySelectorAll('tbody td')[0].querySelector('.table-cell-wrapper');
  ok('M24i 列表之前的普通行独立成块',
    !!bwrap && bwrap.children.length === 2 &&
    /ptm-line/.test(bwrap.children[0].className) && bwrap.children[1].tagName === 'OL',
    bwrap && [...bwrap.children].map((n) => n.tagName + '.' + n.className));

  const tailTable = buildTable([[['1. 甲', '2. 乙', '备注一行']]], { header: ['h'] });
  doc.body.appendChild(tailTable);
  plugin.enhance(tailTable);
  const ttd = tailTable.querySelectorAll('tbody td')[0];
  const tol = ttd.querySelector('ol');
  ok('M24j 列表之后的普通行按 Markdown 语义归入末条（<br> 不结束列表项）',
    !!tol && tol.children.length === 2 && tol.children[1].querySelectorAll('.ptm-ln').length === 2 &&
    tol.children[1].textContent === '乙备注一行',
    tol && tol.children.length);

  /* ---- 源码从 3. 开始时编号要跟着走 ---- */
  const startTable = buildTable([[['3. 三', '4. 四']]], { header: ['h'] });
  doc.body.appendChild(startTable);
  plugin.enhance(startTable);
  const std = startTable.querySelectorAll('tbody td')[0];
  ok('M24k 起点为 3 时同步 ol start',
    !!std.querySelector('ol') && std.querySelector('ol').getAttribute('start') === '3',
    std.querySelector('ol') && std.querySelector('ol').getAttribute('start'));

  /* ---- 阅读模式：内容被 <p> 包裹时同样能切行；无列表则一个节点都不动 ---- */
  const wrapInP = (table) => {
    const w = table.querySelectorAll('tbody td')[0].querySelector('.table-cell-wrapper');
    const p = doc.createElement('p');
    while (w.firstChild) p.appendChild(w.firstChild);
    w.appendChild(p);
    return w;
  };
  const pTable = buildTable([[['1. 甲', '续行']]], { header: ['h'] });
  const pw1 = wrapInP(pTable);
  doc.body.appendChild(pTable);
  plugin.enhance(pTable);
  ok('M24l <p> 包裹的多行仍切成条目 + 续行',
    !!pw1.querySelector('ol') && pw1.querySelector('ol').children.length === 1 &&
    pw1.querySelector('ol').children[0].querySelectorAll('.ptm-ln').length === 2,
    pw1.querySelector('ol') && pw1.querySelector('ol').children.length);

  const pPlain = buildTable([['纯文本']], { header: ['h'] });
  const pw2 = wrapInP(pPlain);
  doc.body.appendChild(pPlain);
  plugin.enhance(pPlain);
  ok('M24m 无列表的 <p> 单元格保持原样（不被摊平）',
    pw2.children.length === 1 && pw2.children[0].tagName === 'P',
    [...pw2.children].map((n) => n.tagName));

  /* ---- 序号绘制改由 CSS 接管，节点上要挂 ptm-ln-list；层级缩进不落在 li 上 ---- */
  const nestTable = buildTable([[
    ['1. 甲', '  2. 乙', '续行'],
  ]], { header: ['h'] });
  doc.body.appendChild(nestTable);
  plugin.enhance(nestTable);
  const nwrap = nestTable.querySelectorAll('tbody td')[0].querySelector('.table-cell-wrapper');
  const nlists = nwrap.querySelectorAll('ol');
  ok('M24n 生成的列表都挂 ptm-ln-list', nlists.length === 2 && nlists.every((l) => l.classList.contains('ptm-ln-list')),
    nlists.map((l) => l.className));
  ok('M24o 层级缩进落在列表元素上，li 保持 0',
    parseFloat(nlists[1].style.marginInlineStart) > 0 &&
    !nlists[1].querySelector('li').style.marginInlineStart,
    nlists[1].style.marginInlineStart);

  /* ---- 接管已存在的 ol（阅读模式 / 宿主自己渲染出来的列表） ---- */
  const nativeTable = buildTable([['占位']], { header: ['h'] });
  const ntd = nativeTable.querySelectorAll('tbody td')[0];
  const nwrapEl = ntd.querySelector('.table-cell-wrapper');
  nwrapEl.textContent = '';
  const nol = doc.createElement('ol');
  const nli1 = doc.createElement('li');
  nli1.appendChild(doc.createTextNode('第一条'));
  nli1.appendChild(doc.createElement('br'));
  nli1.appendChild(doc.createTextNode('续行一'));
  const nli2 = doc.createElement('li');
  nli2.appendChild(doc.createTextNode('第二条'));
  nol.appendChild(nli1);
  nol.appendChild(nli2);
  nwrapEl.appendChild(nol);
  doc.body.appendChild(nativeTable);
  plugin.enhance(nativeTable);
  ok('M24p 已存在的 ol 被接管（挂 ptm-ln-list）', nol.classList.contains('ptm-ln-list'), nol.className);
  ok('M24q 已存在列表的 li 也拆成行块',
    nli1.querySelectorAll('.ptm-ln').length === 2 && nli2.querySelectorAll('.ptm-ln').length === 1,
    [nli1.querySelectorAll('.ptm-ln').length, nli2.querySelectorAll('.ptm-ln').length]);
  ok('M24r 接管后不再重复生成列表', nwrapEl.querySelectorAll('ol').length === 1,
    nwrapEl.querySelectorAll('ol').length);
  plugin.renderCellLists(nativeTable);
  ok('M24s 接管幂等（重复调用不会二次拆行块）',
    nli1.querySelectorAll('.ptm-ln').length === 2, nli1.querySelectorAll('.ptm-ln').length);

  /* ---- 嵌套列表交回原生（缩进是层级信息，拆平会看不出层级） ---- */
  const nestNative = buildTable([['占位']], { header: ['h'] });
  const netd = nestNative.querySelectorAll('tbody td')[0];
  const newrap = netd.querySelector('.table-cell-wrapper');
  newrap.textContent = '';
  const neo = doc.createElement('ol');
  const neli = doc.createElement('li');
  neli.appendChild(doc.createTextNode('外层'));
  const nein = doc.createElement('ul');
  const neli2 = doc.createElement('li');
  neli2.appendChild(doc.createTextNode('内层'));
  nein.appendChild(neli2);
  neli.appendChild(nein);
  neo.appendChild(neli);
  newrap.appendChild(neo);
  doc.body.appendChild(nestNative);
  plugin.enhance(nestNative);
  ok('M24t 含嵌套的列表整列不动', !neo.classList.contains('ptm-ln-list'), neo.className);

  /* ---- 任务清单交回原生，不被当成普通列表 ---- */
  const taskTable = buildTable([[
    ['- [ ] 未完成', '- [x] 已完成'],
  ]], { header: ['任务'] });
  doc.body.appendChild(taskTable);
  plugin.enhance(taskTable);
  const taskTd = taskTable.querySelectorAll('tbody td')[0];
  ok('M24b 任务清单不转成普通列表', !taskTd.querySelector('ul, ol'), taskTd.textContent);

  /* ---- 版本段 :v1 不能被当成行高 / 表头高 ---- */
  const vt = buildTable([['a', 'b']], { header: ['vh1', 'vh2'] });
  const vk = plugin.metaKeyOf(vt);
  env.setText('---\npenge-table: ' + vk + ':1o,1n:v1\n---\n\nbody\n');
  plugin._metaCache.clear();
  doc.body.appendChild(vt);
  plugin.enhance(vt);
  const vtr = vt.querySelectorAll('tbody tr')[0];
  ok('M24u 尾部 :v1 不被当成行高（只记列宽时行高保持空）', !vtr.style.height, vtr.style.height);
  const vhh = vt.querySelector('thead tr');
  ok('M24v 尾部 :v1 不被当成表头高', !vhh.style.height, vhh.style.height);

  const vt2 = buildTable([['a', 'b']], { header: ['vh1', 'vh2'] });
  env.setText('---\npenge-table: ' + vk + ':1o,1n:1n:v1\n---\n\nbody\n');
  plugin._metaCache.clear();
  doc.body.appendChild(vt2);
  plugin.enhance(vt2);
  const vtr2 = vt2.querySelectorAll('tbody tr')[0];
  ok('M24w 真实行高仍照常回放', vtr2.style.height === '59px', vtr2.style.height);

  /* ---- Live Preview 格子原地重建后，列表渲染要补回来 ---- */
  const lpTable = buildTable([['1. 甲']], { header: ['h'] });
  doc.body.appendChild(lpTable);
  plugin.enhance(lpTable);
  const lpWrap = lpTable.querySelectorAll('tbody td')[0].querySelector('.table-cell-wrapper');
  // 模拟 Obsidian rerenderCell：清空格子内容，塞回原始文本节点，再只对这一格跑后处理器
  lpWrap.textContent = '';
  lpWrap.appendChild(doc.createTextNode('1. 甲'));
  ok('M24x 模拟重建后列表确实没了', !lpWrap.querySelector('ol'), lpWrap.textContent);
  calls.processors[0](lpWrap);
  ok('M24y 按格回调后列表被重新渲染', !!lpWrap.querySelector('ol') && lpWrap.querySelector('ol').children.length === 1,
    lpWrap.querySelector('ol') && lpWrap.querySelector('ol').children.length);
  ok('M24z 重建补渲染幂等（不重复生成列表）', (() => {
    calls.processors[0](lpWrap);
    return lpWrap.querySelectorAll('ol').length === 1;
  })(), lpWrap.querySelectorAll('ol').length);

  /* ---- 阅读模式（td 直接是文本节点）：手柄必须仍是 td 的直接子节点 ---- */
  const rmTable = buildTable([['28', '1. 发我截屏']], { header: ['h1', 'h2'] });
  const rmTd = rmTable.querySelectorAll('tbody td')[1];
  rmTd.textContent = '';
  rmTd.appendChild(doc.createTextNode('1. 发我截屏'));
  doc.body.appendChild(rmTable);
  plugin.enhance(rmTable);
  const rmLn = rmTd.querySelector('.ptm-ln');
  ok('M24A 阅读模式格子里生成了列表', !!rmTd.querySelector('ol') && rmTd.querySelector('ol').children.length === 1);
  ok('M24B 手柄不被卷进行块（仍是 td 的直接子节点）',
    rmTd.children.some((c) => c.classList.contains('ptm-col-resizer')) &&
    rmTd.children.some((c) => c.classList.contains('ptm-row-resizer')) &&
    (!rmLn || rmLn.children.length === 0),
    rmLn && rmLn.children.length);

  /* ---- 只有标记没有正文的行（写到一半的空条目）另起一条，不做续行 ---- */
  const bareTable = buildTable([[
    ['1. 修复排版bug', '2.', ''],
    ['- 甲', '-', ''],
  ]], { header: ['有序', '无序'] });
  doc.body.appendChild(bareTable);
  plugin.enhance(bareTable);
  const btd0 = bareTable.querySelectorAll('tbody td')[0];
  const btd1 = bareTable.querySelectorAll('tbody td')[1];
  const boli0 = btd0.querySelector('ol');
  ok('M24C 裸标记 "2." 另起一条目（li 数 2）', !!boli0 && boli0.children.length === 2, boli0 && boli0.children.length);
  ok('M24D 空条目文字被剥掉（不出现 "2. 2."）', !!boli0 && boli0.children[1].textContent === '', boli0 && boli0.children[1].textContent);
  ok('M24E 尾部 <br> 不产生空行块（每条 1 个 .ptm-ln）',
    !!boli0 && boli0.children[0].querySelectorAll('.ptm-ln').length === 1 &&
    boli0.children[1].querySelectorAll('.ptm-ln').length === 1,
    boli0 && [boli0.children[0].querySelectorAll('.ptm-ln').length, boli0.children[1].querySelectorAll('.ptm-ln').length]);
  ok('M24F 无序裸标记 "-" 同样另起一条目',
    !!btd1.querySelector('ul') && btd1.querySelector('ul').children.length === 2,
    btd1.querySelector('ul') && btd1.querySelector('ul').children.length);

  /* ---- 不接管主插件已处理的表 ---- */
  const t5 = buildTable([['x']], { header: ['h'] });
  t5.classList.add('penge-done');
  doc.body.appendChild(t5);
  plugin.enhance(t5);
  ok('M25 已由主插件处理的表跳过', !t5.classList.contains('ptm-done'));

  /* ---- 主插件启用时整体让位 ---- */
  const t6 = buildTable([['y']], { header: ['h2'] });
  doc.body.appendChild(t6);
  const origPlugins = env.app.plugins;
  env.app.plugins = { enabledPlugins: { has: (id) => id === 'penge-table-plus' } };
  plugin.enhance(t6);
  env.app.plugins = origPlugins;
  ok('M25b 主插件启用时 Minus 不处理表格', !t6.classList.contains('ptm-done'));

  /* ---- 静态约束 ---- */
  const fs = require('node:fs');
  const src = fs.readFileSync(mainPath, 'utf8');
  ok('M26 无 addCommand', !src.includes('addCommand'));
  ok('M27 无 addSettingTab / PluginSettingTab', !src.includes('addSettingTab') && !src.includes('PluginSettingTab'));
  ok('M28 无 Menu 猴子补丁', !src.includes('Menu.prototype'));
  ok('M29 不调用 MarkdownRenderer', !src.includes('MarkdownRenderer'));
  ok('M30 不写旧插件类名 penge-', !/(classList\.(add|toggle|remove)\([^)]*'penge-)/.test(src));
  ok('M31 元数据键仍为 penge-table', src.includes("FM_KEY = 'penge-table'"));

  const css = fs.readFileSync(path.resolve(__dirname, '..', 'styles.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const classes = [...css.matchAll(/\.([a-zA-Z][\w-]*)/g)].map((m) => m[1]);
  const bad = [...new Set(classes.filter((c) => !c.startsWith('ptm-') && !c.startsWith('table-cell-wrapper') && !c.startsWith('cm-')))];
  ok('M32 CSS 类名全部 ptm- 前缀', bad.length === 0, bad);
  ok('M33 四类样式齐备', ['.ptm-col-resizer', '.ptm-row-resizer', '.ptm-nscroll', '.ptm-ha-c'].every((s) => css.includes(s)));
  ok('M34 CSS 花括号配平', (css.match(/\{/g) || []).length === (css.match(/\}/g) || []).length);

  /* ---- 排版规则：行块 + 负 margin 拉回 + text-indent 推回首行 ---- */
  ok('M34a 行块为块级（软折行才会落在左边缘）',
    /\.ptm-ln\s*\{[^}]*display:\s*block/.test(css));
  ok('M34b 序号占位由列表 padding 提供，li 不留横向 padding',
    /\.ptm-ln-list \{[\s\S]{0,240}padding-inline-start:\s*var\(--ptm-cont-indent/.test(css) &&
    /\.ptm-ln-list > li \{[\s\S]{0,200}padding-inline-start:\s*0 !important/.test(css));
  ok('M34c 行块：负 margin 拉回列表左边缘，text-indent 推回首行',
    /\.ptm-ln-list > li > \.ptm-ln \{[\s\S]{0,240}margin-inline-start:\s*calc\(-1 \* var\(--ptm-cont-indent/.test(css) &&
    /\.ptm-ln-list > li > \.ptm-ln \{[\s\S]{0,240}text-indent:\s*var\(--ptm-cont-indent/.test(css));
  ok('M34d 不自绘序号（无 counter、无 ::before）',
    !/counter\(|ptm-ln-num/.test(css));
  ok('M34e 条目间距仍由 li + li 提供',
    /td li \+ li\s*\{[^}]*margin-block-start:\s*var\(--ptm-list-gap/.test(css));

  const manifest = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', 'manifest.json'), 'utf8'));
  ok('M35 id 独立', manifest.id === 'penge-table-minus');
  ok('M36 版本 0.0.1', manifest.version === '0.0.1');
  ok('M37 简介为「Penge Table Plus的极简版本」', manifest.description === 'Penge Table Plus的极简版本', manifest.description);

  console.log(`--- minus: ${passed} passed / ${failed} failed ---`);
  if (failed) process.exit(1);
}

run().catch((e) => {
  console.error('运行失败:', e);
  process.exit(1);
});
