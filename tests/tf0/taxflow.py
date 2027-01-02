import os
import sys
import tempfile
import unittest
from io import BytesIO
from pathlib import Path
from types import SimpleNamespace

backend = Path(sys.argv.pop(1)).resolve()
sys.path.insert(0, str(backend))
tmp = tempfile.TemporaryDirectory()
import atexit
atexit.register(os.chdir, os.getcwd())
os.chdir(tmp.name)
os.environ.update(DATABASE_URL="sqlite+aiosqlite:///:memory:", DEBUG="false",
                  STORAGE_LOCAL_PATH=tmp.name, ENVIRONMENT="development")
from app.modules.tax.engine import TaxInput, engine_2569
from app.core.database import Base, AsyncSessionLocal, engine
from app.modules.documents import router as docs
from app.modules.tax import router as tax
from app.modules.identity.models import Membership, TaxProfile
from fastapi import HTTPException, UploadFile
from starlette.datastructures import Headers


class Baseline(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.assertEqual((engine.url.drivername, engine.url.database), ("sqlite+aiosqlite", ":memory:"))
        self.assertEqual(Path(docs.settings.STORAGE_LOCAL_PATH).resolve(), Path(tmp.name))
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        self.db = AsyncSessionLocal()
        self.user = SimpleNamespace(id="alice")
        for who in ["alice", "bob"]:
            self.db.add(Membership(workspace_id=who, user_id=who, role="owner"))
        await self.db.commit()

    async def asyncTearDown(self):
        await self.db.close()
        await engine.dispose()

    async def upload(self):
        file = UploadFile(BytesIO(b"%PDF-1.4\n%%EOF"), filename="fixture.pdf",
                          headers=Headers({"content-type": "application/pdf"}))
        return await docs.complete_upload("alice", "sample", file, self.user, self.db)

    async def test_upload_and_pending_run(self):
        doc = await self.upload()
        self.assertTrue((Path(tmp.name) / doc.storage_key).is_file())
        runs = await docs.get_extractions("alice", doc.id, self.user, self.db)
        self.assertEqual(len(runs), 1)
        self.assertEqual(runs[0]["status"], "pending")

    async def test_workspace_read(self):
        doc = await self.upload()
        with self.assertRaises(HTTPException) as err:
            await docs.get_extractions("bob", doc.id, self.user, self.db)
        self.assertEqual(err.exception.status_code, 403)
        with self.assertRaises(HTTPException) as err:
            await docs.get_extractions("bob", doc.id, SimpleNamespace(id="bob"), self.db)
        self.assertEqual(err.exception.status_code, 404)

    async def test_field_ownership(self):
        doc = await self.upload()
        run, = await docs.get_extractions("alice", doc.id, self.user, self.db)
        field = docs.ExtractionField(run_id=run["run_id"], field_name="amount", raw_value="9700")
        self.db.add(field)
        await self.db.commit()
        try:
            await docs.confirm_field("bob", doc.id, run["run_id"], field.id,
                                     docs.FieldConfirmRequest(corrected_value="9701"),
                                     SimpleNamespace(id="bob"), self.db)
        except HTTPException as err:
            self.assertIn(err.status_code, [403, 404])
        await self.db.refresh(field)
        self.assertIsNone(field.corrected_value)
        with self.assertRaises(HTTPException) as err:
            await docs.confirm_field("alice", "other", run["run_id"], field.id,
                                     docs.FieldConfirmRequest(corrected_value="9701"),
                                     self.user, self.db)
        self.assertEqual(err.exception.status_code, 404)
        await docs.confirm_field("alice", doc.id, run["run_id"], field.id,
                                 docs.FieldConfirmRequest(corrected_value="9700"),
                                 self.user, self.db)
        await self.db.refresh(field)
        self.assertEqual(field.corrected_value, "9700")
        self.assertEqual(field.raw_value, "9700")

    async def test_profile_capacity(self):
        await tax.upsert_tax_profile("alice", tax.TaxProfileUpsert(tax_year=2026), self.user, self.db)
        result = await tax.get_tax_profile("alice", 2026, self.user, self.db)
        self.assertEqual(result["profile"]["income_section"], "40_2")
        other = await tax.get_tax_profile("alice", 2569, self.user, self.db)
        self.assertEqual(result["profile"], other["profile"])
        size = TaxProfile.__table__.c.filing_status.type.length
        if size:
            self.assertLessEqual(len(result["filing_status"] or ""), size)

    async def test_ce_year(self):
        try:
            await tax.calculate_tax("alice", tax.CalculateRequest(tax_year=2026), self.user, self.db)
        except HTTPException as err:
            self.fail(f"{err.status_code}: {err.detail}")

    async def test_year_alias(self):
        results = [await tax.calculate_tax("alice", tax.CalculateRequest(tax_year=year),
                                           self.user, self.db) for year in (2026, 2569)]
        self.assertEqual(results[0]["inputs_hash"], results[1]["inputs_hash"])
        self.assertEqual([r["tax_year"] for r in results], [2026, 2569])
        with self.assertRaises(HTTPException) as err:
            await tax.calculate_tax("alice", tax.CalculateRequest(tax_year=2025), self.user, self.db)
        self.assertEqual(err.exception.status_code, 422)

    def test_income(self):
        entries = [dict(id=str(i), kind=kind, state=state, gross_amount="10000",
                        withholding_amount="300") for i, (kind, state) in enumerate([
                            ("income", "confirmed"), ("income", "draft"),
                            ("transfer_self", "confirmed"), ("loan_received", "confirmed")])]
        result = engine_2569.calculate(TaxInput(tax_year=2569, entries=entries))
        self.assertEqual((result.gross_income, result.withholding_credit), (10000, 300))
        self.assertEqual(result.gross_income - result.withholding_credit, 9700)


if __name__ == "__main__":
    unittest.main(verbosity=2)



