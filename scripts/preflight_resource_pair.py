"""Read-only inspection of the actual gateway and receiver containers."""
import argparse
import json
import re
import subprocess
import unicodedata
from pathlib import Path
from urllib.parse import urlsplit


def environment(container):
    return dict(item.split("=", 1) for item in container.get("Config", {}).get("Env", []) if "=" in item)


def inspect_pair(gateway, receiver):
    sender, target = environment(gateway), environment(receiver)
    checks = []

    def check(name, passed):
        checks.append({"check": name, "passed": bool(passed)})

    enabled = lambda value: value == "1"
    check("gateway_running", gateway.get("State", {}).get("Running"))
    check("receiver_running", receiver.get("State", {}).get("Running"))
    legacy = sender.get("ROUTING_HARD_FAILURE_STREAM_ENABLED")
    default_mode = "stream" if enabled(legacy) else "off"
    if not legacy and sender.get("RESOURCE_CATALOG_NOTIFY_URL"):
        default_mode = "threshold"
    mode = sender.get("ROUTING_HARD_FAILURE_REPORT_MODE") or default_mode
    check("sender_enabled", mode in ("stream", "threshold"))
    if mode == "threshold":
        receiver_mode = target.get("ROUTING_HARD_FAILURE_REPORT_MODE")
        flag = target.get("ROUTING_HARD_FAILURE_ALERT_ENABLED")
        legacy_only = not receiver_mode and not flag and enabled(target.get("ROUTING_HARD_FAILURE_DETECT_ENABLED"))
        check("receiver_mode", (not receiver_mode or receiver_mode == "threshold") and not legacy_only)
        check("receiver_alert_enabled", not flag or enabled(flag))

        node = sender.get("NODE_NAME", "")
        valid_node = (bool(node) and node == node.strip() and len(node.encode("utf-8")) <= 128
                      and all(unicodedata.category(ch) != "Cc" for ch in node))
        check("node_matches", valid_node and node == target.get("NODE_NAME"))

        def rule(env):
            try:
                raw = [env.get("ROUTING_HARD_FAILURE_THRESHOLD", "5"), env.get("ROUTING_HARD_FAILURE_THRESHOLD_WINDOW_SECONDS", "300")]
                raw = [value or default for value, default in zip(raw, ("5", "300"))]
                if any(not re.fullmatch(r"[+-]?[0-9]+", value) for value in raw):
                    return None
                count, window = map(int, raw)
                return (count, window) if 2 <= count <= 100 and 1 <= window <= 86400 else None
            except (ValueError, TypeError):
                return None

        use_gateway_rule = target.get("ROUTING_HARD_FAILURE_USE_GATEWAY_RULE", "") in ("", "1")
        check("threshold_rule_matches", rule(sender) is not None and (use_gateway_rule or rule(sender) == rule(target)))
        token = lambda env: str(env.get("METRIC_AUTHORIZATION", "")).strip().removeprefix("Bearer ").strip()
        check("service_credential_matches", bool(token(sender)) and token(sender) == token(target))
    else:
        check("source_matches", bool(sender.get("ROUTING_PROTECTION_SOURCE")) and sender.get("ROUTING_PROTECTION_SOURCE") == target.get("ROUTING_PROTECTION_SOURCE"))
        try:
            nodes = json.loads(target.get("ROUTING_HARD_FAILURE_NODES", "[]"))
        except (ValueError, TypeError):
            nodes = []
        check("node_allowed", isinstance(nodes, list) and bool(sender.get("NODE_NAME")) and sender.get("NODE_NAME") in nodes)
        check("receiver_detector_enabled", enabled(target.get("ROUTING_HARD_FAILURE_DETECT_ENABLED")) and target.get("ROUTING_HARD_FAILURE_REPORT_MODE") not in ("off", "threshold"))
        check("receiver_contract", target.get("ROUTING_HARD_FAILURE_CONTRACT") == "attempt-http-v1")
        check("receiver_window", target.get("ROUTING_HARD_FAILURE_WINDOW_SECONDS") == "1800")
        try:
            lateness = int(target.get("ROUTING_HARD_FAILURE_LATENESS_SECONDS", "0"))
        except (ValueError, TypeError):
            lateness = 0
        check("receiver_lateness", 1 <= lateness <= 300)
    check("observation_only", not enabled(target.get("ROUTING_HARD_FAILURE_EXECUTE_ENABLED")))
    check("observation_v2_paired", enabled(sender.get("ROUTING_OBSERVATION_V2_ENABLED")) and enabled(target.get("ROUTING_OBSERVATION_V2_ENABLED")))
    networks = lambda item: item.get("NetworkSettings", {}).get("Networks", {})
    shared = set(networks(gateway)) & set(networks(receiver))
    aliases = {receiver.get("Name", "").lstrip("/")}
    for name in shared:
        aliases.update(networks(receiver)[name].get("Aliases") or [])
        aliases.add(networks(receiver)[name].get("IPAddress", ""))
    try:
        hostname = urlsplit(sender.get("RESOURCE_CATALOG_NOTIFY_URL", "")).hostname
    except ValueError:
        hostname = None
    check("receiver_is_actual_notify_target", bool(shared) and hostname in aliases)
    revisions = []
    for name, container in (("gateway", gateway), ("receiver", receiver)):
        revision = (container.get("Config", {}).get("Labels") or {}).get("org.opencontainers.image.revision", "")
        valid = bool(re.fullmatch(r"[a-fA-F0-9]{40,64}", revision))
        check(name + "_revision_known", valid)
        revisions.append({"component": name, "revision": revision if valid else "unknown"})
    return {"schema": 1, "read_only": True, "mode": mode, "ready": all(item["passed"] for item in checks), "checks": checks, "revisions": revisions, "acceptance": "Configuration inspection does not prove receiver acknowledgements or queue recovery."}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--gateway", default="starhub-starhub-1")
    parser.add_argument("--receiver", default="starhub-resource-1")
    parser.add_argument("--fixture", type=Path, help="Offline docker inspect JSON with exactly two containers")
    args = parser.parse_args()
    try:
        if args.fixture:
            if args.fixture.stat().st_size > 4 << 20:
                raise ValueError()
            containers = json.loads(args.fixture.read_text(encoding="utf-8"))
        else:
            result = subprocess.run(["docker", "inspect", args.gateway, args.receiver], capture_output=True, timeout=20, check=True)
            if len(result.stdout) > 4 << 20:
                raise ValueError()
            containers = json.loads(result.stdout)
        if not isinstance(containers, list) or len(containers) != 2:
            raise ValueError()
        report = inspect_pair(*containers)
    except (OSError, ValueError, TypeError, AttributeError, subprocess.SubprocessError):
        print(json.dumps({"ready": False, "error": "Container inspection unavailable or invalid; raw environment suppressed."}))
        return 2
    print(json.dumps(report, indent=2))
    return 0 if report["ready"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
