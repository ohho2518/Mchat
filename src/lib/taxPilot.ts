import { prisma } from '@/lib/db/prisma'

// TF4 · Tax module opens to the pilot cohort only, unless TAXFLOW_PILOT_ONLY is exactly "false".
// Safe default: a missing or mistyped value keeps the cohort limit on.
export const pilotOnly = () => process.env.TAXFLOW_PILOT_ONLY !== 'false'

export async function inPilot(userId: string): Promise<boolean> {
  if (!pilotOnly()) return true
  const row = await prisma.taxPilot.findUnique({ where: { userId }, select: { removedAt: true } })
  return !!row && row.removedAt === null
}
