// รันเทสต์เรื่องเงินและสิทธิ์กับ PostgreSQL ชั่วคราวบนเครื่อง (ไม่แตะฐานอื่น ไม่เรียก Stripe หรือ OCR จริง)
// node tests/stage1/run.mjs   · มี PostgreSQL อยู่แล้ว: PG_BIN=<โฟลเดอร์ bin> node tests/stage1/run.mjs
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'

const win = process.platform === 'win32'
const root = mkdtempSync(join(tmpdir(), 'mchat-stage1-'))
const sh = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { stdio: 'inherit', ...opts })
  if (r.status !== 0) throw new Error(`${cmd} ${args[0]} exited ${r.status ?? r.error}`)
}
const exe = (bin, name) => join(bin, win ? name + '.exe' : name)
const freePort = () => new Promise((ok) => {
  const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)) })
})

let bin = process.env.PG_BIN, code = 1, started = false
try {
  if (!bin) {
    const pkg = `@embedded-postgres/${win ? 'windows' : process.platform}-${process.arch}`
    sh(`npm install --prefix "${root}" --ignore-scripts --no-audit --no-fund ${pkg}@19.0.0-beta.20`, [], { shell: true, stdio: 'ignore' })
    bin = join(root, 'node_modules', pkg, 'native', 'bin')
  }
  if (!existsSync(exe(bin, 'initdb'))) throw new Error('initdb not found in ' + bin)
  const password = randomBytes(18).toString('hex'), port = await freePort(), data = join(root, 'db')
  writeFileSync(join(root, 'pw'), password)
  sh(exe(bin, 'initdb'), ['-U', 'fixture', '-A', 'scram-sha-256', '--pwfile', join(root, 'pw'), '-D', data, '-E', 'UTF8', '--no-locale'], { stdio: 'ignore' })
  sh(exe(bin, 'pg_ctl'), ['-D', data, '-w', '-l', join(root, 'pg.log'), '-o', `-p ${port} -h 127.0.0.1${win ? '' : ` -k ${root}`}`, 'start'], { stdio: 'ignore' })
  started = true
  const url = `postgresql://fixture:${password}@127.0.0.1:${port}/postgres`
  const env = { ...process.env, DATABASE_URL: url + '?connection_limit=10', DIRECT_URL: url, STAGE1_THROWAWAY: '1' }
  // main ยังไม่มีไฟล์ migration ครบ จึงสร้างตารางจาก schema.prisma
  sh(process.execPath, ['node_modules/prisma/build/index.js', 'db', 'push', '--skip-generate'], { env, stdio: ['ignore', 'ignore', 'inherit'] })
  code = spawnSync(process.execPath, ['node_modules/tsx/dist/cli.mjs', '--test', 'tests/stage1/money.test.ts'], { env, stdio: 'inherit' }).status ?? 1
} catch (err) {
  console.error(err.message)
} finally {
  if (started) spawnSync(exe(bin, 'pg_ctl'), ['-D', join(root, 'db'), '-m', 'immediate', '-w', 'stop'], { stdio: 'ignore' })
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
process.exit(code)
