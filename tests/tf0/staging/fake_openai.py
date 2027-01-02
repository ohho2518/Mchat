"""Loopback stand-in for the OpenAI chat API. Local staging only: no real provider call."""
import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

KEY = "sk-fixture-not-a-real-key"
USAGE = (1200, 80)   # prompt, completion tokens per answered call
FIELDS = {
    "doc_type": "withholding_cert", "issuer_name": "บริษัท ตัวอย่าง จำกัด",
    "issuer_tax_id": "0-1055-55000-00-5", "document_date": "2026-11-30",
    "gross_amount": "10,000.00", "withholding_amount": "300.00", "net_amount": "9700.00",
}


class State:
    def __init__(self):
        self.lock = threading.Lock()
        self.calls = 0
        self.mode = "ok"          # ok | fail | unreadable
        self.hold = threading.Event()
        self.hold.set()           # cleared = requests wait until released
        self.bad = []             # requests that did not look like ours
        self.fields = None        # override FIELDS for the next responses
        self.model = None         # model name reported back (None = not reported)


state = State()


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("content-length", 0))) or b"{}")
        with state.lock:
            state.calls += 1
            mode = state.mode
        image = body.get("messages", [{}])[0].get("content", [{}, {}])[1].get("image_url", {}).get("url", "")
        if (self.path != "/v1/chat/completions" or self.headers.get("authorization") != "Bearer " + KEY
                or body.get("model") != "gpt-4o-mini" or not image.startswith("data:image/png;base64,")):
            state.bad.append(self.path)
        state.hold.wait(30)
        if mode == "fail":
            return self.reply(500, {"error": {"type": "server_error"}})
        content = json.dumps({} if mode == "unreadable" else (state.fields or FIELDS), ensure_ascii=False)
        # TF4: fixed token counts so the admin cost per successful item can be checked exactly.
        self.reply(200, {**({"model": state.model} if state.model else {}),
                         "choices": [{"message": {"content": content}}],
                         "usage": {"prompt_tokens": USAGE[0], "completion_tokens": USAGE[1]}})

    def reply(self, code, data):
        raw = json.dumps(data).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)


def start(port):
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server
