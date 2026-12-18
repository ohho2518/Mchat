"""TF2.2 OCR job: charge once per job, refund on failure, values wait for review in TaxFlow.
Called only inside the disposable local staging cluster, with fake_openai running."""
import asyncio
import datetime
import json
import os
from urllib.parse import quote

import asyncpg
import httpx

import fake_openai

PNG = b"\x89PNG\r\n\x1a\n"


def month():
    return (datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(hours=7)).strftime("%Y-%m")


async def verify_ocr(base, origin, password):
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
        uid, ws = await src.fetchrow("""SELECT u.id, c."workspaceId" FROM "User" u
            JOIN "TaxFlowConnection" c ON c."userId"=u.id WHERE u.email=$1""", email)
        return client, uid, ws

    async def post(client, name, body):
        return await client.post("/api/taxflow/documents", json=body,
                                 headers={"Origin": origin, "X-MChat-Action": name})

    async def upload(client, data):
        t = (await post(client, "upload", None)).json()
        res = await tf.put(t["url"], content=data, headers={
            "Origin": origin, "X-MChat-Ticket": t["ticket"], "X-File-Name": quote("ocr.png")})
        assert res.status_code == 200 and res.json()["result"] == "stored", res.text
        return t["id"]

    async def quota(uid):
        # Tax-document OCR has its own monthly quota, separate from slip OCR.
        return await src.fetchval('SELECT "taxOcrCount" FROM "UsageQuota" WHERE "userId"=$1 AND month=$2',
                                  uid, month()) or 0

    async def slip(uid):
        return await src.fetchval('SELECT "ocrCount" FROM "UsageQuota" WHERE "userId"=$1 AND month=$2',
                                  uid, month()) or 0

    async def credits(uid):
        return await src.fetchval('SELECT "ocrCredits" FROM "User" WHERE id=$1', uid)

    async def job(uid, doc):
        return await src.fetchrow('SELECT * FROM "TaxOcrJob" WHERE "userId"=$1 AND "documentId"=$2', uid, doc)

    async def unlimit():
        await src.execute("""DELETE FROM "RateLimit" WHERE key LIKE 'taxocr:%'""")

    async def wait_calls(n):
        for _ in range(200):
            if fake.calls >= n:
                return
            await asyncio.sleep(.05)
        raise AssertionError(f"provider calls {fake.calls} < {n}")

    try:
        a, ua, ws_a = await login("qa@example.com")
        b, ub, ws_b = await login("other@example.com")
        sources = await dst.fetchval("SELECT count(*) FROM mchat_sources")
        await unlimit()

        # 1. One OCR: charged once, values in TaxFlow awaiting review, MChat copy cleared.
        doc = await upload(a, PNG + os.urandom(64))
        q0, s0, calls0 = await quota(ua), await slip(ua), fake.calls
        res = await post(a, "ocr", {"id": doc})
        assert res.status_code == 200 and res.json()["delivered"] is True, res.text
        first = await job(ua, doc)
        assert fake.calls == calls0 + 1 and await quota(ua) == q0 + 1 and not fake.bad
        assert first["status"] == "done" and first["charge"] == "tax-quota" and first["fields"] is None
        assert await slip(ua) == s0, "tax OCR must not use the slip quota"
        run = await dst.fetchrow("SELECT * FROM extraction_runs WHERE id=$1", first["id"])
        assert run["document_id"] == doc and run["status"] == "done"
        fields = {r["field_name"]: r for r in await dst.fetch(
            "SELECT * FROM extraction_fields WHERE run_id=$1", first["id"])}
        assert len(fields) == 7 and fields["gross_amount"]["raw_value"] == "10000.00"
        assert fields["issuer_tax_id"]["raw_value"] == "0105555000000"
        assert {f["review_state"] for f in fields.values()} == {"needs_review"}
        assert await dst.fetchval("SELECT state FROM documents WHERE id=$1", doc) == "needs_review"
        print("PASS TF2.2 OCR charged once, 7 values awaiting review, MChat copy cleared", flush=True)

        for _ in range(2):
            res = await post(a, "ocr", {"id": doc})
            assert res.status_code == 200 and res.json()["job"] == str(first["id"])
        assert fake.calls == calls0 + 1 and await quota(ua) == q0 + 1
        assert await dst.fetchval("SELECT count(*) FROM extraction_runs WHERE document_id=$1", doc) == 1
        print("PASS repeated OCR: same job, no provider call, no charge", flush=True)

        # 2. Five simultaneous requests for one new document.
        await unlimit()
        doc2 = await upload(a, PNG + os.urandom(64))
        q1, calls1 = await quota(ua), fake.calls
        fake.hold.clear()
        tasks = [asyncio.create_task(post(a, "ocr", {"id": doc2})) for _ in range(5)]
        await wait_calls(calls1 + 1)
        for _ in range(400):
            if sum(t.done() for t in tasks) >= 4:
                break
            await asyncio.sleep(.05)
        fake.hold.set()
        codes = sorted(r.status_code for r in await asyncio.gather(*tasks))
        assert codes == [200, 409, 409, 409, 409], codes
        assert fake.calls == calls1 + 1 and await quota(ua) == q1 + 1
        print("PASS 5 concurrent requests: 1 provider call, 1 charge, 4 busy", flush=True)

        # 3. Rate limit: 10 per minute per user.
        await unlimit()
        codes = [(await post(a, "ocr", {"id": doc})).status_code for _ in range(11)]
        assert codes == [200] * 10 + [429], codes
        await unlimit()
        print("PASS 11th OCR request in a minute is 429", flush=True)

        # 4. Provider failure refunds; retry charges once. Unreadable refunds too.
        doc3 = await upload(b, PNG + os.urandom(64))
        qb, calls2 = await quota(ub), fake.calls
        fake.mode = "fail"
        assert (await post(b, "ocr", {"id": doc3})).status_code == 502
        failed = await job(ub, doc3)
        assert failed["status"] == "failed" and await quota(ub) == qb
        fake.mode = "ok"
        assert (await post(b, "ocr", {"id": doc3})).status_code == 200
        retried = await job(ub, doc3)
        assert retried["attempts"] == 2 and await quota(ub) == qb + 1 and fake.calls == calls2 + 2
        doc4 = await upload(b, PNG + os.urandom(64))
        fake.mode = "unreadable"
        assert (await post(b, "ocr", {"id": doc4})).status_code == 422
        fake.mode = "ok"
        assert await quota(ub) == qb + 1
        print("PASS provider error and unreadable result refunded; retry charged once", flush=True)

        # 5. Crashed run left "running": refunded once, then charged once.
        doc5 = await upload(b, PNG + os.urandom(64))
        await src.execute("""INSERT INTO "TaxOcrJob" (id,"userId","documentId",status,charge,month,"updatedAt")
            VALUES (gen_random_uuid()::text,$1,$2,'running','quota',$3,
            (now() AT TIME ZONE 'UTC') - interval '10 minutes')""", ub, doc5, month())
        await src.execute("""UPDATE "UsageQuota" SET "ocrCount"="ocrCount"+1 WHERE "userId"=$1 AND month=$2""", ub, month())
        qs, ss = await quota(ub), await slip(ub)
        assert (await post(b, "ocr", {"id": doc5})).status_code == 200
        assert await slip(ub) == ss - 1 and await quota(ub) == qs + 1
        assert (await job(ub, doc5))["attempts"] == 2 and (await job(ub, doc5))["charge"] == "tax-quota"
        print("PASS abandoned job from before the split refunded to the slip quota, new charge to the tax quota", flush=True)

        # 6. TaxFlow refuses delivery after OCR: no second charge or call on resend.
        doc6 = await upload(a, PNG + os.urandom(64))
        q2, calls3 = await quota(ua), fake.calls
        fake.hold.clear()
        task = asyncio.create_task(post(a, "ocr", {"id": doc6}))
        await wait_calls(calls3 + 1)
        await dst.execute("UPDATE memberships SET revoked_at=now() WHERE workspace_id=$1", ws_a)
        fake.hold.set()
        try:
            res = await task
            assert res.status_code == 202 and res.json()["delivered"] is False
            held = await job(ua, doc6)
            assert held["status"] == "done" and held["fields"] is not None and not held["delivered"]
        finally:
            await dst.execute("UPDATE memberships SET revoked_at=NULL WHERE workspace_id=$1", ws_a)
        res = await post(a, "ocr", {"id": doc6})
        assert res.status_code == 200 and res.json()["delivered"] is True
        assert fake.calls == calls3 + 1 and await quota(ua) == q2 + 1
        assert (await job(ua, doc6))["fields"] is None
        print("PASS delivery refused mid-run: kept, resent later without charge", flush=True)

        # 7. Nothing charged for PDFs, foreign documents, or an empty quota.
        t = (await post(a, "upload", None)).json()
        assert (await tf.put(t["url"], content=b"%PDF-1.4 ocr", headers={
            "Origin": origin, "X-MChat-Ticket": t["ticket"]})).status_code == 200
        calls4, q3 = fake.calls, await quota(ua)
        assert (await post(a, "ocr", {"id": t["id"]})).status_code == 415
        assert (await post(b, "ocr", {"id": doc})).status_code == 404
        assert await job(ub, doc) is None and await job(ua, t["id"]) is None
        doc7 = await upload(b, PNG + os.urandom(64))
        await src.execute("""UPDATE "UsageQuota" SET "taxOcrCount"=1000, "ocrCount"=0 WHERE "userId"=$1 AND month=$2""", ub, month())
        await src.execute("""UPDATE "User" SET "ocrCredits"=1 WHERE id=$1""", ub)
        res = await post(b, "ocr", {"id": doc7})
        assert res.status_code == 403 and res.json()["code"] == "OCR_QUOTA_EXCEEDED"
        assert fake.calls == calls4 and await quota(ua) == q3 and await credits(ub) == 1
        await src.execute("""UPDATE "User" SET "ocrCredits"=3 WHERE id=$1""", ub)
        assert (await post(b, "ocr", {"id": doc7})).status_code == 200
        assert await credits(ub) == 1 and await quota(ub) == 1000 and await slip(ub) == 0
        assert (await job(ub, doc7))["charge"] == "credits:2"
        doc8 = await upload(b, PNG + os.urandom(64))
        await src.execute("""UPDATE "User" SET "ocrCredits"=2 WHERE id=$1""", ub)
        fake.mode = "unreadable"
        assert (await post(b, "ocr", {"id": doc8})).status_code == 422
        fake.mode = "ok"
        assert await credits(ub) == 2 and (await job(ub, doc8))["status"] == "failed"
        # 7b. Abandoned run that took 1 credit, nothing left and the tax quota full: the refund
        #     stays even though the new charge (2 credits) fails; two retries refund it once.
        doc9 = await upload(b, PNG + os.urandom(64))
        await src.execute("""INSERT INTO "TaxOcrJob" (id,"userId","documentId",status,charge,month,"updatedAt")
            VALUES (gen_random_uuid()::text,$1,$2,'running','credit',$3,
            (now() AT TIME ZONE 'UTC') - interval '10 minutes')""", ub, doc9, month())
        await src.execute("""UPDATE "User" SET "ocrCredits"=0 WHERE id=$1""", ub)
        calls5 = fake.calls
        await unlimit()
        codes = sorted(r.status_code for r in await asyncio.gather(
            post(b, "ocr", {"id": doc9}), post(b, "ocr", {"id": doc9})))
        assert codes in ([403, 403], [403, 409]), codes
        assert await credits(ub) == 1 and fake.calls == calls5
        stale = await job(ub, doc9)
        assert stale["status"] == "failed" and stale["attempts"] == 1
        assert (await post(b, "ocr", {"id": doc9})).status_code == 403 and await credits(ub) == 1
        print("PASS abandoned 1-credit run refunded once and kept when the 2-credit retry is refused", flush=True)

        # 7c. First attempt answered by a model with no price (tokens billed, unreadable), retry
        #     answered by the priced model: the job stays marked incomplete. pilot_check counts it once.
        await src.execute("""UPDATE "UsageQuota" SET "taxOcrCount"=0 WHERE "userId"=$1 AND month=$2""", ub, month())
        doc10 = await upload(b, PNG + os.urandom(64))
        await unlimit()
        fake.model, fake.mode = "gpt-4o-mini-preview", "unreadable"
        try:
            assert (await post(b, "ocr", {"id": doc10})).status_code == 422
        finally:
            fake.model, fake.mode = None, "ok"
        first = await job(ub, doc10)
        assert first["status"] == "failed" and first["attempts"] == 1
        assert first["costUnpriced"] and first["costMicros"] == 0 and first["inputTokens"] > 0
        assert first["model"] == "gpt-4o-mini-preview" and first["unpricedModels"] == ["gpt-4o-mini-preview"]
        assert not first["modelAssumed"]
        # Retry answered under the verified snapshot name (priced as gpt-4o-mini).
        fake.model = "gpt-4o-mini-2024-07-18"
        try:
            assert (await post(b, "ocr", {"id": doc10})).status_code == 200
        finally:
            fake.model = None
        again = await job(ub, doc10)
        assert again["status"] == "done" and again["attempts"] == 2 and again["costUnpriced"]
        i, o = fake_openai.USAGE
        assert again["model"] == "gpt-4o-mini-2024-07-18" and again["costMicros"] == round(i * 0.15 + o * 0.60)
        # The unpriced name stays findable after the priced retry; both answers named their model.
        assert again["unpricedModels"] == ["gpt-4o-mini-preview"] and not again["modelAssumed"]
        print("PASS unpriced attempt marks the job; priced retry does not clear the mark", flush=True)

        # 7d. The same unpriced name on many retries is kept once (no growth per attempt).
        doc11 = await upload(b, PNG + os.urandom(64))
        fake.model, fake.mode = "gpt-4o-mini-preview", "unreadable"
        try:
            for _ in range(40):
                await unlimit()
                assert (await post(b, "ocr", {"id": doc11})).status_code == 422
        finally:
            fake.model, fake.mode = None, "ok"
        same = await job(ub, doc11)
        assert same["attempts"] == 40 and same["unpricedModels"] == ["gpt-4o-mini-preview"]
        assert same["costUnpriced"] and not same["unpricedModelsTruncated"] and same["costMicros"] == 0
        assert same["inputTokens"] == 40 * fake_openai.USAGE[0]
        print("PASS 40 retries under one unpriced name keep a single entry; tokens still summed", flush=True)

        # 7e. More distinct unpriced names than the cap: the first 20 are kept and the job says so.
        doc12 = await upload(b, PNG + os.urandom(64))
        fake.mode = "unreadable"
        try:
            for n in range(25):
                fake.model = f"probe-model-{n:02d}"
                await unlimit()
                assert (await post(b, "ocr", {"id": doc12})).status_code == 422
        finally:
            fake.model, fake.mode = None, "ok"
        many = await job(ub, doc12)
        assert many["unpricedModels"] == [f"probe-model-{n:02d}" for n in range(20)]
        assert many["unpricedModelsTruncated"] and many["costUnpriced"] and many["attempts"] == 25
        assert many["inputTokens"] == 25 * fake_openai.USAGE[0]
        print("PASS 25 distinct unpriced names: 20 kept in order, job marked truncated", flush=True)

        # 7f. First answer without a model name (priced as requested = assumed), retry named: stays assumed.
        doc13 = await upload(b, PNG + os.urandom(64))
        await unlimit()
        fake.mode = "unreadable"
        try:
            assert (await post(b, "ocr", {"id": doc13})).status_code == 422
        finally:
            fake.mode = "ok"
        assert (await job(ub, doc13))["modelAssumed"]
        fake.model = "gpt-4o-mini-2024-07-18"
        await unlimit()
        try:
            assert (await post(b, "ocr", {"id": doc13})).status_code == 200
        finally:
            fake.model = None
        named = await job(ub, doc13)
        assert named["status"] == "done" and named["modelAssumed"] and not named["costUnpriced"]
        assert named["model"] == "gpt-4o-mini-2024-07-18"
        print("PASS assumed first attempt keeps modelAssumed after a named retry", flush=True)

        await src.execute("""UPDATE "UsageQuota" SET "taxOcrCount"=0 WHERE "userId"=$1 AND month=$2""", ub, month())
        print("PASS PDF 415, other user's document 404; tax quota full + 1 credit = 403 without call; "
              "2 credits per document, refunded on failure; slip quota untouched", flush=True)

        # 8. Review in TaxFlow: raw kept, corrected value validated, verified when all checked.
        listed = {d["id"]: d for d in (await a.get("/api/taxflow/documents")).json()["documents"]}
        review = {f["name"]: f for f in listed[doc]["extraction"]["fields"]}
        gross, tax_id = review["gross_amount"], review["issuer_tax_id"]
        res = await post(a, "confirm", {"id": doc, "field": gross["id"], "name": "gross_amount", "value": "10,000.00"})
        assert res.status_code == 200 and res.json()["value"] == "10000.00"
        assert (await post(a, "confirm", {"id": doc, "field": tax_id["id"], "name": "issuer_tax_id", "value": "abc"})).status_code == 400
        assert (await post(a, "confirm", {"id": doc, "field": gross["id"], "name": "net_amount", "value": "1"})).status_code == 409
        assert (await post(b, "confirm", {"id": doc, "field": gross["id"], "name": "gross_amount", "value": "1"})).status_code == 404
        row = await dst.fetchrow("SELECT * FROM extraction_fields WHERE id=$1", gross["id"])
        assert row["raw_value"] == "10000.00" and row["corrected_value"] == "10000.00" and row["review_state"] == "user_confirmed"
        for f in review.values():
            if f["name"] != "gross_amount":
                assert (await post(a, "confirm", {"id": doc, "field": f["id"], "name": f["name"], "value": f["raw"]})).status_code == 200
        assert await dst.fetchval("SELECT state FROM documents WHERE id=$1", doc) == "verified"
        print("PASS review: raw kept, bad value 400, wrong field 409, other user 404, verified", flush=True)

        assert await dst.fetchval("SELECT count(*) FROM mchat_sources") == sources
        assert await dst.fetchval("SELECT count(*) FROM financial_entries") == 0
        assert not await dst.fetchval("""SELECT count(*) FROM audit_events WHERE action LIKE 'extraction.%'
            AND (metadata_json LIKE '%ตัวอย่าง%' OR metadata_json LIKE '%0105555%')""")
        assert not fake.bad
        print("PASS TF2.2 no tax posting, no personal data in audit, provider calls well-formed", flush=True)
    finally:
        fake.hold.set()
        fake.mode = "ok"
        for c in clients:
            await c.aclose()
        await tf.aclose()
        await src.close()
        await dst.close()
