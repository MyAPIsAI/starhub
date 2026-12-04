from contextlib import closing
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest

from reconcile_concurrency_clients import reconcile


class ClientReconciliationTest(unittest.TestCase):
    def test_missing_correlation_and_transport_errors_stay_unknown(self):
        with tempfile.TemporaryDirectory() as directory:
            database, clients = Path(directory) / "test.db", Path(directory) / "client.jsonl"
            with closing(sqlite3.connect(database)) as db:
                db.execute("CREATE TABLE logs(id INTEGER,request_id TEXT,http_status INTEGER,status INTEGER,error_code TEXT,created_at INTEGER)")
                db.execute("INSERT INTO logs VALUES(1,'limited',429,2,'account_concurrency_exceeded',60)")
                db.commit()
            before = database.read_bytes()
            clients.write_text(json.dumps({"request_id": "limited", "status": 429, "duration_ms": 5}) + "\n", encoding="utf-8")
            self.assertTrue(reconcile(database, clients, 0, 120)["correlation_complete"])
            with clients.open("a", encoding="utf-8") as target:
                target.write(json.dumps({"request_id": "", "status": None}) + "\n")
            report = reconcile(database, clients, 0, 120)
            self.assertFalse(report["correlation_complete"])
            self.assertEqual(report["client_without_request_id"], 1)
            self.assertEqual(report["client_status_counts"]["transport_unknown"], 1)
            self.assertEqual(database.read_bytes(), before)
