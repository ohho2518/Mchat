/**
 * TF4 · OCR provider chain (OpenAI / Claude Sonnet / Claude Haiku / Gemini) against a loopback fake. No real calls.
 * Run: npx tsx tests/tf4/ocr_providers.test.ts
 */
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { cleanFields, OcrError, readTaxDocument, validTaxId } from '../../src/lib/taxOcr'
import { readImage, providerChain, VisionError } from '../../src/lib/ocr/vision'
import { costUsd, priceKey } from '../../src/lib/ocr/prices'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ModelRows, UnpricedNote } from '../../src/components/tax/TaxPilotAdmin'

type Mode = 'ok' | 'fail' | 'refusal' | 'bad-image' | 'garbage' | 'empty'
const mode: Record<string, Mode> = { openai: 'ok', claude: 'ok', haiku: 'ok', gemini: 'ok' }
// Model name the fake reports back (as a provider does with dated/fallback names); unset = none.
const served: Record<string, string | undefined> = {}
// Request bodies are inspected loosely across three provider shapes.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const seen: { provider: string; path: string; headers: http.IncomingHttpHeaders; body: any }[] = []
const FIELDS = {
  doc_type: 'withholding_cert', issuer_name: 'บริษัท ตัวอย่าง จำกัด', issuer_tax_id: '0105555000005',
  document_date: '2026-11-30', gross_amount: '10000.00', withholding_amount: '300.00', net_amount: '9700.00',
}

function send(res: http.ServerResponse, code: number, data: object) {
  const raw = JSON.stringify(data)
  res.writeHead(code, { 'Content-Type': 'application/json', 'request-id': 'req_fixture' })
  res.end(raw)
}

const server = http.createServer((req, res) => {
  let chunks = ''
  req.on('data', (c) => (chunks += c))
  req.on('end', () => {
    const body = JSON.parse(chunks || '{}')
    const path = req.url ?? ''
    const provider = path.startsWith('/v1/chat') ? 'openai'
      : path.startsWith('/v1/messages') ? (body.model === 'claude-haiku-5-5' ? 'haiku' : 'claude') : 'gemini'
    seen.push({ provider, path, headers: req.headers, body })
    const m = mode[provider]
    if (m === 'fail') return send(res, 500, { error: { type: 'server_error', message: 'x' } })
    if (m === 'bad-image') return send(res, 400, { error: { type: 'invalid_request_error', message: 'bad image' } })
    const answer = JSON.stringify(m === 'garbage' ? { doc_type: 'null', issuer_name: 'NULL' } : FIELDS)
    if (provider === 'openai') {
      return send(res, 200, {
        ...(served.openai ? { model: served.openai } : {}),
        choices: m === 'empty' ? [] : [{ message: { content: answer } }], usage: { prompt_tokens: 1000, completion_tokens: 100 },
      })
    }
    if (provider === 'claude' || provider === 'haiku') {
      return send(res, 200, {
        id: 'msg_fixture', type: 'message', role: 'assistant', model: served[provider] ?? body.model,
        content: m === 'refusal' ? [] : [{ type: 'thinking', thinking: '', signature: 's' }, { type: 'text', text: answer }],
        stop_reason: m === 'refusal' ? 'refusal' : 'end_turn', stop_sequence: null,
        usage: { input_tokens: 3000, output_tokens: 50 },
      })
    }
    return send(res, 200, {
      ...(served.gemini ? { modelVersion: served.gemini } : {}),
      candidates: m === 'empty' ? [] : [{ content: { parts: [{ text: 'thinking...', thought: true }, { text: answer }] } }],
      usageMetadata: { promptTokenCount: 2000, candidatesTokenCount: 60, thoughtsTokenCount: 40 },
    })
  })
})

let failures = 0
function check(name: string, ok: boolean, detail = '') {
  if (ok) console.log(`PASS ${name}`)
  else { failures++; console.log(`FAIL ${name} ${detail}`) }
}
async function expectError(p: Promise<unknown>): Promise<OcrError | VisionError | null> {
  try { await p; return null } catch (e) { return e as OcrError }
}
const IMG = Buffer.from('fake-png')
const set = (o: Partial<typeof mode>, s: typeof served = {}) => {
  Object.assign(mode, { openai: 'ok', claude: 'ok', haiku: 'ok', gemini: 'ok' }, o)
  for (const k of ['openai', 'claude', 'haiku', 'gemini']) served[k] = s[k]
  seen.length = 0
}

async function main() {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  Object.assign(process.env, {
    OPENAI_BASE_URL: base, ANTHROPIC_BASE_URL: base, GEMINI_BASE_URL: base,
    OPENAI_API_KEY: 'sk-fixture', ANTHROPIC_API_KEY: 'sk-ant-fixture', GEMINI_API_KEY: 'g-fixture',
  })

  // Chain parsing
  check('chain: default openai', providerChain(undefined).join() === 'openai')
  check('chain: order kept, unknown + duplicate dropped',
    providerChain(' Claude, foo ,gemini,claude,openai').join() === 'claude,gemini,openai')

  check('chain: haiku is a provider', providerChain('haiku,claude,openai').join() === 'haiku,claude,openai')

  // 0. Haiku 5.5 first (2026-12-19): adaptive thinking at effort low, no server-side fallback, same schema
  process.env.TAXFLOW_OCR_PROVIDERS = 'haiku,claude,openai'
  set({})
  let r0 = await readTaxDocument(IMG, 'image/png')
  const h = seen[0]
  check('haiku answers', r0.model === 'claude-haiku-5-5' && r0.fields.issuer_tax_id === '0105555000005' && seen.length === 1,
    JSON.stringify({ model: r0.model, fields: r0.fields }))
  check('haiku request: thinking adaptive + effort low, room for thinking, no fallbacks, schema, image',
    h.body.model === 'claude-haiku-5-5' && h.body.thinking?.type === 'adaptive' && h.body.output_config?.effort === 'low' &&
    h.body.max_tokens === 4096 && h.body.fallbacks === undefined &&
    !String(h.headers['anthropic-beta'] ?? '').includes('server-side-fallback') &&
    h.body.output_config?.format?.type === 'json_schema' && h.body.messages[0].content[0].source.data === IMG.toString('base64'),
    JSON.stringify(h.body).slice(0, 300))
  check('haiku cost: 3000 in x $0.10 + 50 out x $0.50 = 325 micro-USD',
    r0.usage.input === 3000 && r0.usage.output === 50 && r0.usage.costMicros === 325 && !r0.usage.unpriced, JSON.stringify(r0.usage))
  set({ haiku: 'refusal' })
  r0 = await readTaxDocument(IMG, 'image/png')
  check('haiku refusal → sonnet answers, both billed',
    r0.model === 'claude-sonnet-5-5' && seen.map((x) => x.provider).join() === 'haiku,claude' &&
    r0.usage.input === 6000 && r0.usage.costMicros === 325 + 6500, JSON.stringify(r0.usage))
  set({ haiku: 'fail' })
  r0 = await readTaxDocument(IMG, 'image/png')
  check('haiku 500 → sonnet answers', r0.model === 'claude-sonnet-5-5' && seen.map((x) => x.provider).join() === 'haiku,claude')
  set({})
  await readImage({ providers: ['haiku'], prompt: 'p', image: 'aGk=', mime: 'image/jpeg', detail: 'auto', maxTokens: 200, timeoutMs: 5000 })
  check('slip on haiku: free text, thinking adaptive + effort low',
    !seen[0].body.output_config?.format && seen[0].body.output_config?.effort === 'low' && seen[0].body.thinking?.type === 'adaptive')

  // Tax ID check digit: a misread number is dropped for the user to fill in.
  check('tax id: valid check digits pass', ['0105555000005', '0948644809743'].every(validTaxId))
  check('tax id: swapped digits / bad check digit / wrong length fail',
    !['0948644980743', '0105555000000', '010555500000', 'abcdefghijklm'].some(validTaxId))
  check('cleanFields drops a tax id with a bad check digit',
    cleanFields({ issuer_tax_id: '0-9486-44980-74-3' }).issuer_tax_id === null &&
    cleanFields({ issuer_tax_id: '0-9486-44809-74-3' }).issuer_tax_id === '0948644809743')

  // 1. Claude first, answers
  process.env.TAXFLOW_OCR_PROVIDERS = 'claude,gemini,openai'
  set({})
  let r = await readTaxDocument(IMG, 'image/png')
  const c = seen[0]
  check('claude answers', r.model === 'claude-sonnet-5-5' && r.fields.issuer_tax_id === '0105555000005' && seen.length === 1)
  check('claude request: thinking off, fallback, schema, image',
    c.body.thinking?.type === 'between_tools' && c.body.fallbacks === 'default' &&
    String(c.headers['anthropic-beta']).includes('server-side-fallback-2026-07-01') &&
    c.body.output_config?.format?.type === 'json_schema' && c.body.output_config.format.schema.required.length === 7 &&
    c.body.messages[0].content[0].source.data === IMG.toString('base64') &&
    // @anthropic-ai/sdk 1.22 (pinned in package-lock) sends the key as a bearer token.
    c.headers.authorization === 'Bearer sk-ant-fixture' && !c.headers['x-api-key'],
    JSON.stringify(c.body).slice(0, 300))
  check('claude cost: 3000 in x $2 + 50 out x $10 = 6500 micro-USD',
    r.usage.input === 3000 && r.usage.output === 50 && r.usage.costMicros === 6500, JSON.stringify(r.usage))

  // 2. Claude down → Gemini
  set({ claude: 'fail' })
  r = await readTaxDocument(IMG, 'image/png')
  const g = seen[1]
  check('claude 500 → gemini answers', r.model === 'gemini-3.6-flash' && seen.map((s) => s.provider).join() === 'claude,gemini')
  check('gemini request: key header, schema, thinking low',
    g.headers['x-goog-api-key'] === 'g-fixture' && g.path === '/v1beta/models/gemini-3.6-flash:generateContent' &&
    g.body.generationConfig.responseJsonSchema?.required?.length === 7 && g.body.generationConfig.thinkingConfig.thinkingLevel === 'low')
  check('gemini cost: thinking billed as output (2000 x 1.5 + 100 x 7.5 = 3750, price from 2027-01-01)',
    r.usage.input === 2000 && r.usage.output === 100 && r.usage.costMicros === 3750, JSON.stringify(r.usage))

  // 3. Claude refuses → Gemini; refusal tokens still counted
  set({ claude: 'refusal' })
  r = await readTaxDocument(IMG, 'image/png')
  check('claude refusal → gemini, refusal tokens counted',
    r.model === 'gemini-3.6-flash' && r.usage.input === 5000 && r.usage.costMicros === 6500 + 3750, JSON.stringify(r.usage))

  // 4. Bad image on one provider → next provider still tries
  set({ claude: 'bad-image' })
  r = await readTaxDocument(IMG, 'image/png')
  check('claude 400 → gemini tries', r.model === 'gemini-3.6-flash')

  // 5. All down → provider error with summed usage, last model
  set({ claude: 'refusal', gemini: 'fail', openai: 'fail' })
  let e = await expectError(readTaxDocument(IMG, 'image/png'))
  check('all fail → provider error, refusal cost kept, last model = openai',
    e instanceof OcrError && e.kind === 'provider' && e.usage.costMicros === 6500 && e.model === 'gpt-4o-mini',
    JSON.stringify(e))

  // 6. All reject the image → unreadable
  set({ claude: 'bad-image', gemini: 'bad-image', openai: 'bad-image' })
  e = await expectError(readTaxDocument(IMG, 'image/png'))
  check('all 400 → unreadable', e instanceof OcrError && e.kind === 'unreadable')

  // 7. Answer of all "null" words → unreadable, billed
  set({ claude: 'garbage' })
  e = await expectError(readTaxDocument(IMG, 'image/png'))
  check('"null" strings → unreadable, tokens billed', e instanceof OcrError && e.kind === 'unreadable' && e.usage.costMicros === 6500)
  const cleaned = cleanFields({ issuer_name: 'null', issuer_tax_id: 'None', net_amount: '-', doc_type: 'receipt', gross_amount: 'n/a' })
  check('cleanFields drops null/None/-/n/a words',
    cleaned.issuer_name === null && cleaned.issuer_tax_id === null && cleaned.net_amount === null &&
    cleaned.gross_amount === null && cleaned.doc_type === 'receipt')
  check('cleanFields keeps a real name containing "null"', cleanFields({ issuer_name: 'Nullsoft Co.' }).issuer_name === 'Nullsoft Co.')

  // 8. Key missing → skipped
  delete process.env.ANTHROPIC_API_KEY
  set({})
  r = await readTaxDocument(IMG, 'image/png')
  check('no Claude key → skipped to gemini', r.model === 'gemini-3.6-flash' && seen.length === 1)
  process.env.ANTHROPIC_API_KEY = 'sk-ant-fixture'

  // 9. Default = openai, same request as before
  delete process.env.TAXFLOW_OCR_PROVIDERS
  set({})
  r = await readTaxDocument(IMG, 'image/png')
  const o = seen[0]
  check('default openai unchanged (gpt-4o-mini, detail high, json_object)',
    r.model === 'gpt-4o-mini' && o.body.model === 'gpt-4o-mini' && o.body.max_tokens === 300 &&
    o.body.response_format?.type === 'json_object' && o.body.messages[0].content[1].image_url.detail === 'high' &&
    r.usage.costMicros === 210, JSON.stringify(r.usage))

  // 10. Slip OCR shape: no schema → free text, no json mode
  set({})
  const slip = await readImage({ providers: ['openai'], prompt: 'p', image: 'aGk=', mime: 'image/jpeg', detail: 'auto', maxTokens: 200, timeoutMs: 5000 })
  check('slip request: no json mode, detail auto, max 200',
    !seen[0].body.response_format && seen[0].body.messages[0].content[1].image_url.detail === 'auto' && seen[0].body.max_tokens === 200 && !!slip.text)
  set({})
  await readImage({ providers: ['claude'], prompt: 'p', image: 'aGk=', mime: 'image/jpeg', detail: 'auto', maxTokens: 200, timeoutMs: 5000 })
  check('slip on claude: no output_config', !seen[0].body.output_config)

  // 10b. Served model differs from the one requested: priced and recorded as served.
  process.env.TAXFLOW_OCR_PROVIDERS = 'claude,gemini,openai'
  set({ claude: 'refusal' }, { claude: 'claude-sonnet-5', gemini: 'gemini-3.6-flash' })
  r = await readTaxDocument(IMG, 'image/png')
  check('fallback refusal priced at claude-sonnet-5, then gemini priced, recorded as served',
    r.model === 'gemini-3.6-flash' && r.usage.input === 5000 && r.usage.costMicros === 6500 + 3750 && !r.usage.unpriced,
    JSON.stringify(r))
  // An unverified snapshot name still reads the document; only the cost is marked incomplete.
  set({ claude: 'refusal' }, { claude: 'claude-sonnet-5', gemini: 'gemini-3.6-flash-001' })
  r = await readTaxDocument(IMG, 'image/png')
  check('unverified gemini-3.6-flash-001: fields read, name kept, its tokens unpriced',
    r.model === 'gemini-3.6-flash-001' && r.fields.issuer_tax_id === '0105555000005' &&
    r.usage.input === 5000 && r.usage.costMicros === 6500 && r.usage.unpriced, JSON.stringify(r))
  set({ claude: 'refusal', gemini: 'empty' }, { claude: 'claude-sonnet-5', gemini: 'gemini-9-pro' })
  process.env.TAXFLOW_OCR_PROVIDERS = 'claude,gemini'
  e = await expectError(readTaxDocument(IMG, 'image/png'))
  check('all fail: tokens from both summed, unknown price flagged, last model = the one that answered',
    e instanceof OcrError && e.kind === 'provider' && e.usage.input === 5000 && e.usage.output === 150 &&
    e.usage.costMicros === 6500 && e.usage.unpriced && e.model === 'gemini-9-pro', JSON.stringify(e))
  process.env.TAXFLOW_OCR_PROVIDERS = 'openai'
  set({}, { openai: 'gpt-4o-mini-2024-07-18' })
  r = await readTaxDocument(IMG, 'image/png')
  check('openai dated name priced as gpt-4o-mini and recorded', r.model === 'gpt-4o-mini-2024-07-18' && r.usage.costMicros === 210 && !r.usage.unpriced)
  set({}, { openai: 'gpt-4o-minimax' })
  r = await readTaxDocument(IMG, 'image/png')
  check('prefix without a "-" boundary is not guessed',
    r.model === 'gpt-4o-minimax' && r.usage.costMicros === 0 && r.usage.unpriced)
  // A known name plus a suffix that is not a snapshot date/number may be a new, differently
  // priced model: not priced, flagged.
  process.env.TAXFLOW_OCR_PROVIDERS = 'claude'
  set({}, { claude: 'claude-sonnet-5-6' })
  r = await readTaxDocument(IMG, 'image/png')
  check('claude-sonnet-5-6 is not priced as claude-sonnet-5',
    r.model === 'claude-sonnet-5-6' && r.usage.input === 3000 && r.usage.costMicros === 0 && r.usage.unpriced, JSON.stringify(r.usage))
  process.env.TAXFLOW_OCR_PROVIDERS = 'gemini'
  set({}, { gemini: 'gemini-3.6-flash-unknown' })
  r = await readTaxDocument(IMG, 'image/png')
  check('gemini-3.6-flash-unknown is not priced as gemini-3.6-flash',
    r.model === 'gemini-3.6-flash-unknown' && r.usage.input === 2000 && r.usage.costMicros === 0 && r.usage.unpriced, JSON.stringify(r.usage))
  // Only table names and verified snapshot names have a price (Codex review 3).
  const KNOWN: Record<string, string> = {
    'gpt-4o-mini': 'gpt-4o-mini', 'gpt-4o-mini-2024-07-18': 'gpt-4o-mini',
    'claude-sonnet-5-5': 'claude-sonnet-5-5', 'claude-sonnet-5': 'claude-sonnet-5', 'gemini-3.6-flash': 'gemini-3.6-flash',
    'claude-haiku-5-5': 'claude-haiku-5-5',
  }
  const UNKNOWN = [
    'gpt-4o-mini-20260101', 'claude-sonnet-5-001', 'gemini-3.6-flash-2026-01-01', 'gpt-4o-mini-2026-99-99',
    'claude-sonnet-5-5-20260101', 'claude-sonnet-5-20260101', 'gemini-3.6-flash-001', 'claude-sonnet-5-6',
    'gemini-3.6-flash-unknown', 'gpt-4o-mini-2024-07', 'other', '',
  ]
  check('price table: verified names map, everything else is null',
    Object.entries(KNOWN).every(([m, k]) => priceKey(m) === k) && UNKNOWN.every((m) => priceKey(m) === null),
    JSON.stringify(UNKNOWN.filter((m) => priceKey(m) !== null)))
  let threw = false
  try {
    for (const m of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
      if (priceKey(m) !== null || costUsd(m, '2026-12-18', 1e6, 0) !== null) threw = true
    }
  } catch { threw = true }
  check('Object member names (constructor, __proto__, ...) are unknown and do not throw', !threw)
  process.env.TAXFLOW_OCR_PROVIDERS = 'openai'
  set({}, { openai: 'constructor' })
  r = await readTaxDocument(IMG, 'image/png')
  check('served "constructor": document still read, cost unpriced', r.model === 'constructor' && r.usage.unpriced && !!r.fields.net_amount)

  // Codex review 4: names that had no price are kept as reported; answers without a model name
  // are priced as the model requested and marked assumed. Both survive fallback and retry sums.
  set({}, {})
  r = await readTaxDocument(IMG, 'image/png')
  check('no model name in the answer → priced as requested, assumed', r.model === 'gpt-4o-mini' && r.usage.costMicros === 210 &&
    r.usage.assumed && !r.usage.unpriced && r.usage.unpricedModels.length === 0, JSON.stringify(r.usage))
  set({}, { openai: 'gpt-4o-mini-2024-07-18' })
  r = await readTaxDocument(IMG, 'image/png')
  check('named answer → not assumed', !r.usage.assumed && r.usage.costMicros === 210)
  process.env.TAXFLOW_OCR_PROVIDERS = 'claude,gemini,openai'
  set({ claude: 'refusal', gemini: 'empty' }, { claude: 'claude-sonnet-5-6', gemini: 'gemini-9-pro' })
  r = await readTaxDocument(IMG, 'image/png')
  check('fallback chain keeps every unpriced name; openai answer without a name marks assumed',
    r.model === 'gpt-4o-mini' && r.usage.unpricedModels.join() === 'claude-sonnet-5-6,gemini-9-pro' &&
    r.usage.unpriced && r.usage.assumed && r.usage.input === 6000 && r.usage.costMicros === 210, JSON.stringify(r.usage))
  process.env.TAXFLOW_OCR_PROVIDERS = 'openai'

  // Admin rows render provider names as plain text, including Object member names.
  const odd = ['__proto__', 'constructor', 'toString', 'hasOwnProperty']
  let html = ''
  try {
    html = renderToStaticMarkup(createElement('dl', null, createElement(ModelRows, { rows: [
      { model: 'gpt-4o-mini', jobs: 3, success: 2, costUsd: 0.001, costPerSuccessUsd: 0.0005 },
      { model: null, jobs: 1, success: 0, costUsd: 0, costPerSuccessUsd: null },
      ...odd.map((model) => ({ model, jobs: 1, success: 1, costUsd: 0, costPerSuccessUsd: 0 })),
    ] })))
    html += renderToStaticMarkup(createElement(UnpricedNote, { jobs: 4, models: odd.map((model) => ({ model, jobs: 1 })) }))
  } catch (err) { html = 'THREW ' + String(err) }
  check('admin rows: __proto__/constructor/toString/hasOwnProperty shown as names, null labelled, no throw',
    !html.startsWith('THREW') && ['gpt-4o-mini', 'ไม่มีผู้ให้บริการตอบ', ...odd].every((n) => html.split(n).length - 1 >= 1) &&
    odd.every((n) => html.split(n).length - 1 === 2), html.slice(0, 300))
  check('unpriced note hidden when no job is unpriced', renderToStaticMarkup(createElement(UnpricedNote, { jobs: 0, models: [] })) === '')
  const top = renderToStaticMarkup(createElement(UnpricedNote, {
    jobs: 30, models: [{ model: 'x', jobs: 30 }], names: 25, truncatedJobs: 2 }))
  check('unpriced note says top N of total and how many jobs were truncated',
    top.includes('แสดง 1 จาก 25') && top.includes('2 งานพบชื่อรุ่นเกิน 20 ชื่อ'), top)
  const all = renderToStaticMarkup(createElement(UnpricedNote, { jobs: 1, models: [{ model: 'x', jobs: 1 }], names: 1 }))
  check('unpriced note without the top-N line when every name is listed', !all.includes('แสดง') && !all.includes('เกิน 20'), all)
  process.env.TAXFLOW_OCR_PROVIDERS = 'openai'
  set({}, { openai: 'gpt-4o' })
  r = await readTaxDocument(IMG, 'image/png')
  check('unknown served model → cost 0 + unpriced', r.usage.costMicros === 0 && r.usage.unpriced && r.usage.input === 1000)
  delete process.env.TAXFLOW_OCR_PROVIDERS

  // 11. No key anywhere → configuration
  for (const k of ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY']) delete process.env[k]
  e = await expectError(readTaxDocument(IMG, 'image/png'))
  check('no keys → configuration', e instanceof OcrError && e.kind === 'configuration')

  // 12. Plain http to a non-loopback host is refused before any call
  Object.assign(process.env, { OPENAI_API_KEY: 'sk-fixture', OPENAI_BASE_URL: 'http://example.com' })
  set({})
  e = await expectError(readTaxDocument(IMG, 'image/png'))
  check('non-loopback http refused', e instanceof OcrError && e.kind === 'configuration' && seen.length === 0)

  server.close()
  console.log(failures ? `\n${failures} FAILED` : '\nALL PASS')
  process.exit(failures ? 1 : 0)
}

main().catch((err) => { console.error(err); process.exit(1) })
