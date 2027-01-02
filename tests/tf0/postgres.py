"""Use a new loopback-only PostgreSQL cluster. Never accept a database URL."""
import asyncio
import json
import secrets
import socket
import subprocess
import sys
import tempfile
from pathlib import Path

import asyncpg
import taxflow
from app.modules.tax import router as tax
from app.modules.identity.models import TaxProfile


async def check(port, password):
    fixture = taxflow.Baseline()
    await fixture.asyncSetUp()
    try:
        await tax.upsert_tax_profile("alice", tax.TaxProfileUpsert(tax_year=2026),
                                     fixture.user, fixture.db)
        record = await tax.get_tax_profile("alice", 2026, fixture.user, fixture.db)
        value = record["filing_status"]
        profile = json.dumps(record["profile"], ensure_ascii=False)
        assert len(profile) > 40
        size = TaxProfile.__table__.c.filing_status.type.length
    finally:
        await fixture.asyncTearDown()
    db = await asyncpg.connect(host="127.0.0.1", port=port, database="postgres",
                               user="fixture", password=password, ssl=False)
    try:
        column = f"varchar({int(size)})" if size else "text"
        await db.execute(f"CREATE TEMP TABLE profiles (filing_status {column})")
        await db.execute("CREATE TABLE tax_profiles (filing_status varchar(40))")
        await db.execute("INSERT INTO tax_profiles VALUES ('legacy')")
        migration = taxflow.backend / "alembic/versions/tf0_profile.sql"
        await db.execute(migration.read_text(encoding="utf8"))
        assert await db.fetchval("SELECT filing_status FROM tax_profiles") == "legacy"
        await db.execute("INSERT INTO tax_profiles (profile_json) VALUES ($1)", profile)
        saved = await db.fetchval("SELECT profile_json FROM tax_profiles WHERE profile_json IS NOT NULL")
        assert json.loads(saved) == record["profile"]
        print(f"Profile round-trip: {len(profile)} characters. Legacy status retained.", flush=True)
        await db.execute("INSERT INTO profiles VALUES ($1)", value)
        assert await db.fetchval("SELECT filing_status FROM profiles") == value
    finally:
        await db.close()


if __name__ == "__main__":
    binary = Path(sys.argv.pop(1)).resolve()
    with tempfile.TemporaryDirectory() as folder:
        root = Path(folder)
        password = secrets.token_hex(24)
        pw = root / "pw"
        pw.write_text(password + "\n", encoding="ascii")
        data = root / "db"
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        subprocess.run([binary / "initdb.exe", "-U", "fixture", "-A", "scram-sha-256",
                        "--pwfile", pw, "-D", data, "-E", "UTF8", "--no-locale"], check=True)
        ctl = [binary / "pg_ctl.exe", "-D", data, "-w"]
        subprocess.run(ctl + ["-l", root / "log", "-o", f"-h 127.0.0.1 -p {port}", "start"], check=True)
        try:
            asyncio.run(check(port, password))
        finally:
            subprocess.run(ctl + ["-m", "fast", "stop"], check=True)
