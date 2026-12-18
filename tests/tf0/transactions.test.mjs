import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { runInNewContext } from 'node:vm'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
function load(path, name, context) {
  const source = readFileSync(new URL('../../src/' + path, import.meta.url), 'utf8')
  const js = stripTypeScriptTypes(source.replace(/^import .*$/gm, '').replace(/^export /gm, ''))
  return runInNewContext(js + '\n' + name, context)
}
const schema = load('lib/validators/transaction.ts', 'CreateTransactionSchema', require('zod'))
for (const [type, amount, status] of [
  ['income', 9700, 201], ['expense', 100, 201], ['income', 0, 400],
  ['transfer', 9700, 400],
]) {
  test(type + ' ' + amount, async () => {
    const rows = []
    const POST = load('app/api/transactions/route.ts', 'POST', {
      scheduleTaxSync: () => {},
      getServerSession: async () => ({user: {id: 'fixture'}}), authOptions: {},
      CreateTransactionSchema: schema,
      prisma: {transaction: {create: async ({data}) => rows.push(data)}},
      NextResponse: {json: (_, options) => options},
    })
    const res = await POST({json: async () => ({
      transactionDate: '2026-11-30', amount, type, userId: 'ignored',
    })})
    if (status === 201) {
      assert.equal(rows.length, 1)
      assert.equal(rows[0].userId, 'fixture')
      assert.equal(rows[0].amount, amount)
    } else {
      assert.equal(rows.length, 0, 'Invalid or unlinked transaction persisted')
    }
    assert.equal(res.status, status)
  })
}

const transferSchema = load('lib/validators/transfer.ts', 'CreateTransferSchema', require('zod'))
const from = '10000000-0000-4000-8000-000000000001'
const to = '10000000-0000-4000-8000-000000000002'
for (const mode of ['valid', 'same', 'foreign']) {
  test('transfer ' + mode, async () => {
    const rows = []
    const links = []
    const tx = {
      account: {findFirst: async ({where}) =>
        where.userId === 'fixture' && where.isActive &&
        !(mode === 'foreign' && where.id === to) ? {name: where.id} : null},
      transaction: {create: async ({data}) => {
        rows.push(data)
        return {id: 'linked'}
      }},
      transfer: {create: async ({data}) => {
        links.push(data)
        return data
      }},
    }
    const POST = load('app/api/transfers/route.ts', 'POST', {
      scheduleTaxSync: () => {},
      getServerSession: async () => ({user: {id: 'fixture', plan: 'pro'}}), authOptions: {},
      CreateTransferSchema: transferSchema, format: require('date-fns').format,
      prisma: {$transaction: async (work) => work(tx)},
      NextResponse: {json: (_, options) => options},
    })
    const res = await POST({json: async () => ({
      fromAccountId: from, toAccountId: mode === 'same' ? from : to,
      amount: 9700, transferDate: '2026-11-30',
    })})
    assert.equal(res.status, mode === 'valid' ? 201 : 400)
    assert.equal(rows.length, mode === 'valid' ? 1 : 0)
    assert.equal(links.length, rows.length)
    if (mode === 'valid') {
      assert.equal(rows[0].type, 'transfer')
      assert.equal(links[0].transactionId, 'linked')
      assert.equal(links[0].amount, rows[0].amount)
    }
  })
}
