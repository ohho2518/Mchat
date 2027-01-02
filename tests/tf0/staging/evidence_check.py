"""TF2.3 several documents for one synced transaction. Local staging only.
Acceptance case: income 9,700 + bank slip + 50 ทวิ (10,000 gross, 300 withheld)."""
import asyncio
import os
from decimal import Decimal
from urllib.parse import quote

import asyncpg
import httpx

import fake_openai

SLIP = {"doc_type": "bank_slip", "issuer_name": None, "issuer_tax_id": None, "document_date": "2026-12-17",
        "gross_amount": None, "withholding_amount": None, "net_amount": "9700.00"}


async def verify_evidence(base, origin, password):
    assert base.startswith("postgresql://fixture:") and "@127.0.0.1:" in base
    src = await asyncpg.connect(base + "mchat", ssl=False)
    dst = await asyncpg.connect(base + "tax", ssl=False)
    tf = httpx.AsyncClient(timeout=60, trust_env=False)
    fake = fake_openai.state
    clients = []

    async def login(email):
        client = httpx.AsyncClient(base_url=origin, timeout=60, trust_env=False)
        csrf = (await client.get("/api/auth/csrf")).raise_for_status().json()["csrfToken"]
        (await client.post("/api/auth/callback/credentials", data=dict(
            csrfToken=csrf, email=email, password=password, json="true"))).raise_for_status()
        clients.append(client)
        ws = await src.fetchval("""SELECT c."workspaceId" FROM "TaxFlowConnection" c
            JOIN "User" u ON u.id=c."userId" WHERE u.email=$1""", email)
        return client, ws

    async def act(client, path, name, body):
        return await client.post(path, json=body, headers={"Origin": origin, "X-MChat-Action": name})

    async def verified_doc(client, fields):
        """Upload a picture, OCR it through the fake provider, confirm every read value."""
        await src.execute("""DELETE FROM "RateLimit" WHERE key LIKE 'taxocr:%'""")
        t = (await act(client, "/api/taxflow/documents", "upload", None)).json()
        assert (await tf.put(t["url"], content=b"\x89PNG\r\n\x1a\n" + os.urandom(64), headers={
            "Origin": origin, "X-MChat-Ticket": t["ticket"], "X-File-Name": quote("หลักฐาน.png")})).status_code == 200
        fake.fields = fields
        try:
            assert (await act(client, "/api/taxflow/documents", "ocr", {"id": t["id"]})).status_code == 200
        finally:
            fake.fields = None
        return t["id"]

    async def confirm_all(client, doc):
        listed = {d["id"]: d for d in (await client.get("/api/taxflow/documents")).json()["documents"]}
        fields = {f["name"]: f for f in listed[doc]["extraction"]["fields"]}
        for f in fields.values():
            if f["raw"] is not None:
                res = await act(client, "/api/taxflow/documents", "confirm",
                                {"id": doc, "field": f["id"], "name": f["name"], "value": f["raw"]})
                assert res.status_code == 200
        return fields

    async def correct(client, doc, fields, name, value):
        res = await act(client, "/api/taxflow/documents", "confirm",
                        {"id": doc, "field": fields[name]["id"], "name": name, "value": value})
        assert res.status_code == 200

    async def synced(ws, source_id, revision):
        for _ in range(100):
            row = await dst.fetchrow("SELECT * FROM mchat_sources WHERE workspace_id=$1 AND source_id=$2", ws, source_id)
            if row and row["revision"] == revision:
                return row
            await asyncio.sleep(.1)
        raise AssertionError(f"source {source_id} revision {revision} not synced")

    async def match(client, row, docs):
        return await act(client, "/api/taxflow/evidence", "match",
                         {"source": row["source_id"], "revision": row["revision"], "documents": docs})

    async def evidence(ws, source_id):
        return sorted(r["document_id"] for r in await dst.fetch(
            "SELECT document_id FROM mchat_source_evidence WHERE workspace_id=$1 AND source_id=$2", ws, source_id))

    try:
        a, ws_a = await login("qa@example.com")
        b, ws_b = await login("other@example.com")
        txn = (await a.post("/api/transactions", json={
            "type": "income", "amount": 9700, "transactionDate": "2026-12-17"})).raise_for_status().json()
        source = await synced(ws_a, txn["id"], 1)
        assert source["basis"] == "unknown" and source["gross_amount"] is None
        assert (await a.get("/api/taxflow/evidence")).status_code == 400       # month is required
        listed = (await a.get("/api/taxflow/evidence?month=2026-12")).json()
        assert txn["id"] in [s["id"] for s in listed["sources"]] and listed["truncated"] is False
        assert all(s["date"].startswith("2026-12") for s in listed["sources"])

        slip = await verified_doc(a, SLIP)
        cert = await verified_doc(a, None)          # default fake values: 50 ทวิ 10,000 / 300
        await confirm_all(a, slip)
        res = await match(a, source, [slip, cert])  # certificate not yet checked by the user
        assert res.status_code == 404, res.status_code
        cert_fields = await confirm_all(a, cert)
        print("PASS TF2.3 only verified documents can be matched", flush=True)

        sources_before = await dst.fetchval("SELECT count(*) FROM mchat_sources WHERE workspace_id=$1", ws_a)
        txns_before = await src.fetchval('SELECT count(*) FROM "Transaction" WHERE "userId"=(SELECT "userId" FROM "TaxFlowConnection" WHERE "workspaceId"=$1)', ws_a)
        for _ in range(2):
            res = await match(a, source, [slip, cert])
            assert res.status_code == 200, res.text
            body = res.json()
            assert (body["basis"], body["cash"], body["gross"], body["withholding"]) == \
                ("confirmed", "9700.00", "10000.00", "300.00")
        row = await dst.fetchrow("SELECT * FROM mchat_sources WHERE workspace_id=$1 AND source_id=$2", ws_a, txn["id"])
        assert row["cash_amount"] == Decimal("9700.00") and row["gross_amount"] == Decimal("10000.00")
        assert row["withholding_amount"] == Decimal("300.00") and row["basis_revision"] == 1
        assert await evidence(ws_a, txn["id"]) == sorted([slip, cert])
        assert await dst.fetchval("SELECT count(*) FROM mchat_sources WHERE workspace_id=$1", ws_a) == sources_before
        assert await src.fetchval('SELECT count(*) FROM "Transaction" WHERE "userId"=(SELECT "userId" FROM "TaxFlowConnection" WHERE "workspaceId"=$1)', ws_a) == txns_before
        assert await dst.fetchval("SELECT count(*) FROM financial_entries") == 0
        print("PASS acceptance: one source, two documents, cash 9,700, gross 10,000, withheld 300, no new income", flush=True)

        # Evidence corrected after matching → recheck, and the wrong sum is refused.
        await correct(a, cert, cert_fields, "gross_amount", "10500.00")
        assert await dst.fetchval("SELECT basis FROM mchat_sources WHERE workspace_id=$1 AND source_id=$2", ws_a, txn["id"]) == "recheck"
        res = await match(a, source, [slip, cert])
        assert res.status_code == 409 and res.json()["reason"] == "gross-minus-withholding-differs-from-cash"
        assert await evidence(ws_a, txn["id"]) == sorted([slip, cert])   # refused match changes nothing
        await correct(a, cert, cert_fields, "gross_amount", "10000.00")
        assert (await match(a, source, [slip, cert])).json()["basis"] == "confirmed"
        print("PASS corrected evidence marks recheck; 10,500 - 300 ≠ 9,700 refused with no change", flush=True)

        # Transaction edited in MChat: stale revision refused, new amount does not fit the evidence.
        assert (await a.put(f"/api/transactions/{txn['id']}", json={"amount": 9800})).status_code == 200
        moved = await synced(ws_a, txn["id"], 2)
        assert moved["basis"] == "recheck"
        res = await match(a, source, [slip, cert])
        assert res.status_code == 409 and res.json()["reason"] == "source-changed"
        res = await match(a, moved, [slip, cert])
        assert res.status_code == 409 and res.json()["reason"] == "net-differs-from-cash"
        assert (await a.put(f"/api/transactions/{txn['id']}", json={"amount": 9700})).status_code == 200
        back = await synced(ws_a, txn["id"], 3)
        assert (await match(a, back, [slip, cert])).json()["basis"] == "confirmed"
        print("PASS edited transaction: recheck, old revision 409, 9,800 does not fit, 9,700 confirmed again", flush=True)

        # One document supports one source; simultaneous claims cannot both win.
        other = (await a.post("/api/transactions", json={
            "type": "income", "amount": 9700, "transactionDate": "2026-12-16"})).raise_for_status().json()
        second = await synced(ws_a, other["id"], 1)
        res = await match(a, second, [slip])
        assert res.status_code == 409 and res.json()["reason"] == "document-used-by-another-source"
        free_slip = await verified_doc(a, SLIP)
        await confirm_all(a, free_slip)
        third = (await a.post("/api/transactions", json={
            "type": "income", "amount": 9700, "transactionDate": "2026-12-15"})).raise_for_status().json()
        third = await synced(ws_a, third["id"], 1)
        results = await asyncio.gather(match(a, second, [free_slip]), match(a, third, [free_slip]))
        assert sorted(r.status_code for r in results) == [200, 409]
        assert await dst.fetchval("SELECT count(*) FROM mchat_source_evidence WHERE document_id=$1", free_slip) == 1
        res = await match(a, back, [slip, cert, slip, cert, slip, cert])
        assert res.status_code == 400
        print("PASS document used once; 2 concurrent claims → 1 winner; more than 5 ids refused", flush=True)

        # Other account, excluded and deleted sources.
        assert (await match(b, back, [])).status_code == 404
        # The second account has only connected so far; sync starts with new transactions.
        res = await b.post("/api/taxflow", headers={"Origin": origin, "X-MChat-Action": "enable"})
        assert res.status_code == 200, res.status_code
        mine = (await b.post("/api/transactions", json={
            "type": "income", "amount": 9700, "transactionDate": "2026-12-17"})).raise_for_status().json()
        mine = await synced(ws_b, mine["id"], 1)
        assert (await match(b, mine, [cert])).status_code == 404
        assert all(s["id"] != back["source_id"] for s in (await b.get("/api/taxflow/evidence?month=2026-12")).json()["sources"])
        excluded = await dst.fetchrow("SELECT * FROM mchat_sources WHERE workspace_id=$1 AND state='excluded' LIMIT 1", ws_a)
        res = await match(a, excluded, [])
        assert res.status_code == 409 and res.json()["reason"] == "source-not-matchable"
        assert (await a.delete(f"/api/transactions/{txn['id']}")).status_code == 200
        gone = await synced(ws_a, txn["id"], 4)
        assert gone["state"] == "deleted" and gone["basis"] == "recheck"
        assert await evidence(ws_a, txn["id"]) == sorted([slip, cert])   # history kept
        assert all(s["id"] != txn["id"] for s in (await a.get("/api/taxflow/evidence?month=2026-12")).json()["sources"])
        print("PASS other account 404; transfer/debt 409; deleted source leaves list, evidence kept, recheck", flush=True)

        # Unmatch clears the stated amounts.
        res = await match(a, second, [])
        assert res.status_code == 200 and res.json()["basis"] == "unknown"
        assert await evidence(ws_a, other["id"]) == []
        assert await dst.fetchval("SELECT count(*) FROM financial_entries") == 0
        assert not await dst.fetchval("""SELECT count(*) FROM audit_events WHERE action='evidence.match'
            AND metadata_json LIKE '%9700%'""")
        print("PASS TF2.3 unmatch clears amounts; no tax posting; audit holds counts only", flush=True)
    finally:
        fake.fields = None
        for c in clients:
            await c.aclose()
        await tf.aclose()
        await src.close()
        await dst.close()
