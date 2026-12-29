
export interface Strings {
  showSource: string
  hideSource: string
  chart: string
  code: string
  download: string
  downloadSvg: string
  downloadPng: string
  downloadFailed: string
  zoom: string
  terminal: string
  terminalHint: string
  terminalUnavailable: string
  terminalNoSession: string
  terminalFailed: string
  zoomHint: string
  lbTitle: string
  close: string
  lbHint: string
  rendering: string
  renderFailed: string
  chunkFailed: string
  chunkRetrying: string
  tooLarge: string
  svgFailed: string
  htmlPreviewTitle: string
  htmlScriptNote: string
}

const ZH: Strings = {
  showSource: '查看代码',
  hideSource: '收起代码',
  chart: '图表',
  code: '代码',
  download: '下载',
  downloadSvg: '下载 SVG',
  downloadPng: '下载 PNG',
  downloadFailed: '下载失败（当前内容不是可导出的图形）。',
  zoom: '放大',
  zoomHint: '点击图可放大预览',
  terminal: '终端',
  terminalHint: '打开右侧终端，方便跑命令验证',
  terminalUnavailable: '当前宿主没有终端面板，无法打开（找宿主运维确认 ui-sidebar-terminal 是否装载）。',
  terminalNoSession: '未能定位当前会话（可能不在会话页），终端未打开。',
  terminalFailed: '打开终端失败：',
  lbTitle: '图形预览',
  close: '关闭',
  lbHint: '滚轮缩放 · 拖动平移 · 双击复位 · Esc 或 × 关闭',
  rendering: '渲染中…',
  renderFailed: '这没能渲染（保留源码）：',
  chunkFailed: '渲染模块加载失败（离线包缺失或宿主版本变化），已保留源码。',
  chunkRetrying: '渲染模块正在重试加载（页面刚重启过时会出现），源码先保留。',
  tooLarge: '源码超过 64 KB，未渲染以免拖慢页面；源码已保留。',
  svgFailed: 'SVG 源码未通过安全检查或不是合法 SVG，已保留源码。',
  htmlPreviewTitle: 'HTML 预览（iframe 沙箱）',
  htmlScriptNote: '此 HTML 含脚本，已在隔离沙箱中运行，无法访问本页面。',
}

const EN: Strings = {
  showSource: 'View code',
  hideSource: 'Hide code',
  chart: 'Chart',
  code: 'Code',
  download: 'Download',
  downloadSvg: 'Download SVG',
  downloadPng: 'Download PNG',
  downloadFailed: 'Download failed (current content is not an exportable graphic).',
  zoom: 'Zoom',
  zoomHint: 'Click the diagram to open the preview',
  terminal: 'Terminal',
  terminalHint: 'Open the right-side terminal to verify with commands',
  terminalUnavailable: 'This host has no terminal panel; cannot open (check ui-sidebar-terminal).',
  terminalNoSession: 'Could not locate the current session; terminal not opened.',
  terminalFailed: 'Failed to open terminal: ',
  lbTitle: 'Content preview',
  close: 'Close',
  lbHint: 'Scroll to zoom · drag to pan · double-click to reset · Esc or × to close',
  rendering: 'Rendering…',
  renderFailed: 'Could not render this content (source kept):',
  chunkFailed: 'The render module failed to load (missing offline bundle or host change); source kept.',
  chunkRetrying: 'The render module is retrying after a transient failure; source kept for now.',
  tooLarge: 'Source is larger than 64 KB; skipped rendering to keep the page responsive. Source kept.',
  svgFailed: 'The SVG source failed the safety check or is not valid SVG; source kept.',
  htmlPreviewTitle: 'HTML preview (iframe sandbox)',
  htmlScriptNote: 'This HTML contains scripts; they run inside the isolated sandbox and cannot reach this page.',
}

export function stringsFor(lang: string | undefined): Strings {
  return (lang ?? '').toLowerCase().startsWith('zh') ? ZH : EN
}