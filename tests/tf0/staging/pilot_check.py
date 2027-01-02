"""TF4 pilot launch rehearsal. Local staging only, at the end of stage.py.

restart(**env) restarts the disposable MChat server with extra environment values, so the
pilot gate, the plan check, OCR cost per success and the module switch-off can be exercised
against the data the earlier checks left behind (existing account qa@example.com)."""
import asyncio
import datetime
import time

import asyncpg
import httpx

import fake_openai

ADMIN = "admin@example.com"
PILOT = dict(TAXFLOW_PILOT_ONLY="true", ADMIN_EMAIL=ADMIN)


def month():
    return (datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(hours=7)).strftime("%Y-%m")


async def verify_pilot(base, origin, password, restart):
    assert base.startswith("postgresql://fixture:") and "@127.0.0.1:" in base
    src = await asyncpg.connect(base + "mchat", ssl=False)
    dst = await asyncpg.connect(base + "tax", ssl=False)
    clients = []

    async def client_for(email):
        client = httpx.AsyncClient(base_url=origin, timeout=60, trust_env=False)
        csrf = (await client.get("/api/auth/csrf")).raise_for_status().json()["csrfToken"]
        (await client.post("/api/auth/callback/credentials", data=dict(
            csrfToken=csrf, email=email, password=password, json="true"))).raise_for_status()
        clients.append(client)
        return client

    async def register(email):
        async with httpx.AsyncClient(base_url=origin, timeout=60, trust_env=False) as c:
            res = await c.post("/api/auth/register", json=dict(name=email.split("@")[0], email=email, password=password))
            assert res.status_code == 201, res.text
        return await client_for(email)

    async def status(client, path="/api/taxflow"):
        res = await client.get(path)
        return res.status_code, (res.json().get("error") if res.headers.get("content-type", "").startswith("application/json") else None)

    async def act(client, name):
        return await client.post("/api/taxflow", headers={"Origin": origin, "X-MChat-Action": name})

    async def pilot(client, body, origin_header=True):
        return await client.post("/api/admin/taxflow", json=body,
                                 headers={"Origin": origin} if origin_header else {})

    async def outbox(source):
        return await src.fetchrow('SELECT attempts, pending FROM "TaxSyncOutbox" WHERE "sourceId"=$1', source)

    async def until(check, what):
        for _ in range(150):
            if await check():
                return
            await asyncio.sleep(.1)
        raise AssertionError(what)

    async def add(client, kind="expense", amount=120):
        res = await client.post("/api/transactions", json={"type": kind, "amount": amount, "transactionDate": "2026-12-17"})
        assert res.status_code == 201, res.text
        return res.json()["id"]

    async def in_taxflow(source):
        return await dst.fetchval("SELECT count(*) FROM mchat_sources WHERE source_id=$1", source)

    def uid(email):
        return src.fetchval('SELECT id FROM "User" WHERE email=$1', email)

    try:
        restart(**PILOT)
        admin = await register(ADMIN)
        qa = await client_for("qa@example.com")
        qa_id = await uid("qa@example.com")
        assert await src.fetchval('SELECT "syncEnabled" FROM "TaxFlowConnection" WHERE "userId"=$1', qa_id)

        # 1. Existing paid account, not in the pilot: every tax entry point says "pilot".
        for path in ("/api/taxflow", "/api/taxflow/documents", "/api/taxflow/months",
                     "/api/taxflow/evidence?month=2026-12", "/api/taxflow/annual?year=2025"):
            assert await status(qa, path) == (403, "pilot"), path
        assert (await act(qa, "retry")).status_code == 403
        held = await add(qa)        # money still saves; the queue item is held, not failed
        await until(lambda: _held(outbox, held), "non-pilot item not held")
        assert await in_taxflow(held) == 0
        outsider = await register("outsider@example.com")
        assert await status(outsider) == (403, "pilot")      # pilot is checked before the plan
        assert (await act(outsider, "pause")).status_code == 200   # leaving stays open
        print("PASS TF4 pilot gate: existing paid account outside the pilot gets 403 pilot on all tax routes, money still saved, queue held", flush=True)

        # 2. Admin list: admin only, Origin required, validated body.
        assert (await qa.get("/api/admin/taxflow")).status_code == 403
        assert (await pilot(qa, {"action": "add", "email": "qa@example.com"})).status_code == 403
        assert (await pilot(admin, {"action": "add", "email": "qa@example.com"}, origin_header=False)).status_code == 403
        assert (await pilot(admin, {"action": "add", "email": "not-an-email"})).status_code == 400
        assert (await pilot(admin, {"action": "add", "email": "qa@example.com", "plan": "max"})).status_code == 400
        assert (await pilot(admin, {"action": "add", "email": "nobody@example.com"})).status_code == 404
        assert (await pilot(admin, {"action": "add", "email": "qa@example.com"})).status_code == 200
        await until(lambda: _sent(outbox, held), "held item not sent after pilot add")
        assert await in_taxflow(held) == 1
        assert (await status(qa))[0] == 200
        admin_id = await uid(ADMIN)
        row = await src.fetchrow('SELECT * FROM "TaxPilot" WHERE "userId"=$1', qa_id)
        assert row["addedBy"] == admin_id and row["removedAt"] is None
        listed = (await admin.get("/api/admin/taxflow")).raise_for_status().json()
        assert listed["pilotOnly"] is True
        assert [m["email"] for m in listed["members"] if not m["removedAt"]] == ["qa@example.com"]
        print("PASS TF4 admin: non-admin 403, no Origin 403, bad body 400, unknown email 404, add resumes held item once", flush=True)

        # 3. Plan check (PROTOCOL-001) on a brand new sign-up inside the pilot.
        newbie = await register("newbie@example.com")
        newbie_id = await uid("newbie@example.com")
        assert (await pilot(admin, {"action": "add", "email": "newbie@example.com"})).status_code == 200
        assert await status(newbie) == (403, "upgrade")
        assert (await act(newbie, "connect")).status_code == 403
        assert await status(newbie, "/api/taxflow/documents") == (403, "upgrade")
        await src.execute("""UPDATE "User" SET plan='pro', "planExpiresAt"=now() + interval '30 days' WHERE id=$1""", newbie_id)
        assert (await act(newbie, "connect")).raise_for_status().json()["connected"] is True
        assert (await act(newbie, "enable")).status_code == 200
        ws = await src.fetchval('SELECT "workspaceId" FROM "TaxFlowConnection" WHERE "userId"=$1', newbie_id)
        first = await add(newbie, "income", 900)
        await until(lambda: _sent(outbox, first), "new sign-up item not synced")
        assert await dst.fetchval("SELECT count(*) FROM mchat_sources WHERE workspace_id=$1", ws) == 1
        await src.execute("""UPDATE "User" SET "planExpiresAt"=now() - interval '1 day' WHERE id=$1""", newbie_id)
        assert await status(newbie) == (403, "upgrade")
        assert await status(newbie, "/api/taxflow/annual?year=2026") == (403, "upgrade")
        lapsed = await add(newbie, "income", 50)
        await until(lambda: _held(outbox, lapsed), "lapsed plan item not held")
        await src.execute("""UPDATE "User" SET "stripeSubscriptionId"='sub_fixture', "subscriptionStatus"='active' WHERE id=$1""", newbie_id)
        assert (await status(newbie))[0] == 200          # active subscription keeps the plan past the date
        await src.execute("""UPDATE "User" SET plan='max', "stripeSubscriptionId"=NULL, "subscriptionStatus"=NULL,
            "planExpiresAt"=NULL WHERE id=$1""", newbie_id)
        assert (await status(newbie))[0] == 200
        assert (await act(newbie, "retry")).status_code == 200
        assert not (await outbox(lapsed))["pending"]
        print("PASS TF4 plans: new sign-up free 403 upgrade, pro connects and syncs, expired 403 + queue held, active subscription and max allowed", flush=True)

        # 4. Remove and re-add keep history; data in TaxFlow stays.
        before = await dst.fetchval("SELECT count(*) FROM mchat_sources")
        assert (await pilot(admin, {"action": "remove", "userId": qa_id})).status_code == 200
        assert (await pilot(admin, {"action": "remove", "userId": qa_id})).status_code == 404
        assert await status(qa) == (403, "pilot")
        row = await src.fetchrow('SELECT * FROM "TaxPilot" WHERE "userId"=$1', qa_id)
        assert row["removedAt"] is not None and row["removedBy"] == admin_id
        assert await dst.fetchval("SELECT count(*) FROM mchat_sources") == before
        added_first = row["addedAt"]
        assert (await pilot(admin, {"action": "add", "email": "qa@example.com"})).status_code == 200
        row = await src.fetchrow('SELECT * FROM "TaxPilot" WHERE "userId"=$1', qa_id)
        assert row["removedAt"] is None and row["addedAt"] > added_first
        assert (await status(qa))[0] == 200
        print("PASS TF4 remove/re-add: 403 pilot after removal, second removal 404, who/when kept, TaxFlow data untouched", flush=True)

        # 5. OCR cost per successful item (earlier checks ran the fake provider with fixed usage).
        m = month()
        stats = (await admin.get(f"/api/admin/taxflow?month={m}")).raise_for_status().json()["ocr"]
        db = await src.fetchrow("""SELECT count(*) AS jobs,
              count(*) FILTER (WHERE status='done' AND delivered) AS success,
              count(*) FILTER (WHERE status='failed') AS failed,
              coalesce(sum("inputTokens"),0) AS i, coalesce(sum("outputTokens"),0) AS o,
              coalesce(sum("costMicros"),0) AS c,
              coalesce(sum("inputTokens") FILTER (WHERE NOT "costUnpriced"),0) AS pi,
              coalesce(sum("outputTokens") FILTER (WHERE NOT "costUnpriced"),0) AS po,
              coalesce(sum("costMicros") FILTER (WHERE NOT "costUnpriced"),0) AS pc,
              count(*) FILTER (WHERE "costUnpriced") AS unpriced,
              count(*) FILTER (WHERE "inputTokens">0 AND NOT "costUnpriced" AND model IS DISTINCT FROM 'gpt-4o-mini'
                AND model IS DISTINCT FROM 'gpt-4o-mini-2024-07-18') AS other
            FROM "TaxOcrJob" WHERE month=$1""", m)
        assert db["jobs"] > 0 and db["success"] > 0 and db["i"] > 0
        assert (stats["jobs"], stats["success"], stats["failed"], stats["inputTokens"], stats["outputTokens"]) == \
            (db["jobs"], db["success"], db["failed"], db["i"], db["o"])
        # Fully priced jobs: every fake answer priced as gpt-4o-mini ($0.15 / $0.60 per 1M).
        priced = round((db["pi"] * 0.15 + db["po"] * 0.60) / 1e6, 6)
        assert db["other"] == 0 and abs(db["pc"] / 1e6 - priced) < 1e-9
        # ocr_check 7c left one job with an unpriced attempt and a priced retry: only the retry is costed.
        # 7d/7e left two failed jobs whose every answer was unpriced (cost 0).
        i, o = fake_openai.USAGE
        assert db["unpriced"] == 3 and db["c"] - db["pc"] == round(i * 0.15 + o * 0.60)
        cost = round(db["c"] / 1e6, 6)
        # ocr_check 7c's retry is recorded under the snapshot name the fake reported; null = no answer.
        # 7d/7e end on the unpriced names they were last answered under.
        assert {b["model"] for b in stats["byModel"]} - {None} == \
            {"gpt-4o-mini", "gpt-4o-mini-2024-07-18", "gpt-4o-mini-preview", "probe-model-24"}
        # The name that had no price is listed even though the job's last model is priced.
        # 7c + 7d share one name (2 jobs); 7e kept probe-model-00..19 (1 job each, 20..24 dropped).
        assert stats["unpricedModels"] == [{"model": "gpt-4o-mini-preview", "jobs": 2}] + \
            [{"model": f"probe-model-{n:02d}", "jobs": 1} for n in range(19)]
        assert stats["unpricedModelNames"] == 21 and stats["unpricedTruncatedJobs"] == 1
        # The fake does not name its model unless told to: those answers are priced as requested.
        assumed = await src.fetchval('SELECT count(*) FROM "TaxOcrJob" WHERE month=$1 AND "modelAssumed"', m)
        assert assumed > 0 and stats["assumedJobs"] == assumed
        assert abs(stats["costUsd"] - cost) < 1e-9 and abs(stats["costPerSuccessUsd"] - round(cost / db["success"], 6)) < 1e-9
        # Each job is counted once as incomplete, however many attempts or names it has.
        assert stats["unpricedJobs"] == 3
        i, o = fake_openai.USAGE
        assert await src.fetchval("""SELECT count(*) FROM "TaxOcrJob" WHERE status='failed' AND "inputTokens">0""") > 0
        assert await src.fetchval("""SELECT count(*) FROM "TaxOcrJob" WHERE status='done'
            AND ("inputTokens" % $1 <> 0 OR "outputTokens" % $2 <> 0 OR "inputTokens"=0)""", i, o) == 0
        assert not await src.fetchval("""SELECT count(*) FROM "TaxOcrJob" WHERE delivered AND fields IS NOT NULL""")
        assert (await admin.get("/api/admin/taxflow?month=2026-13")).status_code == 400
        assert (await admin.get("/api/admin/taxflow?month=2020-01")).json()["ocr"]["jobs"] == 0

        # 5b. Unpriced names are ranked over the whole month, not a first page of rows: 1000 jobs
        #     with A (twice in each job) come first by id, 1100 jobs with B after them; then one
        #     job past row 1000 carries a new name C.
        owner = await src.fetchval('SELECT id FROM "User" WHERE email=$1', ADMIN)
        try:
            await src.execute("""INSERT INTO "TaxOcrJob" (id, "userId", "documentId", status, month, "costUnpriced",
                  "unpricedModels", "updatedAt")
                SELECT 'agg-' || lpad(n::text, 5, '0'), $1, 'agg-doc-' || n, 'failed', '2020-02', true,
                  CASE WHEN n <= 1000 THEN ARRAY['A','A'] ELSE ARRAY['B'] END, now()
                FROM generate_series(1, 2100) n""", owner)
            big = (await admin.get("/api/admin/taxflow?month=2020-02")).raise_for_status().json()["ocr"]
            assert big["unpricedJobs"] == 2100 and big["unpricedModelNames"] == 2
            assert big["unpricedModels"] == [{"model": "B", "jobs": 1100}, {"model": "A", "jobs": 1000}]
            await src.execute("""UPDATE "TaxOcrJob" SET "unpricedModels"=ARRAY['C'] WHERE id='agg-01001'""")
            big = (await admin.get("/api/admin/taxflow?month=2020-02")).raise_for_status().json()["ocr"]
            assert big["unpricedModels"] == [{"model": "B", "jobs": 1099}, {"model": "A", "jobs": 1000},
                                             {"model": "C", "jobs": 1}] and big["unpricedModelNames"] == 3
        finally:
            await src.execute("""DELETE FROM "TaxOcrJob" WHERE month='2020-02' AND id LIKE 'agg-%'""")
        print("PASS TF4 unpriced names ranked over all 2,100 jobs of the month (paged), name past row 1000 kept", flush=True)
        print(f"PASS TF4 OCR cost: {db['jobs']} jobs, {db['success']} delivered, unreadable answers still billed, "
              f"${stats['costPerSuccessUsd']} per success at gpt-4o-mini prices, no document text kept", flush=True)

        # 6. Switch-off rehearsal. Annual only, then the whole module, then back on.
        docs_before = (await qa.get("/api/taxflow/documents")).raise_for_status().json()
        sources_before = await dst.fetchval("SELECT count(*) FROM mchat_sources")
        closes_before = await dst.fetchval("SELECT count(*) FROM mchat_month_closes")
        restart(**PILOT, TAXFLOW_ANNUAL_ENABLED="false")
        qa = await client_for("qa@example.com")
        assert await status(qa, "/api/taxflow/annual?year=2025") == (404, "disabled")
        assert (await status(qa, "/api/taxflow/documents"))[0] == 200
        t0 = time.monotonic()
        restart(**PILOT, TAXFLOW_ENABLED="false")
        switched = time.monotonic() - t0
        qa = await client_for("qa@example.com")
        admin = await client_for(ADMIN)
        for path in ("/api/taxflow", "/api/taxflow/documents", "/api/taxflow/months",
                     "/api/taxflow/evidence?month=2026-12", "/api/taxflow/annual?year=2025"):
            assert (await status(qa, path))[0] == 404, path
        assert (await act(qa, "retry")).status_code == 404
        offline = await add(qa, "expense", 77)
        assert (await qa.get("/api/dashboard/summary")).status_code == 200
        assert (await admin.get("/api/admin/taxflow")).status_code == 200
        await asyncio.sleep(1)
        row = await outbox(offline)
        assert row and row["pending"] and row["attempts"] == 0      # kept, never tried
        assert await dst.fetchval("SELECT count(*) FROM mchat_sources") == sources_before
        restart(**PILOT)
        qa = await client_for("qa@example.com")
        assert (await act(qa, "retry")).status_code == 200
        assert not (await outbox(offline))["pending"]
        assert (await act(qa, "retry")).status_code == 200
        assert await dst.fetchval("SELECT count(*) FROM mchat_sources") == sources_before + 1
        assert await in_taxflow(offline) == 1
        after = (await qa.get("/api/taxflow/documents")).raise_for_status().json()
        assert after == docs_before
        assert await dst.fetchval("SELECT count(*) FROM mchat_month_closes") == closes_before
        print(f"PASS TF4 switch-off: annual alone 404, whole module 404 in {switched:.1f}s restart, money and dashboard work, "
              "queue kept untried, back on sends once, documents and month closes unchanged", flush=True)
    finally:
        for c in clients:
            await c.aclose()
        await src.close()
        await dst.close()


async def _held(outbox, source):
    row = await outbox(source)
    return bool(row and row["pending"] and row["attempts"] >= 6)


async def _sent(outbox, source):
    row = await outbox(source)
    return bool(row and not row["pending"])
