import Anthropic from '@anthropic-ai/sdk'
import { costUsd } from '@/lib/ocr/prices'

// One image + one prompt → text, through OpenAI, Claude (Sonnet or Haiku) or Gemini.
// Providers are tried in the order given; a provider that is not configured, fails, declines
// or rejects the image hands over to the next one.

export type Provider = 'openai' | 'claude' | 'haiku' | 'gemini'
export const PROVIDERS: readonly Provider[] = ['openai', 'claude', 'haiku', 'gemini']

// Fixed models: prices in src/lib/ocr/prices.ts are kept per model.
export const MODELS: Record<Provider, string> = {
  openai: 'gpt-4o-mini',
  claude: 'claude-sonnet-5-5',
  haiku: 'claude-haiku-5-5',
  gemini: 'gemini-3.6-flash',
}

// Providers whose fixed model stops answering on a known date (UTC). From that day they are
// left out of every chain, so a leftover env value cannot send slips to a dead model.
const RETIRES: Partial<Record<Provider, string>> = {
  openai: '2027-01-14', // gpt-4o-mini
}
const isRetired = (p: Provider, now: Date) => {
  const day = RETIRES[p]
  return day !== undefined && now.toISOString().slice(0, 10) >= day
}

const KEYS: Record<Provider, string> = {
  openai: 'OPENAI_API_KEY',
  claude: 'ANTHROPIC_API_KEY',
  haiku: 'ANTHROPIC_API_KEY',
  gemini: 'GEMINI_API_KEY',
}

// Token counts and cost only. No image or text is kept.
// costMicros = US dollars x 1,000,000, priced at the model that answered, at the time of the call.
// unpriced = some billed tokens came from a model with no price in prices.ts: costMicros is short.
//   unpricedModels = those model names, as reported, recorded when the answer arrives (max 5).
// assumed = some billed answer did not say which model served it: it was priced as the model
//   requested, so the cost is an estimate, not a provider-confirmed figure.
export type Usage = {
  input: number; output: number; costMicros: number
  unpriced: boolean; unpricedModels: string[]; assumed: boolean
}
export const NO_USAGE: Usage = { input: 0, output: 0, costMicros: 0, unpriced: false, unpricedModels: [], assumed: false }
const MAX_UNPRICED_NAMES = 5
const count = (v: unknown) => (Number.isSafeInteger(v) && (v as number) >= 0 ? (v as number) : 0)
const add = (a: Usage, b: Usage): Usage => ({
  input: a.input + b.input, output: a.output + b.output, costMicros: a.costMicros + b.costMicros,
  unpriced: a.unpriced || b.unpriced,
  unpricedModels: [...new Set([...a.unpricedModels, ...b.unpricedModels])].slice(0, MAX_UNPRICED_NAMES),
  assumed: a.assumed || b.assumed,
})
type Served = { name: string; assumed: boolean }
function used(model: Served, input: number, output: number): Usage {
  const usd = costUsd(model.name, new Date().toISOString().slice(0, 10), input, output)
  const billed = input + output > 0
  const unpriced = usd === null && billed
  return {
    input, output, costMicros: usd === null ? 0 : Math.round(usd * 1e6),
    unpriced, unpricedModels: unpriced ? [model.name] : [], assumed: billed && model.assumed,
  }
}
/** The model the provider says answered, or the one requested (assumed) when it does not say. */
const served = (reported: unknown, requested: string): Served =>
  typeof reported === 'string' && reported.trim()
    ? { name: reported.trim().slice(0, 100), assumed: false }
    : { name: requested, assumed: true }

export type VisionErrorKind = 'configuration' | 'unreadable' | 'provider'
export class VisionError extends Error {
  /** reason: short code for the log, such as http-401, refusal or empty. Never provider text. */
  constructor(
    public kind: VisionErrorKind, public usage: Usage = NO_USAGE, public model: string | null = null,
    public reason: string = kind,
  ) {
    super(kind)
  }
}

/**
 * Reads a comma list such as "haiku,openai". Unknown and retired names are skipped.
 * Empty → haiku, then openai until it retires. Never returns an empty list: haiku is the last resort.
 * Sonnet is not a default fallback: on slips it got the money direction wrong (TF4-COST-OCR.md 8).
 */
export function providerChain(value: string | undefined, now: Date = new Date()): Provider[] {
  const list = (value ?? '').split(',').map((s) => s.trim().toLowerCase())
    .filter((s): s is Provider => (PROVIDERS as readonly string[]).includes(s))
  const wanted: Provider[] = list.length ? [...new Set(list)] : ['haiku', 'openai']
  const live = wanted.filter((p) => !isRetired(p, now))
  return live.length ? live : ['haiku']
}

/** Providers in the chain that have a key set. */
export function configured(chain: Provider[]): Provider[] {
  return chain.filter((p) => !!process.env[KEYS[p]])
}

export type VisionRequest = {
  providers: Provider[]
  prompt: string
  image: string          // base64
  mime: string
  /** JSON schema for structured output. Without it the reply is free text. */
  schema?: Record<string, unknown>
  /** OpenAI image detail. */
  detail: 'low' | 'high' | 'auto'
  /** OpenAI output cap (Claude and Gemini use their own caps below). */
  maxTokens: number
  /** Total time for the whole chain. */
  timeoutMs: number
}
export type VisionResult = { text: string; usage: Usage; model: string }

// HTTPS only, or loopback in local staging (fake provider).
function baseUrl(envName: string, fallback: string): string {
  const url = new URL(process.env[envName] || fallback)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === '127.0.0.1')) {
    throw new VisionError('configuration')
  }
  return url.origin
}

type Attempt = (req: VisionRequest, key: string, signal: AbortSignal) => Promise<VisionResult>

const openai: Attempt = async (req, key, signal) => {
  const model = MODELS.openai
  const res = await fetch(baseUrl('OPENAI_BASE_URL', 'https://api.openai.com') + '/v1/chat/completions', {
    method: 'POST', redirect: 'error', cache: 'no-store', signal,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model, max_tokens: req.maxTokens,
      ...(req.schema ? { response_format: { type: 'json_object' } } : {}),
      messages: [{ role: 'user', content: [
        { type: 'text', text: req.prompt },
        { type: 'image_url', image_url: { url: `data:${req.mime};base64,${req.image}`, detail: req.detail } },
      ] }],
    }),
  })
  if (res.status === 400) throw new VisionError('unreadable', NO_USAGE, model, 'http-400')
  if (!res.ok) throw new VisionError('provider', NO_USAGE, model, `http-${res.status}`)
  const data = await res.json().catch(() => null)
  const actual = served(data?.model, model)
  const usage = used(actual, count(data?.usage?.prompt_tokens), count(data?.usage?.completion_tokens))
  const text = data?.choices?.[0]?.message?.content
  if (typeof text !== 'string') throw new VisionError('provider', usage, actual.name, 'empty')
  return { text, usage, model: actual.name }
}

// Sonnet 5.5 and Haiku 5.5 share one call.
// Sonnet 5.5: thinking off (between_tools; disabled is a 400 there), and a policy decline is
// retried on its fallback model inside the same call.
// Haiku 5.5: adaptive thinking at effort low. Measured 2026-12-19 (TF4-COST-OCR.md 8): with
// thinking off it picked the slip direction (own account / shop / person) right 2-3 of 6, with
// thinking low 5 of 6. Haiku has no server-side fallback: a decline goes to the next provider.
const anthropic = (provider: 'claude' | 'haiku'): Attempt => async (req, key, signal) => {
  const model = MODELS[provider]
  const sonnet = provider === 'claude'
  const client = new Anthropic({
    apiKey: key, baseURL: baseUrl('ANTHROPIC_BASE_URL', 'https://api.anthropic.com'), maxRetries: 0,
  })
  let res
  try {
    res = await client.beta.messages.create({
      // Thinking tokens count toward max_tokens: leave room for them on Haiku.
      model, max_tokens: sonnet ? 1024 : 4096,
      ...(sonnet
        ? { thinking: { type: 'between_tools' }, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }
        : { thinking: { type: 'adaptive' } }),
      ...(req.schema || !sonnet ? { output_config: {
        ...(sonnet ? {} : { effort: 'low' as const }),
        ...(req.schema ? { format: { type: 'json_schema' as const, schema: req.schema } } : {}),
      } } : {}),
      messages: [{ role: 'user', content: [
        { type: 'image', source: { type: 'base64', media_type: req.mime as 'image/jpeg', data: req.image } },
        { type: 'text', text: req.prompt },
      ] }],
    }, { signal })
  } catch (e) {
    if (e instanceof Anthropic.BadRequestError) throw new VisionError('unreadable', NO_USAGE, model, 'http-400')
    if (e instanceof Anthropic.APIError && e.status) throw new VisionError('provider', NO_USAGE, model, `http-${e.status}`)
    if (e instanceof Error) throw new VisionError('provider', NO_USAGE, model, 'network')
    throw e
  }
  // A fallback model may have served the call: price and record the model that answered.
  const actual = served(res.model, model)
  const usage = used(actual, count(res.usage?.input_tokens), count(res.usage?.output_tokens))
  if (res.stop_reason === 'refusal') throw new VisionError('provider', usage, actual.name, 'refusal')
  const text = res.content.filter((b) => b.type === 'text').map((b) => (b as { text: string }).text).join('')
  if (!text) throw new VisionError('provider', usage, actual.name, 'empty')
  return { text, usage, model: actual.name }
}

const gemini: Attempt = async (req, key, signal) => {
  const model = MODELS.gemini
  const res = await fetch(`${baseUrl('GEMINI_BASE_URL', 'https://generativelanguage.googleapis.com')}/v1beta/models/${model}:generateContent`, {
    method: 'POST', redirect: 'error', cache: 'no-store', signal,
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [
        { inline_data: { mime_type: req.mime, data: req.image } },
        { text: req.prompt },
      ] }],
      generationConfig: {
        ...(req.schema ? { responseMimeType: 'application/json', responseJsonSchema: req.schema } : {}),
        thinkingConfig: { thinkingLevel: 'low' }, maxOutputTokens: 2048,
      },
    }),
  })
  if (res.status === 400) throw new VisionError('unreadable', NO_USAGE, model, 'http-400')
  if (!res.ok) throw new VisionError('provider', NO_USAGE, model, `http-${res.status}`)
  const data = await res.json().catch(() => null)
  const meta = data?.usageMetadata
  const actual = served(data?.modelVersion, model)
  // Thinking tokens are billed as output.
  const usage = used(actual, count(meta?.promptTokenCount), count(meta?.candidatesTokenCount) + count(meta?.thoughtsTokenCount))
  const parts: unknown = data?.candidates?.[0]?.content?.parts
  const text = Array.isArray(parts)
    ? parts.filter((p) => p && !p.thought && typeof p.text === 'string').map((p) => p.text as string).join('')
    : ''
  if (!text) throw new VisionError('provider', usage, actual.name, 'empty')
  return { text, usage, model: actual.name }
}

// Worth a second try on the same provider: busy, down or unreachable. Not a refusal, a bad key or a bad image.
const isTransient = (reason: string) => reason === 'network' || reason === 'http-429' || /^http-5\d\d$/.test(reason)
const RETRY_PAUSE_MS = 500

const ATTEMPTS: Record<Provider, Attempt> = { openai, claude: anthropic('claude'), haiku: anthropic('haiku'), gemini }

/**
 * Runs the chain. With a single usable provider there is no one to hand over to, so a transient
 * failure gets one more try on it. On failure the error carries the tokens billed by every attempt and the
 * last model tried (the one that answered, when a reply came back), so a failed job still
 * records its cost. HTTP errors carry no usage: providers do not bill them.
 *
 * Logs which provider answered and why an earlier one did not, because a hand-over is
 * otherwise invisible (an expired key looks like a working one). No image, prompt, text or user.
 */
export async function readImage(req: VisionRequest): Promise<VisionResult> {
  const chain = configured(req.providers)
  for (const p of req.providers) if (!chain.includes(p)) console.warn(`[OCR] skipped provider=${p} reason=no-key`)
  if (!chain.length) throw new VisionError('configuration')
  const deadline = Date.now() + req.timeoutMs
  let spent = NO_USAGE
  let last: VisionError = new VisionError('provider')
  const tries = chain.length === 1 ? [chain[0], chain[0]] : chain
  for (const [i, provider] of tries.entries()) {
    if (chain.length === 1 && i === 1) {
      if (!isTransient(last.reason)) break
      await new Promise((r) => setTimeout(r, RETRY_PAUSE_MS))
    }
    const left = deadline - Date.now()
    if (left < 1000) break
    const started = Date.now()
    const signal = AbortSignal.timeout(left)
    try {
      const out = await ATTEMPTS[provider](req, process.env[KEYS[provider]]!, signal)
      console.info(`[OCR] served provider=${provider} model=${out.model} ms=${Date.now() - started}`)
      return { ...out, usage: add(spent, out.usage) }
    } catch (e) {
      const err = e instanceof VisionError ? e : new VisionError('provider', NO_USAGE, MODELS[provider], 'network')
      const reason = signal.aborted ? 'timeout' : err.reason
      console.warn(`[OCR] failed provider=${provider} model=${err.model ?? MODELS[provider]} reason=${reason} ms=${Date.now() - started}`)
      spent = add(spent, err.usage)
      last = new VisionError(err.kind, spent, err.model ?? MODELS[provider], reason)
    }
  }
  throw last
}
