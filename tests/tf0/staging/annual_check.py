"""TF3 annual tax view. Local staging only.

verify_rules: the reviewer gate on rule files (in-process, temporary copies only).
verify_annual: year 2025 (ค.ศ.) through MChat, against a test-only rule file that TaxFlow
loads from TAXFLOW_TEST_RULES_PATH. No earlier step writes to 2025, so totals are exact."""
import asyncio
import json
import os
import shutil
import tempfile
from pathlib import Path
from urllib.parse import quote

import asyncpg
import httpx

import fake_openai

Y = 2025


def cert(date, gross="10000.00", withheld="300.00", net="9700.00"):
    return {**fake_openai.FIELDS, "document_date": date, "gross_amount": gross,
            "withholding_amount": withheld, "net_amount": net}


def test_rules(app_dir: Path, target: Path):
    """A test-only copy of the 2569 draft for 2025. Never usable in production."""
    rules = json.loads((app_dir / "modules/tax/rules/th-pit-2569.json").read_text(encoding="utf8"))
    rules.update(id="th-pit-test", version="test-1", test_only=True, tax_year_ce=Y, tax_year_be=Y + 543)
    target.write_text(json.dumps(rules, ensure_ascii=False), encoding="utf8")


def verify_rules(root: Path):
    import sys
    sys.path.insert(0, str(root))
    from app.modules.tax import annual

    real = annual.RULES_DIR
    rules = json.loads((real / "th-pit-2569.json").read_bytes())
    cases = json.loads((real / "th-pit-2569.cases.json").read_bytes())
    assert annual.failing_cases(rules, cases) == []
    assert (annual.to_ce(2569), annual.to_ce(2026)) == (2026, 2026)
    for bad in (1999, 2644, 3000):
        try:
            annual.to_ce(bad)
            raise AssertionError(f"year {bad} accepted")
        except ValueError:
            pass
    settings, saved = annual.settings, (annual.settings.ENVIRONMENT, annual.settings.TAXFLOW_TEST_RULES_PATH)
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        test_rules(root / "app", tmp / "test.json")
        try:
            settings.TAXFLOW_TEST_RULES_PATH = str(tmp / "test.json")
            settings.ENVIRONMENT = "staging"
            assert annual.ruleset(Y)["status"] == "test_only"
            settings.ENVIRONMENT = "production"
            assert annual.ruleset(Y)["status"] == "unsupported"   # test rules ignored, no 2568 file
            settings.TAXFLOW_TEST_RULES_PATH = ""
            settings.ENVIRONMENT = "staging"

            rules_dir = tmp / "rules"
            shutil.copytree(real, rules_dir)
            annual.RULES_DIR = rules_dir
            assert annual.ruleset(2026)["status"] == "awaiting_review"
            assert annual.ruleset(2026)["rules"] is None
            assert annual.ruleset(2027)["status"] == "unsupported"   # never 2569 rules for 2570
            approval = rules_dir / "th-pit-2569.approval.json"

            def sign():
                approval.write_text(json.dumps({
                    "rules_sha256": annual.sha((rules_dir / "th-pit-2569.json").read_bytes()),
                    "cases_sha256": annual.sha((rules_dir / "th-pit-2569.cases.json").read_bytes()),
                    "reviewer": "staging fixture", "reviewed_at": "2026-12-17"}), encoding="utf8")

            sign()
            gate = annual.ruleset(2026)
            assert gate["status"] == "approved" and gate["reviewer"] == "staging fixture"
            tampered = dict(cases)
            tampered["cases"] = [dict(cases["cases"][0], expect=dict(cases["cases"][0]["expect"], tax="1.00"))]
            (rules_dir / "th-pit-2569.cases.json").write_text(json.dumps(tampered), encoding="utf8")
            assert annual.ruleset(2026)["status"] == "awaiting_review"    # approval names other cases
            sign()
            assert annual.ruleset(2026)["status"] == "cases_failed"       # signed, but a case fails
            shutil.copy(real / "th-pit-2569.cases.json", rules_dir)
            sign()
            changed = dict(rules, brackets=[[None, "0.10"]])
            (rules_dir / "th-pit-2569.json").write_text(json.dumps(changed), encoding="utf8")
            assert annual.ruleset(2026)["status"] == "awaiting_review"    # rules edited after signing
        finally:
            annual.RULES_DIR = real
            settings.ENVIRONMENT, settings.TAXFLOW_TEST_RULES_PATH = saved
    print("PASS TF3 rules: 8 cases pass, unsigned/edited locked, failing case locked, no other year, test rules off in production", flush=True)


async def verify_annual(base, origin, password):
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

    async def act(client, path, name, body=None, origin_header=True):
        headers = {"X-MChat-Action": name, **({"Origin": origin} if origin_header else {})}
        return await client.post(path, json=body, headers=headers)

    async def annual(client, name, body, **kw):
        return await act(client, "/api/taxflow/annual", name, body, **kw)

    async def summary(client, year=Y):
        res = await client.get(f"/api/taxflow/annual?year={year}")
        assert res.status_code == 200, res.text
        return res.json()

    async def month(client, m, year=Y):
        return (await client.get(f"/api/taxflow/annual?year={year}&month={m}")).raise_for_status().json()

    async def verified_doc(client, fields):
        await src.execute("""DELETE FROM "RateLimit" WHERE key LIKE 'taxocr:%'""")
        await src.execute("""UPDATE "User" SET "ocrCredits"=50 WHERE email='qa@example.com'""")
        t = (await act(client, "/api/taxflow/documents", "upload")).json()
        assert (await tf.put(t["url"], content=b"\x89PNG\r\n\x1a\n" + os.urandom(64), headers={
            "Origin": origin, "X-MChat-Ticket": t["ticket"], "X-File-Name": quote("50tawi.png")})).status_code == 200
        fake.fields = fields
        try:
            assert (await act(client, "/api/taxflow/documents", "ocr", {"id": t["id"]})).status_code == 200
        finally:
            fake.fields = None
        doc = {d["id"]: d for d in (await client.get("/api/taxflow/documents")).json()["documents"]}[t["id"]]
        for f in doc["extraction"]["fields"]:
            if f["raw"] is not None:
                assert (await act(client, "/api/taxflow/documents", "confirm", {
                    "id": t["id"], "field": f["id"], "name": f["name"], "value": f["raw"]})).status_code == 200
        return t["id"]

    async def synced(ws, source_id, revision):
        for _ in range(100):
            row = await dst.fetchrow("SELECT * FROM mchat_sources WHERE workspace_id=$1 AND source_id=$2", ws, source_id)
            if row and row["revision"] == revision:
                return row
            await asyncio.sleep(.1)
        raise AssertionError(f"source {source_id} revision {revision} not synced")

    async def add(client, ws, kind, amount, day):
        sid = (await client.post("/api/transactions", json={
            "type": kind, "amount": amount, "transactionDate": day})).raise_for_status().json()["id"]
        await synced(ws, sid, 1)
        return sid

    async def match(client, sid, revision, docs):
        res = await act(client, "/api/taxflow/evidence", "match", {"source": sid, "revision": revision, "documents": docs})
        assert res.status_code == 200, res.text
        return res.json()

    async def declare(client, sid, revision, declared=True):
        return await annual(client, "declare", {"source": sid, "revision": revision, "declared": declared})

    try:
        a, ws_a = await login("qa@example.com")
        b, _ = await login("other@example.com")
        assert await dst.fetchval("""SELECT count(*) FROM mchat_sources WHERE workspace_id=$1
            AND entry_date >= DATE '2025-01-01' AND entry_date < DATE '2026-01-01'""", ws_a) == 0
        inc_a = await add(a, ws_a, "income", 9700, "2025-03-10")
        inc_b = await add(a, ws_a, "income", 20000, "2025-06-01")
        inc_c = await add(a, ws_a, "income", 5000, "2025-12-31")
        inc_d = await add(a, ws_a, "income", 1000, "2026-01-01")
        expense_id = await add(a, ws_a, "expense", 300, "2025-06-02")
        await add(a, ws_a, "debt", 50, "2025-06-03")

        # 1. Nothing classified: facts and missing data only, every income listed as missing.
        s = await summary(a)
        assert (s["year"], s["yearBE"], s["rules"]["status"], s["rules"]["testOnly"]) == (Y, 2568, "test_only", True)
        assert s["income"] == {"count": 3, "cash": "34700.00", "ready": 0}
        assert s["expense"] == {"count": 1, "cash": "300.00"}
        assert s["missing"]["noSection"] == {"count": 3, "cash": "34700.00"} and s["missing"]["noGross"]["count"] == 3
        assert s["missing"]["profile"] is True and s["calculation"] is None and s["complete"] is False
        assert s["sections"] == {} and s["pendingSync"] == 0
        assert inc_c in [x["id"] for x in (await month(a, 12))["sources"]]
        assert inc_d not in [x["id"] for x in (await month(a, 12))["sources"]]
        assert inc_d in [x["id"] for x in (await month(a, 1, 2026))["sources"]]
        print("PASS TF3 year 2568: 3 incomes 34,700 missing section and gross; 31 Dec in, 1 Jan next year; expense/debt not income", flush=True)

        # 2. 50 ทวิ for A, bulk section, B declared as not withheld.
        cert_a = await verified_doc(a, cert("2025-03-10"))
        assert (await match(a, inc_a, 1, [cert_a]))["basis"] == "confirmed"
        res = await annual(a, "classify", {"sources": [inc_a, inc_b], "section": "40_2"})
        assert res.status_code == 200 and res.json()["updated"] == 2
        res = await declare(a, inc_b, 1)
        assert res.status_code == 200 and (res.json()["basis"], res.json()["gross"], res.json()["withholding"]) == ("declared", "20000.00", "0.00")
        res = await declare(a, inc_a, 1)
        assert res.status_code == 409 and res.json()["reason"] == "has-certificate"
        res = await declare(a, inc_c, 9)
        assert res.status_code == 409 and res.json()["reason"] == "source-changed"
        s = await summary(a)
        assert s["sections"] == {"40_2": {"count": 2, "gross": "30000.00", "withholding": "300.00"}}
        assert s["missing"]["noSection"] == {"count": 1, "cash": "5000.00"}
        calc = s["calculation"]
        steps = {x["key"]: x["amount"] for x in calc["steps"]}
        assert (steps["assessable"], steps["expense_40_2"], steps["net"], steps["tax"]) == ("30000.00", "15000.00", "0.00", "0.00")
        assert (calc["payable"], calc["filing"]) == ("-300.00", "likely_not_required")
        listed = {x["id"]: x for x in (await month(a, 3))["sources"]}
        assert (listed[inc_a]["section"], listed[inc_a]["basis"], listed[inc_a]["documents"]) == ("40_2", "confirmed", 1)
        print("PASS 50 ทวิ 10,000/300 + declared 20,000 under 40(2): gross 30,000, refund 300 (test rules), declare refused on certificate/old revision", flush=True)

        # 3. Certificates: unlinked one counted; one dated in another year flagged until its source goes.
        cert_free = await verified_doc(a, cert("2025-05-05"))
        assert (await summary(a))["missing"]["certificatesUnlinked"] == 1
        inc_f = await add(a, ws_a, "income", 5000, "2025-08-08")
        cert_old = await verified_doc(a, cert("2024-12-31", gross="5300.00", net="5000.00"))
        assert (await match(a, inc_f, 1, [cert_old]))["basis"] == "confirmed"
        assert (await summary(a))["missing"]["certificateYearMismatch"] == 1
        assert (await a.delete(f"/api/transactions/{inc_f}")).status_code == 200
        await synced(ws_a, inc_f, 2)
        s = await summary(a)
        assert s["missing"]["certificateYearMismatch"] == 0 and s["income"]["count"] == 3
        print("PASS unlinked 50 ทวิ listed; 50 ทวิ dated 2024 on a 2025 income flagged, gone with the deleted income", flush=True)

        # 4. Profile: validated, kept per year, used in the steps.
        bad = {"spouse_no_income": False, "children": 1, "parents": 0, "life_insurance": "1,000", "health_insurance": "0",
               "ssf": "0", "rmf": "0", "social_security": "0", "mortgage_interest": "0"}
        assert (await annual(a, "profile", {"year": Y, "profile": bad})).status_code == 400
        assert (await annual(a, "profile", {"year": Y, "profile": {**bad, "children": -1, "life_insurance": "0"}})).status_code == 400
        good = {**bad, "life_insurance": "1000"}
        assert (await annual(a, "profile", {"year": Y, "profile": good})).status_code == 200
        s = await summary(a)
        assert s["profile"] == good and s["missing"]["profile"] is False
        steps = {x["key"]: x["amount"] for x in s["calculation"]["steps"]}
        assert (steps["allow_children"], steps["allow_life"], steps["allowance"]) == ("30000.00", "1000.00", "91000.00")
        assert (await summary(a, 2026))["profile"] is None
        print("PASS profile: '1,000' and -1 refused, saved for 2568 only, children and life insurance in the steps", flush=True)

        # 5. Change waiting in MChat → incomplete; after sync the declaration must be renewed.
        assert (await a.post("/api/taxflow", headers={"Origin": origin, "X-MChat-Action": "pause"})).status_code == 200
        assert (await a.put(f"/api/transactions/{inc_b}", json={"amount": 21000})).status_code == 200
        s = await summary(a)
        assert s["pendingSync"] == 1 and s["complete"] is False
        assert (await a.post("/api/taxflow", headers={"Origin": origin, "X-MChat-Action": "enable"})).status_code == 200
        row = await synced(ws_a, inc_b, 2)
        assert row["basis"] == "recheck"
        s = await summary(a)
        assert s["missing"]["recheck"] == {"count": 1, "cash": "21000.00"} and s["sections"]["40_2"]["gross"] == "10000.00"
        assert (await declare(a, inc_b, 1)).json()["reason"] == "source-changed"
        assert (await declare(a, inc_b, 2)).json()["gross"] == "21000.00"
        print("PASS queued edit makes the year incomplete; synced edit asks again; renewed declaration uses 21,000", flush=True)

        # 6. Undo a declaration, then complete the year.
        assert (await annual(a, "classify", {"sources": [inc_c], "section": "40_8"})).status_code == 200
        assert (await declare(a, inc_c, 1)).json()["basis"] == "declared"
        res = (await declare(a, inc_c, 1, False)).json()
        assert (res["basis"], res["gross"]) == ("unknown", None)
        assert (await declare(a, inc_c, 1, False)).json()["reason"] == "not-declared"
        assert (await declare(a, inc_c, 1)).status_code == 200
        inc_e = await add(a, ws_a, "income", 9700, "2025-05-05")
        assert (await match(a, inc_e, 1, [cert_free]))["basis"] == "confirmed"
        assert (await annual(a, "classify", {"sources": [inc_e], "section": "40_2"})).status_code == 200
        s = await summary(a)
        assert s["complete"] is True, s["missing"]
        assert s["sections"] == {"40_2": {"count": 3, "gross": "41000.00", "withholding": "600.00"},
                                 "40_8": {"count": 1, "gross": "5000.00", "withholding": "0.00"}}
        steps = {x["key"]: x["amount"] for x in s["calculation"]["steps"]}
        assert (steps["assessable"], steps["expense"], steps["after_expense"]) == ("46000.00", "23500.00", "22500.00")
        assert (s["calculation"]["payable"], s["calculation"]["filing"]) == ("-600.00", "likely_not_required")
        print("PASS complete year: 40(2) 41,000 / 40(8) 5,000, expense 23,500, withholding 600 → refund 600 (test rules)", flush=True)

        # 7. Other years: draft rules stay locked; unsupported year is not filled from 2569.
        assert (await annual(a, "classify", {"sources": [inc_d], "section": "40_2"})).status_code == 200
        assert (await declare(a, inc_d, 1)).status_code == 200
        s26 = await summary(a, 2026)
        assert (s26["rules"]["status"], s26["rules"]["version"], s26["calculation"]) == ("awaiting_review", "2569.2-draft", None)
        assert s26["sections"]["40_2"]["count"] >= 1
        s27 = await summary(a, 2027)
        # smoke.cjs adds one income dated today, so 2027 is not empty when the suite runs in 2027.
        in_2027 = await dst.fetchval("""SELECT count(*) FROM mchat_sources WHERE workspace_id=$1 AND state='review'
            AND kind='income' AND entry_date >= DATE '2027-01-01' AND entry_date < DATE '2028-01-01'""", ws_a)
        assert (s27["rules"]["status"], s27["calculation"], s27["income"]["count"]) == ("unsupported", None, in_2027)
        print("PASS 2569 draft locked (no figures), 2570 unsupported, no rules borrowed", flush=True)

        # 8. Isolation and input checks.
        assert (await annual(b, "classify", {"sources": [inc_a], "section": "40_1"})).status_code == 404
        assert (await declare(b, inc_c, 1, False)).status_code == 404
        assert (await summary(b))["income"]["count"] == 0
        assert inc_a not in [x["id"] for x in (await month(b, 3))["sources"]]
        assert (await annual(a, "classify", {"sources": [inc_a], "section": "40_9"})).status_code == 400
        assert (await annual(a, "classify", {"sources": [inc_a], "section": "40_1"}, origin_header=False)).status_code == 403
        assert (await annual(a, "export", {"year": Y})).status_code == 403
        assert (await a.get("/api/taxflow/annual?year=1999")).status_code == 400
        assert (await a.get(f"/api/taxflow/annual?year={Y}&month=13")).status_code == 400
        assert (await annual(a, "classify", {"sources": [expense_id], "section": "40_1"})).status_code == 404
        assert await dst.fetchval("SELECT income_section FROM mchat_sources WHERE source_id=$1", inc_a) == "40_2"
        assert await dst.fetchval("SELECT count(*) FROM financial_entries") == 0
        assert not await dst.fetchval("""SELECT count(*) FROM audit_events WHERE action LIKE 'annual.%'
            AND (metadata_json LIKE '%9700%' OR metadata_json LIKE '%21000%' OR metadata_json LIKE '%1000%')""")
        print("PASS TF3 other account 404, expense not classifiable, bad section 400, no Origin/unknown action 403, no tax posting", flush=True)
    finally:
        fake.fields = None
        for c in clients:
            await c.aclose()
        await tf.aclose()
        await src.close()
        await dst.close()


if __name__ == "__main__":
    import sys
    verify_rules(Path(sys.argv[1]))
