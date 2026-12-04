"""Compare bounded client JSONL receipts with a read-only SQLite log window."""
import argparse
from collections import Counter
from contextlib import closing
import json
import math
from pathlib import Path
import sqlite3


def reconcile(database, client_file, since, until):
    if until <= since or since < 0 or Path(client_file).stat().st_size > 32 << 20:
        raise ValueError("invalid receipt size or time window")
    clients = []
    with Path(client_file).open(encoding="utf-8") as source:
        for line in source:
            if len(line) > 4096 or len(clients) >= 100000:
                raise ValueError("client receipt budget exceeded")
            item = json.loads(line)
            request_id, status, duration = item.get("request_id", ""), item.get("status"), item.get("duration_ms")
            if not isinstance(request_id, str) or len(request_id) > 64 or (status is not None and (type(status) is not int or not 100 <= status <= 599)) or (duration is not None and (type(duration) not in (int, float) or not math.isfinite(duration) or duration < 0)):
                raise ValueError("invalid client receipt")
            clients.append({"request_id": request_id, "status": status, "duration_ms": duration})
    with closing(sqlite3.connect(Path(database).resolve().as_uri() + "?mode=ro", uri=True)) as db:
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA query_only=ON")
        db.execute("BEGIN")
        rows = db.execute("SELECT request_id,http_status,status,error_code FROM logs WHERE created_at>=? AND created_at<? ORDER BY id LIMIT 100001", (since, until)).fetchall()
    server = {}
    for row in rows[:100000]:
        server.setdefault(row["request_id"], []).append(row)
    ids = Counter(item["request_id"] for item in clients if item["request_id"])
    report = {"schema": 1, "read_only": True, "since": since, "until": until, "server_truncated": len(rows) > 100000, "client_receipts": len(clients), "client_without_request_id": sum(not item["request_id"] for item in clients), "duplicate_client_ids": sum(n - 1 for n in ids.values()), "client_status_counts": dict(Counter(str(item["status"]) if item["status"] is not None else "transport_unknown" for item in clients)), "missing_in_server_window": [], "ambiguous_server_ids": [], "status_mismatches": [], "matched": 0, "server_without_client_receipt": sum(len(group) for key, group in server.items() if key not in ids), "limitations": "Only recorded request IDs can be correlated. Missing rows may be outside the created_at window; transport errors do not prove provider failures."}
    for item in clients:
        request_id = item["request_id"]
        if not request_id:
            continue
        matches = server.get(request_id, [])
        if not matches:
            report["missing_in_server_window"].append(request_id)
        elif len(matches) != 1 or ids[request_id] != 1:
            report["ambiguous_server_ids"].append(request_id)
        elif item["status"] is not None and matches[0]["http_status"] != item["status"]:
            report["status_mismatches"].append(request_id)
        else:
            report["matched"] += 1
    durations = sorted(item["duration_ms"] for item in clients if item["duration_ms"] is not None)
    report["latency_ms"] = {f"p{percentile}": durations[max(0, math.ceil(len(durations) * percentile / 100) - 1)] if durations else None for percentile in (50, 95, 99)}
    report["correlation_complete"] = not any((report["server_truncated"], report["client_without_request_id"], report["duplicate_client_ids"], report["missing_in_server_window"], report["ambiguous_server_ids"], report["status_mismatches"], report["server_without_client_receipt"])) and bool(clients)
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--database", required=True, type=Path)
    parser.add_argument("--clients", required=True, type=Path)
    parser.add_argument("--since", required=True, type=int)
    parser.add_argument("--until", required=True, type=int)
    args = parser.parse_args()
    try:
        report = reconcile(args.database, args.clients, args.since, args.until)
    except (OSError, ValueError, TypeError, AttributeError, sqlite3.Error):
        print(json.dumps({"error": "Invalid receipts or unavailable read-only database; raw input suppressed."}))
        return 2
    print(json.dumps(report, indent=2))
    return 0 if report["correlation_complete"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
