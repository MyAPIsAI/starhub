"""Read-only audit of cancelled requests that entered provider failure telemetry."""

import argparse
import datetime
import json
from pathlib import Path
import sqlite3


def audit(path, since, until, limit=10000):
    if since < 0 or until <= since or not 1 <= limit <= 100000:
        raise ValueError("invalid audit window or row limit")
    database = sqlite3.connect(Path(path).resolve().as_uri() + "?mode=ro", uri=True)
    database.row_factory = sqlite3.Row
    database.execute("PRAGMA query_only=ON")
    database.execute("BEGIN")
    try:
        rows = database.execute(
            "SELECT p.id,p.minute,p.payload,l.request_id FROM production_attempt_records p "
            "JOIN logs l ON l.request_id=p.request_id WHERE l.status=3 AND p.sent=1 "
            "AND p.minute>=? AND p.minute<? ORDER BY p.minute,p.id LIMIT ?",
            (since // 60 * 60, ((until + 59) // 60) * 60, limit + 1),
        ).fetchall()
        result = {"schema": 1, "since": since, "until": until, "read_only": True,
                  "truncated": len(rows) > limit, "invalid_records": 0, "candidates": []}
        for row in rows[:limit]:
            try:
                payload = json.loads(row["payload"])
                channel = int(payload["channel_id"])
                ended = int(payload["ended_at"]) // 1000
                if not since <= ended < until:
                    continue
                if payload.get("outcome") != "failure" or payload.get("status") != 0:
                    continue
            except (ValueError, TypeError, KeyError):
                result["invalid_records"] += 1
                continue
            events = database.execute(
                "SELECT COUNT(*) FROM upstream_events WHERE request_id=? AND channel_id=? "
                "AND kind='attempt' AND class='client_disconnected' AND sent=1",
                (row["request_id"], channel),
            ).fetchone()[0]
            if not events:
                continue
            result["candidates"].append({"attempt_id": row["id"], "request_id": row["request_id"],
                                         "channel_id": channel, "minute": row["minute"],
                                         "cancel_event_count": events,
                                         "requires_review": True,
                                         "reason": "cancelled_request_with_failure_metadata"})
        result["candidate_count"] = len(result["candidates"])
        result["correction_applied"] = False
        return result
    finally:
        database.rollback()
        database.close()


def timestamp(value):
    try:
        return int(value)
    except ValueError:
        parsed = datetime.datetime.fromisoformat(value.replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            raise argparse.ArgumentTypeError("timestamp must include a timezone")
        return int(parsed.timestamp())


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--database", required=True)
    parser.add_argument("--since", required=True, type=timestamp)
    parser.add_argument("--until", required=True, type=timestamp)
    parser.add_argument("--limit", default=10000, type=int)
    args = parser.parse_args()
    print(json.dumps(audit(args.database, args.since, args.until, args.limit), indent=2))
