export { buildIndex, getDoc, resolveTarget, normalizeTarget, stripFences } from './index-build.ts'
export { lintVault, hardCount, safeDir } from './lint.ts'
export { listTree, flatList, linksOf, brokenLinks, parentOf } from './list.ts'
export { searchVault, flattenBody, LOCAL_WEIGHTS } from './search.ts'
export { loadCards, DEFAULT_LOAD_BUDGET, LOAD_MAX_CARDS, LOAD_CARD_CHARS } from './load.ts'
export { writeCheck, TITLE_MAX_CHARS, ALLOWED_TYPES, WRITABLE_DIRS } from './write-check.ts'
export { recordDrop, dropStats, resolveAuditRoot, dayStamp, DROP_DIR } from './drop.ts'
export {
  buildStatus,
  forgetDoc,
  listRecoveries,
  resolveRecoveryRoot,
  restoreDoc,
  RECOVERY_VERSION,
  stampOf,
} from './recovery.ts'
export type { ForgetResult, RecoveryOptions, RecoveryRecord, RestoreResult } from './recovery.ts'
export { parseFrontmatter, pickTitle, pickTags, frontmatterBlock } from './frontmatter.ts'
export { resolveRoot, assertVault, looksLikeVault, toId, toRel, topDir, dirOf, CONTRACT_DIRS, SKIP_DIRS } from './path.ts'
export type {
  Doc,
  DropRecord,
  DropResult,
  DropStats,
  KbConfig,
  LinkRef,
  LintReport,
  LoadCard,
  LoadResult,
  LoadSkip,
  RecoverySummary,
  ScoreBreakdown,
  SearchHit,
  SearchOptions,
  StatusReport,
  VaultIndex,
  WriteCheckResult,
} from './types.ts'
export { initVault } from './init.ts'
export type { InitResult } from './init.ts'
