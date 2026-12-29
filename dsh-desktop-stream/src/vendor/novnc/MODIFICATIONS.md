# vendored noVNC 本地改动清单

- 上游包：`@novnc/novnc@1.7.0`（npm tarball，`npm pack @novnc/novnc` 解包）
- 收录范围：`core/`、`vendor/pako/`、许可证文件（`LICENSE.*`、`AUTHORS`）
- 许可证：MPL-2.0（`LICENSE.MPL-2.0`），pako 为 MIT（`vendor/pako/LICENSE`）

## 改动（MPL-2.0 §3.1 要求的修改声明）

1. `core/util/browser.js`：把上游的 **top-level await**
   `supportsWebCodecsH264Decode = await _checkWebCodecsH264DecodeSupport();`
   改为惰性探测（`Promise.resolve(...).then(...)` 更新同一 export 绑定）。
   原因：DSH 插件的 client 产物必须是 classic `<script>`（CJS 打包），不支持 top-level await，
   否则 `pnpm build` 直接失败。H264 是可选编码（x11vnc 默认不发送），探测异步完成后
   `rfb.js` 读到的仍是真实值。

2. `core/rfb.d.ts`（**本仓自建的类型声明，不属于上游发行物**）：0.3.0 补上
   `qualityLevel` / `compressionLevel` 两个公开属性（noVNC 1.7.0 真实存在，用于向服务端下发
   QualityLevel / CompressLevel 伪编码）。只是类型声明，不改变运行时代码，也不进产物。

3. 全目录删除注释（0.4.5）：按 S1-10 R-16，删掉上游所有行注释、块注释与 JSDoc，**只删不增**，
   可执行语句与字符串字面量一字未动（校验方式：删注释前后 `esbuild --minify-whitespace` 产物逐字节相同）。
   保留的只有许可证头注释块与 `eslint-disable` / `eslint-enable` 工具指令（指令条数与上游一致）。
   `core/base64.js` 的 MPL-2.0 头只改了换行（把跨两行的 "Mozilla Public License" 收进一行，字句未变），
   使许可证头能被 S1-10 门禁识别；同处删掉了 `// From: http://hg.mozilla.org/...` 来源引用行（非许可证文本）。

除上述三处外，`core/` 与 `vendor/pako/` 均为上游原文。上游 `core/rfb.js` 一行未改 ——
解码耗时的测量是在**运行时**给实例挂计数器（`src/client/perf.ts`），不 patch 上游源码。
