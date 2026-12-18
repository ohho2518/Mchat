"""Rehearse restore only on synthetic rows and files."""
import hashlib
import sqlite3
import tempfile
from pathlib import Path


def snapshot(db, file):
    return (db.execute("select * from entries order by id").fetchall(),
            hashlib.sha256(file.read_bytes()).digest())


with tempfile.TemporaryDirectory() as folder:
    root = Path(folder)
    doc = root / "receipt"
    doc.write_bytes(b"synthetic receipt")
    with sqlite3.connect(":memory:") as db, sqlite3.connect(":memory:") as backup:
        db.execute("create table entries(id text primary key, net integer, revision integer)")
        db.execute("insert into entries values ('fixture', 970000, 1)")
        db.commit()
        before = snapshot(db, doc)
        db.backup(backup)
        image = doc.read_bytes()
        db.execute("update entries set net=0, revision=2")
        db.commit()
        doc.write_bytes(b"changed")
        assert snapshot(db, doc) != before
        backup.backup(db)
        doc.write_bytes(image)
        assert snapshot(db, doc) == before
        assert db.execute("pragma integrity_check").fetchone() == ("ok",)
        print("PASS synthetic restore: rows, revision, file SHA256, integrity")
