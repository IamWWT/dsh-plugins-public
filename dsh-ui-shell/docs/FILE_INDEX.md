# 文件索引

| 文件 | 作用 |
|---|---|
| `README.md` | 现行能力、插槽契约、安装、环境矩阵、边界 |
| `CHANGELOG.md` | 版本历史（0.1.0 自 scheduled-send 迁入） |
| `src/client/entry.ts` | 客户端入口：公开主题与菜单/对话框/品牌插槽接线，左栏全屏按钮Portal与位置生命周期 |
| `src/client/shell.ts` | `ShellBrandShift` / `ShellBrandMark` 与 `.dsu-*` 样式 |
| `src/client/skin.ts` | 皮肤层：五皮肤绘制、主题恢复、异步主题同步、减少动态/隐藏暂停 |
| `src/client/skin-settings.ts` | 设置页「界面皮肤」切换组件 |
| `src/host/index.ts` | Host 空入口（导出 name/VERSION/apply） |
| `src/shared/constants.ts` | 插件 id/包名/版本单一事实源 |
| `cordis.patch.yml` | bundle patch：insert `ui-shell` 条目 |
| `build.mjs` | 构建 + 产物门禁（closure-factory / 无顶层 import-export / 版本字面量） |
| `test/client-wiring.smoke.mjs` | 客户端接线冒烟（五皮肤、异步宿主主题采纳、恢复偏好、动画与卸载清理） |
| `docs/需求/BRD-001-ui-shell.md` | 归属边界与验收 |
| `docs/管理/PP-001-ui-shell-*.md` | 计划与任务 |
| `src/client/responsive.ts` | 窄屏布局、插件导航隐藏、弹窗与页脚整行 |
| `src/client/assets/sunflowers.webp` | 随包内联的向日葵油画底图 |

| `src/client/nature-scenes.ts` | 落日蓝海与静态松林的本地Canvas场景 |
| `src/client/fullscreen.ts` | 左栏顶行与设置共用的原生全屏状态/提示组件 |
| `test/fullscreen-test.mjs` | 全屏进入、退出、不支持、拒绝的行为回归 |

- [[需求/BRD-002-鸢尾背景资源|鸢尾资源、生成提示词与裁切约束]]

`src/client/assets/iris-mist.webp`：构建内嵌的鸢尾晨雾背景图。
