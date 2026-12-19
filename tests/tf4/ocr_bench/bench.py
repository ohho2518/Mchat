"""TF4-COST · OCR cost and accuracy on synthetic Thai tax documents (gen_docs.cjs).

Calls real providers. Keys are read into memory from a key file (never printed or written).
Same prompt as production (read from src/lib/taxOcr.ts) and the same field cleaning, so the
OpenAI "current" configuration measures what MChat would actually pay and get.

usage: python bench.py <docsDir> <outDir> <keyFile> [--budget 2.0] [--only name,name] [--limit N]
"""
import argparse
import base64
import difflib
import io
import json
import re
import sys
import time
from decimal import Decimal, InvalidOperation
from pathlib import Path

import httpx
from PIL import Image, ImageEnhance, ImageFilter

ROOT = Path(__file__).resolve().parents[3]

# USD per 1M tokens, checked 2026-12-17 on the providers' pricing pages.
PRICES = {
    "gpt-4o-mini": (0.15, 0.60),
    "claude-sonnet-5-5": (2.00, 10.00),
    "claude-haiku-5-5": (0.10, 0.50),   # up to 100K-token prompts; checked 2026-12-19
    "gemini-3.8-flash": (0.75, 3.75),   # $1.50 / $7.50 from 2027-01-01
    "gemini-3.6-flash": (0.75, 3.75),   # same schedule as 3.8
}
FIELDS = ["doc_type", "issuer_name", "issuer_tax_id", "document_date",
          "gross_amount", "withholding_amount", "net_amount"]


# ---------- production prompt + field cleaning (port of src/lib/taxOcr.ts) ----------
def production_prompt():
    src = (ROOT / "src/lib/taxOcr.ts").read_text(encoding="utf8")
    return re.search(r"const PROMPT = `(.*?)`", src, re.S).group(1)


AMOUNT = re.compile(r"^\d{1,13}(\.\d{1,2})?$")
RULES = {
    "doc_type": lambda v: v in ("withholding_cert", "receipt", "bank_slip", "invoice", "other"),
    "issuer_name": lambda v: len(v) <= 200,
    "issuer_tax_id": lambda v: re.fullmatch(r"\d{13}", v) is not None,
    "document_date": lambda v: re.fullmatch(r"\d{4}-\d{2}-\d{2}", v) is not None,
    "gross_amount": lambda v: AMOUNT.match(v) is not None,
    "withholding_amount": lambda v: AMOUNT.match(v) is not None,
    "net_amount": lambda v: AMOUNT.match(v) is not None,
}


def clean(raw):
    raw = raw if isinstance(raw, dict) else {}
    out = {}
    for name in FIELDS:
        v = raw.get(name)
        if isinstance(v, bool) or not isinstance(v, (str, int, float)):
            out[name] = None
            continue
        v = re.sub(r"[\x00-\x1f\x7f]", "", str(v).strip())
        if name.endswith("_amount"):
            v = v.replace(",", "")
        if name == "issuer_tax_id":
            v = re.sub(r"[\s-]", "", v)
        out[name] = v if v and RULES[name](v) else None
    return out


# ---------- scoring ----------
def norm_name(s):
    return re.sub(r"[\s\u200b]", "", s or "")


def same(field, got, want):
    if want is None:
        return got is None
    if got is None:
        return False
    if field.endswith("_amount"):
        try:
            return Decimal(got) == Decimal(want)
        except InvalidOperation:
            return False
    if field == "issuer_name":
        return difflib.SequenceMatcher(None, norm_name(got), norm_name(want)).ratio() >= 0.9
    return got == want


def score(truth, got):
    marks = {}
    for f, spec in truth["fields"].items():
        if spec is not None:
            marks[f] = any(same(f, got.get(f), a) for a in spec["any"])
    return marks


# ---------- images ----------
def photo(png_path, out_path, rot):
    """Phone-photo look: tilt, larger frame, blur, uneven light, JPEG."""
    im = Image.open(png_path).convert("RGB")
    im = im.rotate(rot, resample=Image.BICUBIC, expand=True, fillcolor=(92, 84, 76))
    w, h = im.size
    scale = 4000 / max(w, h)
    im = im.resize((int(w * scale), int(h * scale)), Image.BICUBIC)
    im = im.filter(ImageFilter.GaussianBlur(1.6))
    shade = Image.linear_gradient("L").rotate(35, expand=False).resize(im.size)
    im = Image.composite(im, ImageEnhance.Brightness(im).enhance(0.72), shade)
    im = ImageEnhance.Contrast(im).enhance(0.85)
    im.save(out_path, "JPEG", quality=70)


def resized(data, mime, edge):
    im = Image.open(io.BytesIO(data)).convert("RGB")
    if max(im.size) > edge:
        im.thumbnail((edge, edge), Image.LANCZOS)
    buf = io.BytesIO()
    im.save(buf, "JPEG", quality=85)
    return buf.getvalue(), "image/jpeg"


# ---------- providers ----------
def keys_from(path):
    wanted = {"OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GEMINI_API_KEY"}
    found = {}
    for line in Path(path).read_text(encoding="utf8").splitlines():
        k, _, v = line.partition("=")
        if k.strip() in wanted:
            found[k.strip()] = v.strip().strip('"').strip("'")
    return found


class Http:
    def __init__(self):
        self.c = httpx.Client(timeout=180, trust_env=False)

    def post(self, url, **kw):
        """Retries rate limits, server errors and timeouts. Returns None if all attempts fail."""
        r = None
        for attempt in range(3):
            try:
                r = self.c.post(url, **kw)
            except httpx.TransportError:
                r = None
            if r is not None and r.status_code not in (429, 500, 502, 503, 529):
                return r
            time.sleep(3 * (attempt + 1))
        return r


def call_openai(http, key, prompt, data, mime, detail):
    body = {
        "model": "gpt-4o-mini", "max_tokens": 300, "response_format": {"type": "json_object"},
        "messages": [{"role": "user", "content": [
            {"type": "text", "text": prompt},
            {"type": "image_url", "image_url": {"url": f"data:{mime};base64,{base64.b64encode(data).decode()}", "detail": detail}},
        ]}],
    }
    r = http.post("https://api.openai.com/v1/chat/completions", json=body,
                  headers={"Authorization": f"Bearer {key}"})
    if r is None:
        return None, (0, 0), "timeout"
    if r.status_code != 200:
        return None, (0, 0), f"http {r.status_code}"
    d = r.json()
    u = d.get("usage", {})
    try:
        parsed = json.loads(d["choices"][0]["message"]["content"])
    except (KeyError, ValueError, TypeError):
        parsed = None
    return parsed, (u.get("prompt_tokens", 0), u.get("completion_tokens", 0)), None


SCHEMA = {
    "type": "object",
    "properties": {f: {"type": ["string", "null"]} for f in FIELDS},
    "required": FIELDS, "additionalProperties": False,
}


def call_claude(client, prompt, data, mime, model="claude-sonnet-5-5", think=False):
    import anthropic
    # Sonnet 5.5 turns thinking off with between_tools; Haiku 5.5 takes disabled, or, with
    # think=True, adaptive at effort low (what production uses, src/lib/ocr/vision.ts).
    out = {"format": {"type": "json_schema", "schema": SCHEMA}}
    if model == "claude-sonnet-5-5":
        thinking = {"type": "between_tools"}
    elif think:
        thinking = {"type": "adaptive"}
        out["effort"] = "low"
    else:
        thinking = {"type": "disabled"}
    try:
        resp = client.messages.create(
            model=model, max_tokens=4096 if think else 1024,
            thinking=thinking,
            output_config=out,
            messages=[{"role": "user", "content": [
                {"type": "image", "source": {"type": "base64", "media_type": mime,
                                             "data": base64.standard_b64encode(data).decode()}},
                {"type": "text", "text": prompt},
            ]}],
        )
    except anthropic.APIStatusError as e:
        return None, (0, 0), f"http {e.status_code}: {str(e.message)[:160]}"
    except anthropic.APIConnectionError:
        return None, (0, 0), "connection"
    u = resp.usage
    tokens = (u.input_tokens, u.output_tokens)
    if resp.stop_reason == "refusal":
        return None, tokens, "refusal"
    text = next((b.text for b in resp.content if b.type == "text"), "")
    try:
        return json.loads(text), tokens, None
    except ValueError:
        return None, tokens, "not json"


def call_gemini(http, key, prompt, data, mime, model="gemini-3.8-flash"):
    body = {
        "contents": [{"role": "user", "parts": [
            {"inline_data": {"mime_type": mime, "data": base64.b64encode(data).decode()}},
            {"text": prompt}]}],
        "generationConfig": {"responseMimeType": "application/json", "responseJsonSchema": SCHEMA,
                             "thinkingConfig": {"thinkingLevel": "low"}, "maxOutputTokens": 2048},
    }
    r = http.post(f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
                  json=body, headers={"x-goog-api-key": key})
    if r is None:
        return None, (0, 0), "timeout"
    if r.status_code != 200:
        return None, (0, 0), f"http {r.status_code}: {r.text[:160]}"
    d = r.json()
    u = d.get("usageMetadata", {})
    # Thinking tokens are billed as output.
    tokens = (u.get("promptTokenCount", 0), u.get("candidatesTokenCount", 0) + u.get("thoughtsTokenCount", 0))
    try:
        text = "".join(p.get("text", "") for p in d["candidates"][0]["content"]["parts"] if not p.get("thought"))
        return json.loads(text), tokens, None
    except (KeyError, IndexError, ValueError):
        return None, tokens, "not json"


# ---------- run ----------
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("docs")
    ap.add_argument("out")
    ap.add_argument("keyfile")
    ap.add_argument("--budget", type=float, default=2.0)
    ap.add_argument("--only", default="")
    ap.add_argument("--limit", type=int, default=0, help="first N images only (probe)")
    a = ap.parse_args()
    docs, out = Path(a.docs), Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    truth = json.loads((docs / "truth.json").read_text(encoding="utf8"))
    keys = keys_from(a.keyfile)
    prompt = production_prompt()

    # Two conditions per document: the rendered scan (PNG) and a phone photo (JPEG).
    items = []
    for i, t in enumerate(truth):
        items.append((t, "scan", (docs / t["file"]).read_bytes(), "image/png"))
        jpg = out / f"{t['id']}-photo.jpg"
        if not jpg.exists():
            photo(docs / t["file"], jpg, [-3.5, 2.5, -1.5, 3.0][i % 4])
        items.append((t, "photo", jpg.read_bytes(), "image/jpeg"))
    if a.limit:
        items = items[:a.limit]

    import anthropic
    claude = anthropic.Anthropic(api_key=keys["ANTHROPIC_API_KEY"], max_retries=2)
    http = Http()
    configs = {
        "openai-current": ("gpt-4o-mini", lambda d, m: call_openai(http, keys["OPENAI_API_KEY"], prompt, d, m, "high")),
        "openai-1600": ("gpt-4o-mini", lambda d, m: call_openai(http, keys["OPENAI_API_KEY"], prompt, *resized(d, m, 1600), "high")),
        "openai-low": ("gpt-4o-mini", lambda d, m: call_openai(http, keys["OPENAI_API_KEY"], prompt, d, m, "low")),
        "sonnet-5.5": ("claude-sonnet-5-5", lambda d, m: call_claude(claude, prompt, d, m)),
        "haiku-5.5": ("claude-haiku-5-5", lambda d, m: call_claude(claude, prompt, d, m, "claude-haiku-5-5")),
        "haiku-5.5-think-low": ("claude-haiku-5-5", lambda d, m: call_claude(claude, prompt, d, m, "claude-haiku-5-5", True)),
        "gemini-3.8-flash": ("gemini-3.8-flash", lambda d, m: call_gemini(http, keys["GEMINI_API_KEY"], prompt, d, m)),
        "gemini-3.6-flash": ("gemini-3.6-flash", lambda d, m: call_gemini(http, keys["GEMINI_API_KEY"], prompt, d, m, "gemini-3.6-flash")),
    }
    if a.only:
        configs = {k: v for k, v in configs.items() if k in a.only.split(",")}

    spent = 0.0
    rows = []
    stop = False
    log = (out / "results.jsonl").open("a", encoding="utf8")
    for name, (model, fn) in configs.items():
        pin, pout = PRICES[model]
        for t, cond, data, mime in items:
            if spent + 0.05 > a.budget:
                print(f"STOP budget: spent ${spent:.4f}", flush=True)
                stop = True
                break
            t0 = time.monotonic()
            raw, (ti, to), err = fn(data, mime)
            secs = time.monotonic() - t0
            cost = (ti * pin + to * pout) / 1e6
            spent += cost
            got = clean(raw) if raw is not None else {f: None for f in FIELDS}
            marks = score(t, got)
            row = dict(config=name, doc=t["id"], kind=t["kind"], cond=cond, error=err, secs=round(secs, 2),
                       input_tokens=ti, output_tokens=to, cost=round(cost, 6), marks=marks,
                       wrong={f: got.get(f) for f, ok in marks.items() if not ok},
                       ok=err is None and all(marks.values()))
            rows.append(row)
            log.write(json.dumps(row, ensure_ascii=False) + "\n")
            log.flush()
            print(f"{name:17} {t['id']:7} {cond:5} {'OK ' if row['ok'] else 'BAD'} {ti:6}/{to:4} tok "
                  f"${cost:.5f} {secs:5.1f}s {err or ''} {row['wrong'] or ''}", flush=True)
        if stop:
            break
    log.close()
    report(rows, out, spent)


def report(rows, out, spent):
    lines = ["| ค่าที่ทดสอบ | ภาพ | ถูกทุกช่อง | ช่องถูก | token เข้า/ออก เฉลี่ย | ต้นทุน/ภาพ (USD) | ต้นทุน/เอกสารที่ถูกทุกช่อง | วินาที/ภาพ | error |",
             "|---|---|---|---|---|---|---|---|---|"]
    by = {}
    for r in rows:
        by.setdefault(r["config"], []).append(r)
    for name, rs in by.items():
        for cond in ("scan", "photo", "all"):
            sub = [r for r in rs if cond == "all" or r["cond"] == cond]
            if not sub:
                continue
            n, ok = len(sub), sum(r["ok"] for r in sub)
            fields = [v for r in sub for v in r["marks"].values()]
            cost = sum(r["cost"] for r in sub)
            per_ok = f"{cost / ok:.5f}" if ok else "—"
            lines.append(f"| {name} | {cond} {n} | {ok}/{n} | {sum(fields)}/{len(fields)} | "
                         f"{sum(r['input_tokens'] for r in sub) // n:,}/{sum(r['output_tokens'] for r in sub) // n:,} | "
                         f"{cost / n:.5f} | {per_ok} | {sum(r['secs'] for r in sub) / n:.1f} | "
                         f"{sum(1 for r in sub if r['error'])} |")
    misses = {}
    for r in rows:
        for f in r["wrong"]:
            misses.setdefault(r["config"], {}).setdefault(f, 0)
            misses[r["config"]][f] += 1
    lines += ["", "ช่องที่ผิดบ่อย: " + "; ".join(
        f"{k}: " + ", ".join(f"{f} {c}" for f, c in sorted(v.items(), key=lambda x: -x[1])) for k, v in misses.items()),
        "", f"ใช้จริงรวม ${spent:.4f}"]
    (out / "report.md").write_text("\n".join(lines) + "\n", encoding="utf8")
    print("\n".join(lines))


if __name__ == "__main__":
    sys.exit(main())
