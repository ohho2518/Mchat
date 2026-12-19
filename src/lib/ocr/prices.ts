// USD per 1M tokens, by model, from the date given (YYYY-MM-DD, first day the price applies).
// Checked 2026-12-17, Haiku 5.5 added 2026-12-19 (docs/plan/TF4-COST-OCR.md). Update here when a provider changes prices.
type Price = { from: string; input: number; output: number }

const PRICES: Record<string, Price[]> = {
  'gpt-4o-mini': [{ from: '2024-07-18', input: 0.15, output: 0.60 }],
  'claude-sonnet-5-5': [{ from: '2026-01-01', input: 2, output: 10 }],
  // Server-side fallback target for a Sonnet 5.5 decline.
  'claude-sonnet-5': [{ from: '2026-01-01', input: 2, output: 10 }],
  // Prompts up to 100K tokens (one image is ~4-6K). Checked 2026-12-19.
  'claude-haiku-5-5': [{ from: '2026-01-01', input: 0.1, output: 0.5 }],
  // Gemini Flash doubles from 2027-01-01.
  'gemini-3.6-flash': [
    { from: '2026-01-01', input: 0.75, output: 3.75 },
    { from: '2027-01-01', input: 1.5, output: 7.5 },
  ],
}

// Snapshot names a provider may report for a model in the table, each one checked against the
// provider's documentation. Only these map to a table price; any other name (a new model, a
// guessed date, another provider's format) is unknown, so its cost is marked incomplete.
// Add a name here only after confirming it is the same model at the same price.
const SNAPSHOTS: Record<string, string> = {
  // https://developers.openai.com/api/docs/models/gpt-4o-mini (checked 2026-12-18)
  'gpt-4o-mini-2024-07-18': 'gpt-4o-mini',
}

const own = (o: object, k: string) => Object.hasOwn(o, k)

/** The price-table name for a model a provider reports, or null when it is not a verified name. */
export function priceKey(model: string): string | null {
  if (own(PRICES, model)) return model
  return own(SNAPSHOTS, model) ? SNAPSHOTS[model] : null
}

/** Price for a model on a day, or null when the model is unknown. */
export function priceOf(model: string, day: string): { input: number; output: number } | null {
  // Own keys only: names such as "constructor" or "__proto__" are unknown, not Object members.
  const key = priceKey(model)
  const list = key ? PRICES[key] : undefined
  if (!list) return null
  const found = [...list].reverse().find((p) => p.from <= day)
  return found ? { input: found.input, output: found.output } : null
}

export function costUsd(model: string, day: string, input: number, output: number): number | null {
  const p = priceOf(model, day)
  return p ? (input * p.input + output * p.output) / 1e6 : null
}
