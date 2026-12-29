# plan — dsh-rich-content-render v0.3.0

- 状态：用户已确认方向（2026-11-18）：**插件改名 dsh-rich-content-render** + **支持 svg/html 渲染**；
  HTML 沙箱复用 DSH 自身能力（iframe sandbox），不另造隔离方案。
- 立项时间：2026-11-18；预计同日内完成构建、安装与隔离验收。

## 目标

把 ` ```mermaid `（保留）、` ```svg `、` ```html ` 三种富内容围栏就地渲染/预览，全程离线、
宿主只读、降级永不吞源码。

## 交付物

1. 包/入口/chunk/DOM/自检全量改名（映射见 spec §0）。
2. 判型：lang 白名单 + 内容强信号兜底（detect.ts）。
3. 渲染：mermaid（不变）/ svg（chunk.sanitizeSvg）/ html（iframe sandbox，src/client/html.ts）。
4. 样式：dmr-* → drc-*，新增 `.drc-frame-zone`。
5. 文档：README / CHANGELOG / specs / 本仓 readme.md / progress.md。
6. 构建门禁：build.mjs（新 chunk 名、新 id、mermaid 版本门禁）；smoke 全量更新。
7. 安装：隔离实例 3084 → 生产 3082，重启，真浏览器验收（A 组回归 + B 组 svg/html 沙箱）。

## 阶段

- [x] 阶段 1 核查：宿主 CodeBlock/hook/HTML sandbox 契约、旧插件源码（2026-11-18）
- [x] 阶段 2 改名与类型契约：package.json / constants / cordis / host / chunk / shared
- [x] 阶段 3 实现：detect / html / entry / styles / strings / lightbox / theme
- [x] 阶段 4 测试与文档：smoke（svg/html 判型 + 产物门禁）、verify-doc B 组、spec / README / CHANGELOG
- [ ] 阶段 5 构建打包（tgz）与隔离实例 3084 安装验收
- [ ] 阶段 6 生产 3082 安装、重启、真页面复核、证据落盘 ops/local/

## 风险与对策

| 风险 | 对策 |
|---|---|
| 判型过度激进把普通代码当 html/svg | lang 白名单优先；内容兜底只认**根标签**强信号；lang 明确非白名单直接否决 |
| iframe 沙箱脚本仍可能扰民（弹窗/自连） | sandbox 无 allow-same-origin / allow-top-navigation / allow-popups；srcDoc；超 64KB 拒渲染 |
| 改名后旧 chunk 缓存/旧插件残留 | 新包名=新目录名，宿主按包名隔离；旧 tgz 不再安装；npm pack 全新建产 |
| streaming 时 lang 缺失误判流式 mermaid | 内容兜底保留 mermaid 关键字判型，行为与 0.2.x 一致 |
| Windows 端未实测 | 标注未实测；纯客户端无 OS 分支，仅需复核渲染与沙箱隔离 |