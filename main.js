/**
 * Penge Table Minus — Penge Table Plus 的极简版本。
 *
 * 只做五件事：
 *   1. 长按单元格的水平线 / 竖直线拖动，改行高 / 列宽，数据仍写进笔记属性的 penge-table；
 *   2. 表格比可视区宽时出现横向滚动条，鼠标左右倾斜滚轮即可横向滚动；
 *   3. 单元格内的有序列表 / 无序列表按真实列表排版，含条目间距；
 *   4. 标题行默认居中，并沿用笔记里已记录的表头对齐；
 *   5. 月记表格（文件名 202612 这类）里 Ctrl+点击单元格，跳到那一格的日记；
 *      日记不存在时按 Dust Calendar 的样子弹确认框，确认后建好并打开。
 *   6. 编辑器右键选中文字：把原生「新增链接」「新增外部链接」与月记表格的
 *      「新增快速链接」收进同一个「万链」子菜单，原生两项不再直接露在顶层；
 *      光标停在已有的链接上右键时，万链里改为「取消链接」。
 *
 * 没有命令、没有自建菜单、没有合并单元格、没有代码块 / 图片渲染、
 * 没有置顶、没有排序、没有诊断。类名统一 ptm- 前缀，与主插件互不干扰。
 * 设置页有三个开关 + 两组逐行编辑的格式（日期锚点格式、星期表头格式）。
 *
 * ★ 数据兼容：元数据格式与主插件完全一致（同一段位顺序、同一张表键算法），
 *   所以两个插件可以读同一份 penge-table；本插件写回时会原样保留合并 / 排序段，
 *   不会破坏主插件记录的数据。
 */

const { Plugin, MarkdownView, PluginSettingTab, Setting, Modal } = require('obsidian');

/* ============================ 常量 ============================ */

const FM_KEY = 'penge-table';
const META_FORMAT_VERSION = 1;

/** 长按多久才进入拖动（毫秒）。固定值，不进设置页。 */
const HOLD_DELAY = 500;
/** 蓄力期间允许的手抖幅度（px），超过就当作误触取消。 */
const HOLD_TOL = 6;
/** 列宽下限（px）。再窄就没法拖回来了。 */
const MIN_COL_W = 16;
/** 行高下限（px）。 */
const MIN_ROW_H = 18;
/** 写盘节流（毫秒）：拖动过程中不每像素改文件。 */
const SAVE_DELAY = 500;
/** 单元格内列表条目间距（px）。对应 CSS 的 --ptm-list-gap 默认值。 */
const LIST_GAP = 5;

const TABLE_CLASS = 'ptm-table';
const DONE_CLASS = 'ptm-done';
const FIXED_CLASS = 'ptm-fixed';
const NSCROLL_CLASS = 'ptm-nscroll';
const OWN_SCROLL_CLASS = 'ptm-scroll';
const COL_RZ = 'ptm-col-resizer';
const ROW_RZ = 'ptm-row-resizer';
const COL_GUIDE = 'ptm-col-guide';
const ROW_GUIDE = 'ptm-row-guide';
const DATE_CLASS = 'ptm-datejump';
const DATE_ATTR = 'data-ptm-date';
/** 编辑器右键菜单的统一链接入口「万链」及其子项文案。 */
const LINK_MENU_TITLE = '万链';
const LINK_MENU_ICON = 'lucide-link-2';
/** Obsidian 原生「新增链接」「新增外部链接」所在的分区（编辑器右键菜单）。 */
const NATIVE_LINK_SECTION = 'selection-link';
const LINK_NOTE_ITEM = '新增笔记链接';
const LINK_EXTERNAL_ITEM = '新增外部链接';
/** 月记表格里框选文字后的快速链接子项。 */
const QUICK_LINK_ITEM = '新增快速链接';
/** 光标停在已有链接上时，万链里的唯一子项。 */
const LINK_CANCEL_ITEM = '取消链接';
/** 按住 Ctrl / Cmd 时挂在 body 上的类：配合 CSS 把可跳转格子的光标换成链接光标。 */
const MOD_CLASS = 'ptm-mod';
/** Ctrl 悬停日期格时跟着光标显示具体日期的提示气泡。 */
const TIP_CLASS = 'ptm-date-tip';
/** 提示气泡显示状态标记（有该属性即显示，样式里用属性选择器控制）。 */
const TIP_ON_ATTR = 'data-on';

/**
 * 设置页：三个开关 + 两组逐行编辑的格式（日期锚点格式、星期表头格式）。
 * 每组每行一个输入框，带删除 / 添加 / 恢复默认 / 预览。
 */
const DEFAULT_ANCHOR_FORMATS = [
  'yyyy-m-d',
  'yyyy.m.d',
  'yyyy/m/d',
  'yyyy年m月d日',
  'm-d',
  'm.d',
  'm/d',
  'm月d日',
  'd',
  'd日',
];
/** 星期表头格式：每行按「一～日」顺序给出 7 个星期值，逗号 / 空格 / | 分隔，单个值内可用 / 写别名。 */
const DEFAULT_WEEKDAY_FORMATS = [
  '一,二,三,四,五,六,日/天',
  '星期一,星期二,星期三,星期四,星期五,星期六,星期日/星期天',
  '周一,周二,周三,周四,周五,周六,周日/周天',
  '礼拜一,礼拜二,礼拜三,礼拜四,礼拜五,礼拜六,礼拜日/礼拜天',
  'Monday,Tuesday,Wednesday,Thursday,Friday,Saturday,Sunday',
  'Mon,Tue,Wed,Thu,Fri,Sat,Sun',
  '1,2,3,4,5,6,7',
];
const DEFAULT_SETTINGS = {
  dateJump: true,
  dateJumpNoAsk: false,
  quickLink: true,
  anchorFormats: DEFAULT_ANCHOR_FORMATS.join('\n'),
  weekdayFormats: DEFAULT_WEEKDAY_FORMATS.join('\n'),
};

/**
 * 找出笔记里所有 Markdown 标题行。
 * text 保留 `#` 后的原始前导空格（例如 `# 1. 标题` → ' 1. 标题'），
 * 这样生成的链接与用户手写风格 `[[20261230# 1. 标题|...]]` 一致；
 * title 为去掉首尾空白的标题正文，用于包含匹配与序号扫描。
 */
function noteHeadings(text) {
  const lines = String(text == null ? '' : text).split(/\r?\n/);
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /^[ \t]{0,3}(#{1,6})([ \t]+)(.+?)[ \t]*$/.exec(lines[i]);
    if (!m) continue;
    out.push({ line: i, level: m[1].length, text: m[2] + m[3], title: m[3].trim() });
  }
  return out;
}

/** 扫描已有 `# N. ...` 标题的最大序号，返回下一个序号（没有则 1）。 */
function nextHeadingNumber(text) {
  let max = 0;
  noteHeadings(text).forEach((h) => {
    const m = /^(\d+)[.、)]/.exec(h.title);
    if (m) max = Math.max(max, parseInt(m[1], 10));
  });
  return max + 1;
}

/** 可作为快速链接锚点文本 / 显示文字的选中内容：单行、非空、不含链接与表格分隔符。 */
function validQuickLinkText(text) {
  const s = String(text == null ? '' : text).trim();
  if (!s || s.length > 120) return false;
  return !/[\r\n|[\[\]#]/.test(s);
}

/** 生成表格单元格内可用的双链（竖线必须转义，否则会把 Markdown 表格拆成两列）。 */
function quickLinkText(basename, headingAnchor, label) {
  return '[[' + String(basename || '') + '#' + String(headingAnchor || '')
    + '\\|' + String(label || '') + ']]';
}

/**
 * 判断编辑器右键菜单项是 Obsidian 原生两个链接项里的哪一个：
 *   'note'     → 新增链接（内链，图标 lucide-link）
 *   'external' → 新增外部链接（图标 lucide-external-link）
 *   ''         → 认不出（不是链接项）
 * 优先看图标（真实菜单项的 iconEl 里是带 lucide-* 类的 svg），其次看标题兜底。
 */
function nativeLinkKind(item) {
  if (!item) return '';
  let icon = '';
  try {
    const el = item.iconEl;
    const svg = el && typeof el.querySelector === 'function' ? el.querySelector('svg') : null;
    const cls = svg && svg.classList ? Array.from(svg.classList) : [];
    for (let i = 0; i < cls.length; i++) {
      const c = cls[i];
      if (c && c !== 'svg-icon') { icon = c; break; }
    }
  } catch (e) { /* 忽略 */ }
  if (!icon && typeof item.icon === 'string') icon = item.icon;
  if (icon) {
    if (icon.indexOf('external') >= 0) return 'external';
    if (icon.indexOf('link') >= 0) return 'note';
  }
  let title = '';
  try {
    title = String((item.titleEl && item.titleEl.textContent) || item.title || '').trim();
  } catch (e) { title = ''; }
  if (!title) return '';
  if (/外部|external/i.test(title)) return 'external';
  if (/链接|鏈接|link/i.test(title)) return 'note';
  return '';
}

/**
 * 扫描一行文本里所有链接（双链 / Markdown 外链），按出现位置从左到右返回：
 *   { kind:'wiki'|'external', start, end, raw, label, display, target, note, anchor, url }
 * 图片（![]() / ![[...]]）不算，直接跳过。
 * 双链支持表格里转义的竖线 `\|`；note 为 # 之前的部分，anchor 为 # 之后的标题锚点。
 */
function parseLinksInLine(line) {
  const s = String(line == null ? '' : line);
  const out = [];
  let m;
  const reWiki = /(!?)\[\[([^\[\]\n]+?)\]\]/g;
  while ((m = reWiki.exec(s))) {
    if (m[1] === '!') continue;
    const start = m.index;
    const end = start + m[0].length;
    const inner = m[2];
    let target = inner;
    let label = '';
    const p = inner.search(/\\?\|/);
    if (p >= 0) {
      target = inner.slice(0, p);
      label = inner.slice(p + (inner.charAt(p) === '\\' ? 2 : 1));
    }
    let note = target;
    let anchor = '';
    const h = target.indexOf('#');
    if (h >= 0) {
      note = target.slice(0, h);
      anchor = target.slice(h + 1);
    }
    out.push({
      kind: 'wiki', start, end, raw: m[0], label, target, note, anchor,
      url: '', display: label || target,
    });
  }
  const reMd = /(!?)\[([^\]\n]*)\]\(([^)\n]*)\)/g;
  while ((m = reMd.exec(s))) {
    if (m[1] === '!') continue;
    const start = m.index;
    const end = start + m[0].length;
    if (out.some((x) => start < x.end && end > x.start)) continue;
    out.push({
      kind: 'external', start, end, raw: m[0], label: m[2], display: m[2],
      url: String(m[3] || '').trim(), target: '', note: '', anchor: '',
    });
  }
  out.sort((a, b) => a.start - b.start);
  return out;
}

/**
 * 光标 / 选区命中的链接：
 *   · 有选区（selFromCh < selToCh）→ 链接范围与选区有交叠即命中；
 *   · 无选区 → 光标字符落在链接范围内（start <= ch < end）才命中。
 */
function findLinkAt(lineText, ch, selFromCh, selToCh) {
  const links = parseLinksInLine(lineText);
  const hasSel = typeof selFromCh === 'number' && typeof selToCh === 'number' && selToCh > selFromCh;
  for (const l of links) {
    if (hasSel) {
      if (selFromCh < l.end && selToCh > l.start) return l;
    } else if (ch >= l.start && ch < l.end) {
      return l;
    }
  }
  return null;
}

/**
 * 把一段文本压成便于比对的样子：剥离 Markdown 修饰、折叠空白。
 * 只用于「渲染态同名链接」定位时的上下文打分，不做严格解析。
 */
function plainHint(text) {
  return String(text == null ? '' : text)
    .replace(/\\\|/g, '|')
    .replace(/\[\[([^\[\]\n]*?)\]\]/g, (all, inner) => {
      const p = inner.search(/\\?\|/);
      return p >= 0 ? inner.slice(p + (inner.charAt(p) === '\\' ? 2 : 1)) : inner;
    })
    .replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, '$1')
    .replace(/\*\*|__|~~|`/g, '')
    .replace(/\[\[|\]\]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function commonSuffixLen(a, b) {
  const x = String(a == null ? '' : a);
  const y = String(b == null ? '' : b);
  let n = 0;
  while (n < x.length && n < y.length && x.charAt(x.length - 1 - n) === y.charAt(y.length - 1 - n)) n++;
  return n;
}

function commonPrefixLen(a, b) {
  const x = String(a == null ? '' : a);
  const y = String(b == null ? '' : b);
  let n = 0;
  while (n < x.length && n < y.length && x.charAt(n) === y.charAt(n)) n++;
  return n;
}

/**
 * 在整篇源文本里按右键链接的文本（内链 `笔记#锚点` / 外链网址）找对应链接：
 * 返回 { line, hit }（hit 同 parseLinksInLine 的条目），找不到返回 null。
 * 渲染态右键只拿得到链接文本，拿不到行列号，靠它回源文件定位。
 * 同一段链接文字在文里出现多次时，用 hint（点中元素前后的文字 + 同名链接里第几个）挑出实际点中的那一处。
 */
function findLinkInContent(content, linktext, hint) {
  const want = String(linktext == null ? '' : linktext).trim();
  if (!want) return null;
  const unesc = (s) => String(s == null ? '' : s).replace(/\\\|/g, '|').replace(/\\#/g, '#');
  const dec = (s) => { try { return decodeURIComponent(s); } catch (e) { return s; } };
  const wantKey = dec(unesc(want));
  const src = String(content == null ? '' : content);
  const lines = src.split(/\r?\n/);
  const cands = [];
  for (let i = 0; i < lines.length; i++) {
    const links = parseLinksInLine(lines[i]);
    for (let j = 0; j < links.length; j++) {
      const l = links[j];
      if (l.kind === 'wiki') {
        const canon = l.note + (l.anchor ? '#' + l.anchor : '');
        if (canon === want || dec(unesc(canon)) === wantKey) cands.push({ line: i, hit: l });
      } else if (l.url) {
        if (l.url === want || dec(l.url) === wantKey) cands.push({ line: i, hit: l });
      }
    }
  }
  if (!cands.length) return null;
  if (cands.length === 1) return cands[0];
  // 同名链接多处：按右键元素前后的文字给每个候选打分，越贴近分越高
  const hbTail = hint && hint.before ? plainHint(hint.before).slice(-24) : '';
  const haHead = hint && hint.after ? plainHint(hint.after).slice(0, 24) : '';
  let best = null;
  let bestScore = -1;
  for (let i = 0; i < cands.length; i++) {
    const c = cands[i];
    const base = lineStartOffset(src, c.line) + c.hit.start;
    const beforeWin = plainHint(src.slice(Math.max(0, base - 120), base));
    const afterWin = plainHint(src.slice(base + c.hit.raw.length, base + c.hit.raw.length + 120));
    let score = 0;
    if (hbTail) score += commonSuffixLen(beforeWin, hbTail) * 2;
    if (haHead) score += commonPrefixLen(afterWin, haHead);
    if (score > bestScore) { bestScore = score; best = c; }
  }
  if (bestScore > 0) return best;
  // 上下文无从比对（例如 DOM 没给出文字）：退到「同名链接里的第几个」
  const idx = hint && typeof hint.index === 'number' && hint.index >= 0 ? hint.index : 0;
  return cands[Math.min(idx, cands.length - 1)];
}

/** 两个 vault 路径是否指同一个文件（忽略大小写、斜杠方向与首尾斜杠）。 */
function sameVaultPath(a, b) {
  const norm = (p) => String(p == null ? '' : p).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').toLowerCase();
  const x = norm(a);
  if (!x) return false;
  return x === norm(b);
}

/** 在给定文本里找和 link 同一条链接（先按原样 raw 精确找）；返回 { line, hit } 或 null。 */
function findSameLinkInContent(content, link) {
  if (!link) return null;
  const lines = String(content == null ? '' : content).split(/\r?\n/);
  const raw = String(link.raw || '');
  const cands = [];
  for (let i = 0; i < lines.length; i++) {
    parseLinksInLine(lines[i]).forEach((l) => {
      if (raw) { if (l.raw === raw) cands.push({ line: i, hit: l }); return; }
      if ((l.target || l.url) === (link.target || link.url) && l.label === link.label) cands.push({ line: i, hit: l });
    });
  }
  if (!cands.length) return null;
  if (cands.length === 1) return cands[0];
  const exact = cands.find((c) => c.line === link.line && c.hit.start === link.start);
  if (exact) return exact;
  return cands.find((c) => c.line === link.line) || cands[0];
}

/** 某个 0 基行号的行首在整篇文本里的字符偏移。 */
function lineStartOffset(content, line) {
  const s = String(content == null ? '' : content);
  let off = 0;
  for (let i = 0; i < line; i++) {
    const nl = s.indexOf('\n', off);
    if (nl < 0) return s.length;
    off = nl + 1;
  }
  return off;
}

/** 把整篇文本里第 line 行 [start, end) 的片段替换成 text，返回新文本。 */
function replaceLinkInContent(content, line, start, end, text) {
  const s = String(content == null ? '' : content);
  const base = lineStartOffset(s, line);
  return s.slice(0, base + start) + String(text == null ? '' : text) + s.slice(base + end);
}

/**
 * 删除目标笔记里的某个标题块：
 *   · 标题下没有正文 → 只删标题行；
 *   · 标题下有正文 → 删掉标题行与正文（直到下一个同级或更高级标题，子标题算正文）；
 *   · 删掉的是 `# N. 标题` 时，下方同级标题的序号依次前移（大于 N 的减 1）。
 * 返回 { ok, hadBody, title, text, removed }；找不到标题时 ok=false。
 */
function removeHeadingBlock(content, anchor) {
  const src = String(content == null ? '' : content);
  const want = String(anchor == null ? '' : anchor).trim();
  if (!want) return { ok: false };
  const eol = /\r\n/.test(src) ? '\r\n' : '\n';
  const lines = src.split(/\r?\n/);
  const headings = noteHeadings(src);
  const hit = headings.find((h) => h.title === want || h.text.trim() === want || h.text === String(anchor));
  if (!hit) return { ok: false };
  const idx = headings.indexOf(hit);
  let endLine = lines.length;
  for (let i = idx + 1; i < headings.length; i++) {
    if (headings[i].level <= hit.level) { endLine = headings[i].line; break; }
  }
  const body = lines.slice(hit.line + 1, endLine);
  const hadBody = body.some((l) => l.trim() !== '');
  const removed = lines.slice(hit.line, endLine).join(eol);
  const nextLines = lines.slice(0, hit.line).concat(lines.slice(endLine));
  const delta = endLine - hit.line;

  // 重排下方同级标题的序号
  const num = /^(\d+)([.、)])/.exec(hit.title);
  if (num) {
    const n = parseInt(num[1], 10);
    for (let i = idx + 1; i < headings.length; i++) {
      const h = headings[i];
      if (h.level !== hit.level || h.line < endLine) continue;
      const nm = /^(\d+)([.、)])(.*)$/.exec(h.title);
      if (!nm) continue;
      if (parseInt(nm[1], 10) <= n) continue;
      const li = h.line - delta;
      if (li < 0 || li >= nextLines.length) continue;
      const nextTitle = String(parseInt(nm[1], 10) - 1) + nm[2] + nm[3];
      nextLines[li] = nextLines[li].replace(
        /^([ \t]{0,3}#{1,6}[ \t]+)(.+?)([ \t]*)$/,
        (all, pre, t, tail) => pre + nextTitle + tail
      );
    }
  }
  return {
    ok: true, hadBody, title: hit.title, text: nextLines.join(eol), removed,
    startLine: hit.line, endLine,
  };
}

/**
 * 同一篇笔记内的「删标题块 + 重排下方序号 + 把链接还原为文字」一步算完。
 * 删标题会让下面的行整体上移，所以链接的行号要按被删掉的行数重算；
 * 链接正好落在被删块里（表格就在该标题正文中）时，删完链接也一起没了。
 */
function removeHeadingAndUnlink(content, anchor, link) {
  const res = removeHeadingBlock(content, anchor);
  if (!res.ok) return { ok: false };
  const removedLines = res.endLine - res.startLine;
  let text = res.text;
  if (link && typeof link.line === 'number' && link.line >= 0
    && typeof link.start === 'number' && typeof link.end === 'number') {
    const shown = link.display == null ? '' : String(link.display);
    if (link.line >= res.endLine) {
      text = replaceLinkInContent(text, link.line - removedLines, link.start, link.end, shown);
    } else if (link.line < res.startLine) {
      text = replaceLinkInContent(text, link.line, link.start, link.end, shown);
    }
  }
  return { ok: true, hadBody: res.hadBody, title: res.title, text, removed: res.removed };
}

/** 沿父级收集某个节点一侧的文本（最多 limit 字符），用于渲染态取链接上下文。 */
function siblingTextOf(node, dir, limit) {
  let out = '';
  let cur = node;
  let guard = 0;
  while (cur && guard < 6 && out.length < limit) {
    const parent = cur.parentNode;
    const kids = parent && parent.childNodes;
    if (!kids || typeof kids.length !== 'number') break;
    let i = -1;
    for (let k = 0; k < kids.length; k++) {
      if (kids[k] === cur) { i = k; break; }
    }
    if (i < 0) break;
    for (let k = i + (dir < 0 ? -1 : 1); k >= 0 && k < kids.length && out.length < limit; k += (dir < 0 ? -1 : 1)) {
      const t = kids[k] && kids[k].textContent != null ? String(kids[k].textContent) : '';
      out = dir < 0 ? (t + out) : (out + t);
    }
    cur = parent;
    guard++;
  }
  return out;
}

/**
 * 渲染态右键：从点中的元素取出「链接前后的文字 + 同名链接里第几个」，
 * 供 findLinkInContent 在同一段链接文字出现多次时定位到实际点中的那一处。
 */
function domLinkHint(el) {
  const hint = { before: '', after: '', index: -1 };
  if (!el) return hint;
  try {
    const anchor = (typeof el.closest === 'function' && el.closest('a')) || el;
    hint.before = siblingTextOf(anchor, -1, 160).slice(-40);
    hint.after = siblingTextOf(anchor, 1, 160).slice(0, 40);
    const scope = (typeof anchor.closest === 'function'
      && anchor.closest('.markdown-preview-view, .markdown-source-view, .workspace-leaf-content')) || null;
    if (scope && typeof scope.querySelectorAll === 'function') {
      const keyOf = (a) => {
        const k = (a && typeof a.getAttribute === 'function'
          && (a.getAttribute('data-href') || a.getAttribute('href'))) || '';
        return k || (a && a.textContent != null ? String(a.textContent) : '');
      };
      const targetKey = keyOf(anchor);
      const all = scope.querySelectorAll('.internal-link, .external-link');
      let idx = -1;
      let total = 0;
      for (let i = 0; i < all.length; i++) {
        if (keyOf(all[i]) !== targetKey) continue;
        if (all[i] === anchor) idx = total;
        total++;
      }
      if (idx >= 0) hint.index = idx;
    }
  } catch (e) { /* 忽略 */ }
  return hint;
}

/* ============================ 小工具 ============================ */

/** 数字 → 36 进制（与主插件一致，保证同一份元数据可互读）。 */
function b36(n) {
  const v = Math.round(Number(n) || 0);
  if (!v) return '';
  return (v < 0 ? '-' : '') + Math.abs(v).toString(36);
}

function un36(s, def) {
  if (s === undefined || s === null || s === '') return def;
  const n = parseInt(s, 36);
  return isNaN(n) ? def : n;
}

/** 表指纹（有符号 int32）→ 紧凑键。解码必须按有符号读回，否则跨会话键会变。 */
function hashToKey(h) { return (h >>> 0).toString(36); }

/** 字符串 → 有符号 int32（与主插件 tableKey 用同一算法）。 */
function hashCode(s) {
  let h = 0;
  const str = String(s || '');
  for (let i = 0; i < str.length; i++) {
    h = (h << 5) - h + str.charCodeAt(i);
    h |= 0;
  }
  return h;
}

/** YAML 标量：只在必要时加单引号，与主插件写法一致。 */
function yamlScalar(v) {
  const s = String(v == null ? '' : v);
  if (/^[A-Za-z0-9._:;,+=@~\/-]+$/.test(s) && !/^[-?]/.test(s) && s.indexOf(': ') < 0) return s;
  return "'" + s.replace(/'/g, "''") + "'";
}

/** 只裁掉尾部 null，中间的空位必须保留，否则后面的列宽会整体左移。 */
function trimNulls(arr) {
  let n = arr.length;
  while (n && arr[n - 1] === null) n--;
  return arr.slice(0, n);
}

/* ============================ 日期跳转工具 ============================ */

/**
 * 编译一行星期表头格式：按「一～日」顺序给出 7 个星期值，
 * 列之间可用逗号 / 中文逗号 / 空格 / | / 顿号分隔，单个值内用 / 写别名。
 * 例：一,二,三,四,五,六,日/天 → [['一'],['二'],…,['日','天']]。
 * 不是恰好 7 项的行忽略（不报错、不参与识别）。
 */
function compileWeekdayFormat(line) {
  const s = String(line == null ? '' : line).trim();
  if (!s || s.charAt(0) === '#') return null;
  const cols = s.split(/[,，|、\s]+/).filter(Boolean);
  if (cols.length !== 7) return null;
  const groups = cols.map((c) => c.split('/').map((x) => x.trim().toLowerCase()).filter(Boolean));
  return groups.some((g) => !g.length) ? null : groups;
}

/** 设置页预览：把一行星期格式拆成 7 个位置的值；不合法时提示缺了几项。 */
function previewWeekdayFormat(line) {
  const groups = compileWeekdayFormat(line);
  if (groups) return { text: groups.map((g) => g.join('/')).join(' '), ok: true, count: 7 };
  const raw = String(line == null ? '' : line).trim();
  const count = raw ? raw.split(/[,，|、\s]+/).filter(Boolean).length : 0;
  return { text: raw.replace(/[,，|、\s]+/g, ' ').trim(), ok: false, count };
}

let _wdCacheKey = null;
let _wdCache = [];
function compiledWeekdayFormats(formats) {
  const key = formats == null ? DEFAULT_SETTINGS.weekdayFormats : String(formats);
  if (key === _wdCacheKey) return _wdCache;
  _wdCacheKey = key;
  _wdCache = key.split(/\r?\n/).map(compileWeekdayFormat).filter(Boolean);
  return _wdCache;
}

/** 表头文字 → 星期几（1=一 … 7=日）。按设置里从上到下的格式依次尝试；认不出来返回 0（该列不参与推算）。 */
function weekdayOfHeader(text, formats) {
  const s = String(text == null ? '' : text).replace(/\s+/g, '').toLowerCase();
  if (!s) return 0;
  for (const groups of compiledWeekdayFormats(formats)) {
    for (let i = 0; i < 7; i++) {
      if (groups[i].indexOf(s) >= 0) return i + 1;
    }
  }
  return 0;
}

const ANCHOR_TOKENS = ['yyyy', 'yy', 'mm', 'm', 'dd', 'd'];

/** 记号不能与同字母连写：yyyyy / ddd / mmm 整体按字面处理，避免把 yyyy 误切开。 */
function matchAnchorToken(s, i) {
  for (const tok of ANCHOR_TOKENS) {
    if (!s.startsWith(tok, i)) continue;
    const c = tok.charAt(tok.length - 1);
    if (s.charAt(i + tok.length) === c || (i > 0 && s.charAt(i - 1) === c)) continue;
    return tok;
  }
  return null;
}

/** 把一行格式拆成记号段与字面段。整行忽略空格；[…] 内强制字面。 */
function tokenizeAnchorFormat(line) {
  const s = String(line == null ? '' : line).replace(/\s+/g, '');
  if (!s || s.charAt(0) === '#') return [];
  const out = [];
  for (let i = 0; i < s.length; ) {
    if (s.charAt(i) === '[') {
      const end = s.indexOf(']', i + 1);
      if (end > i) {
        out.push({ lit: s.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }
    const tok = matchAnchorToken(s, i);
    if (tok) {
      out.push({
        tok,
        part: tok === 'yyyy' ? 'y' : tok === 'yy' ? 'yy' : (tok === 'mm' || tok === 'm') ? 'm' : 'd',
      });
      i += tok.length;
    } else {
      out.push({ lit: s.charAt(i) });
      i++;
    }
  }
  return out;
}

/** 把一行格式串编译成正则（记号同 tokenizeAnchorFormat）。 */
function compileAnchorFormat(line) {
  const items = tokenizeAnchorFormat(line);
  if (!items.length) return null;
  const parts = [];
  let re = '^';
  for (const it of items) {
    if (it.lit !== undefined) {
      re += it.lit.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    } else {
      re += it.part === 'y' ? '(\\d{4})' : it.part === 'yy' ? '(\\d{2})' : '(\\d{1,2})';
      parts.push(it.part);
    }
  }
  re += '$';
  try { return { re: new RegExp(re), parts }; } catch (e) { return null; }
}

/** 设置页预览：把记号替换成示例日期（2026-12-21）的值，字面原样保留。
 *  例：yyyyy-ddd-m → yyyyy-ddd-12；yyyy-m-d → 2026-12-21；ddD → 21D。 */
function previewAnchorFormat(line, sample) {
  const d = sample || { y: 2026, m: 12, d: 21 };
  const p2 = (n) => (n < 10 ? '0' + n : String(n));
  const items = tokenizeAnchorFormat(line);
  const hasDate = items.some((it) => it.part === 'd' || it.part === 'm' || it.part === 'y' || it.part === 'yy');
  let out = '';
  for (const it of items) {
    if (it.lit !== undefined) { out += it.lit; continue; }
    if (it.part === 'y') out += String(d.y);
    else if (it.part === 'yy') out += String(d.y).slice(-2);
    else if (it.part === 'm') out += p2(d.m);
    else out += p2(d.d);
  }
  return { text: out, hasDate };
}

let _fmtCacheKey = null;
let _fmtCache = [];
function compiledAnchorFormats(formats) {
  const key = formats == null ? DEFAULT_SETTINGS.anchorFormats : String(formats);
  if (key === _fmtCacheKey) return _fmtCache;
  _fmtCacheKey = key;
  _fmtCache = key.split(/\r?\n/).map(compileAnchorFormat).filter(Boolean);
  return _fmtCache;
}

/** 单元格文字 → {y,m,d}。按设置里从上到下的格式依次尝试；未命中返回 null。 */
function parseDateAnchor(text, year, month, formats) {
  const s = String(text == null ? '' : text).replace(/\s+/g, '');
  if (!s) return null;
  for (const f of compiledAnchorFormats(formats)) {
    const m = f.re.exec(s);
    if (!m) continue;
    let y = year, mo = month, d = NaN;
    for (let i = 0; i < f.parts.length; i++) {
      const val = Number(m[i + 1]);
      if (f.parts[i] === 'y') y = val;
      else if (f.parts[i] === 'yy') y = 2000 + val;
      else if (f.parts[i] === 'm') mo = val;
      else d = val;
    }
    if (isFinite(d)) return { y, m: mo, d };
  }
  return null;
}

/** {y,m,d} → UTC 毫秒；日期不存在（2 月 30 之类）返回 NaN。 */
function dateStamp(d) {
  const t = Date.UTC(d.y, d.m - 1, d.d);
  const dt = new Date(t);
  if (dt.getUTCFullYear() !== d.y || dt.getUTCMonth() !== d.m - 1 || dt.getUTCDate() !== d.d) return NaN;
  return t;
}

/**
 * 日期提示文案：iso（YYYY-MM-DD）→ 2026/12/28；认不出（空 / 格式不对）返回 ''。
 * 只做纯字符串转换，zone / 本地时区不参与。
 */
function dateTipLabel(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso == null ? '' : iso).trim());
  return m ? m[1] + '/' + m[2] + '/' + m[3] : '';
}

function isoOfStamp(t) {
  const dt = new Date(t);
  const p = (n) => (n < 10 ? '0' + n : String(n));
  return dt.getUTCFullYear() + '-' + p(dt.getUTCMonth() + 1) + '-' + p(dt.getUTCDate());
}

/** 一天（毫秒）。日期推算全部走 UTC，避开夏令时 / 本地时区偏移。 */
const DAY_MS = 86400000;

/** UTC 毫秒 → 星期几（1=一 … 7=日）。 */
function weekdayOfStamp(t) {
  return ((new Date(t).getUTCDay() + 6) % 7) + 1;
}

/**
 * 按 Obsidian 核心「日记」配置里的 format 生成相对路径（不含 .md）。
 * 只实现日期类记号：YYYY / YY / MM / M / DD / D，方括号内为原样输出（[..]）。
 * 够覆盖 Journal/YYYY/YYYYMM/YYYYMMDD 这类写法，不引第三方日期库。
 */
function formatDailyDate(d, format) {
  const p2 = (n) => (n < 10 ? '0' + n : String(n));
  return String(format || '').replace(/\[([^\]]*)\]|YYYY|YY|MM|M|DD|D/g, (m, lit) => {
    if (lit !== undefined) return lit;
    switch (m) {
      case 'YYYY': return String(d.y);
      case 'YY': return String(d.y).slice(-2);
      case 'MM': return p2(d.m);
      case 'M': return String(d.m);
      case 'DD': return p2(d.d);
      case 'D': return String(d.d);
      default: return m;
    }
  });
}

/* ============================ 元数据编解码 ============================ */

/**
 * 段位与主插件完全相同：
 *   0 列宽  1 行高  2 表头高  3 标志位  4 合并  5 排序快照  6 表头对齐  末尾 :v1
 * 本插件只用 0/1/2/6，但 4/5 必须原样带回，否则会把主插件的数据抹掉。
 */
function decodeMeta(raw) {
  const parts = String(raw || '').split(':');
  /* 版本段（encodeMeta 恒定追加在尾部，形如 :v1）必须先摘掉再按段位取值。
     尾部空字段会被 encodeMeta 裁掉，所以只记了列宽时串是「列宽:v1」——
     版本段正好落在 p[1]（行高）的位置上，"v1" 被 parseInt(..., 36) 读成 1117，
     整行就被撑到 1117px；有列宽 + 行高时同理落到 p[2]（表头高）。
     只认 v1~v99：真实尺寸要在 36 进制里写成 "vN" 得是 1117px 以上，不可能是尺寸。 */
  const last = parts.length > 1 ? parts[parts.length - 1] : '';
  if (/^v\d+$/.test(last) && parseInt(last.slice(1), 10) <= 99) parts.pop();
  const p = parts;
  const numList = (s) => trimNulls(String(s || '').split(',').map((x) => (x === '' ? null : un36(x, null))));
  return {
    cw: numList(p[0]),
    rh: numList(p[1]),
    hh: un36(p[2], 0),
    hidden: String(p[3] || '').indexOf('h') >= 0,
    // 合并与排序本插件不解释，但保留原文以便原样写回
    mergesRaw: String(p[4] || ''),
    snapRaw: String(p[5] || ''),
    ha: /^[lcr]$/.test(String(p[6] || '')) ? p[6] : undefined,
  };
}

function encodeMeta(m) {
  const cw = (m.cw || []).map(b36).join(',');
  const rh = (m.rh || []).map(b36).join(',');
  const hh = b36(m.hh);
  const flags = m.hidden ? 'h' : '';
  const ha = (m.ha === 'l' || m.ha === 'c' || m.ha === 'r') ? m.ha : '';
  const parts = [cw, rh, hh, flags, m.mergesRaw || '', m.snapRaw || '', ha];
  while (parts.length && !parts[parts.length - 1]) parts.pop();
  if (!parts.length) return '';
  return parts.join(':') + ':v' + META_FORMAT_VERSION;
}

/** 整条属性值 → { key: meta }。多表之间用 ; 连接。 */
function parseMetaProp(raw) {
  const out = {};
  String(raw || '').split(';').forEach((seg) => {
    if (!seg) return;
    const i = seg.indexOf(':');
    if (i <= 0) return;
    const key = seg.slice(0, i);
    const body = seg.slice(i + 1);
    if (key && body) out[key] = decodeMeta(body);
  });
  return out;
}

function buildMetaProp(map) {
  const segs = [];
  Object.keys(map || {}).forEach((k) => {
    const enc = encodeMeta(map[k]);
    if (enc) segs.push(k + ':' + enc);
  });
  return segs.join(';');
}

/* ============================ 正文 frontmatter 读写 ============================ */

/**
 * 只动 `penge-table` 这一行的纯文本操作。
 * 不用 processFrontMatter：笔记本来没有属性区时它可能静默失败，
 * 插件这侧收不到任何错误，重开笔记样式全丢。
 */
function splitFrontMatter(text) {
  const src = String(text == null ? '' : text);
  const nl = src.indexOf('\r\n') >= 0 ? '\r\n' : '\n';
  const bom = src.charCodeAt(0) === 0xFEFF ? '\uFEFF' : '';
  const body = bom ? src.slice(1) : src;
  const lines = body.split(/\r?\n/);
  const isFence = (s) => /^(---|\.\.\.)[ \t]*$/.test(String(s == null ? '' : s));
  const out = { src, nl, bom, lines, exists: false, close: -1, head: [] };
  if (!isFence(lines[0])) return out;
  for (let i = 1; i < lines.length; i++) {
    if (isFence(lines[i])) {
      out.exists = true;
      out.close = i;
      out.head = lines.slice(1, i);
      return out;
    }
  }
  return out;
}

function metaPropFromText(text) {
  const fm = splitFrontMatter(text);
  if (!fm.exists) return '';
  for (const line of fm.head) {
    const m = /^penge-table[ \t]*:[ \t]*(.*)$/.exec(line);
    if (m) {
      let v = m[1];
      if (v.length > 1 && v[0] === "'" && v[v.length - 1] === "'") v = v.slice(1, -1).replace(/''/g, "'");
      return v;
    }
  }
  return '';
}

/** 返回新正文；不需要改动返回 null。value 为空串 = 删除该属性。 */
function applyMetaProp(text, value) {
  const fm = splitFrontMatter(text);
  const line = value ? (FM_KEY + ': ' + yamlScalar(value)) : '';
  const KEY_RE = /^penge-table[ \t]*:/;

  if (!fm.exists) {
    if (!line) return null;
    const next = fm.bom + ['---', line, '---', ''].join(fm.nl) + fm.lines.join(fm.nl);
    return next === fm.src ? null : next;
  }

  const head = fm.head.slice();
  const rest = fm.lines.slice(fm.close + 1);
  const idx = head.findIndex((ln) => KEY_RE.test(ln));
  if (idx >= 0) {
    if (!line) head.splice(idx, 1);
    else head[idx] = line;
  } else if (line) {
    head.push(line);
  } else {
    return null;
  }

  const next = head.length
    ? fm.bom + ['---'].concat(head, ['---'], rest).join(fm.nl)
    : fm.bom + rest.join(fm.nl);
  return next === fm.src ? null : next;
}

/** 单区间最小差异：把改动压成一次 replaceRange，不打乱光标与撤销栈。 */
function textDiff(a, b) {
  const x = String(a == null ? '' : a);
  const y = String(b == null ? '' : b);
  if (x === y) return null;
  const n = Math.min(x.length, y.length);
  let i = 0;
  while (i < n && x.charCodeAt(i) === y.charCodeAt(i)) i++;
  let j = 0;
  while (j < n - i && x.charCodeAt(x.length - 1 - j) === y.charCodeAt(y.length - 1 - j)) j++;
  return { from: i, to: x.length - j, insert: y.slice(i, y.length - j) };
}

/**
 * 找直接子元素里第一个带指定 class 的节点。
 * 不用 `:scope > .x`：旧版移动端 WebView 不支持 :scope，会静默返回 null，
 * 结果就是手柄重复叠加 / 单元格内容定位失败。
 */
function directChildByClass(parent, cls) {
  if (!parent || !parent.children) return null;
  const list = parent.children;
  for (let i = 0; i < list.length; i++) {
    const n = list[i];
    if (n && n.classList && n.classList.contains(cls)) return n;
  }
  return null;
}

/* ============================ 插件主体 ============================ */

class PengeTableMinus extends Plugin {
  async onload() {
    await this.loadSettings();
    this._metaCache = new Map();
    this._lastWritten = null;
    this._savePath = '';
    this._saveTimer = null;
    this._timers = new Set();
    this._docs = [];
    this._observer = null;
    this._modWins = new Set();
    this._ctxDocs = new Set();
    this._lastContextMenu = null;

    this.addSettingTab(new PtmSettingTab(this.app, this));
    this.bindModifierKeys();
    // 右键直接点在链接上（没有选区、光标也不在链接里）时，菜单回调拿不到鼠标位置；
    // 在捕获阶段记下这次 contextmenu 事件，供 bindLinkMenu 用 editor.posAtMouse 定位链接。
    this.bindContextCapture(typeof document !== 'undefined' ? document : null);
    this.registerEvent(this.app.workspace.on('editor-menu', (menu, editor, view) => {
      try { this.bindLinkMenu(menu, editor, view); } catch (e) { this.warn('万链菜单失败', e); }
    }));
    // 阅读模式 / Live Preview 里已渲染的链接（含表格格子里的链接）右键：
    // Obsidian 不走 editor-menu，而是直接拼链接菜单并派发 link-menu / url-menu。
    this.registerEvent(this.app.workspace.on('link-menu', (menu, linktext, sourcePath, file, source) => {
      try { this.bindRenderedLinkMenu(menu, linktext, sourcePath, file, source); } catch (e) { this.warn('万链菜单失败', e); }
    }));
    this.registerEvent(this.app.workspace.on('url-menu', (menu, url) => {
      try { this.bindRenderedUrlMenu(menu, url); } catch (e) { this.warn('万链菜单失败', e); }
    }));

    // 阅读模式 / Live Preview 都走这一个后处理器
    this.registerMarkdownPostProcessor((el) => {
      /* Live Preview 是按「格」调后处理器的：改过某个格子后 Obsidian 会原地重建该格的
         .table-cell-wrapper（contentEl.empty() 后把原始节点塞回去），此时传进来的 el 是
         格子本身、里面找不到 table；而表上还挂着 ptm-done，观察器也不会再补，列表渲染
         就此丢失。所以遇到格子就只把这一格补渲染一次（renderCellList 本身幂等）。 */
      if (el && el.classList && el.classList.contains('table-cell-wrapper')) {
        try {
          const table = el.closest && el.closest('.' + TABLE_CLASS);
          if (table && table.classList.contains(DONE_CLASS)
            && !table.classList.contains('penge-done') && !this.mainPluginActive()) {
            this.renderCellList(el.parentElement || el);
            try { this.markDateCells(table); } catch (e) { /* 忽略 */ }
          }
        } catch (e) { /* 忽略 */ }
        return;
      }
      el.querySelectorAll('table:not(.' + DONE_CLASS + ')').forEach((t) => {
        try { this.enhance(t); } catch (e) { this.warn('增强表格失败', e); }
      });
    });

    this.app.workspace.onLayoutReady(() => {
      try {
        this.documents().forEach((d) => this.enhanceAllIn(d));
        this.bindExtraDocs();
        this.observe();
        this.bindResize();
      } catch (e) { this.warn('初始化失败', e); }
    });

    // 笔记内容变化 → 丢掉该文件的元数据缓存（可能被手改 / 同步）
    this.registerEvent(this.app.metadataCache.on('changed', (file) => {
      try { if (file && file.path) this._metaCache.delete(file.path); } catch (e) { /* 忽略 */ }
    }));
    this.registerEvent(this.app.vault.on('delete', (file) => {
      try { if (file && file.path) this._metaCache.delete(file.path); } catch (e) { /* 忽略 */ }
    }));
    // 新开 pop-out 时补挂
    this.registerEvent(this.app.workspace.on('layout-change', () => {
      try { this.bindExtraDocs(); this.bindModifierKeys(); } catch (e) { /* 忽略 */ }
    }));
  }

  onunload() {
    this.flushSave();
    this._timers.forEach((t) => clearTimeout(t));
    this._timers.clear();
    try {
      if (this._onResize && typeof window !== 'undefined') window.removeEventListener('resize', this._onResize);
    } catch (e) { /* 忽略 */ }
    if (this._observer) {
      try { this._observer.disconnect(); } catch (e) { /* 忽略 */ }
      this._observer = null;
    }
    this.documents().forEach((d) => {
      try { if (d.body && d.body.classList) d.body.classList.remove(MOD_CLASS); } catch (e) { /* 忽略 */ }
      try {
        d.querySelectorAll('.' + OWN_SCROLL_CLASS).forEach((w) => {
          if (w.parentNode) w.parentNode.insertBefore(w.firstChild, w);
          w.remove();
        });
      } catch (e) { /* 忽略 */ }
      try {
        d.querySelectorAll('.' + TABLE_CLASS).forEach((t) => this.cleanTable(t));
      } catch (e) { /* 忽略 */ }
    });
  }

  warn(msg, err) {
    try { console.warn('[PengeTableMinus] ' + msg, err || ''); } catch (e) { /* 忽略 */ }
  }

  /* ---------- 设置 ---------- */

  async loadSettings() {
    let data = null;
    try { data = await this.loadData(); } catch (e) { data = null; }
    this.settings = Object.assign({}, DEFAULT_SETTINGS, data && typeof data === 'object' ? data : {});
    if (typeof this.settings.dateJump !== 'boolean') this.settings.dateJump = DEFAULT_SETTINGS.dateJump;
    if (typeof this.settings.dateJumpNoAsk !== 'boolean') this.settings.dateJumpNoAsk = DEFAULT_SETTINGS.dateJumpNoAsk;
    if (typeof this.settings.quickLink !== 'boolean') this.settings.quickLink = DEFAULT_SETTINGS.quickLink;
    if (typeof this.settings.anchorFormats !== 'string') this.settings.anchorFormats = DEFAULT_SETTINGS.anchorFormats;
    if (typeof this.settings.weekdayFormats !== 'string') this.settings.weekdayFormats = DEFAULT_SETTINGS.weekdayFormats;
  }

  async saveSettings() {
    try { await this.saveData(this.settings); } catch (e) { this.warn('保存设置失败', e); }
  }

  /* ---------- 文档范围（主窗口 + pop-out） ---------- */

  documents() {
    const list = [];
    const push = (d) => { if (d && d.querySelectorAll && list.indexOf(d) < 0) list.push(d); };
    push(typeof document !== 'undefined' ? document : null);
    try {
      const ws = this.app.workspace;
      if (ws && typeof ws.iterateAllLeaves === 'function') {
        ws.iterateAllLeaves((leaf) => {
          const el = leaf && leaf.view && leaf.view.containerEl;
          if (el && el.ownerDocument) push(el.ownerDocument);
        });
      }
    } catch (e) { /* 忽略 */ }
    this._docs = list;
    return list;
  }

  workspaceRoot() {
    try {
      const c = this.app.workspace && this.app.workspace.containerEl;
      if (c && c.querySelectorAll) return c;
    } catch (e) { /* 忽略 */ }
    return (typeof document !== 'undefined' ? document.body : null);
  }

  /** 只增强工作区里的表格：设置面板 / 插件列表等 UI 表格不能碰。 */
  enhanceAllIn(doc) {
    const scope = doc === (typeof document !== 'undefined' ? document : null)
      ? (this.workspaceRoot() || doc.body)
      : doc.body;
    if (!scope || !scope.querySelectorAll) return;
    scope.querySelectorAll('table').forEach((t) => {
      if (t.closest && t.closest('.modal, .menu, .prompt, .suggestion-container')) return;
      try { this.enhance(t); } catch (e) { /* 单表失败不影响其它 */ }
    });
  }

  bindExtraDocs() {
    const main = typeof document !== 'undefined' ? document : null;
    this.documents().forEach((d) => {
      if (d === main) return;
      try { this.enhanceAllIn(d); } catch (e) { /* 忽略 */ }
      // pop-out 窗口各自一个 document：右键捕获也得挂上，否则在弹窗里右键链接没有「万链」
      try { this.bindContextCapture(d); } catch (e) { /* 忽略 */ }
    });
  }

  /** 在某个 document 上捕获 contextmenu（主窗口与每个 pop-out 各挂一次，不重复注册）。 */
  bindContextCapture(doc) {
    if (!doc || typeof doc.addEventListener !== 'function') return false;
    if (!this._ctxDocs) this._ctxDocs = new Set();
    if (this._ctxDocs.has(doc)) return false;
    this._ctxDocs.add(doc);
    try {
      this.registerDomEvent(doc, 'contextmenu', (ev) => {
        try { this._lastContextMenu = { ev, t: Date.now() }; } catch (e) { /* 忽略 */ }
      }, true);
      return true;
    } catch (e) {
      this._ctxDocs.delete(doc);
      this.warn('绑定右键捕获失败', e);
      return false;
    }
  }

  /** 窗口缩放 / 侧栏开合后重判「放不放得下」，否则宽表会一直停在旧判断上。 */
  bindResize() {
    if (typeof window === 'undefined' || !window.addEventListener) return;
    this._onResize = () => {
      // 缩放事件密集，攒一下再算；重判只读一次宽度，不逐帧测量
      this.later('resize', () => {
        this.documents().forEach((d) => {
          try {
            d.querySelectorAll('.' + TABLE_CLASS).forEach((t) => {
              try { this.refreshScroll(t); } catch (e) { /* 忽略 */ }
            });
          } catch (e) { /* 忽略 */ }
        });
      }, 150);
    };
    window.addEventListener('resize', this._onResize);
  }

  /** 统一观察器：Live Preview 里表格会反复重建，新表要补增强。 */
  observe() {
    if (this._observer || typeof MutationObserver === 'undefined') return;
    const targets = [];
    this.documents().forEach((d) => {
      const root = d === (typeof document !== 'undefined' ? document : null)
        ? (this.workspaceRoot() || d.body)
        : d.body;
      if (root) targets.push(root);
    });
    if (!targets.length) return;

    let pending = false;
    const run = () => {
      pending = false;
      this.documents().forEach((d) => {
        try {
          d.querySelectorAll('table:not(.' + DONE_CLASS + ')').forEach((t) => {
            if (t.closest && t.closest('.modal, .menu, .prompt, .suggestion-container')) return;
            try { this.enhance(t); } catch (e) { /* 忽略 */ }
          });
          /* 已增强的表：Live Preview 改过格子后内容会被原地重建，列表渲染要补回来。
             renderCellLists 幂等（已处理过的格子直接返回），不会造成观察器自激。 */
          d.querySelectorAll('table.' + TABLE_CLASS).forEach((t) => {
            if (t.closest && t.closest('.modal, .menu, .prompt, .suggestion-container')) return;
            if (t.classList.contains('penge-done') || this.mainPluginActive()) return;
            try { this.renderCellLists(t); } catch (e) { /* 忽略 */ }
          });
        } catch (e) { /* 忽略 */ }
      });
    };

    this._observer = new MutationObserver(() => {
      if (pending) return;
      pending = true;
      this.later('dom', run, 60);
    });
    targets.forEach((t) => {
      try {
        this._observer.observe(t, { childList: true, subtree: true });
      } catch (e) { /* 忽略 */ }
    });
  }

  /** 一次性定时器，统一登记以便卸载时清理。 */
  later(key, fn, ms) {
    this.cancel(key);
    const t = setTimeout(() => {
      this._timers.delete(t);
      try { fn(); } catch (e) { this.warn('定时任务失败', e); }
    }, ms);
    t.__ptmKey = key;
    this._timers.add(t);
    return t;
  }

  cancel(key) {
    this._timers.forEach((t) => {
      if (t.__ptmKey === key) {
        clearTimeout(t);
        this._timers.delete(t);
      }
    });
  }

  /* ============================ 表格身份与元数据 ============================ */

  /** 表头文字拼接后的哈希。与主插件同算法，两个插件才能认成同一张表。 */
  tableKey(table) {
    const hr = table && table.querySelector ? table.querySelector('thead tr') : null;
    if (!hr) return '';
    let t = '';
    hr.querySelectorAll('th').forEach((th) => {
      let txt = '';
      try {
        const clone = th.cloneNode(true);
        // 自己的手柄会污染文字，必须摘掉再算
        clone.querySelectorAll('.' + COL_RZ + ', .' + ROW_RZ).forEach((n) => n.remove());
        txt = (clone.textContent || '').trim();
      } catch (e) { txt = (th.textContent || '').trim(); }
      // 合并记号不参与身份（本插件不处理合并，但主插件写过的表也要认得出）
      t += (/^(\^\^|<)$/.test(txt) ? '' : txt) + '|';
    });
    return 't' + hashCode(t);
  }

  metaKeyOf(table) {
    const k = this.tableKey(table);
    if (!k || k.length < 2) return '';
    const n = parseInt(k.slice(1), 10);
    if (isNaN(n)) return '';
    return hashToKey(n);
  }

  activeFile() {
    try {
      const view = this.app.workspace.getActiveViewOfType(MarkdownView);
      if (view && view.file) return view.file;
      return this.app.workspace.getActiveFile ? this.app.workspace.getActiveFile() : null;
    } catch (e) { return null; }
  }

  fileMetaMap(file) {
    const f = file || this.activeFile();
    if (!f) return {};
    const hit = this._metaCache.get(f.path);
    if (hit) return hit;
    let raw = '';
    try {
      const cache = this.app.metadataCache && this.app.metadataCache.getFileCache(f);
      const fm = cache && cache.frontmatter;
      if (fm && fm[FM_KEY] !== undefined) raw = fm[FM_KEY];
    } catch (e) { raw = ''; }
    const map = parseMetaProp(raw);
    this._metaCache.set(f.path, map);
    return map;
  }

  tableMeta(table) {
    const key = this.metaKeyOf(table);
    const empty = { cw: [], rh: [], hh: 0, hidden: false, mergesRaw: '', snapRaw: '', ha: undefined };
    if (!key) return empty;
    const map = this.fileMetaMap();
    return map[key] || empty;
  }

  setTableMeta(table, patch) {
    const key = this.metaKeyOf(table);
    if (!key) return false;
    const map = this.fileMetaMap();
    const cur = map[key] || { cw: [], rh: [], hh: 0, hidden: false, mergesRaw: '', snapRaw: '', ha: undefined };
    map[key] = Object.assign({}, cur, patch || {});
    this.scheduleSave();
    return true;
  }

  scheduleSave() {
    try {
      const f = this.activeFile();
      if (f && f.path) this._savePath = f.path;
    } catch (e) { /* 忽略 */ }
    this.later('metaSave', () => { this.flushSave(); }, SAVE_DELAY);
  }

  async flushSave() {
    const want = this._savePath;
    this._savePath = '';
    let file = this.activeFile();
    // 节流窗口里换了笔记：按路径把上一篇找回来写完，别写到别人身上
    if (want && (!file || file.path !== want)) {
      let alt = null;
      try {
        const vault = this.app.vault;
        if (vault && typeof vault.getAbstractFileByPath === 'function') alt = vault.getAbstractFileByPath(want);
      } catch (e) { alt = null; }
      file = alt || null;
    }
    if (!file) return false;

    const value = buildMetaProp(this.fileMetaMap(file));
    if (this._lastWritten && this._lastWritten.path === file.path
      && this._lastWritten.value === value) return true;

    const how = await this.writeMetaProp(file, value);
    if (!how) return false;
    // 缓存保留：metadataCache 晚一拍才更新，清早了会把旧值读回来，列宽会弹回去
    this._lastWritten = { path: file.path, value };
    return true;
  }

  editorForFile(file) {
    if (!file) return null;
    const usable = (ed) => ed && typeof ed.getValue === 'function'
      && typeof ed.replaceRange === 'function' && typeof ed.offsetToPos === 'function';
    try {
      const ws = this.app.workspace;
      // 目标笔记可能不在当前活动页签（快速链接要写当日日记），先按路径在所有页签里找
      if (ws && typeof ws.iterateAllLeaves === 'function') {
        let found = null;
        ws.iterateAllLeaves((leaf) => {
          if (found) return;
          const v = leaf && leaf.view;
          if (!v || !v.file || v.file.path !== file.path) return;
          if (usable(v.editor)) found = v.editor;
        });
        if (found) return found;
      }
      const view = ws && typeof ws.getActiveViewOfType === 'function'
        ? ws.getActiveViewOfType(MarkdownView) : null;
      if (!view || !view.editor || !view.file) return null;
      if (view.file.path !== file.path) return null;
      if (usable(view.editor)) return view.editor;
    } catch (e) { return null; }
    return null;
  }

  /** 写盘：编辑器优先（内容最准、可撤销），其次 vault.process。 */
  async writeMetaProp(file, value) {
    const verify = (next) => metaPropFromText(next) === String(value || '');

    const ed = this.editorForFile(file);
    if (ed) {
      try {
        const text = String(ed.getValue() || '');
        const next = applyMetaProp(text, value);
        if (next == null) return 'nochange';
        const d = textDiff(text, next);
        if (d) ed.replaceRange(d.insert, ed.offsetToPos(d.from), ed.offsetToPos(d.to));
        if (!verify(next)) this.warn('属性写入后校验不一致（编辑器路径）');
        return 'editor';
      } catch (e) {
        this.warn('编辑器写属性失败，改用 vault.process', e);
      }
    }

    try {
      const vault = this.app.vault;
      if (vault && typeof vault.process === 'function') {
        let out = '';
        await vault.process(file, (data) => {
          const next = applyMetaProp(data, value);
          if (next == null) { out = String(data || ''); return data; }
          out = next;
          return next;
        });
        if (!verify(out)) this.warn('属性写入后校验不一致（vault 路径）');
        return 'vault';
      }
    } catch (e) {
      this.warn('vault.process 写属性失败', e);
    }
    return '';
  }

  /* ---------- 增强主流程 ---------- */

  /**
   * 主插件是否启用。两者都启用时必然会争同一张表（两套手柄、两套滚动容器），
   * 所以只要主插件在运行，本插件就整体让位 —— 它本来就是「极简替代品」，
   * 不是叠加增强。
   */
  mainPluginActive() {
    try {
      const pm = this.app && this.app.plugins;
      if (pm && pm.enabledPlugins && typeof pm.enabledPlugins.has === 'function') {
        return pm.enabledPlugins.has('penge-table-plus');
      }
    } catch (e) { /* 忽略 */ }
    return false;
  }

  enhance(table) {
    if (!table || !table.classList || table.classList.contains(DONE_CLASS)) return;
    // 主插件已经处理过的表跳过，避免两套手柄叠在一起
    if (table.classList.contains('penge-done')) return;
    if (this.mainPluginActive()) {
      if (!this._warnedCoexist) {
        this._warnedCoexist = true;
        this.warn('检测到 Penge Table Plus 已启用，Minus 让位不再处理表格；如需极简版请停用 Plus。');
      }
      return;
    }
    const thead = table.querySelector('thead');
    const tbody = table.querySelector('tbody');
    if (!thead || !tbody || !tbody.querySelector('tr')) return;

    table.classList.add(DONE_CLASS, TABLE_CLASS);

    try { this.applyHeaderAlign(table); } catch (e) { /* 忽略 */ }
    try { this.buildCols(table); } catch (e) { this.warn('列宽初始化失败', e); }
    try { this.applyRowHeights(table); } catch (e) { this.warn('行高初始化失败', e); }
    /* 先排列表再挂手柄：阅读模式下 wrap 就是 td 本身，列表渲染收尾会清空 wrap 的内容，
       手柄若已挂上会被一起卷进 .ptm-ln 里（不再是 td 的直接子节点，
       td:has(.cm-editor) > .ptm-col-resizer 这类「直接子元素」规则随之失效）。 */
    try { this.renderCellLists(table); } catch (e) { /* 忽略 */ }
    try { this.markDateCells(table); } catch (e) { /* 忽略 */ }
    try { this.bindResizers(table); } catch (e) { this.warn('手柄绑定失败', e); }
    try { this.bindDateJump(table); } catch (e) { /* 忽略 */ }
    try { this.refreshScroll(table); } catch (e) { /* 忽略 */ }
  }

  cleanTable(table) {
    if (!table) return;
    try {
      table.querySelectorAll('.' + COL_RZ + ', .' + ROW_RZ).forEach((n) => n.remove());
    } catch (e) { /* 忽略 */ }
    try {
      if (table.__ptmDateClick) {
        table.removeEventListener('pointerdown', table.__ptmDateClick, true);
        table.__ptmDateClick = null;
      }
    } catch (e) { /* 忽略 */ }
    try {
      table.querySelectorAll('.' + DATE_CLASS).forEach((td) => {
        td.classList.remove(DATE_CLASS);
        if (td.removeAttribute) td.removeAttribute(DATE_ATTR);
      });
    } catch (e) { /* 忽略 */ }
    try {
      table.classList.remove(TABLE_CLASS, DONE_CLASS, FIXED_CLASS,
        'ptm-ha-l', 'ptm-ha-c', 'ptm-ha-r', 'ptm-resizing', 'ptm-row-resizing');
    } catch (e) { /* 忽略 */ }
    this.clearScroll(table);
  }

  /* ---------- 功能 4：标题行对齐 ---------- */

  /**
   * 表头默认居中。笔记里已记录 ha 时按记录来（主插件写的 l/r 不会被抹掉）。
   * 只压 thead，正文列对齐不动。
   */
  applyHeaderAlign(table) {
    const a = this.tableMeta(table).ha;
    const pick = (a === 'l' || a === 'r') ? a : 'c';
    ['l', 'c', 'r'].forEach((x) => table.classList.remove('ptm-ha-' + x));
    table.classList.add('ptm-ha-' + pick);
  }

  /* ---------- 功能 1a：列宽 ---------- */

  buildCols(table) {
    const ths = Array.from(table.querySelectorAll('thead tr:first-child th'));
    if (!ths.length) return;

    // 列数以表头跨列总数为准（表头被合并时 th 会少于真实列数）
    let colCount = 0;
    ths.forEach((th) => {
      colCount += parseInt(th.getAttribute('colspan') || '1', 10) || 1;
    });
    if (!colCount) return;

    let cg = table.querySelector('colgroup');
    if (cg) cg.remove();
    cg = table.ownerDocument.createElement('colgroup');

    const saved = this.tableMeta(table).cw || [];
    for (let c = 0; c < colCount; c++) {
      const col = table.ownerDocument.createElement('col');
      col.dataset.col = String(c);
      const w = saved[c];
      if (w) col.style.width = w + 'px';
      cg.appendChild(col);
    }
    table.insertBefore(cg, table.firstChild);
    this.applyLayout(table);
  }

  /** 所有列都定过宽度 → 固定布局（拖动精确、可压得很窄）；否则交给浏览器自动排版。 */
  applyLayout(table) {
    const cols = Array.from(table.querySelectorAll('colgroup col'));
    const allFixed = cols.length > 0 && cols.every((c) => c.style.width);
    table.classList.toggle(FIXED_CLASS, allFixed);
    if (allFixed) {
      let sum = 0;
      cols.forEach((c) => { sum += parseFloat(c.style.width) || 0; });
      table.style.width = Math.round(sum) + 'px';
    } else {
      table.style.removeProperty('width');
    }
  }

  /**
   * 量出每一列的右边界。不直接用表头：表头被合并时 th 数量与真实列数不一致。
   * 挑一行「没有隐藏格、跨列总数最大」的行来量，它的右缘正好落在列边界上。
   */
  columnEdges(table) {
    const rows = Array.from(table.querySelectorAll('tr')).map((tr) =>
      Array.from(tr.children).filter((c) => c.tagName === 'TD' || c.tagName === 'TH'));
    const clean = rows.filter((cells) => cells.length
      && cells[0].getBoundingClientRect().width > 0);
    if (!clean.length) return [];

    let best = clean[0];
    let bestScore = -1;
    clean.forEach((cells) => {
      const spans = cells.map((c) => parseInt(c.getAttribute('colspan') || '1', 10) || 1);
      const sum = spans.reduce((a, b) => a + b, 0);
      const score = (spans.every((s) => s === 1) ? 1000 : 0) + sum;
      if (score > bestScore) { bestScore = score; best = cells; }
    });

    let acc = 0;
    return best.map((cell) => {
      acc += parseInt(cell.getAttribute('colspan') || '1', 10) || 1;
      return { col: acc - 1, right: cell.getBoundingClientRect().right };
    });
  }

  /** 用几何位置反查「这格右缘属于第几列」：合并之后仍能对齐。 */
  resolveColIndex(cell) {
    const table = cell.closest('table');
    if (!table) return -1;
    const edges = this.columnEdges(table);
    if (!edges.length) return -1;
    const right = cell.getBoundingClientRect().right;
    let best = edges[0].col;
    let bestD = Infinity;
    edges.forEach((e) => {
      const d = Math.abs(e.right - right);
      if (d < bestD) { bestD = d; best = e.col; }
    });
    return best;
  }

  /* ---------- 功能 1b：行高 ---------- */

  applyRowHeights(table) {
    const meta = this.tableMeta(table);
    const saved = meta.rh || [];
    table.querySelectorAll('tbody tr').forEach((tr, i) => {
      const h = saved[i];
      if (!h) return;
      tr.style.height = h + 'px';
      Array.from(tr.children).forEach((td) => { td.style.height = h + 'px'; });
    });
    const headTr = table.querySelector('thead tr');
    if (meta.hh && headTr) {
      headTr.style.height = meta.hh + 'px';
      Array.from(headTr.children).forEach((th) => { th.style.height = meta.hh + 'px'; });
    }
  }

  /* ---------- 功能 1c：手柄与拖动 ---------- */

  /**
   * 每一格的右缘挂竖热区、下缘挂横热区。
   * 热区一律留在本格内侧：探进邻格会把「点邻格」变成「拖本格」，
   * 在合并格附近尤其明显。
   */
  bindResizers(table) {
    const thead = table.querySelector('thead');
    const tbody = table.querySelector('tbody');
    const doc = table.ownerDocument;

    table.querySelectorAll('tr').forEach((tr) => {
      const inHead = !!(thead && thead.contains(tr));
      const bodyIdx = inHead || !tbody ? -1 : Array.from(tbody.querySelectorAll('tr')).indexOf(tr);

      Array.from(tr.children).forEach((cell) => {
        if (cell.tagName !== 'TD' && cell.tagName !== 'TH') return;

        if (!directChildByClass(cell, COL_RZ)) {
          const rz = doc.createElement('div');
          rz.className = COL_RZ;
          rz.setAttribute('aria-hidden', 'true');
          cell.appendChild(rz);
          rz.addEventListener('pointerdown', (e) => {
            e.preventDefault();
            e.stopPropagation();
            const idx = this.resolveColIndex(cell);
            if (idx < 0) return;
            this.holdToDrag(rz, e,
              () => this.startColResize(table, idx, e),
              () => {
                const out = [];
                table.querySelectorAll('.' + COL_RZ).forEach((r) => {
                  const host = r.parentElement;
                  if (host && this.resolveColIndex(host) === idx) out.push(r);
                });
                return out.length ? out : [rz];
              });
          });
        }

        if (!directChildByClass(cell, ROW_RZ)) {
          const rz = doc.createElement('div');
          rz.className = ROW_RZ;
          rz.setAttribute('aria-hidden', 'true');
          cell.appendChild(rz);
          rz.addEventListener('pointerdown', (e) => {
            e.preventDefault();
            e.stopPropagation();
            this.holdToDrag(rz, e,
              () => this.startRowResize(table, tr, inHead, bodyIdx, e),
              () => {
                const list = Array.from(tr.querySelectorAll('.' + ROW_RZ));
                return list.length ? list : [rz];
              });
          });
        }
      });
    });
  }

  /**
   * 长按才进入拖动：短按、或按下就移动，一律当误触放弃 ——
   * 这样在单元格里选字不会意外改掉列宽。
   * getGroup() 返回「同一条线」上的所有热区，蓄力时整条线一起亮。
   */
  holdToDrag(el, ev, start, getGroup) {
    const x0 = ev.clientX;
    const y0 = ev.clientY;
    let settled = false;
    let group = [el];
    try {
      const g = getGroup ? getGroup() : null;
      if (g && g.length) group = g;
    } catch (e) { group = [el]; }

    const arming = (on) => {
      group.forEach((n) => {
        if (!n || !n.classList) return;
        if (on) n.classList.add('ptm-arming');
        else n.classList.remove('ptm-arming');
      });
    };

    const stopTimer = () => {
      if (settled) return false;
      settled = true;
      this.cancel('holdDrag');
      stopDrag();
      arming(false);
      return true;
    };
    const onMove = (e) => {
      if (Math.abs(e.clientX - x0) > HOLD_TOL || Math.abs(e.clientY - y0) > HOLD_TOL) stopTimer();
    };
    const onUp = () => stopTimer();

    const stopDrag = this.dragSession(onMove, onUp);
    arming(true);

    this.later('holdDrag', () => {
      if (!stopTimer()) return;
      try { start(); } catch (e) { this.warn('开始拖动失败', e); }
    }, HOLD_DELAY);
  }

  dragSession(onMove, onUp) {
    const doc = typeof document !== 'undefined' ? document : null;
    if (!doc) return () => {};
    const move = (e) => { try { onMove(e); } catch (err) { /* 忽略 */ } };
    const up = (e) => { try { onUp(e); } catch (err) { /* 忽略 */ } cleanup(); };
    const cleanup = () => {
      doc.removeEventListener('pointermove', move, true);
      doc.removeEventListener('pointerup', up, true);
      doc.removeEventListener('pointercancel', up, true);
    };
    doc.addEventListener('pointermove', move, true);
    doc.addEventListener('pointerup', up, true);
    doc.addEventListener('pointercancel', up, true);
    return cleanup;
  }

  startColResize(table, colIdx, e) {
    const cols = Array.from(table.querySelectorAll('colgroup col'));
    const col = cols[colIdx];
    if (!col) return;

    const edges = this.columnEdges(table);
    const t0 = table.getBoundingClientRect();
    const widths = edges.map((ed, i) => Math.round(ed.right - (i > 0 ? edges[i - 1].right : t0.left)));
    if (!widths[colIdx]) return;

    const startX = e.clientX;
    // 先把当前实际宽度冻结成像素，再切固定布局：被拖的列才能继续缩窄
    cols.forEach((c, i) => {
      if (!c.style.width && widths[i]) c.style.width = widths[i] + 'px';
    });
    table.classList.add(FIXED_CLASS);
    this.applyLayout(table);

    const tRect = table.getBoundingClientRect();
    const startW = widths[colIdx] || 100;
    const before = widths.slice(0, colIdx).reduce((a, b) => a + b, 0);

    const doc = table.ownerDocument;
    const guide = doc.createElement('div');
    guide.className = COL_GUIDE;
    guide.style.top = tRect.top + 'px';
    guide.style.height = tRect.height + 'px';
    guide.style.left = (tRect.left + before + startW) + 'px';
    (doc.body || doc.documentElement).appendChild(guide);
    table.classList.add('ptm-resizing');

    const move = (ev) => {
      const w = Math.max(MIN_COL_W, Math.round(startW + (ev.clientX - startX)));
      col.style.width = w + 'px';
      this.applyLayout(table);
      const r = table.getBoundingClientRect();
      guide.style.left = (r.left + before + w) + 'px';
      guide.style.top = r.top + 'px';
      guide.style.height = r.height + 'px';
    };
    let stopDrag = null;
    const up = () => {
      if (stopDrag) { stopDrag(); stopDrag = null; }
      table.classList.remove('ptm-resizing');
      if (guide.parentNode) guide.remove();
      this.saveColWidths(table);
      this.refreshScroll(table);
    };
    stopDrag = this.dragSession(move, up);
  }

  startRowResize(table, tr, inHead, bodyIdx, e) {
    const startY = e.clientY;
    const startH = Math.round(tr.getBoundingClientRect().height);
    this.freezeLayout(table);

    const tRect = table.getBoundingClientRect();
    const trRect0 = tr.getBoundingClientRect();
    const doc = table.ownerDocument;
    const guide = doc.createElement('div');
    guide.className = ROW_GUIDE;
    guide.style.left = tRect.left + 'px';
    guide.style.width = tRect.width + 'px';
    guide.style.top = trRect0.bottom + 'px';
    (doc.body || doc.documentElement).appendChild(guide);
    table.classList.add('ptm-row-resizing');

    const move = (ev) => {
      const h = Math.max(MIN_ROW_H, Math.round(startH + (ev.clientY - startY)));
      tr.style.height = h + 'px';
      Array.from(tr.children).forEach((td) => { td.style.height = h + 'px'; });
      const r = table.getBoundingClientRect();
      guide.style.left = r.left + 'px';
      guide.style.width = r.width + 'px';
      guide.style.top = (tr.getBoundingClientRect().top + h) + 'px';
    };
    let stopDrag = null;
    const up = () => {
      if (stopDrag) { stopDrag(); stopDrag = null; }
      table.classList.remove('ptm-row-resizing');
      if (guide.parentNode) guide.remove();
      if (inHead) this.saveHeaderHeight(table);
      else this.saveRowHeights(table);
      this.refreshScroll(table);
    };
    stopDrag = this.dragSession(move, up);
  }

  /** 行高要压过内容高度，必须先把表格切成固定布局。 */
  freezeLayout(table) {
    if (table.classList.contains(FIXED_CLASS) && table.style.width) return;
    const cols = Array.from(table.querySelectorAll('colgroup col'));
    const edges = this.columnEdges(table);
    const t0 = table.getBoundingClientRect();
    const widths = edges.map((ed, i) => Math.round(ed.right - (i > 0 ? edges[i - 1].right : t0.left)));
    cols.forEach((c, i) => {
      if (!c.style.width && widths[i]) c.style.width = widths[i] + 'px';
    });
    this.applyLayout(table);
  }

  saveColWidths(table) {
    const arr = [];
    table.querySelectorAll('colgroup col').forEach((c) => {
      const w = parseFloat(c.style.width);
      if (w) arr[+c.dataset.col] = Math.round(w);
    });
    if (!this.metaKeyOf(table)) return;
    this.setTableMeta(table, { cw: arr.some((x) => x) ? arr : [] });
  }

  saveRowHeights(table) {
    const arr = [];
    table.querySelectorAll('tbody tr').forEach((tr, i) => {
      const h = parseFloat(tr.style.height);
      if (h) arr[i] = Math.round(h);
    });
    if (!this.metaKeyOf(table)) return;
    this.setTableMeta(table, { rh: arr.some((x) => x) ? arr : [] });
  }

  saveHeaderHeight(table) {
    const tr = table.querySelector('thead tr');
    if (!tr) return;
    const h = Math.round(tr.getBoundingClientRect().height);
    if (!this.metaKeyOf(table)) return;
    this.setTableMeta(table, { hh: h });
  }

  /* ---------- 功能 2：横向滚动 ---------- */

  /** 表格外面那个「宽度由窗口决定」的容器：编辑态 .cm-table-widget，阅读态 .table-wrapper。 */
  scrollHost(table) {
    if (!table || !table.closest) return null;
    let host = null;
    try { host = table.closest('.cm-table-widget'); } catch (e) { host = null; }
    if (host) return host;
    try { host = table.closest('.table-wrapper'); } catch (e) { host = null; }
    if (host) return host;

    try {
      const parent = table.parentNode;
      if (!parent) return null;
      if (parent.classList && parent.classList.contains(OWN_SCROLL_CLASS)) return parent;
      const wrap = table.ownerDocument.createElement('div');
      wrap.className = OWN_SCROLL_CLASS;
      parent.insertBefore(wrap, table);
      wrap.appendChild(table);
      return wrap;
    } catch (e) { return null; }
  }

  /**
   * 只有真的放不下才把容器变成滚动框：
   * overflow-x 一旦不是 visible，另一轴会被规范强制算成 auto，会裁掉超出的东西。
   * 窄表不该为此付出代价。
   */
  refreshScroll(table) {
    const host = this.scrollHost(table);
    if (!host || !host.classList) return null;

    let need = true;
    try {
      const tw = Math.round(table.getBoundingClientRect().width || 0);
      const vw = Math.round(host.clientWidth || 0);
      if (tw && vw) need = tw > vw + 2;
    } catch (e) { need = true; }

    if (!need) {
      this.clearScroll(table);
      return null;
    }

    if (!host.classList.contains(NSCROLL_CLASS)) {
      host.classList.add(NSCROLL_CLASS);
      // 鼠标左右倾斜滚轮（WheelLeft / WheelRight）本身产生 deltaX，原生即可滚动；
      // 这里只补 shift + 竖向滚轮 这个常见习惯。
      if (!host.__ptmWheel) {
        host.__ptmWheel = (ev) => {
          if (ev.deltaX || !ev.shiftKey) return;
          if (host.scrollWidth <= host.clientWidth) return;
          host.scrollLeft += ev.deltaY;
          ev.preventDefault();
        };
        host.addEventListener('wheel', host.__ptmWheel, { passive: false });
      }
    }
    return host;
  }

  clearScroll(table) {
    try {
      const host = table && table.closest ? table.closest('.' + NSCROLL_CLASS) : null;
      if (host) {
        host.classList.remove(NSCROLL_CLASS);
        if (host.__ptmWheel) {
          host.removeEventListener('wheel', host.__ptmWheel);
          host.__ptmWheel = null;
        }
      }
    } catch (e) { /* 忽略 */ }
    try {
      const own = table && table.parentNode;
      if (own && own.classList && own.classList.contains(OWN_SCROLL_CLASS)) {
        if (own.parentNode) own.parentNode.insertBefore(table, own);
        own.remove();
      }
    } catch (e) { /* 忽略 */ }
  }

  /* ---------- 功能 3：单元格内列表 ---------- */

  /**
   * 把单元格里「一行一条」的列表文本排成真正的 <ul>/<ol>。
   * 只处理列表：代码块、标题、引用、图片一概不碰（那是主插件的事）。
   * 已处理过的格子打标记，重复调用零成本。
   */
  renderCellLists(table) {
    table.querySelectorAll('tbody td').forEach((td) => {
      try { this.renderCellList(td); } catch (e) { /* 单格失败不影响其它 */ }
    });
  }

  /**
   * 一行文字 → 一个 .ptm-ln 行块。
   *
   * 为什么要包行块：.ptm-ln 是块级容器，text-indent 只作用于块的第一行 ——
   *   · 主动换行（源码里的 <br>）→ 新行块的第一行，带上缩进；
   *   · 自动折行（一行太长被挤下去）→ 落在行块左边缘 = 顶格，不缩进。
   * 不包行块时 li 整块带缩进，软折行也跟着缩进，就是「被挤下去的字还带缩进」。
   * 这与主插件 splitCellLines() 是同一套思路，只是这里直接由解析结果生成行块。
   */
  makeLine(doc, cellNodes, stripMarker) {
    // 用 div 而不是 span：行块是块级容器，阅读模式下节点里可能还带着 <p>，
    // span 套块级元素不合法，会连带把行距搞乱。
    const ln = doc.createElement('div');
    ln.className = 'ptm-ln';
    let needStrip = !!stripMarker;
    for (const n of cellNodes) {
      if (!needStrip) { ln.appendChild(n); continue; }
      if (n.nodeType === 3) {
        const s = String(n.nodeValue || '');
        const m = /^(\s*)(?:[-*+]|\d+[.)])(?:\s+|$)/.exec(s);
        if (m) {
          const rest = s.slice(m[0].length);
          if (rest) ln.appendChild(doc.createTextNode(rest));
          needStrip = false;
          continue;
        }
      }
      ln.appendChild(n);
    }
    return ln;
  }

  /**
   * 接管单元格里**已经存在**的 <ol>/<ul>。
   *
   * 阅读模式下 Obsidian 会自己把 `1. xxx` / `- xxx` 渲染成真列表，那种列表的
   * li 带着 16px 横向 padding：文字对齐在 padding 之后，软折行也只能退到 padding
   * 边缘 —— 永远顶不到格，续行也拿不到缩进。
   * 这里照主插件 splitCellLines() 的做法，把 li 里的 <br> 拆成 .ptm-ln 行块并挂
   * ptm-ln-list，序号改由 CSS 的 counter 绝对定位绘制、padding 归零。
   *
   * 整列预检：要么整列都拆成功，要么整列一点不动，绝不留下
   * 「同一个列表里有的 li 有行块、有的没有」的混合态（那种状态下序号会压在裸文字上）。
   * 嵌套列表、任务清单、含代码块 / 引用 / 段落结构的整列交回原生。
   */
  splitExistingLists(root) {
    let lists;
    try { lists = Array.from(root.querySelectorAll('ol, ul')); } catch (e) { return 0; }
    let done = 0;
    for (const list of lists) {
      if (!list || !list.children) continue;
      // 幂等：本插件已经接管过的列表原样跳过
      if (list.classList && list.classList.contains('ptm-ln-list')) continue;
      // 只认顶层列表：祖先链里还有 ol / ul / li 就是嵌套，缩进是层级信息，交回原生
      let nested = false;
      let up = list.parentElement || list.parentNode;
      while (up && up !== root) {
        const t = up.tagName;
        if (t === 'OL' || t === 'UL' || t === 'LI') { nested = true; break; }
        up = up.parentElement || up.parentNode;
      }
      if (nested) continue;
      // 任务清单不接管（勾选框靠负 margin 定位，转成普通条目会错位）
      let hasBox = false;
      try { hasBox = !!list.querySelector('input[type="checkbox"], .task-list-item-checkbox, input'); } catch (e) { /* 忽略 */ }
      if (hasBox) continue;
      const items = Array.from(list.children).filter((n) => n.tagName === 'LI');
      if (!items.length) continue;
      // 整列预检：有嵌套结构或段落包裹就整列不动
      let blocked = false;
      for (const li of items) {
        try { if (li.querySelector('ol, ul, pre, table, blockquote, p')) { blocked = true; break; } } catch (e) { /* 忽略 */ }
      }
      if (blocked) continue;

      const doc = list.ownerDocument || root.ownerDocument;
      let split = 0;
      for (const li of items) {
        try {
          const source = Array.from(li.childNodes || []);
          const lines = [[]];
          for (const n of source) {
            if (n && n.tagName === 'BR') lines.push([]);
            else if (n) lines[lines.length - 1].push(n);
          }
          const built = lines.map((ls) => this.makeLine(doc, ls, false));
          li.textContent = '';
          built.forEach((ln) => li.appendChild(ln));
          split++;
        } catch (e) { /* 单条失败不影响其它 */ }
      }
      if (split !== items.length) continue;
      /* 序号仍由原生 marker 绘制，<ol start> 天然生效，不必再校准 counter。
         这里只把列表挂上类，交给 CSS 处理行块与缩进。 */
      list.classList.add('ptm-ln-list');
      done++;
    }
    return done;
  }

  renderCellList(td) {
    if (!td) return;
    // 正在编辑的格子不碰，否则会把编辑器节点搬走
    if (td.querySelector('.cm-editor, .cm-content, textarea, input')) return;

    const wrap = directChildByClass(td, 'table-cell-wrapper') || td;
    if (!wrap) return;
    // 已有列表（阅读模式下列表是 Obsidian 自己渲染的）→ 接管它，而不是绕过去
    try { this.splitExistingLists(wrap); } catch (e) { /* 忽略 */ }
    // 已有列表 / 代码块 / 引用 / 嵌套表 / 分割线 → 不再自己生成。
    // 这一条同时充当幂等判据：处理过的格子必然含 ul/ol/hr，重复调用直接返回。
    if (wrap.querySelector('ul, ol, pre, blockquote, table, hr')) return;

    /* 收集参与切行的节点。阅读模式下单元格内容可能被 <p> 包着，
       这里把 <p> 当透明容器、只取它的子节点，否则一整个 <p> 会被当成一行，
       里面的 <br> 再也切不开。
       只在内存里展开、先不动 DOM：万一后面判定这格不该处理直接返回，
       单元格必须保持原样，不能因为我们「看过一眼」就少掉 <p> 的间距。 */
    const flat = [];
    const take = (n) => {
      if (!n) return;
      if (n.nodeType === 1 && n.tagName === 'P') {
        Array.from(n.childNodes).forEach(take);
        return;
      }
      flat.push(n);
    };
    Array.from(wrap.childNodes).forEach(take);
    const nodes = flat;
    if (!nodes.length) return;
    const lines = [[]];
    for (const n of nodes) {
      if (n.tagName === 'BR') lines.push([]);
      else lines[lines.length - 1].push(n);
    }
    /* 末尾的 <br>（Shift+Enter 换行后直接离开格子就会留下）会多切出空行：
       尾部连续空行不参与排版，免得格子里凭空多出空行块。 */
    const blankLine = (ls) => ls.every((n) => n.nodeType === 3 && !String(n.nodeValue || '').trim());
    while (lines.length > 1 && blankLine(lines[lines.length - 1])) lines.pop();
    const texts = lines.map((ls) => ls.map((n) => n.textContent || '').join(''));
    /* 列表行 = 标记 + 正文，或只有标记没有正文（`2.` / `-` 这种写到一半的空条目）。
       后者若不算列表行，会被当成上一条的「续行」并缩进 1.6em —— 就是「第二行被缩进」。 */
    const isListLine = (t) => /^(\s*)(?:([-*+])|(\d+)[.)])(?:\s+\S|\s*$)/.test(t);
    /* 水平分割线：--- / - - - / *** / ___（三个及以上同字符，允许空格） */
    const isRuleLine = (t) => /^\s*(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})\s*$/.test(t);
    if (!texts.some((t) => isListLine(t) || isRuleLine(t))) return;
    // 任务清单（- [ ] / - [x]）本插件不接管：转成普通列表会把方括号变成正文，
    // 转成勾选框又等于实现清单功能，两者都超出「极简」的范围。整格交回原生。
    if (texts.some((t) => /^\s*[-*+]\s+\[[ xX]\]/.test(t))) return;

    const doc = td.ownerDocument;
    const frag = doc.createDocumentFragment();
    let list = null;
    let li = null;
    let kind = '';
    let level = 0;
    let first = 0;
    let changed = false;

    for (let i = 0; i < lines.length; i++) {
      const t = texts[i];
      /* 分割线打断当前列表，单独成块，不被并进上一条 li 当续行 */
      if (isRuleLine(t)) {
        const hr = doc.createElement('hr');
        hr.className = 'ptm-hr';
        frag.appendChild(hr);
        list = null;
        li = null;
        kind = '';
        level = 0;
        first = 0;
        changed = true;
        continue;
      }
      /* ★ 续行归属：行首不是列表标记的行，只要当前还在某一条目里，就并进这条
         条目当行块，而不是把列表切断。
         切断的后果有两个：一条内部主动换行的字会掉到列表外面（没有缩进，
         也不跟着条目走），而且每条都成了独立 <ol> 里唯一的 <li> —— CSS 的
         `li + li` 再也匹配不到，条目间距看起来就完全没生效。 */
      if (!isListLine(t)) {
        if (li) {
          li.appendChild(this.makeLine(doc, lines[i], false));
          changed = true;
          continue;
        }
        // 列表之外的普通行：单独一块，不改变原有排版
        const p = doc.createElement('div');
        p.className = 'ptm-line';
        p.appendChild(this.makeLine(doc, lines[i], false));
        frag.appendChild(p);
        // 列表已被这段普通文字打断，后面再出现列表行要另起一个列表，
        // 否则会追加到前面那个已结束的列表尾部，条目顺序全乱。
        list = null;
        li = null;
        kind = '';
        level = 0;
        first = 0;
        continue;
      }
      const ordered = /^\s*\d+[.)](?:\s+|$)/.test(t);
      const lv = Math.min(3, Math.floor((/^\s*/.exec(t)[0].replace(/\t/g, '  ').length) / 2));
      const k = ordered ? 'ol' : 'ul';
      // 类型或缩进层级变了才另起列表；同类同层级始终留在同一个列表里
      if (!list || k !== kind || lv !== level) {
        list = doc.createElement(k);
        /* 挂类之后由 CSS 接管序号绘制（counter + 绝对定位），li 的 padding 归零。
           这是「主动换行缩进对齐正文、自动折行顶格」能成立的前提，
           与主插件 penge-ln-list 的做法一致。
           层级缩进落在列表元素自己身上，不落在 li 上 —— li 的横向 padding / margin
           必须留给归零，否则软折行退不到左边缘。 */
        list.className = 'ptm-ln-list';
        if (lv > 0) list.style.marginInlineStart = (lv * 16) + 'px';
        frag.appendChild(list);
        kind = k;
        level = lv;
        first = 0;
        li = null;
      }
      li = doc.createElement('li');
      // 源码写 `3.` 时 Obsidian 会从 3 起编号，这里同步 start（序号仍是原生 marker，start 有效）
      if (ordered && !first) {
        const num = parseInt((/^\s*(\d+)/.exec(t) || [])[1], 10);
        if (num > 1) list.setAttribute('start', String(num));
        first = num || 1;
      }
      li.appendChild(this.makeLine(doc, lines[i], true));
      list.appendChild(li);
      changed = true;
    }

    if (!changed) return;
    wrap.textContent = '';
    wrap.appendChild(frag);
  }

  /* ---------- 功能 5：月记表格 Ctrl+点击跳日记 ---------- */

  /** 格子纯文本：去掉首尾空白（表头与日期锚点都按它判断）。 */
  cellText(cell) {
    return String((cell && cell.textContent) || '').trim();
  }

  /** 当前笔记是不是月记：文件名形如 202612（年 + 两位月）。 */
  monthOfFile(file) {
    let base = '';
    try {
      if (file && file.basename) base = String(file.basename);
      else if (file && file.path) base = String(file.path).split('/').pop().replace(/\.md$/i, '');
    } catch (e) { base = ''; }
    const m = /^(\d{4})(\d{2})$/.exec(base);
    if (!m) return null;
    const y = Number(m[1]);
    const mo = Number(m[2]);
    if (y < 1900 || y > 2999 || mo < 1 || mo > 12) return null;
    return { y, m: mo };
  }

  /**
   * 给月记表格的每个 td 标上对应日期（ptm-datejump + data-ptm-date）。
   *
   * 规则：
   *   · 表头按「星期表头格式」配置映射成星期几（默认认 一~日 / 周X / 星期X / 礼拜X / Mon~Sun / 1~7）；
   *   · 第一列（标记 / 备忘 / 周记列）从上往下扫：遇到日期锚点就把它当作「这一行的星期一」，
   *     形如 21 / 21日 / 12-21 / 12月21日 / 2026-12-21（默认集合见设置页，可自定义增删），之后的每一行没有锚点就顺延一周（+7 天）；
   *   · 某一行定下星期一后，按列头星期差（一=0 天、二=+1 天……日=+6 天）推算整行日期；
   *   · 推算结果超出本笔记月份（年月与文件名不符）的格子不标记、不跳转；
   *   · 第一行（表头）与第一列永不标记；不是月记文件、表头没有星期、开关关掉 → 清掉标记。
   */
  markDateCells(table) {
    if (!table || !table.querySelectorAll) return 0;
    table.querySelectorAll('.' + DATE_CLASS + ', [' + DATE_ATTR + ']').forEach((td) => {
      td.classList.remove(DATE_CLASS);
      if (td.removeAttribute) td.removeAttribute(DATE_ATTR);
    });
    const jumpOn = !!(this.settings && this.settings.dateJump);
    const quickOn = !!(this.settings && this.settings.quickLink);
    // 关闭 Ctrl+点击跳转时，快速链接仍需要格子的日期标记来定位当日日记
    if (!jumpOn && !quickOn) return 0;
    const mm = this.monthOfFile(this.activeFile());
    if (!mm) return 0;
    const hr = table.querySelector('thead tr');
    if (!hr) return 0;
    const weekdays = Array.from(hr.children || [])
      .filter((c) => c && c.tagName === 'TH')
      .map((th) => weekdayOfHeader(this.cellText(th), this.settings && this.settings.weekdayFormats));
    if (!weekdays.some((w) => w > 0)) return 0;

    const hasHead = !!table.querySelector('thead');
    let marked = 0;
    let rowNo = -1;
    let monday = NaN; // 当前行星期一（UTC 毫秒）
    table.querySelectorAll('tbody tr').forEach((tr) => {
      rowNo++;
      // 没有 thead 的异常表格：第一行按表头处理，不参与跳转
      if (!hasHead && rowNo === 0) return;
      const cells = Array.from(tr.children || []).filter((c) => c && c.tagName === 'TD');
      if (!cells.length) return;
      // 第一列：有锚点就重置基准；没有就按上一行顺延一周
      const d0 = parseDateAnchor(this.cellText(cells[0]), mm.y, mm.m,
        this.settings && this.settings.anchorFormats);
      const t0 = d0 ? dateStamp(d0) : NaN;
      if (isFinite(t0)) monday = t0;
      else if (isFinite(monday)) monday += 7 * DAY_MS;
      if (!isFinite(monday)) return;
      // 从第二列（i = 1）开始：第一列是标记 / 备忘 / 周记列，永不标记
      for (let i = 1; i < cells.length; i++) {
        const w = weekdays[i];
        if (!(w > 0)) continue;
        const t = monday + (w - 1) * DAY_MS;
        if (!isFinite(t)) continue;
        const dt = new Date(t);
        // 超出本月不标记、不跳转
        if (dt.getUTCFullYear() !== mm.y || dt.getUTCMonth() + 1 !== mm.m) continue;
        const td = cells[i];
        if (jumpOn) td.classList.add(DATE_CLASS);
        if (td.setAttribute) td.setAttribute(DATE_ATTR, isoOfStamp(t));
        marked++;
      }
    });
    return marked;
  }

  /** 开关切换后，把当前所有已增强表格的日期标记重算一遍。 */
  refreshDateJump() {
    const on = !!(this.settings && this.settings.dateJump);
    this.documents().forEach((d) => {
      if (!on) {
        try { if (d.body && d.body.classList) d.body.classList.remove(MOD_CLASS); } catch (e) { /* 忽略 */ }
      }
      try {
        d.querySelectorAll('.' + TABLE_CLASS).forEach((t) => {
          if (!t || t.tagName !== 'TABLE') return;
          try { this.markDateCells(t); } catch (e) { /* 忽略 */ }
        });
      } catch (e) { /* 忽略 */ }
    });
  }

  /**
   * 监听 Ctrl / Cmd 按下与松开，给 body 挂 / 摘 ptm-mod，供 CSS 换光标。
   * 主窗口 + 每个 pop-out 窗口各挂一次；窗口失焦或隐藏时强制摘掉，防 Alt-Tab 后卡住。
   */
  bindModifierKeys() {
    const attach = (win) => {
      if (!win || !win.document) return;
      if (!this._modWins) this._modWins = new Set();
      if (this._modWins.has(win)) return;
      this._modWins.add(win);
      const off = () => {
        try { this.updateModifierClass(win, false); } catch (e) { /* 忽略 */ }
      };
      const showForLast = () => {
        // 先按 Ctrl 再移动 / 不移动：用最近一次鼠标位置把提示补出来
        const m = win && win.__ptmLastMouse;
        if (!m || !m.target) return;
        try {
          this.updateDateTip(win, { target: m.target, clientX: m.clientX, clientY: m.clientY, ctrlKey: true });
        } catch (e) { /* 忽略 */ }
      };
      const onKey = (ev) => {
        const down = !!(ev && (ev.ctrlKey || ev.metaKey));
        try { this.updateModifierClass(win, down); } catch (e) { /* 忽略 */ }
        if (down) showForLast();
        else {
          try { this.hideDateTip(win); } catch (e) { /* 忽略 */ }
        }
      };
      const onMove = (ev) => {
        try {
          if (ev && ev.target) {
            win.__ptmLastMouse = { target: ev.target, clientX: ev.clientX || 0, clientY: ev.clientY || 0 };
          }
        } catch (e) { /* 忽略 */ }
        // 没按修饰键、且当前也没显示气泡 → 直接跳过，别每次移动都查 DOM
        const down = !!(ev && (ev.ctrlKey || ev.metaKey));
        if (!down && !win.__ptmTipOn) return;
        try { this.updateDateTip(win, ev); } catch (e) { /* 忽略 */ }
      };
      const onScroll = () => {
        try { this.hideDateTip(win); } catch (e) { /* 忽略 */ }
      };
      this.registerDomEvent(win.document, 'keydown', onKey, true);
      this.registerDomEvent(win.document, 'keyup', onKey, true);
      this.registerDomEvent(win.document, 'mousemove', onMove, true);
      this.registerDomEvent(win.document, 'scroll', onScroll, true);
      this.registerDomEvent(win, 'blur', off);
      this.registerDomEvent(win.document, 'visibilitychange', () => {
        try { if (win.document.hidden) off(); } catch (e) { /* 忽略 */ }
      });
    };
    try { if (typeof window !== 'undefined') attach(window); } catch (e) { /* 忽略 */ }
    try {
      const ws = this.app && this.app.workspace;
      if (ws && typeof ws.on === 'function') {
        this.registerEvent(ws.on('window-open', (_ww, win) => attach(win)));
      }
      this.documents().forEach((d) => { if (d && d.defaultView) attach(d.defaultView); });
    } catch (e) { /* 忽略 */ }
  }

  /** 按修饰键状态给该窗口 body 挂 / 摘 ptm-mod（日期跳转关闭时不挂）；摘掉时顺手收起日期提示。 */
  updateModifierClass(win, on) {
    try {
      const body = win && win.document && win.document.body;
      if (!body || !body.classList) return;
      const want = !!(on && this.settings && this.settings.dateJump);
      if (want) body.classList.add(MOD_CLASS);
      else {
        body.classList.remove(MOD_CLASS);
        this.hideDateTip(win);
      }
    } catch (e) { /* 忽略 */ }
  }

  /**
   * 按住 Ctrl / Cmd 悬停在可跳转的日期格上时，返回提示文案（2026/12/28）；其余情况返回 ''。
   * 判定条件与 handleDateClick 保持一致：格子带日期标记、不是第一列、不是拖拽手柄、
   * 不在链接 / 标签 / URL 上；开关关掉、没按修饰键、同时按 Shift / Alt 都不显示。
   */
  dateTipText(ev) {
    if (!ev || !this.settings || !this.settings.dateJump) return '';
    if (!(ev.ctrlKey || ev.metaKey) || ev.shiftKey || ev.altKey) return '';
    const t = ev.target;
    if (!t || !t.closest) return '';
    if (t.closest('.' + COL_RZ + ', .' + ROW_RZ)) return '';
    const td = t.closest('td');
    if (!td || !td.classList || !td.classList.contains(DATE_CLASS)) return '';
    const table = td.closest('table');
    if (!table || !table.classList || !table.classList.contains(TABLE_CLASS)) return '';
    const tr = td.parentElement;
    if (tr && tr.children && tr.children[0] === td) return '';
    if (t.closest('a, .cm-link, .cm-url, .cm-underline, .cm-hashtag')) return '';
    return dateTipLabel(td.getAttribute ? td.getAttribute(DATE_ATTR) : '');
  }

  /** 取该窗口里的日期提示气泡；create 为真时没有就建一个挂在 body 末尾。 */
  dateTipOf(win, create) {
    try {
      const doc = win && win.document;
      if (!doc || !doc.body || !doc.body.querySelector) return null;
      let el = doc.body.querySelector('.' + TIP_CLASS);
      if (!el && create) {
        el = doc.createElement('div');
        el.className = TIP_CLASS;
        if (el.setAttribute) el.setAttribute('aria-hidden', 'true');
        doc.body.appendChild(el);
      }
      return el || null;
    } catch (e) { return null; }
  }

  /** 把提示气泡钉在光标右下方（贴边时翻到另一侧），fixed 定位不参与排版。 */
  placeDateTip(win, el, ev) {
    try {
      const pad = 8;
      const cx = Number(ev && ev.clientX) || 0;
      const cy = Number(ev && ev.clientY) || 0;
      let x = cx + 16;
      let y = cy + 18;
      const rect = el && el.getBoundingClientRect ? el.getBoundingClientRect() : null;
      const vw = Number(win && win.innerWidth) || 0;
      const vh = Number(win && win.innerHeight) || 0;
      if (rect) {
        if (vw && x + rect.width + pad > vw) x = Math.max(pad, cx - rect.width - 12);
        if (vh && y + rect.height + pad > vh) y = Math.max(pad, cy - rect.height - 12);
      }
      if (el && el.style) {
        el.style.left = Math.round(x) + 'px';
        el.style.top = Math.round(y) + 'px';
      }
    } catch (e) { /* 忽略 */ }
  }

  /** 鼠标移动 / 按下修饰键时刷新日期提示；不满足条件就收起。 */
  updateDateTip(win, ev) {
    const text = this.dateTipText(ev);
    if (!text) { this.hideDateTip(win); return false; }
    const el = this.dateTipOf(win, true);
    if (!el) return false;
    el.textContent = text;
    if (el.setAttribute) el.setAttribute(TIP_ON_ATTR, '1');
    this.placeDateTip(win, el, ev);
    try { if (win) win.__ptmTipOn = true; } catch (e) { /* 忽略 */ }
    return true;
  }

  /** 收起日期提示（元素留着复用，只摘显示标记）。 */
  hideDateTip(win) {
    try {
      if (win) win.__ptmTipOn = false;
      const el = this.dateTipOf(win, false);
      if (el && el.removeAttribute) el.removeAttribute(TIP_ON_ATTR);
    } catch (e) { /* 忽略 */ }
  }

  /**
   * 绑在表格上的 Ctrl+点击 监听。
   * 必须在 pointerdown 捕获阶段拦截：Live Preview 的表格格子自带 pointerdown 监听，
   * 按下就 selectCells 并开始拖选（还会 setReadonly），等到 mousedown 再拦已经晚了 ——
   * 切走页签再回来会留下一片多选残留。捕获阶段先 preventDefault + 停传播，
   * 格子自己的 pointerdown 根本不会执行；pointerdown 被取消后兼容的 mousedown 也不会发。
   */
  bindDateJump(table) {
    if (!table || table.__ptmDateClick) return;
    table.__ptmDateClick = (ev) => {
      try { this.handleDateClick(table, ev); } catch (e) { this.warn('日期跳转失败', e); }
    };
    table.addEventListener('pointerdown', table.__ptmDateClick, true);
  }

  handleDateClick(table, ev) {
    if (!ev || !this.settings || !this.settings.dateJump) return false;
    if (!(ev.ctrlKey || ev.metaKey) || ev.shiftKey || ev.altKey) return false;
    // 只认主键（左键 / 触控笔 / 单指）；右键、中键、多指一律不管
    if (ev.button !== undefined && ev.button !== 0) return false;
    if (ev.isPrimary === false) return false;
    const t = ev.target;
    if (!t || !t.closest) return false;
    if (t.closest('.' + COL_RZ + ', .' + ROW_RZ)) return false;
    const td = t.closest('td');
    if (!td || !td.classList || !td.classList.contains(DATE_CLASS)) return false;
    // 第一列（标记 / 备忘 / 周记列）永不跳转，即使有残留标记
    const tr = td.parentElement;
    if (tr && tr.children && tr.children[0] === td) return false;
    // 格子里正在编辑（.cm-editor）时也照常跳转：监听在捕获阶段，先于编辑器拿到事件。
    // 但格子里的链接 / 标签 / URL 交给 Obsidian 自己处理（Ctrl+点击打开链接、跳标签）。
    if (t.closest('a, .cm-link, .cm-url, .cm-underline, .cm-hashtag')) return false;
    const iso = td.getAttribute ? td.getAttribute(DATE_ATTR) : '';
    if (!iso) return false;
    if (ev.preventDefault) ev.preventDefault();
    if (ev.stopPropagation) ev.stopPropagation();
    if (ev.stopImmediatePropagation) ev.stopImmediatePropagation();
    // 点下去就收起日期提示，别跟着跳转后的页面残留
    try {
      const doc = td.ownerDocument || (typeof document !== 'undefined' ? document : null);
      const win = (doc && doc.defaultView) || (typeof window !== 'undefined' ? window : null);
      this.hideDateTip(win || (doc ? { document: doc } : null));
    } catch (e) { /* 忽略 */ }
    this.openDaily(iso);
    return true;
  }

  /** 读 Obsidian 核心「日记」配置（folder + format）；读不到时 format 兜底 YYYY/YYYYMM/YYYYMMDD、folder 为空。 */
  async dailyConfig() {
    let cfg = null;
    try {
      const v = this.app && this.app.vault;
      const dir = (v && v.configDir) || '.obsidian';
      if (v && v.adapter && typeof v.adapter.read === 'function') {
        const raw = await v.adapter.read(dir + '/daily-notes.json');
        if (raw) cfg = JSON.parse(raw);
      }
    } catch (e) { cfg = null; }
    const folder = cfg && typeof cfg.folder === 'string' ? cfg.folder.trim() : '';
    const format = cfg && typeof cfg.format === 'string' && cfg.format ? cfg.format : 'YYYY/YYYYMM/YYYYMMDD';
    return { folder, format };
  }

  async dailyPathFor(d) {
    const cfg = await this.dailyConfig();
    let rel = formatDailyDate(d, cfg.format).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    if (!/\.md$/i.test(rel)) rel += '.md';
    const folder = String(cfg.folder || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    return (folder ? folder + '/' + rel : rel).replace(/\/{2,}/g, '/');
  }

  vaultItem(path) {
    try {
      const v = this.app && this.app.vault;
      if (!v || typeof v.getAbstractFileByPath !== 'function') return null;
      return v.getAbstractFileByPath(path) || null;
    } catch (e) { return null; }
  }

  /** iso（YYYY-MM-DD）→ 日记：已存在就开新标签页；不存在先问，或按设置直接建。 */
  async openDaily(iso) {
    const parts = String(iso || '').split('-').map((x) => Number(x));
    if (parts.length !== 3 || parts.some((n) => !isFinite(n) || n <= 0)) return false;
    const d = { y: parts[0], m: parts[1], d: parts[2] };
    if (!isFinite(dateStamp(d))) return false;
    const path = await this.dailyPathFor(d);
    if (!path) return false;
    const file = this.vaultItem(path);
    if (file) { this.openFileInTab(file); return true; }
    if (this.settings && this.settings.dateJumpNoAsk) {
      await this.createAndOpenDaily(path);
      return true;
    }
    new DateCreateModal(this.app, {
      path,
      setNoAsk: async (v) => {
        this.settings.dateJumpNoAsk = !!v;
        await this.saveSettings();
      },
      confirm: () => { this.createAndOpenDaily(path); },
    }).open();
    return true;
  }

  /** 逐级建目录（已存在的跳过）。 */
  async ensureFolders(path) {
    const vault = this.app && this.app.vault;
    if (!vault) return;
    const parts = String(path || '').split('/');
    parts.pop();
    let cur = '';
    for (const seg of parts) {
      if (!seg) continue;
      cur = cur ? cur + '/' + seg : seg;
      if (this.vaultItem(cur)) continue;
      try {
        if (typeof vault.createFolder === 'function') await vault.createFolder(cur);
      } catch (e) { /* 已存在 / 并发创建，忽略 */ }
    }
  }

  async createAndOpenDaily(path) {
    try {
      const vault = this.app && this.app.vault;
      if (!vault) return;
      await this.ensureFolders(path);
      let file = this.vaultItem(path);
      if (!file && typeof vault.create === 'function') file = await vault.create(path, '');
      if (file) this.openFileInTab(file);
    } catch (e) { this.warn('创建日记失败', e); }
  }

  /**
   * 打开日记：已经开着就切回那个页签（含其它分屏 / 弹出窗口），没开才新开标签页。
   * 这样和 Dust Calendar 一致，不会为同一篇笔记叠出第二个重复页签。
   */
  openFileInTab(file) {
    try {
      const ws = this.app && this.app.workspace;
      if (!ws || !file) return;
      const path = file.path;
      const match = (leaf) => {
        if (!leaf) return false;
        const v = leaf.view;
        if (!v) return false;
        if (v.file && v.file.path === path) return true;
        try {
          if (typeof v.getViewType === 'function' && v.getViewType() === 'markdown'
            && typeof leaf.getViewState === 'function') {
            const st = leaf.getViewState();
            return !!(st && st.state && st.state.file === path);
          }
        } catch (e) { /* 忽略 */ }
        return false;
      };
      let found = null;
      if (typeof ws.iterateAllLeaves === 'function') {
        ws.iterateAllLeaves((leaf) => { if (!found && match(leaf)) found = leaf; });
      } else if (typeof ws.getLeavesOfType === 'function') {
        ws.getLeavesOfType('markdown').forEach((leaf) => { if (!found && match(leaf)) found = leaf; });
      }
      if (found) {
        if (typeof ws.revealLeaf === 'function') ws.revealLeaf(found);
        if (typeof ws.setActiveLeaf === 'function') ws.setActiveLeaf(found, { focus: true });
        return;
      }
      const leaf = typeof ws.getLeaf === 'function' ? ws.getLeaf('tab') : null;
      if (leaf && typeof leaf.openFile === 'function') {
        leaf.openFile(file);
        if (typeof ws.revealLeaf === 'function') ws.revealLeaf(leaf);
        return;
      }
      if (typeof ws.openLinkText === 'function' && path) {
        ws.openLinkText(path, '', true);
      }
    } catch (e) { this.warn('打开日记失败', e); }
  }

  /**
   * 编辑器右键菜单的统一链接入口「万链」：
   *   · 光标停在已有链接（笔记链接 / 外部链接 / 快速链接）上时：
   *     把原生两项从菜单移除，万链里只留「取消链接」；
   *   · 否则沿用原逻辑：Obsidian 原生把「新增链接」「新增外部链接」放在
   *     selection-link 分区，把该分区整体变成「万链」子菜单（停上去自动展开），
   *     并改写两个原生项的文案：新增链接 → 新增笔记链接；
   *   · 月记表格日期格里框选文字时，再把「新增快速链接」并入同一子菜单。
   */
  /**
   * 已有链接右键：把菜单的链接入口统一改成「万链 → 取消链接」。
   * 同一个菜单可能同时收到 editor-menu 与 link-menu / url-menu，用标记保证只挂一次。
   */
  /**
   * 把「万链」分区摆到菜单靠上的位置（紧跟「复制链接」之后，与编辑器菜单一致）。
   *   · 编辑器菜单（editor-menu）：Obsidian 原生已把 selection-link 声明在 link 之后，无需处理；
   *   · 渲染态菜单（阅读视图 / Live Preview 的链接与表格）：Obsidian 用 addSections 预声明了
   *     分区顺序（open / link / selection / clipboard / ...），但里面没有 selection-link，
   *     不补位置的话我们的项会被 sort() 按「首次出现」排到菜单最底部。
   * 这里在 sections 里把 selection-link 插到 link（或 info / open）之后，渲染位置就一致了。
   */
  placeLinkSection(menu) {
    try {
      const sections = Array.isArray(menu && menu.sections) ? menu.sections : null;
      if (!sections || sections.indexOf(NATIVE_LINK_SECTION) >= 0) return false;
      const anchors = ['link', 'info', 'open'];
      let at = -1;
      for (let k = 0; k < anchors.length; k++) {
        const i = sections.indexOf(anchors[k]);
        if (i >= 0) { at = i + 1; break; }
      }
      if (at < 0) sections.unshift(NATIVE_LINK_SECTION);
      else sections.splice(at, 0, NATIVE_LINK_SECTION);
      return true;
    } catch (e) { return false; }
  }

  applyCancelLinkMenu(menu, onCancel) {
    if (!menu) return false;
    if (menu.__ptmCancelLink) return true;
    menu.__ptmCancelLink = true;
    const items = Array.isArray(menu.items) ? menu.items : [];
    for (let i = items.length - 1; i >= 0; i--) {
      const it = items[i];
      if (it && it.section === NATIVE_LINK_SECTION) items.splice(i, 1);
    }
    if (typeof menu.setSectionSubmenu === 'function') {
      try {
        menu.setSectionSubmenu(NATIVE_LINK_SECTION, { title: LINK_MENU_TITLE, icon: LINK_MENU_ICON });
      } catch (e) { this.warn('万链子菜单配置失败', e); }
    }
    this.placeLinkSection(menu);
    if (typeof menu.addItem === 'function') {
      menu.addItem((item) => {
        item.setTitle(LINK_CANCEL_ITEM).setIcon('unlink');
        if (typeof item.setSection === 'function') item.setSection(NATIVE_LINK_SECTION);
        item.onClick(() => { try { return onCancel(); } catch (e) { this.warn('取消链接失败', e); } });
      });
    }
    return true;
  }

  /**
   * 渲染态链接（阅读视图 / Live Preview 里已渲染的表格与链接）右键：
   * 这类菜单由 Obsidian 直接拼装，不会触发 editor-menu（只有 link-menu / url-menu），
   * 所以单独在 link-menu / url-menu 上挂「万链 → 取消链接」。
   *   · link-menu：内链（含快速链接）→ 通过右键目标所在 td 判断是不是月记表格日期格；
   *   · url-menu：外链 → 从右键目标反查所在笔记，回源文件定位链接文字。
   */
  bindRenderedLinkMenu(menu, linktext, sourcePath, file, source) {
    if (!menu || typeof menu.addItem !== 'function') return false;
    const text = String(linktext || '').trim();
    if (!text) return false;
    // 编辑器里的链接右键由 editor-menu 那条路处理，避免同一次右键挂两次
    if (source === 'editor') return false;
    const ctx = this.freshContextEvent();
    if (!ctx) return false;
    const target = ctx.ev.target;
    if (!target || typeof target.closest !== 'function') return false;
    // 只处理正文区域里的链接（属性面板 / 侧边栏列表 / PDF 等不动）
    if (!target.closest('.markdown-preview-view, .markdown-source-view')) return false;
    let kind = 'note';
    let iso = '';
    if (text.indexOf('#') >= 0) {
      try {
        const td = target.closest('td');
        if (td && td.getAttribute && td.getAttribute(DATE_ATTR)) {
          const tr = td.parentElement;
          const firstCell = !!(tr && tr.children && tr.children[0] === td);
          if (!firstCell) { kind = 'quick'; iso = td.getAttribute(DATE_ATTR) || ''; }
        }
      } catch (e) { /* 忽略 */ }
    }
    return this.applyCancelLinkMenu(menu, () => this.cancelRenderedLink({
      kind, iso, linktext: text, sourcePath: String(sourcePath || ''),
      hint: domLinkHint(ctx.ev.target),
    }));
  }

  /** 渲染态外链右键：url-menu 只给网址，笔记路径从右键目标所在视图反查。 */
  bindRenderedUrlMenu(menu, url) {
    if (!menu || typeof menu.addItem !== 'function') return false;
    const text = String(url || '').trim();
    if (!text) return false;
    const ctx = this.freshContextEvent();
    if (!ctx) return false;
    const target = ctx.ev.target;
    if (!target || typeof target.closest !== 'function') return false;
    if (!target.closest('.markdown-preview-view, .markdown-source-view')) return false;
    const view = this.viewOfElement(target);
    let sourcePath = '';
    try {
      if (view && view.file && view.file.path) sourcePath = view.file.path;
      else {
        const ws = this.app && this.app.workspace;
        const af = ws && typeof ws.getActiveFile === 'function' ? ws.getActiveFile() : null;
        if (af && af.path) sourcePath = af.path;
      }
    } catch (e) { sourcePath = ''; }
    if (!sourcePath) return false;
    return this.applyCancelLinkMenu(menu, () => this.cancelRenderedLink({
      kind: 'external', iso: '', linktext: text, sourcePath,
      hint: domLinkHint(target),
    }));
  }

  /** 最近一次右键事件（不依赖 view，3 秒内有效）；菜单回调拿不到鼠标位置时靠它。 */
  freshContextEvent() {
    const ctx = this._lastContextMenu;
    if (!ctx || !ctx.ev) return null;
    if (Date.now() - ctx.t > 3000) return null;
    return ctx;
  }

  /** 按 DOM 元素反查它所在的工作区视图（主窗口 / pop-out 都适用）。 */
  viewOfElement(el) {
    try {
      const ws = this.app && this.app.workspace;
      let found = null;
      if (ws && typeof ws.iterateAllLeaves === 'function') {
        ws.iterateAllLeaves((leaf) => {
          if (found) return;
          const v = leaf && leaf.view;
          const root = v && (v.contentEl || v.containerEl);
          if (root && typeof root.contains === 'function' && root.contains(el)) found = v;
        });
      }
      if (found) return found;
      if (ws && typeof ws.getActiveViewOfType === 'function') {
        return ws.getActiveViewOfType(MarkdownView);
      }
    } catch (e) { /* 忽略 */ }
    return null;
  }

  bindLinkMenu(menu, editor, view) {
    if (!menu || !editor) return false;
    const items = Array.isArray(menu.items) ? menu.items : [];
    const link = this.linkAtCursor(editor, view);
    if (link) {
      return this.applyCancelLinkMenu(menu, () => this.cancelLink(editor, view, link));
    }
    const natives = items.filter((it) => it && it.section === NATIVE_LINK_SECTION);
    const target = this.quickLinkTarget(editor, view);
    if (!natives.length && !target) return false;

    // 1. 识别两个原生链接项并按统一文案改名（先按图标，认不出再按出现顺序兜底）
    let noteItem = null;
    let extItem = null;
    const rest = [];
    natives.forEach((it) => {
      const kind = nativeLinkKind(it);
      if (kind === 'external' && !extItem) extItem = it;
      else if (kind === 'note' && !noteItem) noteItem = it;
      else rest.push(it);
    });
    rest.forEach((it) => {
      if (!noteItem) noteItem = it;
      else if (!extItem) extItem = it;
    });
    const retitle = (it, title) => {
      try { if (it && typeof it.setTitle === 'function') it.setTitle(title); } catch (e) { /* 忽略 */ }
    };
    retitle(noteItem, LINK_NOTE_ITEM);
    retitle(extItem, LINK_EXTERNAL_ITEM);

    // 2. 把原生分区变成「万链」子菜单
    if (typeof menu.setSectionSubmenu === 'function') {
      try {
        menu.setSectionSubmenu(NATIVE_LINK_SECTION, { title: LINK_MENU_TITLE, icon: LINK_MENU_ICON });
      } catch (e) { this.warn('万链子菜单配置失败', e); }
    }
    this.placeLinkSection(menu);

    // 3. 月记表格日期格的「新增快速链接」并入同一个子菜单
    if (target) {
      menu.addItem((item) => {
        item.setTitle(QUICK_LINK_ITEM).setIcon('link');
        if (typeof item.setSection === 'function') item.setSection(NATIVE_LINK_SECTION);
        item.onClick(() => this.quickLinkSelection(editor, target.from, target.to, target.iso, target.sel));
      });
    }
    return true;
  }

  /** 最近一次右键事件：3 秒内有效，且目标在当前视图内才算。 */
  freshContextMenu(view) {
    const ctx = this._lastContextMenu;
    if (!ctx || !ctx.ev) return null;
    if (Date.now() - ctx.t > 3000) return null;
    const target = ctx.ev.target;
    if (view && view.contentEl && target && typeof view.contentEl.contains === 'function'
      && !view.contentEl.contains(target)) return null;
    return ctx;
  }

  /**
   * 用右键位置定位链接（没有选区、光标也不在链接上时靠它）：
   *   editor.posAtMouse(事件) → 鼠标处位置；
   *   editor.getClickableTokenAt(位置) → Obsidian 认出的可点击 token（双链 / 外链）；
   *   再回到该行源文本用 parseLinksInLine 找到整段 `[[...]]` / `[文字](地址)`。
   */
  linkFromContext(editor, view, ctx) {
    if (!ctx || !ctx.ev || typeof editor.posAtMouse !== 'function'
      || typeof editor.getClickableTokenAt !== 'function') return null;
    let pos = null;
    try { pos = editor.posAtMouse(ctx.ev); } catch (e) { pos = null; }
    if (!pos) return null;
    let tok = null;
    try { tok = editor.getClickableTokenAt(pos); } catch (e) { tok = null; }
    if (!tok || (tok.type !== 'internal-link' && tok.type !== 'external-link' && tok.type !== 'external-ref-link')) {
      return null;
    }
    const line = tok.start && typeof tok.start.line === 'number' ? tok.start.line : pos.line;
    const lineText = String(editor.getLine(line) || '');
    let hit = null;
    if (tok.start && tok.end) {
      const sc = tok.start.ch;
      const ec = tok.end.line === line && typeof tok.end.ch === 'number' ? tok.end.ch : lineText.length;
      const links = parseLinksInLine(lineText);
      hit = links.find((l) => l.start <= sc && l.end >= ec)
        || links.find((l) => sc >= l.start && sc < l.end) || null;
    }
    if (!hit && tok.start) hit = findLinkAt(lineText, tok.start.ch);
    if (!hit) return null;
    return { hit, line };
  }

  /** 把命中的链接整理成带类型的信息对象（line 为链接所在行）。 */
  describeLink(editor, view, hit, line) {
    let kind = hit.kind === 'external' ? 'external' : 'note';
    let iso = '';
    if (hit.kind === 'wiki') {
      const td = this.selectedDateCell(editor, view);
      if (td && td.getAttribute && td.getAttribute(DATE_ATTR)) {
        const tr = td.parentElement;
        const firstCell = !!(tr && tr.children && tr.children[0] === td);
        if (!firstCell && hit.anchor) {
          kind = 'quick';
          iso = td.getAttribute(DATE_ATTR) || '';
        }
      }
    }
    return {
      kind, line, start: hit.start, end: hit.end, raw: hit.raw,
      label: hit.label, display: hit.display, target: hit.target,
      note: hit.note, anchor: hit.anchor, url: hit.url, iso,
    };
  }

  /** 右键位置 / 光标 / 选区命中的已有链接：返回 { kind, line, start, end, ... }，否则 null。 */
  linkAtCursor(editor, view) {
    if (!editor || typeof editor.getLine !== 'function') return null;
    // 1) 有本次右键事件：以鼠标实际点中的位置为准（哪怕光标或选区在别处）
    const ctx = this.freshContextMenu(view);
    if (ctx) {
      const clicked = this.linkFromContext(editor, view, ctx);
      if (clicked) return this.describeLink(editor, view, clicked.hit, clicked.line);
      // 支持按坐标取 token 的版本里，鼠标处不是链接就明确返回，不拿旧光标位置兜底
      if (typeof editor.posAtMouse === 'function' && typeof editor.getClickableTokenAt === 'function') {
        return null;
      }
    }
    // 2) 键盘菜单 / 旧版取不到鼠标位置：按光标 / 选区认链接
    const from = typeof editor.getCursor === 'function' ? editor.getCursor('from') : null;
    const to = typeof editor.getCursor === 'function' ? editor.getCursor('to') : null;
    if (!from) return null;
    const lineText = String(editor.getLine(from.line) || '');
    const multi = !!(to && to.line !== from.line);
    let selFrom;
    let selTo;
    if (to && !multi && to.ch !== from.ch) {
      selFrom = Math.min(from.ch, to.ch);
      selTo = Math.max(from.ch, to.ch);
    }
    const hit = findLinkAt(lineText, from.ch, selFrom, selTo);
    if (!hit) return null;
    return this.describeLink(editor, view, hit, from.line);
  }

  /** 把链接替换回原始文字。 */
  replaceLinkWithText(editor, link) {
    if (!editor || !link || typeof editor.replaceRange !== 'function') return false;
    try {
      editor.replaceRange(String(link.display == null ? '' : link.display),
        { line: link.line, ch: link.start }, { line: link.line, ch: link.end });
      return true;
    } catch (e) { this.warn('取消链接失败', e); return false; }
  }

  /** 链接目标 → vault 里的笔记文件；找不到返回 null。 */
  async resolveLinkFile(target, sourcePath, opts) {
    const name = String(target || '').trim();
    const vault = this.app && this.app.vault;
    if (name) {
      try {
        const mc = this.app && this.app.metadataCache;
        if (mc && typeof mc.getFirstLinkpathDest === 'function') {
          const f = mc.getFirstLinkpathDest(name, sourcePath || '');
          if (f) return f;
        }
      } catch (e) { /* 忽略 */ }
      const p = /\.md$/i.test(name) ? name : name + '.md';
      const direct = this.vaultItem(name) || this.vaultItem(p);
      if (direct) return direct;
      try {
        if (vault && typeof vault.getMarkdownFiles === 'function') {
          const lower = name.toLowerCase();
          const pLower = p.toLowerCase();
          const list = vault.getMarkdownFiles() || [];
          const hit = list.find((f) => {
            if (!f) return false;
            const fp = String(f.path || '');
            const fb = String(f.basename || fp.split('/').pop().replace(/\.md$/i, ''));
            return fb.toLowerCase() === lower || fp.toLowerCase() === pLower
              || fp.toLowerCase().endsWith('/' + pLower);
          });
          if (hit) return hit;
        }
      } catch (e) { /* 忽略 */ }
    }
    if (opts && opts.iso) {
      try {
        const parts = String(opts.iso).split('-').map((x) => Number(x));
        if (parts.length === 3 && parts.every((n) => isFinite(n) && n > 0)) {
          const path = await this.dailyPathFor({ y: parts[0], m: parts[1], d: parts[2] });
          if (path) {
            const f = this.vaultItem(path);
            if (f) return f;
          }
        }
      } catch (e) { /* 忽略 */ }
    }
    return null;
  }

  /** 整篇写回目标笔记：开着编辑器优先走编辑器，其次 vault.modify。 */
  async writeFileContent(file, next) {
    if (!file) return false;
    const ed = this.editorForFile(file);
    if (ed) {
      try {
        const cur = String(ed.getValue() || '');
        if (cur !== next) {
          const end = ed.offsetToPos(cur.length);
          ed.replaceRange(next, { line: 0, ch: 0 }, end);
        }
        return true;
      } catch (e) { this.warn('写回目标笔记失败，改用 vault.modify', e); }
    }
    try {
      const vault = this.app && this.app.vault;
      if (vault && typeof vault.modify === 'function') {
        await vault.modify(file, next);
        return true;
      }
    } catch (e) { this.warn('写回目标笔记失败', e); }
    return false;
  }

  /** 删除 vault 里的文件：优先进回收站，其次直接删。 */
  async deleteVaultFile(file) {
    const vault = this.app && this.app.vault;
    if (!vault || !file) return false;
    try {
      if (typeof vault.trash === 'function') { await vault.trash(file, true); return true; }
    } catch (e) { this.warn('移入回收站失败，改用直接删除', e); }
    try {
      if (typeof vault.delete === 'function') { await vault.delete(file); return true; }
    } catch (e) { this.warn('删除笔记文件失败', e); }
    return false;
  }

  /** 当前视图对应的源文件路径（解析相对链接用）。 */
  sourcePathOf(editor, view) {
    try {
      if (view && view.file && view.file.path) return view.file.path;
      const ws = this.app && this.app.workspace;
      const af = ws && typeof ws.getActiveFile === 'function' ? ws.getActiveFile() : null;
      if (af && af.path) return af.path;
    } catch (e) { /* 忽略 */ }
    return '';
  }

  /** 「万链 → 取消链接」总入口：按链接类型走不同的确认 / 删除流程。 */
  async cancelLink(editor, view, link) {
    if (!editor || !link) return false;
    const sourcePath = this.sourcePathOf(editor, view);
    if (link.kind === 'external') {
      if (!link.url) return this.replaceLinkWithText(editor, link);
      const lines = ['取消链接后，该外部链接地址会丢失：', link.url];
      if (link.label && link.label !== link.url) lines.push('链接文字：' + link.label);
      new LinkConfirmModal(this.app, {
        title: '取消外部链接',
        lines,
        confirmLabel: '确定',
        cancelLabel: '取消',
        confirm: () => { this.replaceLinkWithText(editor, link); },
      }).open();
      return true;
    }
    if (link.kind === 'quick') {
      return this.cancelQuickLink(editor, view, link, sourcePath);
    }
    // 笔记链接：笔记不存在直接取消；存在则弹窗确认都保留 / 都删除
    const file = await this.resolveLinkFile(link.note || link.target, sourcePath);
    if (!file) return this.replaceLinkWithText(editor, link);
    if (sameVaultPath(file.path, sourcePath)) {
      // 链接指向当前这篇笔记本身：不能把当前笔记删掉，只能取消链接
      new LinkConfirmModal(this.app, {
        title: '取消笔记链接',
        lines: [
          '这条链接指向当前笔记本身。',
          '只会取消链接，不会删除这篇笔记。',
        ],
        confirmLabel: '取消链接',
        cancelLabel: '取消',
        confirm: () => { this.replaceLinkWithText(editor, link); },
      }).open();
      return true;
    }
    const name = file.path || link.target;
    new LinkConfirmModal(this.app, {
      title: '取消笔记链接',
      lines: [
        '「' + name + '」存在对应的笔记。',
        '删除会同时取消链接并删掉对应的笔记文件。',
      ],
      confirmLabel: '都删除',
      cancelLabel: '都保留',
      confirm: async () => {
        this.replaceLinkWithText(editor, link);
        await this.deleteVaultFile(file);
      },
    }).open();
    return true;
  }

  /** 取消快速链接：目标笔记标题下无正文直接删标题并重排序号；有正文先弹窗确认。 */
  async cancelQuickLink(editor, view, link, sourcePath) {
    const file = await this.resolveLinkFile(link.note, sourcePath, { iso: link.iso });
    if (!file) { this.replaceLinkWithText(editor, link); return true; }
    // 表格就写在这篇日记里时，标题和链接在同一份文本里：必须一次算出「删标题 + 重排序号 + 还原链接」的最终文本，
    // 否则先整篇写回编辑器会让链接的行列号失效，链接还原不回去。
    const sameFile = sameVaultPath(file.path, sourcePath);
    const content = await this.readFileContent(file);
    const res = removeHeadingBlock(content, link.anchor);
    if (!res.ok) { this.replaceLinkWithText(editor, link); return true; }
    if (!res.hadBody) {
      if (sameFile) {
        const fin = removeHeadingAndUnlink(content, link.anchor, link);
        if (fin.ok) await this.writeFileContent(file, fin.text);
        else this.replaceLinkWithText(editor, link);
      } else {
        await this.writeFileContent(file, res.text);
        this.replaceLinkWithText(editor, link);
      }
      return true;
    }
    new LinkConfirmModal(this.app, {
      title: '取消快速链接',
      lines: [
        '标题「' + res.title + '」下还有正文。',
        '确定后会删除该标题及其下的正文内容，并取消这条链接。',
      ],
      confirmLabel: '确定',
      cancelLabel: '取消',
      confirm: async () => {
        const cur = await this.readFileContent(file);
        if (sameFile) {
          // 确认期间文本可能被动过：按当前内容重新定位这条链接
          const found = findSameLinkInContent(cur, link);
          const curLink = found ? Object.assign({}, found.hit, { line: found.line }) : link;
          const fin = removeHeadingAndUnlink(cur, link.anchor, curLink);
          if (fin.ok) await this.writeFileContent(file, fin.text);
          return;
        }
        const again = removeHeadingBlock(cur, link.anchor);
        if (again.ok) await this.writeFileContent(file, again.text);
        this.replaceLinkWithText(editor, link);
      },
    }).open();
    return true;
  }

  /**
   * 渲染态（阅读视图 / Live Preview 已渲染内容）的「取消链接」：
   * 菜单只给链接文本与源文件路径，点击时重新读源文件、按文本定位当前链接，
   * 再走与编辑器路径一致的确认 / 删除流程。
   */
  async cancelRenderedLink(info) {
    if (!info) return false;
    const sourcePath = String(info.sourcePath || '');
    const linktext = String(info.linktext || '').trim();
    const hint = info.hint || null;
    const sourceFile = sourcePath ? this.vaultItem(sourcePath) : null;
    if (!sourceFile || !linktext) return false;
    const content = await this.readFileContent(sourceFile);
    const loc = findLinkInContent(content, linktext, hint);
    if (!loc) return false;
    const hit = loc.hit;
    const display = hit.display == null ? '' : String(hit.display);
    const kind = info.kind === 'quick' ? 'quick' : (info.kind === 'external' ? 'external' : 'note');

    if (kind === 'external') {
      const url = hit.url || '';
      if (!url) return this.replaceRenderedLinkWithText(sourceFile, linktext, display, hint);
      const lines = ['取消链接后，该外部链接地址会丢失：', url];
      if (hit.label && hit.label !== url) lines.push('链接文字：' + hit.label);
      new LinkConfirmModal(this.app, {
        title: '取消外部链接',
        lines,
        confirmLabel: '确定',
        cancelLabel: '取消',
        confirm: () => { this.replaceRenderedLinkWithText(sourceFile, linktext, display, hint); },
      }).open();
      return true;
    }

    if (kind === 'quick') {
      let iso = info.iso || '';
      if (!iso && /^\d{8}$/.test(hit.note || '')) {
        iso = hit.note.slice(0, 4) + '-' + hit.note.slice(4, 6) + '-' + hit.note.slice(6, 8);
      }
      const file = await this.resolveLinkFile(hit.note, sourcePath, { iso });
      if (!file) return this.replaceRenderedLinkWithText(sourceFile, linktext, display, hint);
      const daily = await this.readFileContent(file);
      const res = removeHeadingBlock(daily, hit.anchor);
      if (!res.ok) return this.replaceRenderedLinkWithText(sourceFile, linktext, display, hint);
      if (!res.hadBody) {
        await this.writeFileContent(file, res.text);
        return this.replaceRenderedLinkWithText(sourceFile, linktext, display, hint);
      }
      new LinkConfirmModal(this.app, {
        title: '取消快速链接',
        lines: [
          '标题「' + res.title + '」下还有正文。',
          '确定后会删除该标题及其下的正文内容，并取消这条链接。',
        ],
        confirmLabel: '确定',
        cancelLabel: '取消',
        confirm: async () => {
          const cur = await this.readFileContent(file);
          const again = removeHeadingBlock(cur, hit.anchor);
          if (again.ok) await this.writeFileContent(file, again.text);
          await this.replaceRenderedLinkWithText(sourceFile, linktext, display, hint);
        },
      }).open();
      return true;
    }

    const file = await this.resolveLinkFile(hit.note || hit.target, sourcePath);
    if (!file) return this.replaceRenderedLinkWithText(sourceFile, linktext, display, hint);
    if (sameVaultPath(file.path, sourceFile.path)) {
      new LinkConfirmModal(this.app, {
        title: '取消笔记链接',
        lines: [
          '这条链接指向当前笔记本身。',
          '只会取消链接，不会删除这篇笔记。',
        ],
        confirmLabel: '取消链接',
        cancelLabel: '取消',
        confirm: () => { this.replaceRenderedLinkWithText(sourceFile, linktext, display, hint); },
      }).open();
      return true;
    }
    const name = file.path || hit.target || hit.note;
    new LinkConfirmModal(this.app, {
      title: '取消笔记链接',
      lines: [
        '「' + name + '」存在对应的笔记。',
        '删除会同时取消链接并删掉对应的笔记文件。',
      ],
      confirmLabel: '都删除',
      cancelLabel: '都保留',
      confirm: async () => {
        await this.replaceRenderedLinkWithText(sourceFile, linktext, display, hint);
        await this.deleteVaultFile(file);
      },
    }).open();
    return true;
  }

  /** 把源文件里的渲染态链接还原为原始文字：有编辑器走编辑器，否则走 vault 改写。 */
  async replaceRenderedLinkWithText(sourceFile, linktext, display, hint) {
    if (!sourceFile) return false;
    let ed = null;
    try { ed = this.editorForFile(sourceFile); } catch (e) { ed = null; }
    if (ed) {
      try {
        const content = String(ed.getValue() || '');
        const loc = findLinkInContent(content, linktext, hint);
        if (!loc) return false;
        const text = String(display == null ? loc.hit.display : display);
        ed.replaceRange(text,
          { line: loc.line, ch: loc.hit.start }, { line: loc.line, ch: loc.hit.end });
        return true;
      } catch (e) { this.warn('编辑器取消链接失败，改用 vault 改写', e); }
    }
    try {
      const vault = this.app && this.app.vault;
      const apply = (data) => {
        const loc = findLinkInContent(data, linktext, hint);
        if (!loc) return data;
        return replaceLinkInContent(data, loc.line, loc.hit.start, loc.hit.end,
          display == null ? loc.hit.display : display);
      };
      if (vault && typeof vault.process === 'function') {
        let changed = false;
        await vault.process(sourceFile, (data) => {
          const next = apply(data);
          changed = next !== data;
          return next;
        });
        return changed;
      }
      if (vault && typeof vault.modify === 'function' && typeof vault.read === 'function') {
        const cur = String(await vault.read(sourceFile) || '');
        const next = apply(cur);
        if (next === cur) return false;
        await vault.modify(sourceFile, next);
        return true;
      }
    } catch (e) { this.warn('取消链接失败', e); }
    return false;
  }

  /** 快速链接的前置检查：通过时返回 { from, to, iso, sel }，否则 null。 */
  quickLinkTarget(editor, view) {
    if (!editor || !this.settings || !this.settings.quickLink) return null;
    const sel = String(typeof editor.getSelection === 'function' ? (editor.getSelection() || '') : '').trim();
    if (!validQuickLinkText(sel)) return null;
    const from = typeof editor.getCursor === 'function' ? editor.getCursor('from') : null;
    const to = typeof editor.getCursor === 'function' ? editor.getCursor('to') : null;
    if (!from || !to || (from.line === to.line && from.ch === to.ch)) return null;
    // 已经在双链里就不再套一层
    if (typeof editor.getLine === 'function') {
      const lineText = String(editor.getLine(from.line) || '');
      const before = lineText.slice(0, from.ch);
      const after = lineText.slice(to.ch);
      if (before.lastIndexOf('[[') > before.lastIndexOf(']]') && after.indexOf(']]') >= 0) return null;
    }
    const td = this.selectedDateCell(editor, view);
    if (!td) return null;
    const iso = td.getAttribute ? td.getAttribute(DATE_ATTR) : '';
    if (!iso) return null;
    const tr = td.parentElement;
    if (tr && tr.children && tr.children[0] === td) return null;
    return { from, to, iso, sel };
  }

  /** 从右键目标 / DOM 选区 / 光标坐标反查所在的 td（Live Preview 下选区在 .cm-content 内）。 */
  selectedDateCell(editor, view) {
    const root = (view && view.contentEl && view.contentEl.ownerDocument)
      || (typeof document !== 'undefined' ? document : null);
    if (!root) return null;
    let td = null;
    // 1) 右键直接点中的 td（没有选区时最可靠）
    try {
      const ctx = this.freshContextMenu(view);
      if (ctx && ctx.ev) {
        const t = ctx.ev.target;
        if (t && t.closest) td = t.closest('td');
        if (!td && typeof root.elementFromPoint === 'function') {
          const el = root.elementFromPoint(ctx.ev.clientX, ctx.ev.clientY);
          if (el && el.closest) td = el.closest('td');
        }
      }
    } catch (e) { /* 忽略 */ }
    // 2) DOM 选区 anchorNode
    if (!td) {
      try {
        const s = typeof root.getSelection === 'function' ? root.getSelection() : null;
        const node = s && (s.anchorNode || s.focusNode);
        const el = node && node.nodeType === 3 ? (node.parentElement || node.parentNode) : node;
        if (el && el.closest) td = el.closest('td');
      } catch (e) { /* 忽略 */ }
    }
    // 3) 光标坐标
    if (!td && editor && typeof editor.coordsAtPos === 'function' && typeof root.elementFromPoint === 'function') {
      try {
        const pos = editor.getCursor ? editor.getCursor('from') : null;
        const c = pos ? editor.coordsAtPos(pos) : null;
        if (c) {
          const el = root.elementFromPoint((c.left + c.right) / 2, (c.top + c.bottom) / 2);
          if (el && el.closest) td = el.closest('td');
        }
      } catch (e) { /* 忽略 */ }
    }
    if (!td || !td.closest || !td.closest('.' + TABLE_CLASS)) return null;
    return td;
  }

  /** 读目标笔记：已打开则优先读编辑器缓冲，避免覆盖未保存的输入。 */
  async readFileContent(file) {
    const ed = this.editorForFile(file);
    if (ed) return String(ed.getValue() || '');
    try {
      const vault = this.app && this.app.vault;
      if (vault && typeof vault.read === 'function') return String(await vault.read(file) || '');
    } catch (e) { this.warn('读取目标日记失败', e); }
    return '';
  }

  /** 追加内容到目标笔记：编辑器优先，其次 vault.modify。 */
  async appendFileContent(file, append) {
    if (!append) return false;
    const ed = this.editorForFile(file);
    if (ed) {
      try {
        const end = ed.offsetToPos(String(ed.getValue() || '').length);
        ed.replaceRange(append, end, end);
        return true;
      } catch (e) { this.warn('编辑器追加标题失败，改用 vault.modify', e); }
    }
    try {
      const vault = this.app && this.app.vault;
      if (vault && typeof vault.modify === 'function') {
        await vault.modify(file, String(await vault.read(file) || '') + append);
        return true;
      }
    } catch (e) { this.warn('追加标题失败', e); }
    return false;
  }

  /**
   * 快速链接主链路：
   *   · 当日日记有含选中文字的标题 → 直接把选中文字替换成 [[日记# 标题\|选中文字]]；
   *   · 没有 → 按已有 # N. 标题的最大序号 +1 新建标题，插入链接，并跳到该标题；
   *   · 当日日记不存在 → 直接创建（不弹窗），从 # 1. 开始。
   */
  async quickLinkSelection(editor, from, to, iso, text) {
    if (!editor || !iso || !validQuickLinkText(text)) return null;
    const parts = String(iso).split('-').map((x) => Number(x));
    if (parts.length !== 3 || parts.some((n) => !isFinite(n) || n <= 0)) return null;
    const path = await this.dailyPathFor({ y: parts[0], m: parts[1], d: parts[2] });
    if (!path) return null;
    const basename = path.split('/').pop().replace(/\.md$/i, '');
    let file = this.vaultItem(path);
    let content = '';
    if (file) {
      content = await this.readFileContent(file);
    } else {
      await this.ensureFolders(path);
      try {
        const vault = this.app && this.app.vault;
        if (!vault || typeof vault.create !== 'function') return null;
        file = await vault.create(path, '');
      } catch (e) { this.warn('创建目标日记失败', e); return null; }
    }
    const headings = noteHeadings(content);
    const needle = text.toLowerCase();
    const hit = headings.find((h) => h.title.toLowerCase().indexOf(needle) >= 0);
    let anchor = '';
    let createdHeading = '';
    if (hit) {
      anchor = hit.text;
    } else {
      createdHeading = nextHeadingNumber(content) + '. ' + text;
      anchor = ' ' + createdHeading;
      const sep = !content ? '' : (content.endsWith('\n\n') ? '' : (content.endsWith('\n') ? '\n' : '\n\n'));
      await this.appendFileContent(file, sep + '# ' + createdHeading + '\n');
    }
    const link = quickLinkText(basename, anchor, text);
    editor.replaceRange(link, from, to);
    if (createdHeading) await this.jumpToHeading(file, createdHeading);
    return { link, createdHeading, path };
  }

  /** 打开目标日记并把光标移到新建标题行。 */
  async jumpToHeading(file, headingText) {
    if (!file) return false;
    this.openFileInTab(file);
    const go = () => {
      const ed = this.editorForFile(file);
      if (!ed || typeof ed.setCursor !== 'function') return false;
      let line = 0;
      try {
        const hit = noteHeadings(String(ed.getValue() || ''))
          .find((h) => h.title === String(headingText || '').trim());
        if (hit) line = hit.line;
      } catch (e) { /* 忽略 */ }
      try {
        ed.setCursor(line, 0);
        if (typeof ed.scrollIntoView === 'function') {
          ed.scrollIntoView({ from: { line, ch: 0 }, to: { line, ch: 0 } });
        }
      } catch (e) { /* 忽略 */ }
      return true;
    };
    if (go()) return true;
    this.later('quickjump', go, 60);
    this.later('quickjump2', go, 250);
    return false;
  }
}

/* ============================ 设置页 ============================ */

class PtmSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const root = this.containerEl;
    if (!root) return;
    if (typeof root.empty === 'function') root.empty();
    else while (root.firstChild) root.removeChild(root.firstChild);
    const plugin = this.plugin;
    const doc = root.ownerDocument || (typeof document !== 'undefined' ? document : null);
    this._fmtInputsByKey = {};
    if (!plugin._fmtGroupOpen) plugin._fmtGroupOpen = {};

    new Setting(root)
      .setName('Ctrl+点击单元格跳转日期')
      .setDesc('月记表格（文件名如 202612.md）里按表头的 一～日 与行内日期锚点推算每格日期；按住 Ctrl（macOS 为 Cmd）点击单元格打开对应日记，日记不存在时先确认再创建。')
      .addToggle((t) => t
        .setValue(!!(plugin.settings && plugin.settings.dateJump))
        .onChange(async (v) => {
          plugin.settings.dateJump = !!v;
          await plugin.saveSettings();
          plugin.refreshDateJump();
        }));

    new Setting(root)
      .setName('创建日记前不再询问')
      .setDesc('开启后，目标日记不存在时直接创建并打开，不再弹出确认框（等同 Dust Calendar 弹窗里的「下次不再提示」）。')
      .addToggle((t) => t
        .setValue(!!(plugin.settings && plugin.settings.dateJumpNoAsk))
        .onChange(async (v) => {
          plugin.settings.dateJumpNoAsk = !!v;
          await plugin.saveSettings();
        }));

    new Setting(root)
      .setName('右键选中文字快速链接到笔记')
      .setDesc('月记表格中框选一段文字，右键「万链 → 新增快速链接」：在对应日记中查找含该文字的标题，有则插入标题链接；没有则按序号新建标题并跳转。日记不存在时直接创建，不弹窗。')
      .addToggle((t) => t
        .setValue(!!(plugin.settings && plugin.settings.quickLink))
        .onChange(async (v) => {
          plugin.settings.quickLink = !!v;
          await plugin.saveSettings();
          plugin.refreshDateJump();
        }));

    /** 在设置行下方挂 / 更新预览框。 */
    const attachPreview = (setting, text) => {
      const host = setting.infoEl
        || (setting.settingEl && setting.settingEl.querySelector && setting.settingEl.querySelector('.setting-item-info'))
        || setting.settingEl || setting.controlEl || root;
      const doc = host.ownerDocument || (typeof document !== 'undefined' ? document : null);
      if (!doc) return;
      let box = host.querySelector ? host.querySelector('.ptm-fmt-preview') : null;
      if (!box) {
        box = doc.createElement('div');
        box.className = 'ptm-fmt-preview';
        host.appendChild(box);
      }
      box.textContent = text;
    };

    /** 通用：一组逐行格式 = 标题行（添加 / 恢复默认）+ 每行输入框 / 删除按钮 / 预览。 */
    const renderFormatSection = (opts) => {
      const formatsOf = () => {
        const raw = String(plugin.settings && plugin.settings[opts.key] != null
          ? plugin.settings[opts.key] : DEFAULT_SETTINGS[opts.key]);
        return raw === '' ? [] : raw.split(/\r?\n/);
      };
      const commit = async (list) => {
        plugin.settings[opts.key] = list.join('\n');
        await plugin.saveSettings();
        plugin.refreshDateJump();
      };
      // 折叠容器：默认收起，点标题行展开 / 收起；展开状态记在插件实例上，重绘设置页时保留
      const list = formatsOf();
      let host = root;
      if (doc) {
        const group = doc.createElement('details');
        group.className = 'ptm-fmt-group';
        group.open = !!plugin._fmtGroupOpen[opts.key];
        const summary = doc.createElement('summary');
        summary.className = 'ptm-fmt-summary';
        summary.textContent = opts.name + '（' + list.length + ' 项）';
        const toggle = () => {
          group.open = !group.open;
          plugin._fmtGroupOpen[opts.key] = !!group.open;
        };
        summary.addEventListener('click', (ev) => {
          if (ev && ev.preventDefault) ev.preventDefault();
          toggle();
        });
        group.addEventListener('toggle', () => {
          plugin._fmtGroupOpen[opts.key] = !!group.open;
        });
        group.appendChild(summary);
        root.appendChild(group);
        host = group;
      }

      const header = new Setting(host)
        .setName(opts.name)
        .setDesc(opts.desc)
        .addButton((b) => b.setButtonText('添加格式').onClick(async () => {
          const next = formatsOf();
          next.push('');
          await commit(next);
          this.display();
          const inputs = this._fmtInputsByKey && this._fmtInputsByKey[opts.key];
          const t = inputs && inputs[inputs.length - 1];
          if (t && t.inputEl && t.inputEl.focus) t.inputEl.focus();
        }))
        .addButton((b) => b.setButtonText('恢复默认').onClick(async () => {
          await commit(opts.defaults.slice());
          this.display();
        }));

      const rows = [];
      const inputs = [];
      this._fmtInputsByKey[opts.key] = inputs;
      if (!list.length) {
        new Setting(host)
          .setName('暂无格式')
          .setDesc('点上方「添加格式」新建，或点「恢复默认」还原。');
      }
      list.forEach((fmt, idx) => {
        const row = new Setting(host)
          .setName('格式 ' + (idx + 1))
          .addText((t) => {
            if (t.inputEl && t.inputEl.addClass) t.inputEl.addClass('ptm-fmt-input');
            if (t.setPlaceholder) t.setPlaceholder(opts.placeholder);
            t.setValue(fmt).onChange(async (v) => {
              const cur = formatsOf();
              const str = String(v == null ? '' : v);
              if (str.indexOf('\n') >= 0) {
                cur.splice(idx, 1, ...str.split(/\r?\n/));
                await commit(cur);
                this.display();
                return;
              }
              cur[idx] = str;
              await commit(cur);
              attachPreview(row, opts.previewOf(str));
            });
            inputs.push(t);
          })
          .addExtraButton((b) => b
            .setIcon('trash')
            .setTooltip('删除此格式')
            .onClick(async () => {
              const cur = formatsOf();
              cur.splice(idx, 1);
              await commit(cur);
              this.display();
            }));
        attachPreview(row, opts.previewOf(fmt));
        rows.push(row);
      });
      return { header, rows };
    };

    renderFormatSection({
      key: 'anchorFormats',
      defaults: DEFAULT_ANCHOR_FORMATS,
      name: '日期锚点格式',
      desc: '第一列从上往下按行识别这些格式，命中即当作该行星期一。记号：yyyy=4 位年、yy=2 位年、mm/m=月、dd/d=日，其余字符按字面；[…] 内强制字面，# 开头为注释，忽略空格。示例：yyyy/mm/dd → 2026/12/21，ddD → 21D。顺序自上而下，先命中先用。',
      placeholder: '例如 yyyy-m-d',
      previewOf: (v) => {
        const pv = previewAnchorFormat(v);
        return '预览：' + (pv.text || '（空）') + (pv.hasDate ? '' : '（未包含日期记号）');
      },
    });

    renderFormatSection({
      key: 'weekdayFormats',
      defaults: DEFAULT_WEEKDAY_FORMATS,
      name: '星期表头格式',
      desc: '每行按「星期一～星期日」顺序给出 7 个星期值，列之间可用逗号 / 空格 / | 分隔，单个值内用 / 写别名（如 日/天）。表头命中即认定为该星期列；空白或认不出的列跳过。示例：一,二,三,四,五,六,日/天；Monday,Tuesday,Wednesday,Thursday,Friday,Saturday,Sunday；1,2,3,4,5,6,7。顺序自上而下，先命中先用。',
      placeholder: '例如 一,二,三,四,五,六,日/天',
      previewOf: (v) => {
        const pv = previewWeekdayFormat(v);
        return '预览：' + (pv.text || '（空）') + (pv.ok ? '（周一～周日）' : '（需 7 个星期值，当前 ' + pv.count + ' 个）');
      },
    });
  }
}

/* ============================ 创建日记确认弹窗 ============================ */

/**
 * 外观与文案对齐 Dust Calendar 的「创建新笔记」弹窗：
 * 标题 + 「是否要创建一个路径为 … 的笔记」+「下次不再提示」+ 取消 / 确定。
 * 确定后才创建；「下次不再提示」勾上即写入本插件设置 dateJumpNoAsk。
 */
class DateCreateModal extends Modal {
  constructor(app, opts) {
    super(app);
    this.opts = opts || {};
    this._confirmed = false;
  }

  onOpen() {
    const content = this.contentEl;
    if (!content) return;
    const doc = content.ownerDocument || (typeof document !== 'undefined' ? document : null);
    if (!doc) return;

    if (this.titleEl) {
      const h = doc.createElement('h1');
      h.textContent = '创建新笔记';
      this.titleEl.appendChild(h);
    }

    const p = doc.createElement('p');
    p.textContent = '是否要创建一个路径为 ' + (this.opts.path || '') + ' 的笔记';
    content.appendChild(p);

    const row = doc.createElement('div');
    row.className = 'setting-item';
    const info = doc.createElement('div');
    info.className = 'setting-item-info';
    const desc = doc.createElement('div');
    desc.className = 'setting-item-description';
    const cb = doc.createElement('input');
    cb.type = 'checkbox';
    cb.checked = false;
    cb.addEventListener('change', () => {
      try { if (this.opts.setNoAsk) this.opts.setNoAsk(!!cb.checked); } catch (e) { /* 忽略 */ }
    });
    desc.appendChild(cb);
    desc.appendChild(doc.createTextNode('下次不再提示'));
    info.appendChild(desc);
    row.appendChild(info);

    const ctl = doc.createElement('div');
    ctl.className = 'setting-item-control';
    const cancel = doc.createElement('button');
    cancel.textContent = '取消';
    cancel.addEventListener('click', () => this.close());
    const ok = doc.createElement('button');
    ok.className = 'mod-cta';
    ok.textContent = '确定';
    ok.addEventListener('click', () => {
      this._confirmed = true;
      this.close();
    });
    ctl.appendChild(cancel);
    ctl.appendChild(ok);
    row.appendChild(ctl);
    content.appendChild(row);
  }

  onClose() {
    try { if (this.contentEl) this.contentEl.textContent = ''; } catch (e) { /* 忽略 */ }
    if (this._confirmed && this.opts.confirm) {
      try { this.opts.confirm(); } catch (e) { /* 忽略 */ }
    }
  }
}

/* ============================ 取消链接确认弹窗 ============================ */

/**
 * 取消链接时的通用确认窗：标题 + 若干行提示文字 + 取消 / 确定按钮。
 * 文案、按钮文字（如「都保留 / 都删除」）由调用方传入。
 */
class LinkConfirmModal extends Modal {
  constructor(app, opts) {
    super(app);
    this.opts = opts || {};
    this._confirmed = false;
  }

  onOpen() {
    const content = this.contentEl;
    if (!content) return;
    const doc = content.ownerDocument || (typeof document !== 'undefined' ? document : null);
    if (!doc) return;

    if (this.titleEl) {
      const h = doc.createElement('h1');
      h.textContent = this.opts.title || '提示';
      this.titleEl.appendChild(h);
    }

    (this.opts.lines || []).forEach((line) => {
      const p = doc.createElement('p');
      p.className = 'ptm-confirm-line';
      p.textContent = String(line == null ? '' : line);
      content.appendChild(p);
    });

    const row = doc.createElement('div');
    row.className = 'setting-item';
    const ctl = doc.createElement('div');
    ctl.className = 'setting-item-control';
    const cancel = doc.createElement('button');
    cancel.textContent = this.opts.cancelLabel || '取消';
    cancel.addEventListener('click', () => this.close());
    const ok = doc.createElement('button');
    ok.className = 'mod-cta';
    ok.textContent = this.opts.confirmLabel || '确定';
    ok.addEventListener('click', () => {
      this._confirmed = true;
      this.close();
    });
    ctl.appendChild(cancel);
    ctl.appendChild(ok);
    row.appendChild(ctl);
    content.appendChild(row);
  }

  onClose() {
    try { if (this.contentEl) this.contentEl.textContent = ''; } catch (e) { /* 忽略 */ }
    if (this._confirmed && this.opts.confirm) {
      try {
        const r = this.opts.confirm();
        if (r && typeof r.catch === 'function') r.catch(() => {});
      } catch (e) { /* 忽略 */ }
    }
  }
}

/** 纯函数导出，供测试直接校验日期解析 / 路径格式化。 */
PengeTableMinus.__test = {
  weekdayOfHeader, parseDateAnchor, dateStamp, isoOfStamp, weekdayOfStamp, dateTipLabel,
  formatDailyDate, compileAnchorFormat, previewAnchorFormat, DEFAULT_ANCHOR_FORMATS,
  compileWeekdayFormat, previewWeekdayFormat, DEFAULT_WEEKDAY_FORMATS,
  noteHeadings, nextHeadingNumber, validQuickLinkText, quickLinkText, nativeLinkKind,
  parseLinksInLine, findLinkAt, findLinkInContent, replaceLinkInContent, removeHeadingBlock,
  removeHeadingAndUnlink, findSameLinkInContent, plainHint, sameVaultPath, domLinkHint,
  LINK_MENU_TITLE, LINK_MENU_ICON, LINK_NOTE_ITEM, LINK_EXTERNAL_ITEM, NATIVE_LINK_SECTION,
  QUICK_LINK_ITEM, LINK_CANCEL_ITEM,
};

module.exports = PengeTableMinus;
module.exports.default = PengeTableMinus;
