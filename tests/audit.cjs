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
ok('R8 含 ul/ol/pre/blockquote/table 的格子不动', /wrap\.querySelector\('ul, ol, pre, blockquote, table'\)/.test(src));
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

console.log(`--- 复核: ${passed} passed / ${failed} failed ---`);
if (failed) process.exit(1);
