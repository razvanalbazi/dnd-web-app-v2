import importlib.util
import json
import os
from pathlib import Path
import sqlite3
import tempfile
import unittest

PATH = Path(__file__).resolve().parents[1] / "scripts" / "transfer-catalogue.py"
SPEC = importlib.util.spec_from_file_location("catalogue", PATH)
CATALOGUE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(CATALOGUE)


class TransferTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.directory = Path(self.temp.name)
        self.backups = self.directory / "backups"
        self.backups.mkdir(mode=0o700)
        self.source = self.fixture("source.sqlite", "bundle")
        self.target = self.fixture("target.sqlite", "personal")

    def fixture(self, name, campaign):
        path = self.directory / name
        os.close(os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600))
        with sqlite3.connect(path) as db:
            db.execute(f"PRAGMA user_version={CATALOGUE.SCHEMA}")
            db.execute("CREATE TABLE campaigns(id TEXT PRIMARY KEY)")
            db.execute("INSERT INTO campaigns VALUES(?)", (campaign,))
            for table in CATALOGUE.TABLES[1:]:
                uniqueness = " UNIQUE" if table == "items" else ""
                if table == "enemy_import_sources":
                    db.execute(f"CREATE TABLE {table}(campaign TEXT REFERENCES campaigns(id),source_id TEXT,content TEXT)")
                    db.execute(f"INSERT INTO {table} VALUES(?,?,?)",
                               (campaign, "enemy", json.dumps({"variants": [{"partySize": 5}]})))
                else:
                    db.execute(f"CREATE TABLE {table}(campaign TEXT REFERENCES campaigns(id),content BLOB{uniqueness})")
                    content = json.dumps({"variants": [{"partySize": 5, "roster": [{"enemyId": "enemy"}]}]})                         if table == "encounter_import_sources" else b"synthetic " + campaign.encode()
                    db.execute(f"INSERT INTO {table} VALUES(?,?)", (campaign, content))
            db.execute("CREATE TABLE talent_import_sources(campaign TEXT REFERENCES campaigns(id))")
            db.execute("CREATE TABLE scene_loot_sources(campaign TEXT REFERENCES campaigns(id))")
            db.execute("CREATE TABLE story_import_sources(campaign TEXT REFERENCES campaigns(id))")
            db.execute("CREATE TABLE scene_import_sources(campaign TEXT REFERENCES campaigns(id),content TEXT)")
            db.execute("CREATE TABLE merchant_import_sources(campaign TEXT REFERENCES campaigns(id))")
            for table in ("sessions", "dm_credential", "members", "characters", "character_portraits", "item_artwork_releases", "scenes"):
                db.execute(f"CREATE TABLE {table}(content BLOB)")
                db.execute(f"INSERT INTO {table} VALUES(?)", (b"synthetic " + campaign.encode(),))
        return path

    def test_transfer_refuses_unvalidated_scene_catalogue(self):
        with sqlite3.connect(self.source) as db:
            db.execute("INSERT INTO scene_import_sources VALUES('bundle','null')")
        before = self.target.read_bytes()
        with self.assertRaisesRegex(ValueError, "Szenenstapel"):
            CATALOGUE.transfer(self.source, self.target, None)
        self.assertEqual(self.target.read_bytes(), before)

    def test_transfer_refuses_to_drop_merchant_catalogue(self):
        with sqlite3.connect(self.source) as db:
            db.execute("INSERT INTO merchant_import_sources VALUES('bundle')")
        before = self.target.read_bytes()
        with self.assertRaisesRegex(ValueError, "Händlerstapel"):
            CATALOGUE.transfer(self.source, self.target, None)
        self.assertEqual(self.target.read_bytes(), before)

    def test_preview_backup_and_ownership(self):
        before = self.target.read_bytes()
        preview = CATALOGUE.transfer(self.source, self.target, None)
        self.assertEqual(preview, dict.fromkeys(CATALOGUE.TABLES, 1))
        self.assertEqual(before, self.target.read_bytes())
        backup = self.backups / "previous.sqlite"
        self.assertEqual(preview, CATALOGUE.transfer(self.source, self.target, None, backup))
        with sqlite3.connect(backup) as db:
            self.assertEqual(db.execute("SELECT id FROM campaigns").fetchall(), [("personal",)])
        with sqlite3.connect(self.target) as db:
            for table in ("sessions", "dm_credential", "members", "characters", "character_portraits", "item_artwork_releases", "scenes"):
                self.assertEqual(db.execute(f"SELECT content FROM {table}").fetchall(), [(b"synthetic personal",)])
            for table in CATALOGUE.TABLES[1:]:
                self.assertEqual(db.execute(f"SELECT count(*) FROM {table}").fetchone(), (2,))
        with self.assertRaises(ValueError):
            CATALOGUE.transfer(self.source, self.target, None, self.backups / "duplicate.sqlite")
        self.assertFalse(self.target.with_name("studio-running").exists())

    def test_studio_lock(self):
        self.target.with_name("studio-running").write_text("synthetic")
        backup = self.backups / "untouched.sqlite"
        with self.assertRaises(FileExistsError):
            CATALOGUE.transfer(self.source, self.target, None, backup)
        self.assertFalse(backup.exists())

    def test_reserved_backup_paths(self):
        for path in (self.source, self.target):
            for suffix in ("-journal", "-wal", "-shm", "-JOURNAL", "-WAL", "-SHM"):
                with self.subTest(path=path.name, suffix=suffix):
                    reserved = Path(str(path) + suffix)
                    with self.assertRaises(ValueError):
                        CATALOGUE.transfer(self.source, self.target, None, reserved)
                    self.assertFalse(reserved.exists())

    def test_preview_finds_global_collision(self):
        with sqlite3.connect(self.source) as db:
            db.execute("UPDATE items SET content=?", (b"synthetic personal",))
        before = self.target.read_bytes()
        with self.assertRaisesRegex(ValueError, "bereits vergeben"):
            CATALOGUE.transfer(self.source, self.target, None)
        self.assertEqual(self.target.read_bytes(), before)

    def test_preview_requires_matching_opponent_variant(self):
        for size in (4, None):
            with self.subTest(size=size):
                with sqlite3.connect(self.source) as db:
                    if size is None:
                        db.execute("DELETE FROM enemy_import_sources")
                    else:
                        db.execute("UPDATE enemy_import_sources SET content=?",
                                   (json.dumps({"variants": [{"partySize": size}]}),))
                with self.assertRaisesRegex(ValueError, "fehlende Gegnervariante"):
                    CATALOGUE.transfer(self.source, self.target, None)
        with sqlite3.connect(self.target) as db:
            self.assertEqual(db.execute("SELECT id FROM campaigns").fetchall(), [("personal",)])

    def test_preview_rejects_non_integer_party_size_on_both_sides(self):
        for table in ("encounter_import_sources", "enemy_import_sources"):
            for wrong_size in (True, 5.0, "5", 0):
                with self.subTest(table=table, size=wrong_size):
                    with sqlite3.connect(self.source) as db:
                        before = db.execute(f"SELECT content FROM {table}").fetchone()[0]
                        value = json.loads(before)
                        value["variants"][0]["partySize"] = wrong_size
                        db.execute(f"UPDATE {table} SET content=?", (json.dumps(value),))
                    with self.assertRaisesRegex(ValueError, "Ungültige Gruppengröße"):
                        CATALOGUE.transfer(self.source, self.target, None)
                    with sqlite3.connect(self.source) as db:
                        db.execute(f"UPDATE {table} SET content=?", (before,))


if __name__ == "__main__":
    unittest.main()
