import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { runInNewContext } from 'node:vm'

// Execute the real handler body without importing Prisma or loading environment files.
const source = readFileSync(new URL('../../src/app/api/cron/data-retention/route.ts', import.meta.url), 'utf8')
const handler = stripTypeScriptTypes(source.replace(/^import .*$/gm, '').replace(/^export /gm, ''))
for (const [name, secret, auth, allowed] of [
  ['missing secret', undefined, null, false],
  ['empty secret', '', null, false],
  ['missing header', 'fixture', null, false],
  ['wrong header', 'fixture', 'Bearer other', false],
  ['authorized', 'fixture', 'Bearer fixture', true],
]) {
  test(name, async () => {
    const calls = []
    const prisma = new Proxy({}, {get: (_, table) => new Proxy({}, {
      get: (_, action) => async () => { calls.push(table + '.' + action); return {count: 0} },
    })})
    const GET = runInNewContext(handler + '\nGET', {
      prisma, process: { env: {CRON_SECRET: secret} }, CRON_LAST_RUN_KEY: 'fixture',
      NextResponse: {json: (body, options) => ({status: options?.status ?? 200, body})},
    })
    const result = await GET({headers: {get: () => auth}})
    if (allowed) {
      assert.equal(result.status, 200)
      assert.ok(calls.includes('siteSetting.upsert'))
    } else {
      assert.deepEqual(calls, [])
      assert.ok([401,403,503].includes(result.status))
    }
  })
}
