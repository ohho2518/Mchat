// USD per 1M tokens, by model, from the date given (YYYY-MM-DD, first day the price applies).
// Checked 2026-12-17 (docs/plan/TF4-COST-OCR.md). Update here when a provider changes prices.
type Price = { from: string; input: number; output: number }

const PRICES: Record<string, Price[]> = {
  'gpt-4o-mini': [{ from: '2024-07-18', input: 0.15, output: 0.60 }],
  'claude-sonnet-5-5': [{ from: '2026-01-01', input: 2, output: 10 }],
  // Server-side fallback target for a Sonnet 5.5 decline.
  'claude-sonnet-5': [{ from: '2026-01-01', input: 2, output: 10 }],
  // Gemini Flash doubles from 2027-01-01.
  'gemini-3.6-flash': [
    { from: '2026-01-01', input: 0.75, output: 3.75 },
    { from: '2027-01-01', input: 1.5, output: 7.5 },
  ],
}

/** Price for a model on a day, or null when the model is unknown. */
export function priceOf(model: string, day: string): { input: number; output: number } | null {
  const list = PRICES[model]
  if (!list) return null
  const found = [...list].reverse().find((p) => p.from <= day)
  return found ? { input: found.input, output: found.output } : null
}

export function costUsd(model: string, day: string, input: number, output: number): number | null {
  const p = priceOf(model, day)
  return p ? (input * p.input + output * p.output) / 1e6 : null
}
