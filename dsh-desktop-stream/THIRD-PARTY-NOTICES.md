# 第三方组件声明（dsh-desktop-stream）

本插件内含一份 **vendored** 的 noVNC 客户端代码，用于在浏览器里解码 RFB 帧并渲染画布。

| 组件 | 版本 | 许可证 | 位置 | 上游 |
|---|---|---|---|---|
| noVNC（`core/`） | 1.7.0 | MPL-2.0 | `src/vendor/novnc/core/` | https://github.com/novnc/noVNC |
| pako（noVNC 内置 zlib 移植） | 随 noVNC 1.7.0 内置 | MIT | `src/vendor/novnc/vendor/pako/` | https://github.com/nodeca/pako |

## 许可证原文位置

- `src/vendor/novnc/LICENSE.MPL-2.0`（noVNC）
- `src/vendor/novnc/LICENSE.BSD-2-Clause` / `LICENSE.BSD-3-Clause` / `LICENSE.OFL-1.1`（noVNC 依赖的第三方素材）
- `src/vendor/novnc/vendor/pako/LICENSE`（pako）
- `src/vendor/novnc/AUTHORS`（noVNC 作者列表）

## 修改声明（MPL-2.0 §3.1）

`core/util/browser.js` 有一处本地修改：把上游的 top-level await（WebCodecs H264 能力探测）
改为惰性 Promise 探测，因为 DSH 插件的 client 产物必须是 classic `<script>`（不支持 top-level await）。
详细清单与原因见 `src/vendor/novnc/MODIFICATIONS.md`。除此之外 `core/` 与 `vendor/pako/` 均为上游原文。

## 未打包进 tgz 的内容

`src/` 不进 npm 包（`files` 白名单只有 `lib/`）。noVNC 在构建时被 esbuild 内联进 `lib/client.js`，
因此**装机不需要额外文件**；许可证与作者声明随包发布（`THIRD-PARTY-NOTICES.md` + `LICENSE`）。
