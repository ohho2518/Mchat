/**
 * OCR provider chain for slip OCR (src/lib/ocr/vision.ts) against a loopback fake. No real calls.
 * Run: npx tsx tests/ocr/vision.test.ts
 */
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { readImage, providerChain, VisionError } from '../../src/lib/ocr/vision'
import { costUsd, priceKey } from '../../src/lib/ocr/prices'

type Mode = 'ok' | 'fail' | 'busy-once' | 'refusal' | 'bad-image' | 'bad-key' | 'hang'
const mode: Record<string, Mode> = {}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const seen: { provider: string; headers: http.IncomingHttpHeaders; body: any }[] = []
const ANSWER = JSON.stringify({ text: 'ชำระ ร้านทดสอบ 100 บาท 01/12/2569', holderName: 'ร้านทดสอบ' })

function send(res: http.ServerResponse, code: number, data: object) {
  res.writeHead(code, { 'Content-Type': 'application/json', 'request-id': 'req_fixture' })
  res.end(JSON.stringify(data))
}

const server = http.createServer((req, res) => {
  let chunks = ''
  req.on('data', (c) => (chunks += c))
  req.on('end', () => {
    const body = JSON.parse(chunks || '{}')
    const path = req.url ?? ''
    const provider = path.startsWith('/v1/chat') ? 'openai'
      : path.startsWith('/v1/messages') ? (body.model === 'claude-haiku-5-5' ? 'haiku' : 'claude') : 'gemini'
    seen.push({ provider, headers: req.headers, body })
    const m = mode[provider] ?? 'ok'
    if (m === 'busy-once') {
      mode[provider] = 'ok'
      return send(res, 529, { type: 'error', error: { type: 'overloaded_error', message: 'x' } })
    }
    if (m === 'fail') return send(res, 500, { error: { type: 'server_error', message: 'x' } })
    if (m === 'bad-key') return send(res, 401, { error: { type: 'authentication_error', message: 'SECRET-DETAIL' } })
    if (m === 'hang') return
    if (m === 'bad-image') return send(res, 400, { error: { type: 'invalid_request_error', message: 'bad image' } })
    if (provider === 'openai') {
      return send(res, 200, {
        model: 'gpt-4o-mini-2024-07-18',
        choices: [{ message: { content: ANSWER } }], usage: { prompt_tokens: 1000, completion_tokens: 100 },
      })
    }
    if (provider === 'claude' || provider === 'haiku') {
      return send(res, 200, {
        id: 'msg_fixture', type: 'message', role: 'assistant', model: body.model,
        content: m === 'refusal' ? [] : [{ type: 'thinking', thinking: '', signature: 's' }, { type: 'text', text: ANSWER }],
        stop_reason: m === 'refusal' ? 'refusal' : 'end_turn', stop_sequence: null,
        usage: { input_tokens: 3000, output_tokens: 50 },
      })
    }
    return send(res, 200, {
      modelVersion: 'gemini-3.6-flash',
      candidates: [{ content: { parts: [{ text: ANSWER }] } }],
      usageMetadata: { promptTokenCount: 2000, candidatesTokenCount: 60, thoughtsTokenCount: 40 },
    })
  })
})

// Log lines written by readImage, with the timing removed.
const logs: string[] = []
for (const level of ['info', 'warn'] as const) {
  console[level] = (...a: unknown[]) => { logs.push(`${level} ${a.join(' ').replace(/ ms=\d+$/, '')}`) }
}

let failures = 0
function check(name: string, ok: boolean, detail = '') {
  if (ok) console.log(`PASS ${name}`)
  else { failures++; console.log(`FAIL ${name} ${detail}`) }
}
const set = (o: Record<string, Mode> = {}) => {
  for (const k of Object.keys(mode)) delete mode[k]
  Object.assign(mode, o)
  seen.length = 0
  logs.length = 0
}
// Same request the slip route sends (src/app/api/parser/ocr/route.ts).
// Fixed day before gpt-4o-mini retires, so the hand-over checks keep working afterwards.
const BEFORE = new Date('2027-01-13T23:59:59Z')
const AFTER = new Date('2027-01-14T00:00:00Z')
const slip = (providers: string, timeoutMs = 5000, now = BEFORE) => readImage({
  providers: providerChain(providers, now), prompt: 'p', image: 'aGk=', mime: 'image/jpeg',
  detail: 'auto', maxTokens: 200, timeoutMs,
})
async function error(p: Promise<unknown>): Promise<VisionError | null> {
  try { await p; return null } catch (e) { return e as VisionError }
}

async function main() {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  Object.assign(process.env, {
    OPENAI_BASE_URL: base, ANTHROPIC_BASE_URL: base, GEMINI_BASE_URL: base,
    OPENAI_API_KEY: 'sk-fixture', ANTHROPIC_API_KEY: 'sk-ant-fixture', GEMINI_API_KEY: 'g-fixture',
  })

  check('chain: unset → haiku, openai', providerChain(undefined, BEFORE).join() === 'haiku,openai')
  check('chain: order kept, unknown + duplicate dropped',
    providerChain(' Haiku, foo ,openai,haiku', BEFORE).join() === 'haiku,openai')

  check('chain from 2027-01-14: openai dropped, never empty',
    [undefined, '', 'haiku,openai', 'openai', 'foo'].every((v) => providerChain(v, AFTER).join() === 'haiku') &&
    providerChain('openai,claude', AFTER).join() === 'claude')

  // OpenAI request.
  set()
  let r = await slip('openai')
  const o = seen[0].body
  check('openai: gpt-4o-mini, detail auto, max 200, free text',
    o.model === 'gpt-4o-mini' && o.max_tokens === 200 && !o.response_format &&
    o.messages[0].content[1].image_url.detail === 'auto' && r.text === ANSWER)
  check('openai cost: snapshot name priced as gpt-4o-mini, 1000 x $0.15 + 100 x $0.60 = 210 micro-USD',
    r.model === 'gpt-4o-mini-2024-07-18' && r.usage.costMicros === 210 && !r.usage.unpriced, JSON.stringify(r.usage))

  // Haiku 5.5: adaptive thinking at effort low, no server-side fallback, no JSON schema for slips.
  set()
  r = await slip('haiku,openai')
  const h = seen[0]
  check('haiku answers first', r.model === 'claude-haiku-5-5' && seen.length === 1 && r.text === ANSWER)
  check('log: one line naming the provider that answered',
    logs.join('|') === 'info [OCR] served provider=haiku model=claude-haiku-5-5', logs.join('|'))
  check('haiku request: thinking adaptive + effort low, max 4096, no fallbacks, no format',
    h.body.thinking?.type === 'adaptive' && h.body.output_config?.effort === 'low' && !h.body.output_config?.format &&
    h.body.max_tokens === 4096 && h.body.fallbacks === undefined &&
    !String(h.headers['anthropic-beta'] ?? '').includes('server-side-fallback'), JSON.stringify(h.body).slice(0, 300))
  check('haiku cost: 3000 x $0.10 + 50 x $0.50 = 325 micro-USD', r.usage.costMicros === 325, JSON.stringify(r.usage))

  set({ haiku: 'refusal' })
  r = await slip('haiku,openai')
  check('haiku refusal → openai answers, both billed',
    r.model === 'gpt-4o-mini-2024-07-18' && seen.map((s) => s.provider).join() === 'haiku,openai' &&
    r.usage.costMicros === 325 + 210, JSON.stringify(r.usage))
  set({ haiku: 'fail' })
  r = await slip('haiku,openai')
  check('haiku 500 → openai answers', seen.map((s) => s.provider).join() === 'haiku,openai' && r.text === ANSWER)

  // A hand-over is logged with its cause, and nothing the provider, the image or the prompt said.
  set({ haiku: 'bad-key' })
  r = await slip('haiku,openai')
  check('log: bad key → warning with http-401, then the provider that answered',
    logs.join('|') === 'warn [OCR] failed provider=haiku model=claude-haiku-5-5 reason=http-401|' +
      'info [OCR] served provider=openai model=gpt-4o-mini-2024-07-18', logs.join('|'))
  set({ haiku: 'refusal' })
  await slip('haiku,openai')
  check('log: refusal named', logs[0]?.endsWith('reason=refusal'), logs.join('|'))
  for (const p of ['haiku', 'openai']) {
    set({ [p]: 'hang' })
    const t = await error(slip(p, 1200))
    check(`log: ${p} timeout named`, t?.kind === 'provider' && logs[0]?.endsWith('reason=timeout'), logs.join('|'))
  }

  // From 2027-01-14 haiku is alone: one more try when it is busy or down, none when retrying cannot help.
  const late = () => slip('haiku,openai', 5000, AFTER)
  set({ haiku: 'busy-once' })
  r = await late()
  check('alone: 529 once → second try answers, openai never called',
    r.text === ANSWER && seen.map((s) => s.provider).join() === 'haiku,haiku', seen.map((s) => s.provider).join())
  set({ haiku: 'fail' })
  let alone = await error(late())
  check('alone: still down → stops after the second try', alone?.reason === 'http-500' && seen.length === 2)
  for (const m of ['refusal', 'bad-key', 'bad-image'] as const) {
    set({ haiku: m })
    alone = await error(late())
    check(`alone: ${m} → not tried again`, alone !== null && seen.length === 1, String(seen.length))
  }
  set({ haiku: 'refusal' })
  alone = await error(late())
  check('alone: refusal billed once', alone?.usage.costMicros === 325, JSON.stringify(alone?.usage))

  // Sonnet 5.5 keeps thinking off and the server-side fallback.
  set()
  r = await slip('claude')
  const c = seen[0]
  check('sonnet request: between_tools, fallback default, max 1024',
    c.body.model === 'claude-sonnet-5-5' && c.body.thinking?.type === 'between_tools' && c.body.fallbacks === 'default' &&
    c.body.max_tokens === 1024 && String(c.headers['anthropic-beta']).includes('server-side-fallback-2026-07-01'))

  // Errors: every provider rejects the image → unreadable (route answers 422); no key → configuration (503).
  set({ haiku: 'bad-image', openai: 'bad-image' })
  let e = await error(slip('haiku,openai'))
  check('all 400 → unreadable', e instanceof VisionError && e.kind === 'unreadable')
  set({ haiku: 'fail', openai: 'fail' })
  e = await error(slip('haiku,openai'))
  check('all 500 → provider', e instanceof VisionError && e.kind === 'provider')
  delete process.env.ANTHROPIC_API_KEY
  set()
  r = await slip('haiku,openai')
  check('haiku without a key is skipped → openai, and the log says so',
    seen.map((s) => s.provider).join() === 'openai' && logs[0] === 'warn [OCR] skipped provider=haiku reason=no-key', logs.join('|'))
  delete process.env.OPENAI_API_KEY
  e = await error(slip('haiku,openai'))
  check('no keys → configuration, no call', e instanceof VisionError && e.kind === 'configuration' && seen.length === 1)

  Object.assign(process.env, { OPENAI_API_KEY: 'sk-fixture', OPENAI_BASE_URL: 'http://example.com' })
  set()
  e = await error(slip('openai'))
  check('non-loopback http refused before any call', e instanceof VisionError && e.kind === 'configuration' && seen.length === 0)

  // Prices: table names and verified snapshots only.
  check('prices: haiku/sonnet/gpt-4o-mini known, guessed names unknown',
    priceKey('claude-haiku-5-5') === 'claude-haiku-5-5' && priceKey('gpt-4o-mini-2024-07-18') === 'gpt-4o-mini' &&
    priceKey('claude-haiku-5-5-20260101') === null && priceKey('constructor') === null &&
    costUsd('claude-haiku-5-5', '2026-12-19', 1e6, 1e6) === 0.6)

  server.close()
  server.closeAllConnections()
  console.log(failures ? `\n${failures} FAILED` : '\nALL PASS')
  process.exitCode = failures ? 1 : 0
}

main().catch((err) => { console.error(err); process.exit(1) })
