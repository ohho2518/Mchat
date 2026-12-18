"""TF2.1 private documents. Called only inside the disposable local staging cluster."""
import base64
import hashlib
import hmac
import json
import os
import time
from pathlib import Path
from urllib.parse import quote
from uuid import UUID, uuid4

import asyncpg
import httpx

TAXFLOW = "http://127.0.0.1:9900"
MAX = 20 * 1024 * 1024


def forge(secret, **claim):
    payload = base64.urlsafe_b64encode(json.dumps(claim).encode()).decode().rstrip("=")
    return payload + "." + hmac.new(secret.encode(), payload.encode(), hashlib.sha256).hexdigest()


async def verify_documents(base, origin, secret, password, storage):
    assert base.startswith("postgresql://fixture:") and "@127.0.0.1:" in base
    assert origin == "http://127.0.0.1:3197"
    storage = Path(storage)
    src = await asyncpg.connect(base + "mchat", ssl=False)
    dst = await asyncpg.connect(base + "tax", ssl=False)
    tf = httpx.AsyncClient(timeout=60, trust_env=False)
    users = {}

    async def login(email):
        client = httpx.AsyncClient(base_url=origin, timeout=30, trust_env=False)
        csrf = (await client.get("/api/auth/csrf")).raise_for_status().json()["csrfToken"]
        (await client.post("/api/auth/callback/credentials", data=dict(
            csrfToken=csrf, email=email, password=password, json="true"))).raise_for_status()
        subject, ws = await src.fetchrow("""SELECT c.id, c."workspaceId" FROM "TaxFlowConnection" c
            JOIN "User" u ON u.id=c."userId" WHERE u.email=$1""", email)
        users[email] = client
        return client, subject, ws

    async def ticket(client, code=200):
        res = await client.post("/api/taxflow/documents",
                                headers={"Origin": origin, "X-MChat-Action": "upload"})
        assert res.status_code == code, res.status_code
        return res.json()

    async def put(t, data, name="fixture.png", token=None):
        return await tf.put(t["url"], content=data, headers={
            "Origin": origin, "Content-Type": "application/octet-stream",
            "X-MChat-Ticket": token or t["ticket"], "X-File-Name": quote(name)})

    async def link(client, doc_id):
        res = await client.post("/api/taxflow/documents", json={"id": doc_id},
                                headers={"Origin": origin, "X-MChat-Action": "read"})
        assert res.status_code == 200, res.status_code
        return res.json()["url"]

    def leftovers():
        return [p for p in storage.rglob("*") if p.is_file() and
                (p.suffix == ".part" or p.parent.parent != storage)]

    try:
        a, sub_a, ws_a = await login("qa@example.com")
        b, sub_b, ws_b = await login("other@example.com")
        sources = await dst.fetchval("SELECT count(*) FROM mchat_sources")
        # smoke.cjs already uploaded one file through Chrome for the first account.
        before = await dst.fetchval("SELECT count(*) FROM documents WHERE workspace_id=$1", ws_a)

        # Browser preflight: MChat origin allowed, any other origin refused.
        t = await ticket(a)
        pre = dict(Origin=origin, **{"Access-Control-Request-Method": "PUT",
                   "Access-Control-Request-Headers": "content-type,x-file-name,x-mchat-ticket"})
        res = await tf.options(t["url"], headers=pre)
        assert res.status_code == 200 and res.headers["access-control-allow-origin"] == origin
        res = await tf.options(t["url"], headers={**pre, "Origin": "https://evil.example"})
        assert "access-control-allow-origin" not in res.headers
        assert (await a.post("/api/taxflow/documents", headers={"X-MChat-Action": "upload"})).status_code == 403
        print("PASS TF2.1 CORS only for MChat; ticket needs same-origin request", flush=True)

        png = b"\x89PNG\r\n\x1a\n" + os.urandom(256)
        res = await put(t, png, "../../evil\x07สลิป.png")
        assert res.status_code == 200 and res.json()["result"] == "stored", res.text
        doc_a = t["id"]
        row = await dst.fetchrow("SELECT * FROM documents WHERE id=$1", doc_a)
        assert row["original_filename"] == "evilสลิป.png" and row["mime_type"] == "image/png"
        assert row["storage_key"] == f"{ws_a}/{doc_a}" and row["state"] == "uploaded"
        assert (storage / ws_a / doc_a).read_bytes() == png and not leftovers()
        assert await dst.fetchval("""SELECT count(*) FROM audit_events WHERE action='document.upload'
            AND resource_id=$1 AND metadata_json NOT LIKE '%evil%'""", doc_a) == 1
        print("PASS stored under ids only; filename cleaned and kept out of path and audit", flush=True)

        assert (await put(t, png)).status_code == 409
        again = await ticket(a)
        res = await put(again, png)
        assert res.status_code == 200 and res.json() == {"document": doc_a, "result": "duplicate"}
        assert await dst.fetchval("SELECT count(*) FROM documents WHERE workspace_id=$1", ws_a) == before + 1
        print("PASS reused ticket 409; same file stored once", flush=True)

        fake = await ticket(a)
        assert (await put(fake, b"<script>alert(1)</script>", "x.png")).status_code == 415
        big = await ticket(a)
        assert (await put(big, b"%PDF-" + bytes(MAX))).status_code == 413

        async def chunks():
            yield b"%PDF-"
            for _ in range(21):
                yield bytes(1024 * 1024)
        res = await tf.put(big["url"], content=chunks(), headers={
            "Origin": origin, "X-MChat-Ticket": big["ticket"]})
        assert res.status_code == 413
        empty = await ticket(a)
        assert (await put(empty, b"")).status_code == 422
        assert not leftovers()
        assert await dst.fetchval("SELECT count(*) FROM documents WHERE id = ANY($1)",
                                  [fake["id"], big["id"], empty["id"]]) == 0
        print("PASS spoofed type 415; 20 MB + 1 rejected with and without length; nothing left", flush=True)

        bad = await ticket(a)
        tampered = bad["ticket"][:-1] + ("0" if bad["ticket"][-1] != "0" else "1")
        assert (await put(bad, png, token=tampered)).status_code == 401
        old = forge(secret, issuer="mchat", audience="taxflow.upload.v1", subject=sub_a,
                    workspace=ws_a, document=bad["id"], issued=int(time.time()) - 120)
        assert (await put(bad, png, token=old)).status_code == 401
        other = forge(secret, issuer="mchat", audience="taxflow.upload.v1", subject=sub_a,
                      workspace=ws_a, document=str(uuid4()), issued=int(time.time()))
        assert (await put(bad, png, token=other)).status_code == 403
        crossed = forge(secret, issuer="mchat", audience="taxflow.upload.v1", subject=sub_b,
                        workspace=ws_a, document=bad["id"], issued=int(time.time()))
        assert (await put(bad, png, token=crossed)).status_code == 403
        print("PASS tampered, expired, other-document and cross-workspace tickets refused", flush=True)

        url = await link(a, doc_a)
        res = await tf.get(url)
        assert res.status_code == 200 and res.content == png
        assert res.headers["content-type"] == "image/png"
        assert res.headers["x-content-type-options"] == "nosniff"
        assert "no-store" in res.headers["cache-control"] and "sandbox" in res.headers["content-security-policy"]
        upload_as_read = url.split("?")[0] + "?token=" + quote(again["ticket"])
        assert (await tf.get(upload_as_read)).status_code == 403
        stale = forge(secret, issuer="mchat", audience="taxflow.read.v1", subject=sub_a,
                      workspace=ws_a, document=doc_a, issued=int(time.time()) - 61)
        assert (await tf.get(url.split("?")[0], params={"token": stale})).status_code == 401
        listed = (await a.get("/api/taxflow/documents")).json()["documents"]
        assert len(listed) == before + 1 and {"id": doc_a, "name": "evilสลิป.png"}.items() <= \
            next(d for d in listed if d["id"] == doc_a).items()
        print("PASS read link: exact bytes, nosniff, no-store; upload ticket and 61 s token refused", flush=True)

        # Another MChat user gets a validly signed link for their own subject only.
        res = await tf.get(await link(b, doc_a))
        assert res.status_code == 404
        assert (await b.get("/api/taxflow/documents")).json()["documents"] == []
        print("PASS other account cannot open or list the document", flush=True)

        await dst.execute("UPDATE memberships SET revoked_at=now() WHERE workspace_id=$1", ws_a)
        try:
            revoked = await ticket(a)
            assert (await put(revoked, b"%PDF-1.4 revoked")).status_code == 403
            assert (await tf.get(url)).status_code in (401, 403)
            assert (await tf.get(await link(a, doc_a))).status_code == 403
            assert (await a.get("/api/taxflow/documents")).status_code == 403
        finally:
            await dst.execute("UPDATE memberships SET revoked_at=NULL WHERE workspace_id=$1", ws_a)
        await src.execute("""UPDATE "User" SET plan='free' WHERE email='other@example.com'""")
        try:
            await ticket(b, 403)
        finally:
            await src.execute("""UPDATE "User" SET plan='pro' WHERE email='other@example.com'""")
        print("PASS revoked membership blocks upload, read and list; Free plan gets no ticket", flush=True)

        assert await dst.fetchval("SELECT count(*) FROM documents WHERE workspace_id = ANY($1)",
                                  [ws_a, ws_b]) == before + 1
        assert await dst.fetchval("SELECT count(*) FROM mchat_sources") == sources
        assert await dst.fetchval("SELECT count(*) FROM financial_entries") == 0
        assert UUID(doc_a) and not leftovers()
        print("PASS TF2.1 documents counted once, sources unchanged, no tax posting", flush=True)
    finally:
        for client in users.values():
            await client.aclose()
        await tf.aclose()
        await src.close()
        await dst.close()
