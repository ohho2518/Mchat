/**
 * TF4 · OCR cost report and name list against a real PostgreSQL (staging only).
 * Run by tests/tf0/staging/stage.py with DATABASE_URL of the disposable cluster:
 *   npx tsx tests/tf4/ocr_stats_db.test.ts
 * Rows use their own months (2020-03/04) and ids (stats-*), removed at the end.
 */
import { prisma } from '../../src/lib/db/prisma'
import { ocrStats, unpricedNames, UNPRICED_PAGE } from '../../src/lib/taxOcrStats'
import { failJob, MAX_UNPRICED_NAMES_PER_JOB } from '../../src/lib/taxOcrJob'

let failures = 0
function check(name: string, ok: boolean, detail?: unknown) {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ' ' + JSON.stringify(detail)}`)
  if (!ok) failures++
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

const M = '2020-03', AWAY = '2020-04'
const id = (n: number) => 'stats-' + String(n).padStart(5, '0')
const B_JOBS = 2100

async function main() {
  if (!/127\.0\.0\.1|localhost/.test(process.env.DATABASE_URL ?? '')) throw new Error('staging database only')
  const user = await prisma.user.findFirstOrThrow({ select: { id: true } })
  await prisma.taxOcrJob.deleteMany({ where: { id: { startsWith: 'stats-' } } })
  try {
    // 1..1000 [A, A] · 1001 [C] · 1002..2100 [B]: ids sort in this order.
    await prisma.taxOcrJob.createMany({ data: Array.from({ length: B_JOBS }, (_, k) => {
      const n = k + 1
      return { id: id(n), userId: user.id, documentId: 'stats-doc-' + n, status: 'failed', month: M,
        costUnpriced: true, inputTokens: 10, unpricedModels: n <= 1000 ? ['A', 'A'] : n === 1001 ? ['C'] : ['B'] }
    }) })
    const move = (n: number, month: string) => prisma.taxOcrJob.update({ where: { id: id(n) }, data: { month } })
    const top = (r: { unpricedModels: unknown }) => r.unpricedModels

    const still = await ocrStats(M)
    check('stable month: B 1099 / A 1000 / C 1, every job read once',
      same(top(still), [{ model: 'B', jobs: 1099 }, { model: 'A', jobs: 1000 }, { model: 'C', jobs: 1 }]) &&
      still.unpricedJobs === B_JOBS && still.unpricedModelNames === 3 && still.jobs === B_JOBS, still)

    // Paging alone (no snapshot): the row at a page edge leaves the month after its page was read.
    for (const edge of [UNPRICED_PAGE, 2 * UNPRICED_PAGE]) {
      const r = await unpricedNames(prisma, M, async (last) => { if (last === id(edge)) await move(edge, AWAY) })
      await move(edge, M)
      // The moved row was already counted; the next row (C at 1001, B at 2001) must not be skipped
      // (cursor + skip: 1 dropped it: C vanished at 1000, B 1098 at 2000).
      check(`id > lastId paging: row ${edge} leaves the month mid-read, row ${edge + 1} still counted`,
        same(r.unpricedModels, top(still)) && r.unpricedJobs === B_JOBS && r.unpricedModelNames === 3, r)
    }

    // Whole report in one REPEATABLE READ snapshot: moves during the read are not seen at all,
    // so totals, rows per model and the name list agree with each other.
    for (const edge of [UNPRICED_PAGE, 2 * UNPRICED_PAGE]) {
      const r = await ocrStats(M, async (last) => { if (last === id(edge)) await move(edge, AWAY) })
      const after = await prisma.taxOcrJob.count({ where: { month: M } })
      await move(edge, M)
      check(`snapshot: row ${edge} moved mid-read → report is the moment before the move (C once)`,
        same(top(r), top(still)) && r.unpricedJobs === B_JOBS && r.jobs === B_JOBS && after === B_JOBS - 1, { r: top(r), after })
    }
    // Snapshot also covers a row moving INTO the month mid-read.
    await move(1500, AWAY)
    const into = await ocrStats(M, async (last) => { if (last === id(UNPRICED_PAGE)) await move(1500, M) })
    check('snapshot: row moving into the month mid-read is not half-counted',
      same(top(into), [{ model: 'B', jobs: 1098 }, { model: 'A', jobs: 1000 }, { model: 'C', jobs: 1 }]) &&
      into.unpricedJobs === B_JOBS - 1 && into.jobs === B_JOBS - 1, top(into))
    check('after the snapshot the moved-in row is counted', (await ocrStats(M)).unpricedJobs === B_JOBS)

    // P3: rows written by the push version may hold duplicates. [A, A] + B must become [A, B].
    const legacy = await prisma.taxOcrJob.create({ data: { id: 'stats-legacy', userId: user.id,
      documentId: 'stats-legacy', month: AWAY, unpricedModels: ['A', 'A'], costUnpriced: true } })
    await failJob(legacy, { input: 5, output: 1, costMicros: 0, unpriced: true, unpricedModels: ['B'], assumed: false }, 'B')
    const back = await prisma.taxOcrJob.findUniqueOrThrow({ where: { id: 'stats-legacy' } })
    check('legacy [A, A] + B → [A, B] read back from the database',
      same(back.unpricedModels, ['A', 'B']) && !back.unpricedModelsTruncated && back.status === 'failed', back.unpricedModels)

    // Legacy row over the cap with no new name: trimmed to 20 and marked truncated.
    const many = Array.from({ length: 22 }, (_, k) => 'L' + String(k).padStart(2, '0'))
    const over = await prisma.taxOcrJob.create({ data: { id: 'stats-over', userId: user.id,
      documentId: 'stats-over', month: AWAY, unpricedModels: many, costUnpriced: true } })
    await failJob(over, { input: 5, output: 1, costMicros: 0, unpriced: true, unpricedModels: ['L00'], assumed: false }, 'L00')
    const cut = await prisma.taxOcrJob.findUniqueOrThrow({ where: { id: 'stats-over' } })
    check('legacy list over the cap → first 20 kept, truncated set',
      same(cut.unpricedModels, many.slice(0, MAX_UNPRICED_NAMES_PER_JOB)) && cut.unpricedModelsTruncated, cut.unpricedModels)

    // Same list, nothing new: no rewrite needed, list unchanged.
    const clean = await prisma.taxOcrJob.create({ data: { id: 'stats-clean', userId: user.id,
      documentId: 'stats-clean', month: AWAY, unpricedModels: ['A', 'B'], costUnpriced: true } })
    await failJob(clean, { input: 5, output: 1, costMicros: 0, unpriced: true, unpricedModels: ['B', 'A'], assumed: false }, 'A')
    const kept = await prisma.taxOcrJob.findUniqueOrThrow({ where: { id: 'stats-clean' } })
    check('known names again → list unchanged, order kept', same(kept.unpricedModels, ['A', 'B']) && kept.inputTokens === 5, kept)
  } finally {
    await prisma.taxOcrJob.deleteMany({ where: { id: { startsWith: 'stats-' } } })
    await prisma.$disconnect()
  }
  console.log(failures ? `${failures} FAILED` : 'ALL PASS')
  process.exit(failures ? 1 : 0)
}

main().catch((e) => { console.error(e); process.exit(1) })
