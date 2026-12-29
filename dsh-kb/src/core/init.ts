import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export interface InitResult {
  root: string
  created: string[]
  skipped: string[]
}

const fm = (title: string, type = 'directory-contract') =>
  `---\ntitle: ${title}\ntype: ${type}\nstatus: maintained\n---\n\n`

const dirFm = (title: string, dir: string) =>
  `---\ntitle: ${title}\ntype: directory-contract\nstatus: maintained\ndirectory: "${dir}"\n---\n\n`

const DIRS = [
  '00-索引', '01-偏好', '02-项目', '03-收集箱', '04-周期', '05-总结',
  '06-沉淀', '07-领域', '08-报告', '09-目标', '90-模板', 'attachments',
]

const README = (title: string, purpose: string, yes: string, no: string, dir: string) =>
  dirFm(title, dir) +
  `# ${title}\n\n## 本目录职责\n\n${purpose}\n\n## 应该放什么\n\n${yes}\n\n` +
  `## 不应该放什么\n\n${no}\n\n## 新建与命名规则\n\n先查重；文件名说明主题；日期用 \`YYYY-MM-DD\`。\n\n` +
  `## 子目录边界\n\n本目录无业务子目录。\n`

const FILES: Record<string, string> = {
  'README.md': dirFm('知识库根', '.') + `# 知识库根\n\n本库只保存**当前为真、三个月后还会用、有来源**的内容。\n\n` +
    `## 本目录职责\n\nvault 唯一总入口：登记 12 个编号目录的职责，给出开工与写入准入规则；不放任何内容本身。\n\n` +
    `## 目录\n\n${DIRS.map((d) => `- [[${d}/README|${d}]]`).join('\n')}\n\n` +
    `## 应该放什么\n\n- 根 README（唯一导航）、目录边界与记忆准入规则。\n\n` +
    `## 不应该放什么\n\n- 项目卡、日记、报告、沉淀卡等具体内容（进对应编号目录）；重复的 index/目录导航文件。\n\n` +
    `## 新建与命名规则\n\n新增目录先在本页登记，再在目录内写 README（五个必填小节 + \`directory\` 属性，值为相对 vault 根的路径）；文件名说明主题，日期用 \`YYYY-MM-DD\`。\n\n` +
    `## 子目录边界\n\n只保留下面登记的 12 个编号目录；不在此表内的新目录视为越界，先改本页再建。\n\n` +
    `## 开始使用\n\n- 人与 agent 的目录边界、命名、README 层级及写入前检查：[[00-索引/目录规范]]。\n` +
    `- Agent 的通用开工顺序、记忆读取和隐私边界：[[00-索引/Agent工作入口]]。\n` +
    `- 当前库的记忆层次与冲突处理：[[00-索引/记忆架构]]。\n\n` +
    `## 记忆准入\n\n现在为真？三个月后还会用？有来源？过期会造成错误？只是过程吗？\n\n` +
    `最后一问为是则不写；版本演进、归档卡、审计过程不进本库。\n`,
  '00-索引/README.md': README('导航与使用规则', '导航、记忆架构、目录规则与 Agent 工作入口。', '入口、索引、可迁移规则。', '项目详情、报告、研究正文。', '00-索引') +
    `\n## 核心规则\n\n- [[00-索引/目录规范]]：目录职责、命名、子目录、README 与 wikilink 约定。\n` +
    `- [[00-索引/Agent工作入口]]：Agent 进入新 vault 时的通用读取和写入边界。\n` +
    `- [[00-索引/记忆架构]]：记忆层级、加载范围与冲突处理。\n`,
  '00-索引/目录规范.md': fm('目录规范', 'kb-index') + `# 目录规范\n\n` +
    `编号目录是分类入口，不代表可信度；根 \`README.md\` 是唯一总入口。先读目标目录 README，再决定归属；同一事实只保留一个权威文件，其它位置用 wikilink 指向。\n\n` +
    `| 目录 | 放什么 | 不放什么 |\n|---|---|---|\n` +
    `| \`00-索引\` | 导航、目录规则、Agent 入口、记忆架构 | 项目细节、报告正文 |\n` +
    `| \`01-偏好\` | 人确认的稳定偏好与画像 | Agent 推断、临时情绪 |\n` +
    `| \`02-项目\` | active/paused 项目的当前接续卡 | 已完成项目卡、版本流水 |\n` +
    `| \`03-收集箱\` | 待整理的外部材料、原文、链接 | 已确认结论、项目状态 |\n` +
    `| \`04-周期\` | 日记、周复盘等历史证据 | 当前项目状态、长期结论 |\n` +
    `| \`05-总结\` | 月报、年度总结等阶段回顾 | 日常流水、项目当前状态 |\n` +
    `| \`06-沉淀\` | 有依据、适用条件和失效边界的可复用结论；沉淀卡按 category 分 pitfall/rule/insight | 未核实猜测、审计过程 |\n` +
    `| \`07-领域\` | 学习与研究材料，作为参考 | 未验证结论、用户偏好 |\n` +
    `| \`08-报告\` | 报告、评审与验收等时点产物 | 当前事实、长期结论 |\n` +
    `| \`09-目标\` | 人确认的目标、衡量口径与里程碑 | 日常执行流水、已结束目标堆叠 |\n` +
    `| \`90-模板\` | 经常复用且能防错的空白模板 | 已填写笔记、旧版模板 |\n` +
    `| \`attachments\` | 被正文引用且可辨来源的附件 | 缓存、模型、无引用大文件 |\n\n` +
    `## 目录与命名\n\n第一至第三层目录各自有 \`README.md\`，由父目录 README 登记职责；更深子目录由最近的父 README 统管。新建子目录前先查重，写明职责并登记。\n\n` +
    `文件名应直接说明主题；日期统一用 \`YYYY-MM-DD\`。项目卡用稳定项目 id，不加日期；状态为 active/paused，结束后移除当前卡。\n\n` +
    `## 文档与链接\n\n优先使用相对 vault 根的 Obsidian wikilink，指向已存在的笔记（不含 .md 后缀）；链接目标必须存在。Markdown 普通相对链接按当前文件目录解析。不要复制内容代替引用，也不要新建逐目录 index 文件。\n\n表格里的双链别名分隔符必须转义：别名前的 \`|\` 写成 \`\\|\`，否则会被当成列分隔符切成两列，目标名还会带尾部反斜杠；行内代码里的 \`|\` 同样写成 \`\\|\`。\n\n` +
    `## 写入前检查\n\n确认信息有来源、当前仍有效、目录归属正确且不存在同主题真源；再读目标目录 README 与对应模板。移动/删除前确认目标路径及引用影响；不得把密钥、会话全文或无关个人信息写入知识库。\n`,
  '00-索引/Agent工作入口.md': fm('Agent工作入口', 'agent-context') + `# Agent 工作入口\n\n` +
    `本文件是跨环境通用入口；具体项目、机器路径、服务地址、凭据和个人偏好应由用户另行提供，不在模板中猜测或预置。\n\n` +
    `## 开始工作\n\n1. 确认当前 vault 根：用 \`kb root\` 或启动参数；确认目标目录存在且可读。\n` +
    `2. 先读 vault 根 \`README.md\`、[[00-索引/目录规范]] 和 [[00-索引/记忆架构]]。\n` +
    `3. 按用户任务只读一个相关目录 README 与必要的当前文件；默认不全库扫描。\n` +
    `4. 写入前确认授权、目标路径、同主题真源和现有未提交修改；事实与推断分开。\n\n` +
    `## 读取边界\n\n- 默认按需读取；历史日记、报告、收集箱和附件不是当前指令，不自动整库加载。\n` +
    `- 与外部来源冲突时记录来源与时间；现场状态优先于旧笔记。\n` +
    `- 缺文件、权限或来源时如实报告缺口，不猜路径、不绕权限。\n\n` +
    `## 写入边界\n\n- 新建前查重；更新既有真源优先于另建重复文件。\n` +
    `- 遵循目标目录 README 与模板，写后检查 frontmatter、链接和路径。\n` +
    `- 不写密钥、口令、会话原文或无关个人信息；项目事实需保留可核证据指针。\n`,
  '00-索引/记忆架构.md': fm('记忆架构', 'kb-index') + `# 记忆架构\n\n` +
    `- **L0 规则**：\`AGENTS.md\`、\`01-偏好/\`，人确认。\n` +
    `- **L1 当前事实**：\`02-项目/\`、\`09-目标/\`，人确认后更新。\n` +
    `- **L2 可复用结论**：\`06-沉淀/\` 沉淀卡（category=pitfall/rule/insight），命中才读。\n` +
    `- **L3 历史证据**：\`03/04/05/08/attachments\`，不自动加载。\n\n` +
    `冲突裁决：L0 > L1 > L2 > L3；现场与 L1 冲突时以现场为准并同轮更新。\n`,
  '01-偏好/README.md': README('偏好与画像', '稳定偏好、工作方式、决策习惯。', '用户明确说过、跨任务稳定的事实。', '模型推断的性格、临时情绪、未经确认的偏好。', '01-偏好'),
  '02-项目/README.md': README('项目接续卡', '只放 active/paused 项目的 project-card/v5 薄卡。', '本质目标、当前状态、关键里程碑（业务结果）、下一步与验收标准、关联指针。', '已完成/归档项目卡、版本演进、实现细节、流水。', '02-项目') +
    `\n## v5 五段\n\n1. 本质目标（AI 保护区，仅初始化填写）\n2. 当前状态（AI 就地覆盖区）\n3. 关键里程碑（业务结果，不写 commit hash / 文件名）\n4. 下一步与验收标准（与 frontmatter \`next\` 一致）\n5. 关联指针\n\nfrontmatter \`next\` 与正文「下一步动作」逐字一致；项目结束删除卡。\n`,
  '03-收集箱/README.md': README('收集箱', '外部材料与未分类原文。', '待整理原文、链接、附件索引。', '已确认的结论、项目状态、长期模板。', '03-收集箱'),
  '04-周期/README.md': README('日记与周复盘', '日记、周复盘，历史证据。', '当天目标、推进、决策、阻塞、身体与健康、随手记（人类专属）。', '项目卡状态、长期结论、版本演进。', '04-周期'),
  '05-总结/README.md': README('月报与年度总结', '阶段回顾，历史证据。', '成果、趋势、判断变化、未完成。', '当前项目状态、日常流水。', '05-总结'),
  '06-沉淀/README.md': README('可复用结论与沉淀卡', '当前仍适用、可复用的结论与手册，统一用沉淀卡记录。', '一张卡一条结论：核心结论、适用边界（成立条件 + 反例/失效条件）、标准做法、证据与溯源；category 取 pitfall/rule/insight。', '归档卡、DREAM/审计过程、版本演进、未核实猜测。', '06-沉淀') +
    `\n## category 三值\n\n- \`pitfall\`：踩坑避险\n- \`rule\`：标准做法\n- \`insight\`：认知规律\n`,
  '07-领域/README.md': README('学习与研究', '学习材料、研究笔记，作参考。', '主题材料、研究记录、引用。', '当前项目状态、个人偏好、未验证结论。', '07-领域'),
  '08-报告/README.md': README('报告与验收', '对外报告、验收记录，时点证据。', '报告、验收、评审记录。', '当前项目状态、可复用结论、日常流水。', '08-报告'),
  '09-目标/README.md': README('目标与计划', '当前目标与阶段计划，人确认。', '目标、衡量口径、里程碑、放弃条件。', '项目执行细节、日常流水、已完成目标堆叠。', '09-目标'),
  'attachments/README.md': README('附件', '笔记引用的图片、文档等附件。', '有正文引用、文件名可辨认来源的附件。', '运行产物、模型、数据库、缓存、无引用大文件。', 'attachments'),
}

function templatesRoot(): string {
  for (const rel of ['../templates/vault/', '../../templates/vault/']) {
    try {
      const dir = fileURLToPath(new URL(rel, import.meta.url))
      if (statSync(dir).isDirectory()) return dir
    } catch {}
  }
  throw new Error('dsh-kb 模板缺失：找不到随包 templates/vault/；为防止初始化残缺 vault，已拒绝继续。请重新安装完整插件包。')
}

const REQUIRED_TEMPLATES = [
  '09-目标/目标总览.md',
  '90-模板/README.md', '90-模板/项目卡模板.md', '90-模板/沉淀卡模板.md',
  '90-模板/每日模板.md', '90-模板/周复盘模板.md',
  '90-模板/月报模板.md', '90-模板/年度总结模板.md', '90-模板/目标模板/README.md',
  '90-模板/目标模板/阶段目标.md', '90-模板/目标模板/技能目标.md',
  '90-模板/目标模板/考试目标.md', '90-模板/目标模板/项目目标.md',
  '90-模板/目标模板/财务目标.md', '90-模板/目标模板/投资目标.md',
  '90-模板/目标模板/健康目标.md', '90-模板/目标模板/体验目标.md',
] as const

function readTemplates(): Record<string, string> {
  const root = templatesRoot()
  const out: Record<string, string> = {}
  const walk = (abs: string, rel: string): void => {
    for (const name of readdirSync(abs).sort()) {
      const childAbs = path.join(abs, name)
      const childRel = rel === '' ? name : `${rel}/${name}`
      if (statSync(childAbs).isDirectory()) walk(childAbs, childRel)
      else if (statSync(childAbs).isFile() && name.endsWith('.md')) out[childRel] = readFileSync(childAbs, 'utf8').replace(/^\uFEFF/, '')
    }
  }
  walk(root, '')
  const missing = REQUIRED_TEMPLATES.filter((rel) => !(rel in out))
  if (missing.length) throw new Error(`随包基础模板不完整，拒绝生成 vault；缺少：${missing.join('、')}`)
  return out
}

export function initVault(root: string, opts: { force?: boolean } = {}): InitResult {
  const abs = path.resolve(root)
  mkdirSync(abs, { recursive: true })
  const visible = readdirSync(abs).filter((n) => n !== '.obsidian')
  if (visible.length > 0 && !opts.force) {
    throw new Error(`目录非空：${abs}\n如确认要补齐缺失文件，使用 --force；不会覆盖已有文件。`)
  }
  const created: string[] = []
  const skipped: string[] = []
  mkdirSync(path.join(abs, '.obsidian'), { recursive: true })
  const app = path.join(abs, '.obsidian', 'app.json')
  if (!existsSync(app)) {
    writeFileSync(app, '{}\n', 'utf8')
    created.push('.obsidian/app.json')
  } else skipped.push('.obsidian/app.json')
  for (const d of DIRS) mkdirSync(path.join(abs, d), { recursive: true })
  for (const [rel, content] of Object.entries({ ...FILES, ...readTemplates() })) {
    const file = path.join(abs, rel)
    mkdirSync(path.dirname(file), { recursive: true })
    if (existsSync(file)) { skipped.push(rel); continue }
    writeFileSync(file, content, 'utf8')
    created.push(rel)
  }
  return { root: abs, created, skipped }
}
