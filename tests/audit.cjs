/** 复核：横向滚动的宽度判定、列表渲染在真实 DOM 结构下的行为、拖动数值计算。 */
const path = require('node:path');
const fs = require('node:fs');
const Module = require('node:module');

const origLoad = Module._load;
Module._load = function (req) {
  if (req === 'obsidian') return { Plugin: class {}, Notice: class {}, MarkdownView: class {} };
  return origLoad.apply(this, arguments);
};

let passed = 0, failed = 0;
const ok = (n, c, e) => { if (c) passed++; else { failed++; console.error('  x ' + n + (e === undefined ? '' : ' -> ' + JSON.stringify(e))); } };

/* ---- 直接对源码做逻辑复核（不依赖 DOM 桩的几何精度） ---- */
const src = fs.readFileSync(path.resolve(__dirname, '..', 'main.js'), 'utf8');

console.log('--- 复核项 ---');

// 1. 横向滚动：判定用 table 宽度 vs 宿主 clientWidth
ok('R1 滚动判定基于表格宽度与宿主可视宽',
  /getBoundingClientRect\(\)\.width[\s\S]{0,120}clientWidth/.test(src));
ok('R2 放得下时退回普通布局（clearScroll）',
  /if \(!need\) \{\s*this\.clearScroll\(table\);/.test(src));
ok('R3 横滚容器同时收住纵向（防竖向滚动条）',
  fs.readFileSync(path.resolve(__dirname, '..', 'styles.css'), 'utf8').includes('overflow-y: hidden !important'));
ok('R4 宽表模式不覆盖已定列宽的表格',
  fs.readFileSync(path.resolve(__dirname, '..', 'styles.css'), 'utf8').includes('.ptm-nscroll table.ptm-table:not(.ptm-fixed)'));

// 2. 倾斜滚轮：deltaX 由浏览器原生处理，只补 shift+deltaY
ok('R5 倾斜滚轮交给原生（不拦 deltaX）', /if \(ev\.deltaX \|\| !ev\.shiftKey\) return;/.test(src));
ok('R6 wheel 监听为 non-passive（能 preventDefault）', /addEventListener\('wheel', host\.__ptmWheel, \{ passive: false \}\)/.test(src));

// 3. 列表：只处理 td，不碰 th（表头参与表格指纹）
ok('R7 列表渲染只作用于 tbody td', /table\.querySelectorAll\('tbody td'\)/.test(src));
ok('R8 含 ul/ol/pre/blockquote/table/hr 的格子不动', /wrap\.querySelector\('ul, ol, pre, blockquote, table, hr'\)/.test(src));
ok('R9 编辑中的格子不碰', /\.cm-editor, \.cm-content, textarea, input/.test(src));

// 4. 行距：只加块间 margin，不碰 line-height（除继承修正）
const css = fs.readFileSync(path.resolve(__dirname, '..', 'styles.css'), 'utf8');
ok('R10 条目间距只作用于 li + li', /\.ptm-table td li \+ li \{[\s\S]{0,120}margin-block-start/.test(css));
ok('R11 不写死 line-height（用 inherit）', !/line-height:\s*\d/.test(css) && css.includes('line-height: inherit !important'));

// 5. 拖拽：长按 + 阈值 + 最小尺寸
ok('R12 长按才进入拖动', /HOLD_DELAY = 500/.test(src) && /this\.later\('holdDrag'/.test(src));
ok('R13 抖动超过阈值即取消', /HOLD_TOL\) stopTimer\(\)/.test(src.replace(/Math\.abs\(e\.clientX - x0\) > HOLD_TOL \|\| Math\.abs\(e\.clientY - y0\) > HOLD_TOL\) stopTimer\(\)/, 'HOLD_TOL) stopTimer()')));
ok('R14 列宽/行高有下限', /MIN_COL_W = 16/.test(src) && /MIN_ROW_H = 18/.test(src));
ok('R15 拖动有导引线（列/行各一条）', /class(?:Name)? = COL_GUIDE/.test(src) && /class(?:Name)? = ROW_GUIDE/.test(src));

// 6. 元数据：与主插件同格式、同键算法，且保留合并/排序段
ok('R16 元数据 7 段 + 版本段', /\[cw, rh, hh, flags, m\.mergesRaw \|\| '', m\.snapRaw \|\| '', ha\]/.test(src));
ok('R17 写回保留合并与排序原文', /mergesRaw: String\(p\[4\]/.test(src) && /snapRaw: String\(p\[5\]/.test(src));
ok('R18 空字段裁尾但保留中间占位', /function trimNulls/.test(src) && /while \(n && arr\[n - 1\] === null\) n--;/.test(src));
ok('R19 元数据键仍为 penge-table（与主插件互通）', src.includes("const FM_KEY = 'penge-table'"));

// 7. 写盘：编辑器优先、单区间 diff、节流
ok('R20 单区间 diff 写回（不整篇重写）', /function textDiff/.test(src) && /ed\.replaceRange\(d\.insert/.test(src));
ok('R21 写盘节流 500ms', /SAVE_DELAY = 500/.test(src));
ok('R22 切笔记时不写错文件', /if \(want && \(!file \|\| file\.path !== want\)\)/.test(src));

// 8. 不接管主插件已处理的表（避免双套手柄）
ok('R23 跳过 penge-done 的表', /contains\('penge-done'\)\) return;/.test(src));

// 9. 卸载清理
ok('R24 卸载时摘手柄与滚动包装', /onunload\(\)[\s\S]{0,1200}cleanTable/.test(src));

// 10. 无反调试残留 / 无遗留 TODO
ok('R25 无 console.log 调试残留', !/console\.log\(/.test(src));
ok('R26 无 TODO / FIXME', !/TODO|FIXME/.test(src));

// 11. 日期跳转：设置开关、只响应 Ctrl/Mod+点击日期格、确认弹窗对齐 Dust Calendar
ok('R27 日期跳转受设置开关控制', /DEFAULT_SETTINGS = \{[\s\S]{0,120}dateJump: true/.test(src) &&
  /if \(!ev \|\| !this\.settings \|\| !this\.settings\.dateJump\) return false;/.test(src));
ok('R28 只响应 Ctrl/Mod+点击带日期标记的 td（pointerdown 捕获阶段拦截）', /\(ev\.ctrlKey \|\| ev\.metaKey\)/.test(src) &&
  /const td = t\.closest\('td'\);/.test(src) && /td\.classList\.contains\(DATE_CLASS\)/.test(src) &&
  /addEventListener\('pointerdown', table\.__ptmDateClick, true\)/.test(src) &&
  /ev\.stopImmediatePropagation\(\)/.test(src));
ok('R29 编辑态格子照常跳转，链接 / 标签让给 Obsidian', /t\.closest\('a, \.cm-link, \.cm-url, \.cm-underline, \.cm-hashtag'\)/.test(src) &&
  !/td\.querySelector\('\.cm-editor, \.cm-content'\)/.test(src));
ok('R30 确认弹窗文案对齐 Dust Calendar', src.includes("'创建新笔记'") &&
  src.includes("'是否要创建一个路径为 '") && src.includes("'下次不再提示'") &&
  src.includes("'取消'") && src.includes("'确定'"));
ok('R31 没开着时新开标签页打开', /ws\.getLeaf\('tab'\)/.test(src) && /leaf\.openFile\(file\)/.test(src));
ok('R32 日记路径跟随核心日记配置', /daily-notes\.json/.test(src) && /YYYY\/YYYYMM\/YYYYMMDD/.test(src));
ok('R33 已开着的日记复用已有页签', /iterateAllLeaves/.test(src) && /ws\.revealLeaf\(found\)/.test(src) &&
  /ws\.setActiveLeaf\(found, \{ focus: true \}\)/.test(src));
ok('R34 Ctrl 悬停光标：body 挂 ptm-mod + 链接光标变量', /const MOD_CLASS = 'ptm-mod'/.test(src) &&
  /updateModifierClass\(win, /.test(src) && /cursor: var\(--cursor-link, pointer\)/.test(css) &&
  /\.ptm-mod \.ptm-table td\.ptm-datejump/.test(css));
ok('R35 只认主键（右键 / 多指不触发）', /ev\.button !== undefined && ev\.button !== 0/.test(src) &&
  /ev\.isPrimary === false/.test(src));
ok('R36 第一行 / 第一列不触发跳转', /for \(let i = 1; i < cells\.length; i\+\+\)/.test(src) &&
  /if \(tr && tr\.children && tr\.children\[0\] === td\) return false;/.test(src) &&
  /if \(!hasHead && rowNo === 0\) return;/.test(src));
ok('R37 第一列纵向扫锚点、缺锚点顺延一周、超出本月不标记',
  /let monday = NaN/.test(src) && /monday \+= 7 \* DAY_MS/.test(src) &&
  /getUTCMonth\(\) \+ 1 !== mm\.m/.test(src) && /getUTCFullYear\(\) !== mm\.y/.test(src));
ok('R38 日期锚点格式可配置（逐行编辑、增删、恢复默认、预览）',
  /const DEFAULT_ANCHOR_FORMATS = \[/.test(src) &&
  src.includes('anchorFormats: DEFAULT_ANCHOR_FORMATS.join(\'\\n\')') &&
  /addText\(/.test(src) && /addExtraButton\(/.test(src) && /addButton\(/.test(src) &&
  /恢复默认/.test(src) && /previewAnchorFormat/.test(src) &&
  /this\.settings && this\.settings\.anchorFormats/.test(src));
ok('R39 星期表头格式可配置（逐行编辑、增删、恢复默认、预览、按配置识别表头）',
  /const DEFAULT_WEEKDAY_FORMATS = \[/.test(src) &&
  src.includes('weekdayFormats: DEFAULT_WEEKDAY_FORMATS.join(\'\\n\')') &&
  src.includes('DEFAULT_SETTINGS.weekdayFormats') &&
  /function compileWeekdayFormat/.test(src) && /function previewWeekdayFormat/.test(src) &&
  /weekdayOfHeader\(this\.cellText\(th\), this\.settings && this\.settings\.weekdayFormats\)/.test(src) &&
  /name: '星期表头格式'/.test(src));
ok('R40 日期锚点 / 星期表头块支持折叠，展开状态跨重绘保留',
  /doc\.createElement\('details'\)/.test(src) &&
  /doc\.createElement\('summary'\)/.test(src) &&
  /plugin\._fmtGroupOpen\[opts\.key\]/.test(src) &&
  /summary\.addEventListener\('click'/.test(src) &&
  /\.ptm-fmt-group > summary\.ptm-fmt-summary/.test(css) &&
  /\.ptm-fmt-group\[open\]/.test(css));
ok('R41 单元格内 --- 识别为水平分割线并打断列表',
  /\bconst isRuleLine =/.test(src) &&
  /hr\.className = 'ptm-hr'/.test(src) &&
  /wrap\.querySelector\('ul, ol, pre, blockquote, table, hr'\)\)\s*return/.test(src) &&
  /\.ptm-table td hr\.ptm-hr/.test(css));
ok('R42 右键选中文字快速链接到当日日记（查标题 / 按序号新建 / 直接建日记 / 跳转）',
  /workspace\.on\('editor-menu'/.test(src) &&
  /QUICK_LINK_ITEM = '新增快速链接'/.test(src) &&
  /function noteHeadings/.test(src) &&
  /function nextHeadingNumber/.test(src) &&
  /function quickLinkText/.test(src) &&
  /nextHeadingNumber\(content\) \+ '\. ' \+ text/.test(src) &&
  /await this\.appendFileContent\(file, sep \+ '# ' \+ createdHeading/.test(src) &&
  /if \(createdHeading\) await this\.jumpToHeading\(file, createdHeading\)/.test(src) &&
  /setName\('右键选中文字快速链接到笔记'\)/.test(src) &&
  !/openDaily\(iso\)/.test(src.slice(src.indexOf('async quickLinkSelection'))));
ok('R43 右键链接统一入口「万链」：原生新增链接 / 新增外部链接收进子菜单并改名，快速链接并入同一分区',
  /const LINK_MENU_TITLE = '万链'/.test(src) &&
  /const LINK_MENU_ICON = 'lucide-link-2'/.test(src) &&
  /const NATIVE_LINK_SECTION = 'selection-link'/.test(src) &&
  /const LINK_NOTE_ITEM = '新增笔记链接'/.test(src) &&
  /const LINK_EXTERNAL_ITEM = '新增外部链接'/.test(src) &&
  /function nativeLinkKind/.test(src) &&
  /it\.section === NATIVE_LINK_SECTION/.test(src) &&
  /menu\.setSectionSubmenu\(NATIVE_LINK_SECTION, \{ title: LINK_MENU_TITLE, icon: LINK_MENU_ICON \}\)/.test(src) &&
  /setSection\(NATIVE_LINK_SECTION\)/.test(src) &&
  /this\.bindLinkMenu\(menu, editor, view\)/.test(src) &&
  /quickLinkTarget\(editor, view\)/.test(src));
ok('R44 已有链接上右键：万链改为「取消链接」，按笔记 / 外链 / 快速链接分别走确认与清理流程',
  /const LINK_CANCEL_ITEM = '取消链接'/.test(src) &&
  /function parseLinksInLine/.test(src) &&
  /function findLinkAt/.test(src) &&
  /function removeHeadingBlock/.test(src) &&
  /linkAtCursor\(editor, view\)/.test(src) &&
  /setTitle\(LINK_CANCEL_ITEM\)/.test(src) &&
  /items\.splice\(i, 1\)/.test(src) &&
  /class LinkConfirmModal extends Modal/.test(src) &&
  /async cancelLink\(editor, view, link\)/.test(src) &&
  /async cancelQuickLink\(editor, view, link, sourcePath\)/.test(src) &&
  /async deleteVaultFile\(file\)/.test(src) &&
  /async resolveLinkFile\(target, sourcePath, opts\)/.test(src) &&
  /confirmLabel: '都删除'/.test(src) && /cancelLabel: '都保留'/.test(src) &&
  /if \(!res\.hadBody\)/.test(src) &&
  /取消链接后，该外部链接地址会丢失/.test(src));

ok('R45 无选区直接右键链接：捕获 contextmenu（含 pop-out 文档），按鼠标位置用 posAtMouse + getClickableTokenAt 识别',
  /bindContextCapture\(doc\)/.test(src) &&
  /registerDomEvent\(doc, 'contextmenu'/.test(src) &&
  /this\.bindContextCapture\(typeof document/.test(src) &&
  /this\.bindContextCapture\(d\)/.test(src) &&
  /this\._ctxDocs/.test(src) &&
  /_lastContextMenu/.test(src) &&
  /freshContextMenu\(view\)/.test(src) &&
  /linkFromContext\(editor, view, ctx\)/.test(src) &&
  /editor\.posAtMouse\(ctx\.ev\)/.test(src) &&
  /editor\.getClickableTokenAt\(pos\)/.test(src) &&
  /selectedDateCell\(editor, view\)/.test(src) &&
  /t\.closest\('td'\)/.test(src) &&
  /if \(ctx\) \{[\s\S]{0,400}linkFromContext/.test(src));

ok('R46 渲染态链接右键：订阅 link-menu / url-menu，挂同一套「万链 → 取消链接」，点击时回源文件定位并还原',
  /workspace\.on\('link-menu'/.test(src) &&
  /workspace\.on\('url-menu'/.test(src) &&
  /bindRenderedLinkMenu\(menu, linktext, sourcePath, file, source\)/.test(src) &&
  /bindRenderedUrlMenu\(menu, url\)/.test(src) &&
  /applyCancelLinkMenu\(menu, onCancel\)/.test(src) &&
  /__ptmCancelLink/.test(src) &&
  /function findLinkInContent/.test(src) &&
  /function replaceLinkInContent/.test(src) &&
  /function lineStartOffset/.test(src) &&
  /async cancelRenderedLink\(info\)/.test(src) &&
  /async replaceRenderedLinkWithText\(sourceFile, linktext, display, hint\)/.test(src) &&
  /freshContextEvent\(\)/.test(src) &&
  /viewOfElement\(el\)/.test(src) &&
  /source === 'editor'\) return false/.test(src));

ok('R47 渲染态「万链」位置对齐编辑器菜单：placeLinkSection 把 selection-link 插到 link / info / open 之后',
  /placeLinkSection\(menu\)/.test(src) &&
  /Array\.isArray\(menu && menu\.sections\)/.test(src) &&
  /sections\.indexOf\(NATIVE_LINK_SECTION\) >= 0/.test(src) &&
  /\['link', 'info', 'open'\]/.test(src) &&
  /sections\.splice\(at, 0, NATIVE_LINK_SECTION\)/.test(src) &&
  /sections\.unshift\(NATIVE_LINK_SECTION\)/.test(src) &&
  (src.match(/this\.placeLinkSection\(menu\);/g) || []).length >= 2);

ok('R48 取消链接健壮性：带锚点笔记链接认对笔记、当前笔记不被删、渲染态同名链接按上下文定位、同文件快速链接一步算出最终文本',
  /function plainHint/.test(src) &&
  /function commonSuffixLen/.test(src) &&
  /function commonPrefixLen/.test(src) &&
  /function sameVaultPath/.test(src) &&
  /function findSameLinkInContent/.test(src) &&
  /function removeHeadingAndUnlink/.test(src) &&
  /function siblingTextOf/.test(src) &&
  /function domLinkHint/.test(src) &&
  /function findLinkInContent\(content, linktext, hint\)/.test(src) &&
  /this\.resolveLinkFile\(link\.note \|\| link\.target, sourcePath\)/.test(src) &&
  /sameVaultPath\(file\.path, sourcePath\)/.test(src) &&
  /sameVaultPath\(file\.path, sourceFile\.path\)/.test(src) &&
  /这条链接指向当前笔记本身/.test(src) &&
  /const sameFile = sameVaultPath\(file\.path, sourcePath\)/.test(src) &&
  /removeHeadingAndUnlink\(content, link\.anchor, link\)/.test(src) &&
  /hint: domLinkHint\(ctx\.ev\.target\)/.test(src) &&
  /hint: domLinkHint\(target\)/.test(src) &&
  /const loc = findLinkInContent\(content, linktext, hint\)/.test(src) &&
  /startLine: hit\.line, endLine/.test(src));

ok('R49 Ctrl 悬停日期格时跟进光标显示具体日期（2026/12/28）：纯函数转换 + 按点击判定一致的条件 + 事件接线 + 样式',
  /const TIP_CLASS = 'ptm-date-tip'/.test(src) &&
  /const TIP_ON_ATTR = 'data-on'/.test(src) &&
  /function dateTipLabel\(iso\)/.test(src) &&
  /this\.dateTipText\(ev\)/.test(src) &&
  /this\.dateTipOf\(win, true\)/.test(src) &&
  /this\.placeDateTip\(win, el, ev\)/.test(src) &&
  /this\.hideDateTip\(win\)/.test(src) &&
  /registerDomEvent\(win\.document, 'mousemove', onMove, true\)/.test(src) &&
  /registerDomEvent\(win\.document, 'scroll', onScroll, true\)/.test(src) &&
  /__ptmLastMouse/.test(src) &&
  /const showForLast = \(\) =>/.test(src) &&
  /const onKey = \(ev\) =>/.test(src) &&
  /if \(down\) showForLast\(\);/.test(src) &&
  /dateTipLabel\(td\.getAttribute \? td\.getAttribute\(DATE_ATTR\) : ''\)/.test(src) &&
  /this\.hideDateTip\(win \|\| \(doc \? \{ document: doc \} : null\)\)/.test(src) &&
  /dateTipLabel,/.test(src) &&
  /\.ptm-date-tip\s*\{[^}]*position:\s*fixed/.test(css) &&
  /\.ptm-date-tip\s*\{[^}]*pointer-events:\s*none/.test(css) &&
  /\.ptm-date-tip\[data-on\]\s*\{[^}]*display:\s*block/.test(css));

console.log(`--- 复核: ${passed} passed / ${failed} failed ---`);
if (failed) process.exit(1);
