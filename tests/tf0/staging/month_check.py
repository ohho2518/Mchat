"""TF2.4 month close, snapshot and export. Local staging only. Uses November 2026, which
no earlier step writes to, so every total below is exact."""
import asyncio
import csv
import hashlib
import hmac
import io
import json
import os
import time
from decimal import Decimal
from urllib.parse import quote

import asyncpg
import httpx

import fake_openai

SLIP = {"doc_type": "bank_slip", "issuer_name": None, "issuer_tax_id": None, "document_date": "2026-11-20",
        "gross_amount": None, "withholding_amount": None, "net_amount": "9700.00"}
NOV = {"year": 2026, "month": 11}


async def verify_months(base, origin, password, secret):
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
        subject, ws = await src.fetchrow("""SELECT c.id, c."workspaceId" FROM "TaxFlowConnection" c
            JOIN "User" u ON u.id=c."userId" WHERE u.email=$1""", email)
        return client, subject, ws

    async def act(client, path, name, body=None):
        return await client.post(path, json=body, headers={"Origin": origin, "X-MChat-Action": name})

    async def verified_doc(client, fields):
        await src.execute("""DELETE FROM "RateLimit" WHERE key LIKE 'taxocr:%'""")
        t = (await act(client, "/api/taxflow/documents", "upload")).json()
        assert (await tf.put(t["url"], content=b"\x89PNG\r\n\x1a\n" + os.urandom(64), headers={
            "Origin": origin, "X-MChat-Ticket": t["ticket"], "X-File-Name": quote("nov.png")})).status_code == 200
        fake.fields = fields
        try:
            assert (await act(client, "/api/taxflow/documents", "ocr", {"id": t["id"]})).status_code == 200
        finally:
            fake.fields = None
        doc = {d["id"]: d for d in (await client.get("/api/taxflow/documents")).json()["documents"]}[t["id"]]
        fields = {f["name"]: f for f in doc["extraction"]["fields"]}
        for f in fields.values():
            if f["raw"] is not None:
                assert (await act(client, "/api/taxflow/documents", "confirm", {
                    "id": t["id"], "field": f["id"], "name": f["name"], "value": f["raw"]})).status_code == 200
        return t["id"], fields

    async def synced(ws, source_id, revision):
        for _ in range(100):
            row = await dst.fetchrow("SELECT * FROM mchat_sources WHERE workspace_id=$1 AND source_id=$2", ws, source_id)
            if row and row["revision"] == revision:
                return row
            await asyncio.sleep(.1)
        raise AssertionError(f"source {source_id} revision {revision} not synced")

    async def add(client, kind, amount, day):
        res = await client.post("/api/transactions", json={
            "type": kind, "amount": amount, "transactionDate": f"2026-11-{day:02d}"})
        return res.raise_for_status().json()["id"]

    async def close(client, **period):
        return await act(client, "/api/taxflow/months", "close", period or NOV)

    async def export(client, version, **period):
        return await act(client, "/api/taxflow/months", "export", {**(period or NOV), "version": version})

    def parse_csv(text):
        rows = list(csv.reader(io.StringIO(text.lstrip("\ufeff"))))
        head, cols = rows[0], rows[1]
        items = [dict(zip(cols, r)) for r in rows[2:] if r[0] != "# total"]
        totals = {r[1]: r[2] for r in rows[2:] if r[0] == "# total"}
        return head, items, totals

    try:
        a, sub_a, ws_a = await login("qa@example.com")
        b, _, ws_b = await login("other@example.com")
        assert await dst.fetchval("""SELECT count(*) FROM mchat_sources WHERE workspace_id=$1
            AND entry_date >= DATE '2026-11-01' AND entry_date < DATE '2026-12-01'""", ws_a) == 0
        income = await add(a, "income", 9700, 20)
        small = await add(a, "income", 500, 21)
        expense = await add(a, "expense", 105, 22)
        transfer_excluded = await add(a, "debt", 83, 23)
        src_income = await synced(ws_a, income, 1)
        for sid in (small, expense, transfer_excluded):
            await synced(ws_a, sid, 1)

        # 1. MChat still holds a change for November → refused before TaxFlow is asked.
        assert (await a.post("/api/taxflow", headers={"Origin": origin, "X-MChat-Action": "pause"})).status_code == 200
        assert (await a.put(f"/api/transactions/{expense}", json={"amount": 120})).status_code == 200
        res = await close(a)
        assert res.status_code == 409 and res.json() == {"error": "blocked", "reason": "pending-sync", "count": 1}
        assert await dst.fetchval("SELECT count(*) FROM mchat_month_closes WHERE workspace_id=$1", ws_a) == 0
        assert (await a.post("/api/taxflow", headers={"Origin": origin, "X-MChat-Action": "enable"})).status_code == 200
        await synced(ws_a, expense, 2)
        print("PASS TF2.4 change still queued in MChat blocks the close", flush=True)

        # 1b. Synced in November, moved to December while the queue is paused: both months refused
        #     (TaxFlow still has it in November); another workspace is not affected.
        moved = await add(a, "income", 250, 24)
        await synced(ws_a, moved, 1)
        assert (await a.post("/api/taxflow", headers={"Origin": origin, "X-MChat-Action": "pause"})).status_code == 200
        assert (await a.put(f"/api/transactions/{moved}", json={"transactionDate": "2026-12-05"})).status_code == 200
        for period in (NOV, {"year": 2026, "month": 12}):
            res = await close(a, **period)
            assert res.status_code == 409 and res.json() == {"error": "blocked", "reason": "pending-sync", "count": 1}, res.text
        assert await dst.fetchval("SELECT count(*) FROM mchat_month_closes WHERE workspace_id=$1", ws_a) == 0
        other = await close(b, year=2026, month=10)
        assert other.status_code == 200, other.text
        assert (await a.post("/api/taxflow", headers={"Origin": origin, "X-MChat-Action": "enable"})).status_code == 200
        row = await synced(ws_a, moved, 2)
        assert str(row["entry_date"]) == "2026-12-05"
        assert await dst.fetchval("""SELECT count(*) FROM mchat_sources WHERE workspace_id=$1 AND source_id=$2
            AND entry_date >= DATE '2026-11-01' AND entry_date < DATE '2026-12-01'""", ws_a, moved) == 0
        assert (await a.delete(f"/api/transactions/{moved}")).status_code == 200
        await synced(ws_a, moved, 3)
        print("PASS moved Nov→Dec while queued: Nov and Dec both 409 pending-sync, other workspace closes; "
              "after sync it is only in December", flush=True)

        # 2. Evidence changed after matching → recheck blocks the close.
        slip, _ = await verified_doc(a, SLIP)
        cert, cert_fields = await verified_doc(a, None)
        match = {"source": income, "revision": src_income["revision"], "documents": [slip, cert]}
        assert (await act(a, "/api/taxflow/evidence", "match", match)).json()["basis"] == "confirmed"
        gross = cert_fields["gross_amount"]
        assert (await act(a, "/api/taxflow/documents", "confirm", {
            "id": cert, "field": gross["id"], "name": "gross_amount", "value": "10000.00"})).status_code == 200
        res = await close(a)
        assert res.status_code == 409 and res.json()["reason"] == "recheck" and res.json()["count"] == 1
        assert (await act(a, "/api/taxflow/evidence", "match", match)).json()["basis"] == "confirmed"
        print("PASS source awaiting recheck blocks the close", flush=True)

        # 3. Close: snapshot with evidence ids, revisions and rules version; exact totals.
        res = await close(a)
        assert res.status_code == 200, res.text
        v1 = res.json()
        assert (v1["result"], v1["version"], v1["rules"]) == ("closed", 1, "mchat-month-v1")
        assert v1["totals"] == {
            "income_cash": "10200.00", "income_gross_confirmed": "10000.00", "income_withholding_confirmed": "300.00",
            "expense_cash": "120.00", "expense_gross_confirmed": "0.00", "expense_withholding_confirmed": "0.00"}
        assert v1["counts"] == {"sources": 3, "without_evidence": 2, "evidence_only": 0, "confirmed": 1}
        row = await dst.fetchrow("SELECT * FROM mchat_month_closes WHERE workspace_id=$1 AND version=1", ws_a)
        assert hashlib.sha256(row["snapshot_json"].encode()).hexdigest() == row["snapshot_hash"] == v1["hash"]
        snap = json.loads(row["snapshot_json"])
        item = next(i for i in snap["items"] if i["source"] == income)
        assert item["documents"] == sorted([slip, cert]) and item["revision"] == 1 and item["gross"] == "10000.00"
        assert transfer_excluded not in [i["source"] for i in snap["items"]]
        again = (await close(a)).json()
        assert (again["result"], again["version"]) == ("unchanged", 1)
        both = await asyncio.gather(close(a), close(a))
        assert {r.json()["version"] for r in both} == {1}
        assert await dst.fetchval("SELECT count(*) FROM mchat_month_closes WHERE workspace_id=$1", ws_a) == 1
        print("PASS closed v1: 3 items, evidence ids + revisions, rules version; repeat/concurrent closes add nothing", flush=True)

        # 4. Export renders the snapshot: rows and totals match it exactly.
        res = await export(a, 1)
        assert res.status_code == 200 and res.headers["content-type"].startswith("text/csv")
        head, items, totals = parse_csv(res.text)
        assert head[1:5] == ["2026-11", "version 1", "mchat-month-v1", "sha256 " + v1["hash"]]
        assert totals == v1["totals"] and len(items) == 3
        assert sum(Decimal(i["cash"]) for i in items if i["kind"] == "income") == Decimal(v1["totals"]["income_cash"])
        assert sum(Decimal(i["cash"]) for i in items if i["kind"] == "expense") == Decimal(v1["totals"]["expense_cash"])
        assert next(i for i in items if i["source_id"] == income)["documents"] == " ".join(sorted([slip, cert]))
        print("PASS CSV export equals snapshot: hash, 3 rows, totals by kind", flush=True)

        # 5. Source changes after the close: old result stays readable, list says changed.
        assert (await a.put(f"/api/transactions/{small}", json={"amount": 600})).status_code == 200
        await synced(ws_a, small, 2)
        listed = (await a.get("/api/taxflow/months")).json()["closes"]
        assert [(c["version"], c["current"]) for c in listed if c["month"] == 11] == [(1, "changed")]
        _, items, totals = parse_csv((await export(a, 1)).text)
        assert totals["income_cash"] == "10200.00" and any(i["cash"] == "500.00" for i in items)
        v2 = (await close(a)).json()
        assert (v2["version"], v2["totals"]["income_cash"]) == (2, "10300.00")
        listed = (await a.get("/api/taxflow/months")).json()["closes"]
        assert [(c["version"], c.get("current")) for c in listed if c["month"] == 11] == [(2, "same"), (1, None)]
        print("PASS edited after close: v1 unchanged and readable, flagged changed; v2 closes 10,300", flush=True)

        # 6. Deleted, then revision 1 replayed: the amount does not come back.
        assert (await a.delete(f"/api/transactions/{small}")).status_code == 200
        await synced(ws_a, small, 3)
        replay = json.dumps({"issuer": "mchat", "audience": "taxflow.entry.v1", "issued": int(time.time()),
                             "subject": sub_a, "workspace": ws_a, "sourceId": small, "revision": 1,
                             "date": "2026-11-21", "type": "income", "amount": "500.00", "status": "confirmed",
                             "amountBasis": "unknown", "currency": "THB"})
        res = await tf.post("http://127.0.0.1:9900/api/v1/mchat/entry", content=replay, headers={
            "Content-Type": "application/json",
            "X-MChat-Signature": hmac.new(secret.encode(), replay.encode(), hashlib.sha256).hexdigest()})
        assert res.status_code == 200 and res.json()["result"] == "stale"
        v3 = (await close(a)).json()
        assert (v3["version"], v3["totals"]["income_cash"], v3["counts"]["sources"]) == (3, "9700.00", 2)
        print("PASS deleted then revision 1 replayed: stale, v3 income 9,700 without it", flush=True)

        # 7. Isolation and input checks.
        assert (await export(b, 1)).status_code == 404
        assert all(c["month"] != 11 for c in (await b.get("/api/taxflow/months")).json()["closes"])
        assert (await close(a, year=2026, month=13)).status_code == 400
        assert (await export(a, 9)).status_code == 404
        assert (await a.post("/api/taxflow/months", json=NOV, headers={"X-MChat-Action": "close"})).status_code == 403
        assert await dst.fetchval("SELECT count(*) FROM financial_entries") == 0
        assert not await dst.fetchval("""SELECT count(*) FROM audit_events WHERE action LIKE 'month.%'
            AND (metadata_json LIKE '%9700%' OR metadata_json LIKE '%10200%')""")
        print("PASS TF2.4 other account 404, month 13 400, missing version 404, no Origin 403, no tax posting", flush=True)
    finally:
        fake.fields = None
        for c in clients:
            await c.aclose()
        await tf.aclose()
        await src.close()
        await dst.close()
