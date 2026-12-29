
export const STYLE_ID = 'dsh-rich-content-render-style'

export const STYLES = `
[data-dsh-rich-content] {
  position: relative;
  margin: 8px 0 0;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 8px;
  background: var(--dsw-alias-markdown-code-block);
  overflow: hidden;
}
/* 没有内容可看（源码还在流式增长的 pending 空档）时整块不占位，避免空盒子闪烁。 */
[data-dsh-rich-content][data-show="blank"] { display: none; }

/* 顶部工具栏：左「代码 / 图表」tab，右放大/终端/下载。 */
[data-dsh-rich-content] > .drc-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 8px;
  border-bottom: 1px solid var(--dsw-alias-border-l1);
}
[data-dsh-rich-content] > .drc-header .drc-tabs {
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-2, transparent);
}
[data-dsh-rich-content] > .drc-header .drc-tab {
  font: var(--dsw-font-markdown-code-block, 12px/1.6 inherit);
  line-height: 20px;
  height: 24px;
  padding: 0 10px;
  border: 0;
  border-radius: 6px;
  color: var(--dsw-alias-label-secondary);
  background: transparent;
  cursor: pointer;
  white-space: nowrap;
}
[data-dsh-rich-content] > .drc-header .drc-tab.is-active {
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-markdown-code-block);
  box-shadow: 0 0 0 1px var(--dsw-alias-border-l2);
}
[data-dsh-rich-content] > .drc-header .drc-actions {
  display: flex;
  align-items: center;
  gap: 4px;
}
[data-dsh-rich-content] button.drc-btn {
  font: inherit;
  line-height: 20px;
  height: 22px;
  color: var(--dsw-alias-label-secondary);
  background: var(--dsw-alias-markdown-code-block);
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 6px;
  padding: 0 8px;
  cursor: pointer;
  white-space: nowrap;
}
[data-dsh-rich-content] button.drc-btn:hover {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
  border-color: var(--dsw-alias-border-l3);
}

/* 下载下拉菜单（SVG / PNG）。 */
[data-dsh-rich-content] .drc-download-wrap { position: relative; }
[data-dsh-rich-content] .drc-download-menu {
  position: absolute;
  right: 0;
  top: calc(100% + 4px);
  min-width: 120px;
  display: flex;
  flex-direction: column;
  padding: 4px;
  z-index: 9;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-2);
  box-shadow: var(--dsw-elevation-prominent, 0 8px 24px rgba(0, 0, 0, 0.18));
}
[data-dsh-rich-content] .drc-download-menu[hidden] { display: none; }
[data-dsh-rich-content] .drc-menu-item {
  font: inherit;
  text-align: left;
  padding: 6px 10px;
  border: 0;
  border-radius: 6px;
  color: var(--dsw-alias-label-primary);
  background: transparent;
  cursor: pointer;
  white-space: nowrap;
}
[data-dsh-rich-content] .drc-menu-item:hover { background: var(--dsw-alias-interactive-bg-hover); }

/* 图表视图：只看渲染结果，渲染结果让位于宿主代码区（源码见下面的 :has() 规则）。 */
[data-dsh-rich-content][data-view="code"] > .drc-body,
[data-dsh-rich-content][data-view="code"] > .drc-frame-zone { display: none; }

[data-dsh-rich-content] > .drc-body {
  padding: 8px;
  overflow: auto;
  max-height: 620px;
  cursor: zoom-in;
}
[data-dsh-rich-content] > .drc-body > svg {
  display: block;
  margin: 0 auto;
  max-width: 100%;
  height: auto;
}

/* \\\`\\\`\\\`html 沙箱预览：iframe 不交给主页面解析，独立视口内滚动。
   高度用 clamp 取一个「能看出是页面」的视口：窄屏 240px，宽屏 420px，随内容微调。 */
[data-dsh-rich-content] > .drc-frame-zone {
  padding: 8px;
}
[data-dsh-rich-content] > .drc-frame-zone > iframe[data-dsh-rich-html-frame] {
  display: block;
  width: 100%;
  height: clamp(240px, 46vh, 420px);
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 6px;
  background: #fff;
  overflow: auto;
}
[data-dsh-rich-content][data-theme="dark"] > .drc-frame-zone > iframe[data-dsh-rich-html-frame] {
  /* HTML 内容按作者写的样式呈现，不强制反色；仅默认纸面给深底色避免刺眼。 */
  background: #1e1e1e;
}

[data-dsh-rich-content] > .drc-note {
  padding: 4px 8px;
  border-top: 1px solid var(--dsw-alias-border-l1);
  color: var(--dsw-alias-label-caption);
  font: var(--dsw-font-markdown-code-block, 12px/1.6 inherit);
  white-space: pre-wrap;
}
[data-dsh-rich-content] > .drc-note[hidden] { display: none; }

/* 普通代码块（0.5.0）：只挂一个「终端」按钮——不占块级布局、不画边框、不遮宿主右上角控件，
   按钮行落在代码区下方右侧。终端不可用时整块不挂（页面保持宿主原样）。 */
[data-dsh-rich-content][data-kind="plain"] {
  margin: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  overflow: visible;
}
/* 按钮行：flex 靠右。**必须显式给 display:flex**——只写 justify-content 在块级 div 上无效，
   按钮会掉到左边（2026-11-27 实测截图）。 */
[data-dsh-rich-content] > .drc-bar {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
  padding: 2px 8px 6px;
}
[data-dsh-rich-content][data-kind="plain"] > .drc-body { display: none; }

/* 图表视图把显示权让给渲染结果：只有「富内容卡片」在「渲染成功后」才隐藏宿主代码区。
   两个限定缺一不可：
     · not([data-kind="plain"]) —— 普通代码块（bash/shell 等）的按钮容器天生 data-state="done"，
       少了这条会把用户自己的源码连同宿主高亮一起藏掉（2026-11-27 用户反馈「bash 看不到原始命令」）；
     · data-view="chart" —— 代码视图要的是源码，此时宿主代码区必须可见（它有语法高亮、复制/换行控件），
       本插件不再自绘一份无高亮的源码 pre。 */
.md-code-block:has(> [data-dsh-rich-content]:not([data-kind="plain"])[data-view="chart"][data-state="done"]) > [data-code-block-content] { display: none; }

/* ── 宿主 markdown 表格增强（WorkBuddy 同款灵活模式，用户 2026-11-26 要求）────────
 * 宿主表格容器是 CSS Modules 类名（<hash>_tableScroll，hash 随构建变化、local 名稳定），
 * 用不区分大小写的 local 名子串匹配；只加样式、不改宿主 DOM 与属性。
 *  · 宽表横向滚动条常显（宿主默认 hover 才出现）；
 *  · 表头浅色底、行悬停高亮，表头与行分隔更清晰；
 *  · 滚动条用宿主的滚动条 token，明暗主题都读得清。 */
[class*="_tableScroll" i] {
  overflow-x: auto !important;
  padding-bottom: 2px !important;
  scrollbar-width: thin;
}
[class*="_tableScroll" i]::-webkit-scrollbar { height: 10px; }
[class*="_tableScroll" i]::-webkit-scrollbar-track { background: transparent; }
[class*="_tableScroll" i]::-webkit-scrollbar-thumb {
  background: var(--dsw-alias-scrollbar-bg-l2, var(--dsw-alias-border-l2));
  border-radius: 999px;
  border: 2px solid transparent;
  background-clip: padding-box;
}
[class*="_tableScroll" i] thead th {
  background: var(--dsw-alias-bg-layer-2, var(--dsw-alias-markdown-code-block));
  border-bottom-color: var(--dsw-alias-border-l3);
  font-weight: 600;
}
[class*="_tableScroll" i] tbody tr:hover td {
  background: var(--dsw-alias-interactive-bg-hover);
}

/* ── 图片预览浮层（lightbox）────────────────────────────────────────────
 * 独立于代码块的 fixed 层：只有一个右上角 × ，图在 stage 里可缩放平移。
 * 配色全部走主题 token；遮罩用 bg-mask-photo（图片预览用的那层），控件自己带
 * bg-layer-2 底，明暗主题都可读。 */
.drc-lb {
  position: fixed;
  inset: 0;
  z-index: 90;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--dsw-alias-bg-mask-photo);
}
.drc-lb[hidden] { display: none; }
.drc-lb > .drc-lb-stage {
  flex: 1;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  cursor: grab;
  touch-action: none;
}
.drc-lb > .drc-lb-stage:active { cursor: grabbing; }
.drc-lb > .drc-lb-stage > .drc-lb-canvas {
  transform-origin: center center;
  /* 不常驻 will-change：常驻会把画布预栅格化成位图，放大后是位图放大 → 文字发虚
     （2026-11-24 用户反馈「放大后模糊」；实测 24× 位置对照：常驻 will-change 发虚、去掉后矢量锐利）。
     拖动时才由 lightbox.ts 临时打开合成层（平移位图化不影响清晰度，缩放则始终矢量重绘）。 */
  padding: 16px;
  border-radius: 10px;
  background: var(--dsw-alias-markdown-code-block);
  max-width: 92vw;
  max-height: 92vh;
  overflow: hidden;
}
.drc-lb > .drc-lb-stage > .drc-lb-canvas > svg {
  display: block;
  max-width: 90vw;
  max-height: 88vh;
  height: auto;
}
.drc-lb > .drc-lb-close {
  position: absolute;
  top: 14px;
  right: 16px;
  z-index: 91;
  width: 34px;
  height: 34px;
  border-radius: 50%;
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
  font: 20px/32px var(--dsw-font-family);
  cursor: pointer;
}
.drc-lb > .drc-lb-close:hover {
  background: var(--dsw-alias-interactive-bg-hover);
  border-color: var(--dsw-alias-border-l3);
}
.drc-lb > .drc-lb-hint {
  position: absolute;
  bottom: 16px;
  left: 50%;
  transform: translateX(-50%);
  padding: 4px 10px;
  border-radius: 6px;
  border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-secondary);
  font: var(--dsw-font-markdown-code-block, 12px/1.6 inherit);
  white-space: nowrap;
}
`

export function installStyles(): () => void {
  const existing = document.getElementById(STYLE_ID)
  if (existing !== null) return () => {}
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = STYLES
  document.head.appendChild(style)
  return () => style.remove()
}