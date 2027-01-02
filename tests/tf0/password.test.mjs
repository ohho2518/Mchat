import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, scryptSync } from 'node:crypto'
import { hashPassword, verifyPassword } from '../../src/lib/utils/password.ts'

test('current hash verifies with existing cost and rejects wrong password', async () => {
  const password = randomBytes(16).toString('hex')
  const stored = await hashPassword(password)
  assert.match(stored, /^65536:/)
  assert.equal(await verifyPassword(password, stored), true)
  assert.equal(await verifyPassword(password + 'x', stored), false)
})

test('legacy two-part hash remains valid', async () => {
  const password = randomBytes(16).toString('hex')
  const salt = randomBytes(16).toString('hex')
  const stored = salt + ':' + scryptSync(password, salt, 64).toString('hex')
  assert.equal(await verifyPassword(password, stored), true)
})
