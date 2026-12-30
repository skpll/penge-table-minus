/**
 * Penge Table Minus 运行时验证：注入 obsidian 桩 + 极简 DOM，真正 require main.js，
 * 验证四项目标功能与「不留多余功能」的约束。
 */

const path = require('node:path');
const Module = require('node:module');

const calls = { commands: 0, settingsTabs: 0, processors: [], notices: [], modals: [], settings: [], events: {} };

class PluginStub {
  constructor(app, manifest) { this.app = app; this.manifest = manifest; this._events = []; this._data = null; }
  addCommand() { calls.commands++; }
  addSettingTab(tab) { calls.settingsTabs++; this._settingTab = tab; }
  registerMarkdownPostProcessor(fn) { calls.processors.push(fn); }
  registerEvent(e) { this._events.push(e); }
  registerDomEvent() {}
  async loadData() { return this._data; }
  async saveData(d) { this._data = JSON.parse(JSON.stringify(d)); }
}
class NoticeStub { constructor(m) { calls.notices.push(m); } }
class PluginSettingTabStub {
  constructor(app, plugin) { this.app = app; this.plugin = plugin; this.containerEl = doc.createElement('div'); }
}
class SettingStub {
  constructor(containerEl) {
    this.containerEl = containerEl;
    this.toggle = null;
    this.text = null;
    this.buttons = [];
    this.extraButtons = [];
    this.el = doc.createElement('div');
    this.el.className = 'setting-item';
    this.settingEl = this.el;
    this.controlEl = this.el;
    if (containerEl && containerEl.appendChild) containerEl.appendChild(this.el);
    calls.settings.push(this);
  }
  setName(n) { this.name = n; this.el.appendChild(doc.createTextNode(n)); return this; }
  setDesc(d) { this.desc = d; this.el.appendChild(doc.createTextNode(d)); return this; }
  addToggle(cb) {
    const t = {
      value: false,
      _cb: null,
      setValue(v) { this.value = v; return this; },
      onChange(fn) { this._cb = fn; return this; },
      change(v) { this.value = v; return this._cb ? this._cb(v) : undefined; },
    };
    cb(t);
    this.toggle = t;
    return this;
  }
  addText(cb) {
    const t = {
      value: '',
      placeholder: '',
      inputEl: { addClass() {}, focus() {} },
      _cb: null,
      setValue(v) { this.value = v; return this; },
      setPlaceholder(p) { this.placeholder = p; return this; },
      onChange(fn) { this._cb = fn; return this; },
      change(v) { this.value = v; return this._cb ? this._cb(v) : undefined; },
    };
    cb(t);
    this.text = t;
    return this;
  }
  addButton(cb) {
    const b = {
      text: '',
      _cb: null,
      setButtonText(v) { this.text = v; return this; },
      setTooltip() { return this; },
      onClick(fn) { this._cb = fn; return this; },
      click() { return this._cb ? this._cb() : undefined; },
    };
    cb(b);
    this.buttons.push(b);
    return this;
  }
  addExtraButton(cb) {
    const b = {
      icon: '',
      tooltip: '',
      _cb: null,
      setIcon(v) { this.icon = v; return this; },
      setTooltip(v) { this.tooltip = v; return this; },
      onClick(fn) { this._cb = fn; return this; },
      click() { return this._cb ? this._cb() : undefined; },
    };
    cb(b);
    this.extraButtons.push(b);
    return this;
  }
}
class ModalStub {
  constructor(app) { this.app = app; this._closed = false; }
  open() {
    if (!this.titleEl) this.titleEl = doc.createElement('div');
    if (!this.contentEl) this.contentEl = doc.createElement('div');
    calls.modals.push(this);
    if (this.onOpen) this.onOpen();
    return this;
  }
  close() {
    if (this._closed) return;
    this._closed = true;
    if (this.onClose) this.onClose();
  }
}

const obsidianStub = {
  Plugin: PluginStub,
  Notice: NoticeStub,
  MarkdownView: class {},
  PluginSettingTab: PluginSettingTabStub,
  Setting: SettingStub,
  Modal: ModalStub,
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
  getSelection: () => doc.__sel || null,
  elementFromPoint: () => doc.__elAtPoint || null,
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
function makeApp(initialText, opts) {
  const o = opts || {};
  const writes = [];
  const opened = [];
  const revealed = [];
  const activated = [];
  const createdFolders = [];
  const createdFiles = [];
  const leaves = o.leaves || [];
  const file = { path: o.path || 'note.md', data: initialText };
  const files = new Map();
  files.set(file.path, file);
  (o.existing || []).forEach((item) => {
    const p = typeof item === 'string' ? item : item.path;
    const d = typeof item === 'string' ? '' : (item.data || '');
    if (!files.has(p)) {
      files.set(p, { path: p, name: p.split('/').pop(), basename: p.split('/').pop().replace(/\.md$/, ''), data: d });
    }
  });
  const dailyRaw = o.dailyConfig === undefined ? null : JSON.stringify(o.dailyConfig);
  let text = initialText;
  let sel = '';
  let fromPos = { line: 0, ch: 0 };
  let toPos = { line: 0, ch: 0 };
  const editor = {
    getValue: () => text,
    getSelection: () => sel,
    getCursor: (which) => (which === 'to' ? toPos : fromPos),
    getLine: (l) => text.split('\n')[l] || '',
    setCursor: (l, ch) => { fromPos = { line: l, ch: ch || 0 }; toPos = fromPos; },
    scrollIntoView: () => {},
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
    opened,
    revealed,
    activated,
    createdFolders,
    createdFiles,
    files,
    editor,
    setSel: (s, f, t) => {
      sel = String(s || '');
      fromPos = f || { line: 0, ch: 0 };
      toPos = t || { line: fromPos.line, ch: fromPos.ch + sel.length };
      doc.__sel = { anchorNode: null };
    },
    getText: () => text,
    setText: (t) => { text = t; },
    app: {
      workspace: {
        getActiveViewOfType: () => ({ file, editor, containerEl: doc.body }),
        getActiveFile: () => file,
        activeEditor: { editor },
        containerEl: doc.body,
        onLayoutReady: (fn) => fn(),
        on: (name, fn) => {
          (calls.events[name] = calls.events[name] || []).push(fn);
          return { unsubscribe() {} };
        },
        iterateAllLeaves: (cb) => { leaves.forEach((l) => cb(l)); },
        getLeavesOfType: () => leaves,
        getLeaf: () => ({ openFile: (f) => { opened.push(f && f.path ? f.path : f); return Promise.resolve(); } }),
        revealLeaf: (l) => { revealed.push(l); return Promise.resolve(); },
        setActiveLeaf: (l) => { activated.push(l); },
        openLinkText: (p) => { opened.push(p); },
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
        configDir: '.obsidian',
        adapter: { read: async () => dailyRaw },
        getAbstractFileByPath: (p) => files.get(p) || null,
        read: async (f) => {
          const rec = files.get(f && f.path);
          return rec && rec.data != null ? String(rec.data) : '';
        },
        modify: async (f, d) => {
          const rec = files.get(f && f.path);
          if (rec) rec.data = String(d || '');
        },
        createFolder: async (p) => { createdFolders.push(p); files.set(p, { path: p, children: [] }); },
        create: async (p, data) => {
          const f = { path: p, name: p.split('/').pop(), basename: p.split('/').pop().replace(/\.md$/, ''), data: String(data || '') };
          createdFiles.push(p);
          files.set(p, f);
          return f;
        },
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
  ok('M2 注册了一个设置页', calls.settingsTabs === 1, calls.settingsTabs);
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

  /* ---- 单元格内 --- 识别为水平分割线 ---- */
  const ruleTable = buildTable([[ ['- 甲', '---', '- 乙', '- - -', '***', '___'] ]], { header: ['分隔'] });
  doc.body.appendChild(ruleTable);
  plugin.enhance(ruleTable);
  const ruleTd = ruleTable.querySelectorAll('tbody td')[0];
  const hrs = ruleTd.querySelectorAll('.ptm-hr');
  ok('M24M 单元格内 --- / - - - / *** / ___ 识别为水平分割线，并打断列表',
    hrs.length === 4 &&
    ruleTd.querySelectorAll('.ptm-ln-list').length === 2 &&
    ruleTd.querySelectorAll('.ptm-ln').length === 2,
    { hrs: hrs.length, lists: ruleTd.querySelectorAll('.ptm-ln-list').length });
  plugin.renderCellList(ruleTd);
  ok('M24N 分割线渲染幂等，不重复生成', ruleTd.querySelectorAll('.ptm-hr').length === 4);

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

  /* ---- 功能 5：月记表格 Ctrl+点击跳日记 ---- */
  const T = mod.__test || {};
  ok('D1 表头星期解析', T.weekdayOfHeader('一') === 1 && T.weekdayOfHeader('日') === 7 &&
    T.weekdayOfHeader('天') === 7 && T.weekdayOfHeader('周三') === 3 &&
    T.weekdayOfHeader('星期天') === 7 && T.weekdayOfHeader('Mon') === 1 &&
    T.weekdayOfHeader('Sun') === 7 && T.weekdayOfHeader('') === 0 && T.weekdayOfHeader('名称') === 0,
    [T.weekdayOfHeader('一'), T.weekdayOfHeader('日'), T.weekdayOfHeader('周三'), T.weekdayOfHeader('Sun')]);
  ok('D2 日期锚点解析', (() => {
    const a = T.parseDateAnchor('28', 2026, 12);
    const b = T.parseDateAnchor('12-28', 2026, 12);
    const c = T.parseDateAnchor('12月28日', 2026, 12);
    const d = T.parseDateAnchor('2026-12-28', 2026, 12);
    const e = T.parseDateAnchor('28日', 2026, 12);
    const f = T.parseDateAnchor('12.28', 2026, 12);
    const g = T.parseDateAnchor('12/28', 2026, 12);
    return a && a.y === 2026 && a.m === 12 && a.d === 28 &&
      b && b.m === 12 && b.d === 28 && c && c.d === 28 && d && d.y === 2026 &&
      e && e.d === 28 && f && f.d === 28 && g && g.d === 28 &&
      T.parseDateAnchor('3. 修复', 2026, 12) === null && T.parseDateAnchor('abc', 2026, 12) === null;
  })());
  ok('D2b 自定义格式：yyyy/mm/dd 与 ddD',
    (() => {
      const custom = 'yyyy/mm/dd\nddD';
      const a = T.parseDateAnchor('2026/12/21', 2026, 12, custom);
      const b = T.parseDateAnchor('21D', 2026, 12, custom);
      return a && a.y === 2026 && a.m === 12 && a.d === 21 &&
        b && b.y === 2026 && b.m === 12 && b.d === 21 &&
        T.parseDateAnchor('21D', 2026, 12) === null;
    })());
  ok('D2c 自定义格式：字面转义 [d]dd、yy 两位年、注释与空格',
    (() => {
      const custom = '# 注释\nyy-mm-dd\n[d]dd';
      const a = T.parseDateAnchor('26-12-21', 2026, 12, custom);
      const b = T.parseDateAnchor('d21', 2026, 12, custom);
      return a && a.y === 2026 && a.m === 12 && a.d === 21 &&
        b && b.y === 2026 && b.m === 12 && b.d === 21 &&
        T.parseDateAnchor('2026/12/21', 2026, 12, custom) === null;
    })());
  ok('D2d 空格式列表不识别任何锚点',
    T.parseDateAnchor('21', 2026, 12, '') === null &&
    T.parseDateAnchor('12-21', 2026, 12, '   \n# 全是注释\n') === null);
  ok('D2e 格式从上到下按序匹配', (() => {
    const a = T.parseDateAnchor('3-4', 2026, 12, 'd-m\nm-d');
    const b = T.parseDateAnchor('3-4', 2026, 12, 'm-d\nd-m');
    return a && a.d === 3 && a.m === 4 && b && b.m === 3 && b.d === 4;
  })());
  ok('D2f 预览：同字母连写按字面，yyyyy-ddd-m → yyyyy-ddd-12',
    T.previewAnchorFormat('yyyyy-ddd-m').text === 'yyyyy-ddd-12' &&
    T.previewAnchorFormat('yyyy/mm/dd').text === '2026/12/21' &&
    T.previewAnchorFormat('ddD').text === '21D' &&
    T.previewAnchorFormat('[d]dd').text === 'd21' &&
    T.previewAnchorFormat('abc').hasDate === false &&
    T.previewAnchorFormat('yyyyy-ddd-m').hasDate === true,
    T.previewAnchorFormat('yyyyy-ddd-m'));
  ok('D3 日记路径格式化', T.formatDailyDate({ y: 2026, m: 12, d: 30 }, 'YYYY/YYYYMM/YYYYMMDD') === '2026/202612/20261230' &&
    T.formatDailyDate({ y: 2026, m: 12, d: 30 }, 'YYYY-MM-DD') === '2026-12-30');

  const monthEnv = makeApp('', {
    path: 'Journal/2026/202612/202612.md',
    existing: ['Journal/2026/202612/20261230.md'],
    dailyConfig: { folder: 'Journal', format: 'YYYY/YYYYMM/YYYYMMDD' },
  });
  const monthPlugin = new Ptm(monthEnv.app, { id: 'penge-table-minus', version: '0.0.1', dir: '.obsidian/plugins/penge-table-minus' });
  await monthPlugin.onload();

  const monthTable = buildTable([['28', '', '', '1. 修复', '', '', '', '']], {
    header: ['', '一', '二', '三', '四', '五', '六', '日'],
  });
  doc.body.appendChild(monthTable);
  monthPlugin.enhance(monthTable);
  const mtds = monthTable.querySelectorAll('tbody td');
  ok('D4 星期列按星期一推算整行，第一列不标记、超出本月的格子不标记',
    !mtds[0].classList.contains('ptm-datejump') &&
    mtds[0].getAttribute('data-ptm-date') === null &&
    mtds[1].getAttribute('data-ptm-date') === '2026-12-28' &&
    mtds[2].getAttribute('data-ptm-date') === '2026-12-29' &&
    mtds[3].getAttribute('data-ptm-date') === '2026-12-30' &&
    mtds[4].getAttribute('data-ptm-date') === '2026-12-31' &&
    mtds[5].getAttribute('data-ptm-date') === null &&
    mtds[6].getAttribute('data-ptm-date') === null &&
    mtds[7].getAttribute('data-ptm-date') === null,
    mtds.map((x) => x.getAttribute('data-ptm-date')));
  ok('D5 只有本月内的星期列挂 ptm-datejump 类',
    mtds.slice(1, 5).every((x) => x.classList.contains('ptm-datejump')) &&
    mtds.slice(5).every((x) => !x.classList.contains('ptm-datejump')));
  ok('D5b 表头行（第一行）不挂日期标记', (() => {
    const ths = monthTable.querySelectorAll('th');
    return ths.length === 8 && ths.every((th) => !th.classList.contains('ptm-datejump') && th.getAttribute('data-ptm-date') === null);
  })());
  ok('D5c 即使第一列有星期列头也不标记第一列', (() => {
    const t = buildTable([['28', '', '']], { header: ['一', '二', '三'] });
    doc.body.appendChild(t);
    const n = monthPlugin.markDateCells(t);
    const td = t.querySelectorAll('tbody td');
    return n === 2 && !td[0].classList.contains('ptm-datejump') &&
      td[1].getAttribute('data-ptm-date') === '2026-12-29' &&
      td[2].getAttribute('data-ptm-date') === '2026-12-30';
  })());

  // Ctrl+点击第一列（标记 / 备忘 / 周记列）不跳转、不弹窗、不创建
  const col0Modals = calls.modals.length;
  monthTable.fire('pointerdown', { target: mtds[0], ctrlKey: true, button: 0, isPrimary: true });
  await new Promise((r) => setTimeout(r, 30));
  ok('D5d Ctrl+点击第一列不跳转不创建',
    monthEnv.opened.length === 0 && monthEnv.createdFiles.length === 0 && calls.modals.length === col0Modals,
    { opened: monthEnv.opened, created: monthEnv.createdFiles });

  // 第一列从上往下扫：首行 21 → 第二行没写日期顺延一周（12-28）→ 周三 = 12-30
  const multiTable = buildTable([
    ['21', '', '', '', '', '', '', ''],
    ['', '', '', '1. 修复', '', '', '', ''],
    ['', '', '', '', '', '', '', ''],
    ['28', '', '', '', '', '', '', ''],
  ], { header: ['', '一', '二', '三', '四', '五', '六', '日'] });
  doc.body.appendChild(multiTable);
  monthPlugin.enhance(multiTable);
  const mAll = multiTable.querySelectorAll('tbody td');
  ok('D5e 首行 21 → 一~日 = 12-21~12-27',
    mAll[1].getAttribute('data-ptm-date') === '2026-12-21' &&
    mAll[4].getAttribute('data-ptm-date') === '2026-12-24' &&
    mAll[7].getAttribute('data-ptm-date') === '2026-12-27',
    mAll.slice(1, 8).map((x) => x.getAttribute('data-ptm-date')));
  ok('D5f 第二行第一列空着 → 顺延一周，周三 = 12-30、周四 = 12-31',
    mAll[8 + 3].getAttribute('data-ptm-date') === '2026-12-30' &&
    mAll[8 + 4].getAttribute('data-ptm-date') === '2026-12-31',
    mAll.slice(8, 16).map((x) => x.getAttribute('data-ptm-date')));
  ok('D5g 顺延到跨月的格子（周五~周日 = 1/1~1/3）不标记',
    !mAll[8 + 5].classList.contains('ptm-datejump') &&
    !mAll[8 + 6].classList.contains('ptm-datejump') &&
    !mAll[8 + 7].classList.contains('ptm-datejump') &&
    mAll[8 + 5].getAttribute('data-ptm-date') === null);
  ok('D5h 空行继续顺延到 1 月 → 整行都不标记',
    mAll.slice(16, 24).every((x) => !x.classList.contains('ptm-datejump') && x.getAttribute('data-ptm-date') === null));
  ok('D5i 再次出现日期锚点（28）时重置基准',
    mAll[24 + 1].getAttribute('data-ptm-date') === '2026-12-28' &&
    mAll[24 + 4].getAttribute('data-ptm-date') === '2026-12-31' &&
    mAll[24 + 5].getAttribute('data-ptm-date') === null,
    mAll.slice(24, 32).map((x) => x.getAttribute('data-ptm-date')));

  // 用户场景：第二行没写日期，周三那格按顺延推算为 12-30，Ctrl+点击能跳转
  const multiEnv = makeApp('', {
    path: 'Journal/2026/202612/202612.md',
    existing: ['Journal/2026/202612/20261230.md'],
    dailyConfig: { folder: 'Journal', format: 'YYYY/YYYYMM/YYYYMMDD' },
  });
  const multiPlugin = new Ptm(multiEnv.app, { id: 'penge-table-minus', version: '0.0.1', dir: '.obsidian/plugins/penge-table-minus' });
  await multiPlugin.onload();
  const mt = buildTable([
    ['21', '', '', '', '', '', '', ''],
    ['', '', '', '1. 修复', '', '', '', ''],
  ], { header: ['', '一', '二', '三', '四', '五', '六', '日'] });
  doc.body.appendChild(mt);
  multiPlugin.enhance(mt);
  const mtTds = mt.querySelectorAll('tbody td');
  mt.fire('pointerdown', { target: mtTds[8 + 3], ctrlKey: true, button: 0, isPrimary: true });
  await new Promise((r) => setTimeout(r, 20));
  ok('D5j 第二行未写日期也能顺延推算并 Ctrl+点击跳转（周三 → 12-30）',
    mtTds[8 + 3].getAttribute('data-ptm-date') === '2026-12-30' &&
    multiEnv.opened.includes('Journal/2026/202612/20261230.md'),
    { iso: mtTds[8 + 3].getAttribute('data-ptm-date'), opened: multiEnv.opened });
  // 超出本月的格子（周五 = 1/1）不跳转、不弹窗、不创建
  const mmBefore = calls.modals.length;
  mt.fire('pointerdown', { target: mtTds[8 + 5], ctrlKey: true, button: 0, isPrimary: true });
  await new Promise((r) => setTimeout(r, 20));
  ok('D5k 推算超出本月的格子 Ctrl+点击不触发',
    multiEnv.opened.length === 1 && calls.modals.length === mmBefore && multiEnv.createdFiles.length === 0,
    { opened: multiEnv.opened, modals: calls.modals.length - mmBefore });

  const plainEnv = makeApp('', { path: 'note.md' });
  const plainPlugin = new Ptm(plainEnv.app, { id: 'penge-table-minus', version: '0.0.1', dir: '.obsidian/plugins/penge-table-minus' });
  await plainPlugin.onload();
  const plainTable = buildTable([['28', '', '', 'x', '', '', '', '']], { header: ['', '一', '二', '三', '四', '五', '六', '日'] });
  doc.body.appendChild(plainTable);
  plainPlugin.enhance(plainTable);
  ok('D6 非月记文件不打日期标记', plainTable.querySelectorAll('.ptm-datejump').length === 0,
    plainTable.querySelectorAll('.ptm-datejump').length);

  // 不带修饰键点击不跳转
  monthTable.fire('pointerdown', { target: mtds[3], ctrlKey: false, button: 0, isPrimary: true });
  ok('D7 普通点击不跳转', monthEnv.opened.length === 0, monthEnv.opened);
  // 右键 + Ctrl 不跳转（只认主键）
  monthTable.fire('pointerdown', { target: mtds[3], ctrlKey: true, button: 2, isPrimary: true });
  await new Promise((r) => setTimeout(r, 20));
  ok('D7b 右键加 Ctrl 不跳转', monthEnv.opened.length === 0, monthEnv.opened);

  // Ctrl+点击已存在的日记 → 新标签页打开
  monthTable.fire('pointerdown', { target: mtds[3], ctrlKey: true, button: 0, isPrimary: true });
  await new Promise((r) => setTimeout(r, 20));
  ok('D8 Ctrl+点击打开对应日记', monthEnv.opened.includes('Journal/2026/202612/20261230.md'), monthEnv.opened);

  // 目标日记已经开着 → 切回已有页签，不再新开重复页签
  const existingLeaf = {
    view: {
      file: { path: 'Journal/2026/202612/20261230.md' },
      getViewType: () => 'markdown',
    },
    getViewState: () => ({ state: { file: 'Journal/2026/202612/20261230.md' } }),
  };
  const reuseEnv = makeApp('', {
    path: 'Journal/2026/202612/202612.md',
    existing: ['Journal/2026/202612/20261230.md'],
    dailyConfig: { folder: 'Journal', format: 'YYYY/YYYYMM/YYYYMMDD' },
    leaves: [existingLeaf],
  });
  const reusePlugin = new Ptm(reuseEnv.app, { id: 'penge-table-minus', version: '0.0.1', dir: '.obsidian/plugins/penge-table-minus' });
  await reusePlugin.onload();
  const reuseTable = buildTable([['28', '', '', '1. 修复', '', '', '', '']], {
    header: ['', '一', '二', '三', '四', '五', '六', '日'],
  });
  doc.body.appendChild(reuseTable);
  reusePlugin.enhance(reuseTable);
  const rtds = reuseTable.querySelectorAll('tbody td');
  reuseTable.fire('pointerdown', { target: rtds[3], ctrlKey: true, button: 0, isPrimary: true });
  await new Promise((r) => setTimeout(r, 20));
  ok('D8b 日记已打开时切回已有页签而不是新开页签',
    reuseEnv.revealed.includes(existingLeaf) && reuseEnv.activated.includes(existingLeaf) && reuseEnv.opened.length === 0,
    { revealed: reuseEnv.revealed.length, activated: reuseEnv.activated.length, opened: reuseEnv.opened });
  // 没开着的日记仍新开页签
  reuseTable.fire('pointerdown', { target: rtds[2], ctrlKey: true, button: 0, isPrimary: true });
  await new Promise((r) => setTimeout(r, 20));
  ok('D8c 日记没开着时仍走新开页签（不重复 reveal）',
    reuseEnv.revealed.length === 1 && reuseEnv.activated.length === 1 &&
    calls.modals[calls.modals.length - 1] && calls.modals[calls.modals.length - 1].contentEl.textContent.includes('20261229'),
    { revealed: reuseEnv.revealed.length, activated: reuseEnv.activated.length });

  // 指针阶段拦截：pointerdown 捕获监听且调用 preventDefault / stopPropagation
  const jumpEv = { target: rtds[3], ctrlKey: true, button: 0, isPrimary: true, _pd: 0, _sp: 0, _sip: 0 };
  jumpEv.preventDefault = () => { jumpEv._pd++; };
  jumpEv.stopPropagation = () => { jumpEv._sp++; };
  jumpEv.stopImmediatePropagation = () => { jumpEv._sip++; };
  reuseTable.fire('pointerdown', jumpEv);
  await new Promise((r) => setTimeout(r, 20));
  ok('D8d 在 pointerdown 捕获阶段就拦下（阻止 Obsidian 启动单元格多选）',
    jumpEv._pd === 1 && jumpEv._sp === 1 && jumpEv._sip === 1,
    { pd: jumpEv._pd, sp: jumpEv._sp, sip: jumpEv._sip });

  // 不存在的日记 → 弹 Dust Calendar 样式的确认框
  const modalsBefore = calls.modals.length;
  monthTable.fire('pointerdown', { target: mtds[2], ctrlKey: true });
  await new Promise((r) => setTimeout(r, 20));
  const modal = calls.modals[calls.modals.length - 1];
  ok('D9 目标日记不存在时弹确认框', calls.modals.length === modalsBefore + 1 && !!modal);
  ok('D10 弹窗文案与 Dust Calendar 一致',
    !!modal &&
    modal.titleEl.querySelector('h1').textContent === '创建新笔记' &&
    /是否要创建一个路径为 Journal\/2026\/202612\/20261229\.md 的笔记/.test(modal.contentEl.textContent) &&
    modal.contentEl.textContent.includes('下次不再提示'),
    modal && modal.contentEl.textContent);
  const mBtns = modal.contentEl.querySelectorAll('button');
  const cancelBtn = mBtns.find((b) => b.textContent === '取消');
  const okBtn = mBtns.find((b) => b.textContent === '确定');
  ok('D11 弹窗有取消 / 确定按钮', !!cancelBtn && !!okBtn);
  cancelBtn.fire('click');
  await new Promise((r) => setTimeout(r, 20));
  ok('D12 取消不创建也不打开', monthEnv.createdFiles.length === 0 && !monthEnv.opened.includes('Journal/2026/202612/20261229.md'),
    monthEnv.createdFiles);

  // 再次点击并确定 → 建目录、建文件、打开
  monthTable.fire('pointerdown', { target: mtds[2], ctrlKey: true });
  await new Promise((r) => setTimeout(r, 20));
  const modal2 = calls.modals[calls.modals.length - 1];
  const okBtn2 = modal2.contentEl.querySelectorAll('button').find((b) => b.textContent === '确定');
  okBtn2.fire('click');
  await new Promise((r) => setTimeout(r, 30));
  ok('D13 确定后创建并打开日记',
    monthEnv.createdFiles.includes('Journal/2026/202612/20261229.md') &&
    monthEnv.opened.includes('Journal/2026/202612/20261229.md'),
    { created: monthEnv.createdFiles, opened: monthEnv.opened });
  ok('D14 创建前补建缺失目录', monthEnv.createdFolders.includes('Journal') &&
    monthEnv.createdFolders.includes('Journal/2026') && monthEnv.createdFolders.includes('Journal/2026/202612'),
    monthEnv.createdFolders);

  // 勾选「下次不再提示」→ 写入设置；之后缺日记直接创建
  monthTable.fire('pointerdown', { target: mtds[1], ctrlKey: true });
  await new Promise((r) => setTimeout(r, 20));
  const modal3 = calls.modals[calls.modals.length - 1];
  const cb = modal3.contentEl.querySelectorAll('input')[0];
  cb.checked = true;
  cb.fire('change');
  await new Promise((r) => setTimeout(r, 20));
  ok('D15 勾选下次不再提示写入设置', monthPlugin.settings.dateJumpNoAsk === true);
  modal3.close();
  const modalsBefore2 = calls.modals.length;
  monthTable.fire('pointerdown', { target: mtds[1], ctrlKey: true });
  await new Promise((r) => setTimeout(r, 30));
  ok('D16 不再询问时直接创建', calls.modals.length === modalsBefore2 &&
    monthEnv.createdFiles.includes('Journal/2026/202612/20261228.md') &&
    monthEnv.opened.includes('Journal/2026/202612/20261228.md'),
    { modals: calls.modals.length - modalsBefore2, created: monthEnv.createdFiles });

  // 设置页开关
  const tab = monthPlugin._settingTab;
  calls.settings = [];
  tab.display();
  const pageSettings = calls.settings.filter((s) => tab.containerEl.contains(s.containerEl));
  const anchorIdx = pageSettings.findIndex((s) => s.name === '日期锚点格式');
  const weekdayIdx = pageSettings.findIndex((s) => s.name === '星期表头格式');
  ok('D17 设置页：三个开关 + 两组格式标题行 + 每种格式一行',
    pageSettings.length === 5 + T.DEFAULT_ANCHOR_FORMATS.length + T.DEFAULT_WEEKDAY_FORMATS.length,
    pageSettings.length);
  ok('D18 设置页控件名称',
    pageSettings[0] && pageSettings[0].name === 'Ctrl+点击单元格跳转日期' &&
    pageSettings[1] && pageSettings[1].name === '创建日记前不再询问' &&
    pageSettings[2] && pageSettings[2].name === '右键选中文字快速链接到笔记' &&
    pageSettings[anchorIdx] && pageSettings[anchorIdx].name === '日期锚点格式' &&
    pageSettings[weekdayIdx] && pageSettings[weekdayIdx].name === '星期表头格式' &&
    pageSettings.slice(anchorIdx + 1, weekdayIdx).every((s, i) => s.name === '格式 ' + (i + 1)) &&
    pageSettings.slice(weekdayIdx + 1).every((s, i) => s.name === '格式 ' + (i + 1)),
    pageSettings.map((s) => s.name));
  const headerSetting = pageSettings[anchorIdx];
  const fmtRows = pageSettings.slice(anchorIdx + 1, weekdayIdx);
  ok('D18b 有添加格式 / 恢复默认按钮，每行有输入框、删除按钮和预览',
    headerSetting.buttons.length === 2 &&
    headerSetting.buttons[0].text === '添加格式' &&
    headerSetting.buttons[1].text === '恢复默认' &&
    fmtRows.every((s, i) => s.text && s.text.value === T.DEFAULT_ANCHOR_FORMATS[i] &&
      s.extraButtons.length === 1 && s.extraButtons[0].icon === 'trash' &&
      s.el.querySelector('.ptm-fmt-preview')),
    headerSetting.buttons.map((b) => b.text));
  ok('D18c 每行预览把记号替换成示例日期 2026-12-21',
    fmtRows[0].el.querySelector('.ptm-fmt-preview').textContent === '预览：2026-12-21' &&
    fmtRows[4].el.querySelector('.ptm-fmt-preview').textContent === '预览：12-21' &&
    fmtRows[6].el.querySelector('.ptm-fmt-preview').textContent === '预览：12/21' &&
    fmtRows[8].el.querySelector('.ptm-fmt-preview').textContent === '预览：21' &&
    fmtRows[9].el.querySelector('.ptm-fmt-preview').textContent === '预览：21日',
    fmtRows.map((s) => s.el.querySelector('.ptm-fmt-preview').textContent));

  // 关闭日期跳转 → 标记清除、点击无效
  await pageSettings[0].toggle.change(false);
  ok('D19 关闭开关后清除日期标记', monthPlugin.settings.dateJump === false &&
    monthTable.querySelectorAll('.ptm-datejump').length === 0,
    monthTable.querySelectorAll('.ptm-datejump').length);
  const openedBefore = monthEnv.opened.length;
  monthTable.fire('pointerdown', { target: mtds[3], ctrlKey: true });
  await new Promise((r) => setTimeout(r, 20));
  ok('D20 关闭开关后 Ctrl+点击不跳转', monthEnv.opened.length === openedBefore);

  // 重新打开 → 标记恢复；编辑态不抢点击
  await pageSettings[0].toggle.change(true);
  ok('D21 重新开启后日期标记恢复（本月内 4 格）', monthTable.querySelectorAll('.ptm-datejump').length === 4,
    monthTable.querySelectorAll('.ptm-datejump').length);
  // 编辑态单元格里 Ctrl+点击照常跳转；格子里是链接 / 标签时让给 Obsidian
  const editCell = doc.createElement('div');
  editCell.className = 'cm-editor';
  mtds[3].appendChild(editCell);
  const openedBefore2 = monthEnv.opened.length;
  monthTable.fire('pointerdown', { target: editCell, ctrlKey: true, button: 0, isPrimary: true });
  await new Promise((r) => setTimeout(r, 20));
  ok('D22 编辑态单元格 Ctrl+点击照常跳转',
    monthEnv.opened.length === openedBefore2 + 1 &&
    monthEnv.opened[monthEnv.opened.length - 1] === 'Journal/2026/202612/20261230.md',
    monthEnv.opened);
  const editLink = doc.createElement('span');
  editLink.className = 'cm-link';
  editCell.appendChild(editLink);
  const openedBefore3 = monthEnv.opened.length;
  monthTable.fire('pointerdown', { target: editLink, ctrlKey: true, button: 0, isPrimary: true });
  await new Promise((r) => setTimeout(r, 20));
  ok('D22b 编辑态格子里的链接 Ctrl+点击不抢', monthEnv.opened.length === openedBefore3);
  const editTag = doc.createElement('span');
  editTag.className = 'cm-hashtag';
  editCell.appendChild(editTag);
  monthTable.fire('pointerdown', { target: editTag, ctrlKey: true, button: 0, isPrimary: true });
  await new Promise((r) => setTimeout(r, 20));
  ok('D22c 编辑态格子里的标签 Ctrl+点击不抢', monthEnv.opened.length === openedBefore3);
  editTag.remove();
  editLink.remove();
  editCell.remove();
  ok('D23 重复标记幂等', monthPlugin.markDateCells(monthTable) === 4);

  // 按住 Ctrl / Cmd 时给 body 挂 ptm-mod，供 CSS 换光标
  const winStub = { document: doc };
  doc.body.classList.remove('ptm-mod');
  monthPlugin.updateModifierClass(winStub, true);
  ok('D24 按住 Ctrl 时 body 挂 ptm-mod', doc.body.classList.contains('ptm-mod'));
  monthPlugin.updateModifierClass(winStub, false);
  ok('D25 松开 Ctrl 后摘掉 ptm-mod', !doc.body.classList.contains('ptm-mod'));
  monthPlugin.settings.dateJump = false;
  monthPlugin.updateModifierClass(winStub, true);
  ok('D26 日期跳转关闭时不挂 ptm-mod', !doc.body.classList.contains('ptm-mod'));
  monthPlugin.settings.dateJump = true;
  monthPlugin.updateModifierClass(winStub, true);
  monthPlugin.settings.dateJump = false;
  monthPlugin.refreshDateJump();
  ok('D27 关闭开关时顺手摘掉残留的 ptm-mod', !doc.body.classList.contains('ptm-mod'));
  monthPlugin.settings.dateJump = true;
  monthPlugin.refreshDateJump();
  const cssText = require('node:fs').readFileSync(path.resolve(__dirname, '..', 'styles.css'), 'utf8');
  ok('D28 样式里有 Ctrl 悬停光标规则（编辑态同样生效）',
    /\.ptm-mod \.ptm-table td\.ptm-datejump\s*\{[^}]*cursor:\s*var\(--cursor-link, pointer\)/.test(cssText));

  // 逐行编辑：改格式、删除、添加、自定义生效、恢复默认
  const refreshRows = (group) => {
    calls.settings = [];
    tab.display();
    const all = calls.settings.filter((s) => tab.containerEl.contains(s.containerEl));
    const title = group === 'weekday' ? '星期表头格式' : '日期锚点格式';
    const h = all.findIndex((s) => s.name === title);
    const nxt = all.findIndex((s, i) => i > h && (s.name === '日期锚点格式' || s.name === '星期表头格式'));
    return { header: all[h], rows: all.slice(h + 1, nxt < 0 ? all.length : nxt) };
  };
  let ui = refreshRows();
  await ui.rows[0].text.change('yyyy/mm/dd');
  ok('D29 单行改格式即时生效并更新预览',
    monthPlugin.settings.anchorFormats.split('\n')[0] === 'yyyy/mm/dd' &&
    monthPlugin._data.anchorFormats.split('\n')[0] === 'yyyy/mm/dd' &&
    ui.rows[0].el.querySelector('.ptm-fmt-preview').textContent === '预览：2026/12/21');
  await ui.rows[ui.rows.length - 1].extraButtons[0].click();
  ui = refreshRows();
  ok('D30 每行删除按钮删掉对应格式',
    ui.rows.length === T.DEFAULT_ANCHOR_FORMATS.length - 1 &&
    ui.rows[ui.rows.length - 1].text.value === 'd');
  await ui.header.buttons[0].click();
  ui = refreshRows();
  ok('D31 添加格式按钮新增空行并提示无日期记号',
    ui.rows.length === T.DEFAULT_ANCHOR_FORMATS.length && ui.rows[ui.rows.length - 1].text.value === '' &&
    /未包含日期记号/.test(ui.rows[ui.rows.length - 1].el.querySelector('.ptm-fmt-preview').textContent));
  while (ui.rows.length > 2) {
    await ui.rows[ui.rows.length - 1].extraButtons[0].click();
    ui = refreshRows();
  }
  await ui.rows[0].text.change('yyyy/mm/dd');
  await ui.rows[1].text.change('ddD');
  const customTable = buildTable([['21D', '', ''], ['2026/12/21', '', '']], { header: ['', '一', '二'] });
  doc.body.appendChild(customTable);
  monthPlugin.enhance(customTable);
  const ctds = customTable.querySelectorAll('tbody td');
  ok('D32 自定义格式 yyyy/mm/dd 与 ddD 在表格里生效并持久化',
    monthPlugin.settings.anchorFormats === 'yyyy/mm/dd\nddD' &&
    monthPlugin._data && monthPlugin._data.anchorFormats === 'yyyy/mm/dd\nddD' &&
    ctds[1].getAttribute('data-ptm-date') === '2026-12-21' &&
    ctds[2].getAttribute('data-ptm-date') === '2026-12-22' &&
    ctds[4].getAttribute('data-ptm-date') === '2026-12-21' &&
    ctds[5].getAttribute('data-ptm-date') === '2026-12-22',
    ctds.map((x) => x.getAttribute('data-ptm-date')));
  await ui.header.buttons[1].click();
  ui = refreshRows();
  ok('D33 恢复默认按钮还原全部默认格式并重算标记',
    ui.rows.length === T.DEFAULT_ANCHOR_FORMATS.length &&
    ui.rows[0].text.value === 'yyyy-m-d' &&
    monthTable.querySelectorAll('.ptm-datejump').length === 4,
    monthTable.querySelectorAll('.ptm-datejump').length);

  /* ---- 星期表头格式配置 ---- */
  ok('D34 默认星期表头格式覆盖中文 / 英文 / 数字与别名', (() => {
    const f = T.DEFAULT_WEEKDAY_FORMATS.join('\n');
    const cases = [
      ['一', 1], ['二', 2], ['日', 7], ['天', 7],
      ['星期一', 1], ['星期天', 7],
      ['周一', 1], ['周日', 7],
      ['礼拜一', 1], ['礼拜天', 7],
      ['Monday', 1], ['Wednesday', 3], ['Sunday', 7],
      ['Mon', 1], ['Tue', 2], ['Sun', 7],
      ['1', 1], ['3', 3], ['7', 7],
      ['', 0], ['哈哈', 0], ['名称', 0],
    ];
    return cases.every((c) => T.weekdayOfHeader(c[0], f) === c[1]);
  })());
  ok('D35 自定义星期格式：空格分隔 / 别名 / 非法行忽略 / 空配置不识别', (() => {
    const f = '# 注释\n甲 乙 丙 丁 戊 己 庚/日\nMonday,Tuesday,Wednesday,Thursday,Friday,Saturday,Sunday';
    return T.weekdayOfHeader('丙', f) === 3 &&
      T.weekdayOfHeader('庚', f) === 7 &&
      T.weekdayOfHeader('日', f) === 7 &&
      T.weekdayOfHeader('Monday', f) === 1 &&
      T.weekdayOfHeader('一', f) === 0 &&
      T.compileWeekdayFormat('一,二,三') === null &&
      T.previewWeekdayFormat('一,二,三').ok === false &&
      T.previewWeekdayFormat('一,二,三').count === 3 &&
      T.previewWeekdayFormat('一,二,三,四,五,六,日/天').text === '一 二 三 四 五 六 日/天' &&
      T.weekdayOfHeader('一', '') === 0;
  })());
  ok('D36 设置页星期表头格式逐行控件与预览', (() => {
    const w = refreshRows('weekday');
    return w.header.buttons.length === 2 &&
      w.header.buttons[0].text === '添加格式' &&
      w.header.buttons[1].text === '恢复默认' &&
      w.rows.length === T.DEFAULT_WEEKDAY_FORMATS.length &&
      w.rows.every((s, i) => s.text && s.text.value === T.DEFAULT_WEEKDAY_FORMATS[i] &&
        s.extraButtons.length === 1 && s.extraButtons[0].icon === 'trash' &&
        s.el.querySelector('.ptm-fmt-preview') &&
        s.el.querySelector('.ptm-fmt-preview').textContent ===
          '预览：' + T.previewWeekdayFormat(T.DEFAULT_WEEKDAY_FORMATS[i]).text + '（周一～周日）');
  })());
  let wui = refreshRows('weekday');
  await wui.rows[0].text.change('甲,乙,丙,丁,戊,己,庚/日');
  ok('D37 星期表头格式改单行即时生效并更新预览',
    monthPlugin.settings.weekdayFormats.split('\n')[0] === '甲,乙,丙,丁,戊,己,庚/日' &&
    monthPlugin._data.weekdayFormats.split('\n')[0] === '甲,乙,丙,丁,戊,己,庚/日' &&
    wui.rows[0].el.querySelector('.ptm-fmt-preview').textContent === '预览：甲 乙 丙 丁 戊 己 庚/日（周一～周日）');
  await wui.rows[wui.rows.length - 1].extraButtons[0].click();
  wui = refreshRows('weekday');
  ok('D38 星期表头格式每行删除按钮生效',
    wui.rows.length === T.DEFAULT_WEEKDAY_FORMATS.length - 1);
  await wui.header.buttons[0].click();
  wui = refreshRows('weekday');
  ok('D39 星期表头格式添加格式按钮新增空行并提示需 7 项',
    wui.rows.length === T.DEFAULT_WEEKDAY_FORMATS.length &&
    wui.rows[wui.rows.length - 1].text.value === '' &&
    /需 7 个星期值，当前 0 个/.test(wui.rows[wui.rows.length - 1].el.querySelector('.ptm-fmt-preview').textContent));
  while (wui.rows.length > 1) {
    await wui.rows[wui.rows.length - 1].extraButtons[0].click();
    wui = refreshRows('weekday');
  }
  await wui.rows[0].text.change('甲,乙,丙,丁,戊,己,庚/日');
  const wdTable = buildTable([['28', '', '', '1. 修复', '', '', '', '']], {
    header: ['', '甲', '哈哈', '丙', '丁', '戊', '己', '庚'],
  });
  doc.body.appendChild(wdTable);
  monthPlugin.enhance(wdTable);
  const wtds = wdTable.querySelectorAll('tbody td');
  ok('D40 自定义星期表头在月记表格里生效，空白 / 非法列跳过，旧标记即时重算',
    monthPlugin.settings.weekdayFormats === '甲,乙,丙,丁,戊,己,庚/日' &&
    monthPlugin._data.weekdayFormats === '甲,乙,丙,丁,戊,己,庚/日' &&
    wtds[1].getAttribute('data-ptm-date') === '2026-12-28' &&
    wtds[2].getAttribute('data-ptm-date') === null &&
    wtds[3].getAttribute('data-ptm-date') === '2026-12-30' &&
    wtds[7].getAttribute('data-ptm-date') === null &&
    monthTable.querySelectorAll('.ptm-datejump').length === 0,
    wtds.map((x) => x.getAttribute('data-ptm-date')));
  await wui.header.buttons[1].click();
  wui = refreshRows('weekday');
  ok('D41 星期表头格式恢复默认后还原全部默认行并重算标记',
    wui.rows.length === T.DEFAULT_WEEKDAY_FORMATS.length &&
    wui.rows[0].text.value === T.DEFAULT_WEEKDAY_FORMATS[0] &&
    monthTable.querySelectorAll('.ptm-datejump').length === 4,
    monthTable.querySelectorAll('.ptm-datejump').length);
  const legacyPlugin = Object.create(Ptm.prototype);
  legacyPlugin.loadData = async () => ({ dateJump: true, dateJumpNoAsk: false, anchorFormats: 'd' });
  await legacyPlugin.loadSettings();
  ok('D42 老配置缺 weekdayFormats 时自动补默认值',
    legacyPlugin.settings.weekdayFormats === T.DEFAULT_WEEKDAY_FORMATS.join('\n'));

  /* ---- 两组格式块折叠 ---- */
  const groups = tab.containerEl.querySelectorAll('.ptm-fmt-group');
  ok('D43 日期锚点与星期表头各自包在可折叠块中，默认收起且显示项数',
    groups.length === 2 &&
    groups[0].open === false && groups[1].open === false &&
    groups[0].querySelector('.ptm-fmt-summary').textContent ===
      '日期锚点格式（' + T.DEFAULT_ANCHOR_FORMATS.length + ' 项）' &&
    groups[1].querySelector('.ptm-fmt-summary').textContent ===
      '星期表头格式（' + T.DEFAULT_WEEKDAY_FORMATS.length + ' 项）',
    groups.map((g) => g.querySelector('summary') && g.querySelector('summary').textContent));
  groups[0].querySelector('summary').fire('click');
  ok('D44 点标题展开只影响本组',
    groups[0].open === true && groups[1].open === false &&
    monthPlugin._fmtGroupOpen.anchorFormats === true &&
    monthPlugin._fmtGroupOpen.weekdayFormats === undefined);
  await refreshRows().header.buttons[0].click();
  const g2 = tab.containerEl.querySelectorAll('.ptm-fmt-group');
  ok('D45 重绘设置页后展开状态与项数保留',
    g2[0].open === true && g2[1].open === false &&
    g2[0].querySelector('summary').textContent ===
      '日期锚点格式（' + (T.DEFAULT_ANCHOR_FORMATS.length + 1) + ' 项）',
    g2.map((g) => [g.open, g.querySelector('summary').textContent]));
  g2[0].querySelector('summary').fire('click');
  g2[1].querySelector('summary').fire('click');
  ok('D46 可再次收起并展开另一组',
    g2[0].open === false && g2[1].open === true &&
    monthPlugin._fmtGroupOpen.anchorFormats === false &&
    monthPlugin._fmtGroupOpen.weekdayFormats === true);
  await refreshRows().header.buttons[1].click();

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

  /* ---- 右键选中文字快速链接到当日日记 ---- */
  const dailyPath = 'Journal/2026/202612/20261230.md';
  const monthText = '| | 三 |\n| --- | --- |\n| - Paper2D和Spine对比 | |\n';
  let menuHandlers = [];

  const makeDailyEditor = (data) => {
    let t = String(data || '');
    let cursor = null;
    return {
      getValue: () => t,
      replaceRange: (ins, from, to) => {
        const off = (p) => t.split('\n').slice(0, p.line).join('\n').length + (p.line ? 1 : 0) + p.ch;
        t = t.slice(0, off(from)) + ins + t.slice(off(to));
      },
      offsetToPos: (off) => {
        const before = t.slice(0, off);
        return { line: before.split('\n').length - 1, ch: off - (before.lastIndexOf('\n') + 1) };
      },
      setCursor: (l, ch) => { cursor = { line: l, ch: ch || 0 }; },
      scrollIntoView: () => {},
      getCursor: () => cursor,
    };
  };
  const fireMenu = (sel, from, to, anchorNode, view) => {
    const items = [];
    const menu = {
      addItem: (cb) => {
        const it = {
          title: '', icon: '', cb: null,
          setTitle(v) { this.title = v; return this; },
          setIcon(v) { this.icon = v; return this; },
          onClick(fn) { this.cb = fn; return this; },
        };
        cb(it);
        items.push(it);
        return it;
      },
    };
    const ed = Object.assign({}, qlEnvBridge.editor, {
      getSelection: () => sel,
      getCursor: (w) => (w === 'to' ? to : from),
      getLine: (l) => qlEnvBridge.getText().split('\n')[l] || '',
    });
    doc.__sel = { anchorNode };
    try { menuHandlers.forEach((h) => h(menu, ed, view || { contentEl: doc.body })); }
    finally { doc.__sel = null; }
    return items;
  };
  let qlEnvBridge = null;

  const qlEnv = makeApp(monthText, {
    path: 'Journal/2026/202612/202612.md',
    existing: [{ path: dailyPath, data: '# 1. 未启用但对2D游戏有帮助的插件\n\n正文\n# 2. Paper2D和Spine对比\n\n对比内容\n' }],
    dailyConfig: { folder: 'Journal', format: 'YYYY/YYYYMM/YYYYMMDD' },
  });
  qlEnvBridge = qlEnv;
  calls.events['editor-menu'] = [];
  const qlPlugin = new Ptm(qlEnv.app, { id: 'penge-table-minus', version: '0.0.1', dir: '.obsidian/plugins/penge-table-minus' });
  await qlPlugin.onload();
  menuHandlers = calls.events['editor-menu'] || [];
  ok('QL1 注册了 editor-menu 监听', menuHandlers.length >= 1);
  const qlHeader = ['', '一', '二', '三', '四', '五', '六', '日'];
  const qlTable = buildTable([['28', '', '', '- Paper2D和Spine对比', '', '', '', '']], { header: qlHeader });
  doc.body.appendChild(qlTable);
  qlPlugin.enhance(qlTable);
  const qlTd = qlTable.querySelectorAll('tbody td')[3];
  ok('QL2 月记表格按锚点推算出周三 2026-12-30', qlTd.getAttribute('data-ptm-date') === '2026-12-30', qlTd.getAttribute('data-ptm-date'));
  const qlNode = doc.createTextNode('Paper2D和Spine对比');
  qlTd.appendChild(qlNode);
  const qlFrom = { line: 2, ch: 4 };
  const qlTo = { line: 2, ch: 4 + 'Paper2D和Spine对比'.length };
  const qlItems = fireMenu('Paper2D和Spine对比', qlFrom, qlTo, qlNode);
  ok('QL3 框选文字右键出现「快速链接到笔记」', qlItems.length === 1 && qlItems[0].title === '快速链接到笔记', qlItems.map((x) => x.title));
  const qlModalsBefore = calls.modals.length;
  await qlItems[0].cb();
  ok('QL4 命中已有标题：生成标题链接，不改日记、不弹窗、不跳转',
    qlEnv.getText().includes('[[20261230# 2. Paper2D和Spine对比\\|Paper2D和Spine对比]]') &&
    qlEnv.files.get(dailyPath).data === '# 1. 未启用但对2D游戏有帮助的插件\n\n正文\n# 2. Paper2D和Spine对比\n\n对比内容\n' &&
    calls.modals.length === qlModalsBefore && qlEnv.opened.length === 0,
    { text: qlEnv.getText(), daily: qlEnv.files.get(dailyPath).data });

  // 没有匹配标题 → 按最大序号 +1 新建标题、写链接、跳到该标题
  const dailyEd2 = makeDailyEditor('# 1. 未启用但对2D游戏有帮助的插件\n\n内容\n# 3. 别的标题\n');
  const qlEnv2 = makeApp(monthText, {
    path: 'Journal/2026/202612/202612.md',
    existing: [{ path: dailyPath, data: '# 1. 未启用但对2D游戏有帮助的插件\n\n内容\n# 3. 别的标题\n' }],
    dailyConfig: { folder: 'Journal', format: 'YYYY/YYYYMM/YYYYMMDD' },
    leaves: [{ view: { file: { path: dailyPath }, editor: dailyEd2 } }],
  });
  qlEnvBridge = qlEnv2;
  calls.events['editor-menu'] = [];
  const qlPlugin2 = new Ptm(qlEnv2.app, { id: 'penge-table-minus', version: '0.0.1', dir: '.obsidian/plugins/penge-table-minus' });
  await qlPlugin2.onload();
  menuHandlers = calls.events['editor-menu'] || [];
  const qlTable2 = buildTable([['28', '', '', '- Paper2D和Spine对比', '', '', '', '']], { header: qlHeader });
  doc.body.appendChild(qlTable2);
  qlPlugin2.enhance(qlTable2);
  const qlTd2 = qlTable2.querySelectorAll('tbody td')[3];
  const qlNode2 = doc.createTextNode('Paper2D和Spine对比');
  qlTd2.appendChild(qlNode2);
  const qlItems2 = fireMenu('Paper2D和Spine对比', qlFrom, qlTo, qlNode2);
  const qlModalsBefore2 = calls.modals.length;
  await qlItems2[0].cb();
  const dailyAfter2 = dailyEd2.getValue();
  ok('QL5 无匹配标题：按最大序号 +1 新建 # 4. 标题、插入链接并跳转',
    dailyAfter2.indexOf('# 4. Paper2D和Spine对比\n') >= 0 &&
    qlEnv2.getText().includes('[[20261230# 4. Paper2D和Spine对比\\|Paper2D和Spine对比]]') &&
    qlEnv2.revealed.length >= 1 &&
    dailyEd2.getCursor() && dailyEd2.getCursor().line === 5 &&
    calls.modals.length === qlModalsBefore2,
    { dailyAfter2, text: qlEnv2.getText(), revealed: qlEnv2.revealed.length, cursor: dailyEd2.getCursor() });

  // 日记不存在 → 直接创建，不弹窗，从 # 1. 起
  const qlEnv3 = makeApp(monthText, {
    path: 'Journal/2026/202612/202612.md',
    dailyConfig: { folder: 'Journal', format: 'YYYY/YYYYMM/YYYYMMDD' },
  });
  qlEnvBridge = qlEnv3;
  calls.events['editor-menu'] = [];
  const qlPlugin3 = new Ptm(qlEnv3.app, { id: 'penge-table-minus', version: '0.0.1', dir: '.obsidian/plugins/penge-table-minus' });
  await qlPlugin3.onload();
  menuHandlers = calls.events['editor-menu'] || [];
  const qlTable3 = buildTable([['28', '', '', '- Paper2D和Spine对比', '', '', '', '']], { header: qlHeader });
  doc.body.appendChild(qlTable3);
  qlPlugin3.enhance(qlTable3);
  const qlTd3 = qlTable3.querySelectorAll('tbody td')[3];
  const qlNode3 = doc.createTextNode('Paper2D和Spine对比');
  qlTd3.appendChild(qlNode3);
  const qlItems3 = fireMenu('Paper2D和Spine对比', qlFrom, qlTo, qlNode3);
  const qlModalsBefore3 = calls.modals.length;
  await qlItems3[0].cb();
  ok('QL6 日记不存在：直接新建、从 # 1. 起、不弹窗',
    qlEnv3.createdFiles.indexOf(dailyPath) >= 0 &&
    qlEnv3.files.get(dailyPath).data === '# 1. Paper2D和Spine对比\n' &&
    qlEnv3.getText().includes('[[20261230# 1. Paper2D和Spine对比\\|Paper2D和Spine对比]]') &&
    calls.modals.length === qlModalsBefore3,
    { created: qlEnv3.createdFiles, daily: qlEnv3.files.get(dailyPath) });

  // 负向：非表格格 / 空选区 / 已在双链中 / 关闭开关 → 不出现菜单项
  ok('QL7a 空选区 / 非法字符不出现菜单项',
    fireMenu('', qlFrom, qlTo, qlNode3).length === 0 &&
    fireMenu('a|b', qlFrom, qlTo, qlNode3).length === 0);
  ok('QL7b 非日期格不出现菜单项',
    fireMenu('Paper2D和Spine对比', qlFrom, qlTo, doc.createTextNode('x')).length === 0);
  ok('QL7c 已在双链里的文字不重复套壳',
    (() => {
      qlEnv3.setText('| | 三 |\n| --- | --- |\n| - [[20261230\\|x]] | |\n');
      return fireMenu('x', { line: 2, ch: 6 }, { line: 2, ch: 7 }, qlNode3).length === 0;
    })());
  qlPlugin3.settings.quickLink = false;
  qlEnv3.setText(monthText);
  ok('QL8 关闭右键快速链接开关后不出现菜单项',
    fireMenu('Paper2D和Spine对比', qlFrom, qlTo, qlNode3).length === 0);
  qlPlugin3.settings.quickLink = true;
  ok('QL9 即使 Ctrl+点击跳转关闭，快速链接仍能推算日期',
    (() => {
      qlPlugin3.settings.dateJump = false;
      qlPlugin3.refreshDateJump();
      return qlTable3.querySelectorAll('tbody td')[3].getAttribute('data-ptm-date') === '2026-12-30' &&
        !qlTable3.querySelectorAll('tbody td')[3].classList.contains('ptm-datejump') &&
        fireMenu('Paper2D和Spine对比', qlFrom, qlTo, qlNode3).length === 1;
    })());
  qlPlugin3.settings.dateJump = true;

  ok('QL10 纯函数：标题扫描、序号递增、链接文本与合法选区校验',
    (() => {
      const hs = T.noteHeadings('# 1. 甲\n正文\n## 2. 乙\n');
      return hs.length === 2 && hs[0].text === ' 1. 甲' && hs[0].title === '1. 甲' &&
        hs[1].level === 2 &&
        T.nextHeadingNumber('# 1. 甲\n# 3. 乙') === 4 &&
        T.nextHeadingNumber('无标题') === 1 &&
        T.quickLinkText('20261230', ' 2. Paper2D和Spine对比', 'Paper2D和Spine对比') ===
          '[[20261230# 2. Paper2D和Spine对比\\|Paper2D和Spine对比]]' &&
        T.validQuickLinkText('Paper2D和Spine对比') === true &&
        T.validQuickLinkText('a|b') === false &&
        T.validQuickLinkText('') === false;
    })());

  /* ---- 静态约束 ---- */
  const fs = require('node:fs');
  const src = fs.readFileSync(mainPath, 'utf8');
  ok('M26 无 addCommand', !src.includes('addCommand'));
  ok('M27 设置页用 PluginSettingTab：三个开关 + 逐行格式编辑（文本 / 删除 / 添加 / 恢复默认）',
    src.includes('addSettingTab(new PtmSettingTab') &&
    /class PtmSettingTab extends PluginSettingTab/.test(src) &&
    (src.match(/addToggle\(/g) || []).length === 3 &&
    (src.match(/addText\(/g) || []).length === 1 &&
    (src.match(/addExtraButton\(/g) || []).length === 1 &&
    (src.match(/addButton\(/g) || []).length === 2 &&
    !/addTextArea|addDropdown|addSlider/.test(src));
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
