import json
from contextlib import closing
from pathlib import Path
import sqlite3
import tempfile
import unittest

from audit_resource_cancellations import audit


class AuditTest(unittest.TestCase):
    def test_reports_candidates_without_rewriting_evidence(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "audit.db"
            with closing(sqlite3.connect(path)) as db:
                db.executescript("""
                    CREATE TABLE logs(request_id TEXT,status INTEGER);
                    CREATE TABLE production_attempt_records(id TEXT,request_id TEXT,minute INTEGER,payload TEXT,sent INTEGER);
                    CREATE TABLE upstream_events(request_id TEXT,channel_id INTEGER,kind TEXT,class TEXT,sent INTEGER);
                    INSERT INTO logs VALUES('cancelled',3),('completed',1);
                    INSERT INTO upstream_events VALUES('cancelled',1,'attempt','client_disconnected',1);
                """)
                for key, request, status in (("cancel", "cancelled", 0), ("rate", "cancelled", 429), ("ok", "completed", 0)):
                    payload = json.dumps({"channel_id": 1, "ended_at": 120000, "outcome": "failure", "status": status})
                    db.execute("INSERT INTO production_attempt_records VALUES(?,?,120,?,1)", (key, request, payload))
                db.commit()
            before = path.read_bytes()
            result = audit(path, 60, 180)
            self.assertEqual(result["candidate_count"], 1)
            self.assertEqual(result["candidates"][0]["attempt_id"], "cancel")
            self.assertFalse(result["correction_applied"])
            self.assertEqual(before, path.read_bytes())
            self.assertTrue(audit(path, 60, 180, 1)["truncated"])

    def test_cannot_create_a_missing_database(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "missing.db"
            with self.assertRaises(sqlite3.OperationalError):
                audit(path, 60, 180)
            self.assertFalse(path.exists())


if __name__ == "__main__":
    unittest.main()
