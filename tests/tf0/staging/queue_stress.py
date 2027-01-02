"""TF1.4 tests. Called only inside the disposable local staging cluster."""
import asyncio
from decimal import Decimal
from uuid import uuid4

import asyncpg
import httpx


async def verify_queue(base, origin, secret):
    assert base.startswith("postgresql://fixture:") and "@127.0.0.1:" in base
    assert origin == "http://127.0.0.1:3197"
    src = await asyncpg.connect(base + "mchat", ssl=False)
    dst = await asyncpg.connect(base + "tax", ssl=False)
    client = httpx.AsyncClient(base_url=origin, timeout=30, trust_env=False)

    async def cron():
        res = await client.get("/api/cron/tax-sync", headers={"Authorization": "Bearer " + secret})
        assert res.status_code == 200, res.status_code

    async def pending():
        return await src.fetchval('SELECT count(*) FROM "TaxSyncOutbox" WHERE pending')

    async def seed(n):
        ids = [str(uuid4()) for _ in range(n)]
        await src.execute("""
            INSERT INTO "Transaction" (id, "userId", "transactionDate", type, amount, "createdAt", "updatedAt")
            SELECT id, $1, DATE '2026-12-17', 'income', 10 + i::numeric / 100, NOW(), NOW()
            FROM unnest($2::text[]) WITH ORDINALITY AS items(id,i)
        """, uid, ids)
        return ids

    async def block_first_wave(workers):
        # Hold the destination row until requests are waiting, not just scheduled.
        await dst.execute('SELECT id FROM workspaces WHERE id=$1 FOR UPDATE', ws)
        tasks = [asyncio.create_task(cron()) for _ in range(workers)]
        for _ in range(100):
            waiting = await dst.fetchval("""
                SELECT count(*) FROM pg_stat_activity
                WHERE datname=current_database() AND wait_event_type='Lock'
            """)
            if waiting >= workers:
                return tasks
            await dst.execute("SELECT pg_stat_clear_snapshot()")
            await asyncio.sleep(.025)
        raise AssertionError("no overlapping deliveries observed")

    try:
        uid, ws = await src.fetchrow("""
            SELECT "userId","workspaceId" FROM "TaxFlowConnection" WHERE "syncEnabled"
        """)
        assert await pending() == 0
        ids = await seed(120)
        assert await pending() == 120
        async with dst.transaction():
            jobs = await block_first_wave(4)
        await asyncio.gather(*jobs)
        first = 120 - await pending()
        print("TF1.4 first four concurrent workers:", first, "unique deliveries", flush=True)
        assert first == 48, first
        for _ in range(2):
            await asyncio.gather(*(cron() for _ in range(4)))
        assert await pending() == 0
        expected = dict(await src.fetch('SELECT id, amount FROM "Transaction" WHERE id=ANY($1)', ids))
        actual = dict(await dst.fetch("""
            SELECT source_id,cash_amount FROM mchat_sources WHERE workspace_id=$1 AND source_id=ANY($2)
        """, ws, ids))
        assert len(actual) == 120 and actual == expected
        assert sum(actual.values()) == Decimal("1272.60")
        print("PASS 120/120 rows and exact total 1272.60", flush=True)
        # An expired lease is reclaimable, but a live lease must be respected.
        orphan, = await seed(1)
        await src.execute("""UPDATE "TaxSyncOutbox" SET "leaseRevision"=revision,
            "leaseUntil"=(now() AT TIME ZONE 'UTC')+interval '30 seconds'
            WHERE "sourceId"=$1""", orphan)
        await cron()
        assert await pending() == 1
        await src.execute("""UPDATE "TaxSyncOutbox" SET "leaseUntil"=(now() AT TIME ZONE 'UTC')
            - interval '1 second' WHERE "sourceId"=$1""", orphan)
        await cron()
        assert await pending() == 0
        print("PASS live lease skipped; expired lease reclaimed", flush=True)

        # Change the source while the first HTTP request is blocked at the receiver.
        changing, = await seed(1)
        async with dst.transaction():
            jobs = await block_first_wave(1)
            await src.execute('UPDATE "Transaction" SET amount=99.95 WHERE id=$1', changing)
        await asyncio.gather(*jobs)
        assert await pending() == 1
        await cron()
        assert await pending() == 0
        assert await dst.fetchval("""
            SELECT count(*) FROM mchat_sources WHERE source_id=$1 AND revision=2 AND cash_amount=99.95
        """, changing) == 1
        print("PASS late acknowledgement did not discard revision 2", flush=True)

        # Pause on MChat while the first wave waits on the destination.
        paused = await seed(12)
        async with dst.transaction():
            jobs = await block_first_wave(1)
            await src.execute('UPDATE "TaxFlowConnection" SET "syncEnabled"=false WHERE "userId"=$1', uid)
        await asyncio.gather(*jobs)
        await cron()
        sent = await dst.fetchval("SELECT count(*) FROM mchat_sources WHERE source_id=ANY($1)", paused)
        assert 1 <= sent <= 3 and await pending() == 12 - sent, sent
        await src.execute('UPDATE "TaxFlowConnection" SET "syncEnabled"=true WHERE "userId"=$1', uid)
        await cron()
        assert await pending() == 0
        print("PASS pause stopped subsequent waves; already in flight:", sent, flush=True)

        # Revocation at the destination is stricter: even blocked writes must fail.
        revoked = await seed(12)
        async with dst.transaction():
            await dst.execute("UPDATE memberships SET revoked_at=now() WHERE workspace_id=$1", ws)
            jobs = await block_first_wave(1)
        await asyncio.gather(*jobs)
        assert await dst.fetchval("SELECT count(*) FROM mchat_sources WHERE source_id=ANY($1)", revoked) == 0
        assert await src.fetchval('SELECT count(*) FROM "TaxSyncOutbox" WHERE pending AND attempts=6') == 12
        await cron()
        assert await pending() == 12
        print("PASS TaxFlow membership revoked in flight: 0/12 written, 12 held", flush=True)
        await dst.execute("UPDATE memberships SET revoked_at=NULL WHERE workspace_id=$1", ws)
        await src.execute("""UPDATE "TaxSyncOutbox" SET attempts=0,
                            "availableAt"=now() AT TIME ZONE 'UTC' WHERE pending""")
        await cron()
        assert await pending() == 0
        assert await dst.fetchval("SELECT count(*) FROM mchat_sources WHERE source_id=ANY($1)", revoked) == 12
        assert await dst.fetchval("SELECT count(*) FROM financial_entries") == 0
        print("PASS restored access, replayed held jobs without posting tax", flush=True)
    finally:
        await client.aclose()
        await src.close()
        await dst.close()
