#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const tsc = resolve(root, 'node_modules/typescript/bin/tsc')
if (!existsSync(tsc)) {
  console.error('[typecheck] 找不到本地 tsc：先在插件目录执行 pnpm install')
  process.exit(1)
}

const result = spawnSync(process.execPath, [tsc, '-p', resolve(root, 'tsconfig.json'), '--noEmit'], {
  cwd: root,
  encoding: 'utf8',
})
if (result.stdout) process.stdout.write(result.stdout)
if (result.stderr) process.stderr.write(result.stderr)
if (result.status !== 0) {
  console.error(`[typecheck] 失败（exit ${result.status}）`)
  process.exit(1)
}
console.log('[typecheck] 通过（0 错误）')
