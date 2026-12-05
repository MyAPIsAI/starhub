# Threshold hard failure alerts

The `threshold` mode reports node-local fault episodes, not a complete attempt
stream or a fleet-wide failure ratio. Normal attempt metadata, rating minutes,
catalog synchronization and existing protection workflows remain independent.

## Paired configuration

Configure the gateway and its actual resource container together:

```dotenv
ROUTING_HARD_FAILURE_REPORT_MODE=threshold
ROUTING_HARD_FAILURE_ALERT_ENABLED=1
ROUTING_HARD_FAILURE_THRESHOLD=5
ROUTING_HARD_FAILURE_THRESHOLD_WINDOW_SECONDS=300
ROUTING_HARD_FAILURE_STREAM_ENABLED=0
ROUTING_HARD_FAILURE_EXECUTE_ENABLED=0
ROUTING_PROTECTION_SOURCE=talen
NODE_NAME=starhub-node-1
ROUTING_HARD_FAILURE_NODES=["starhub-node-1"]
```

Use the existing private `METRIC_AUTHORIZATION` service credential and the correct
internal `RESOURCE_CATALOG_NOTIFY_URL`. The resource environment accepts its
existing complete Bearer header; the gateway accepts the raw token or that header.
Do not publish the credential or raw rendered Compose environment.

`ROUTING_HARD_FAILURE_ALERT_ENABLED` is a resource-only receiver switch. An empty
report mode preserves the old boolean switch: exact `1` selects `stream`, other
values select `off`. Explicit `off`, `stream` or `threshold` takes precedence;
an invalid explicit value never falls back to stream. Threshold is 2–100 and
its window is 1–86400 seconds. On the gateway, these two environment values seed missing database options.
Administrators can edit both under Gateway settings > Limits. Saving publishes a
new rule generation; partial streaks restart and committed incidents retain their
original rule for recovery. Mode and receiver configuration remain deployment
settings. The paired Compose deployment sets ROUTING_HARD_FAILURE_USE_GATEWAY_RULE=1
on the receiver so authenticated alerts use the gateway's validated rule. A
standalone receiver without that switch flags different rules as rule_mismatch.

The receiver must be deployed first. The shared Compose overlay supplies the
values but changing the environment file alone does not update running containers.
The example selects threshold explicitly; existing deployments are not silently
converted. No deployment is performed by this change.

## Detection and durability

The collector observes actual sent attempts in per-resource shard enqueue order.
Confirmed upstream HTTP 408, 500, 502, 503 and 504 with the upstream-failure
classification increase the streak. Other observed sent outcomes break it.
Credential/quota errors, 429, local errors, cancellation and unknown transport
endings are not counted as hard failures. Unsent skips are not attempts.

A valid current resource identity is required, including endpoint generation,
recovery epoch and policy fingerprint. Ordinary local routing resolves this from
the current catalog snapshot too. Missing identity is counted, not invented.
It conservatively invalidates partial continuity across shards; persistent
identity gaps can suppress alerts for other resources until catalog pairing is repaired.
Asynchronous task/plugin completion paths are not claimed as covered by the
common synchronous relay hook.

Eight queues of 256 observations keep HTTP handling free of this feature's SQL
and network I/O. Overflow invalidates partial streaks for that shard. Partial
streaks do not survive process restart; this avoids continuing across an unknown
success or lost outcome. An active fault episode and its immutable outbox event
commit atomically. Failed commits remain pending in bounded memory. After a
failure the shard defers new transitions and retries on its timer, with backoff
for both the shard and the failed transition (2 seconds up to 5 minutes).
A tick attempts at most four due writes and stops after a failure or after a
completed write uses up the one-second work interval. Other resources can
continue collecting samples. A pending transition keeps its original event ID;
subsequent samples for that same identity count as dropped until the write succeeds.
At shutdown the worker makes a final bounded attempt to flush pending writes;
if both persistence and the process fail before commit, that newly observed
episode can be lost. Recovery of uncommitted episodes is not guaranteed.

Repeated failures within an active episode do not create repeated events.
A confirmed success must have started after the latest observed hard failure
(and, for restored episodes, collector startup) to close it.
Queue loss, missing resource identity or invalid facts also establish a fresh
recovery barrier, so a pre-gap success cannot close the episode.
Committed active episodes reload after restart. A late pre-fault success, silence
or the passage of time never marks the resource healthy.

The sender uses an independent outbox, at most 16 due events per pass, a bounded
work interval, HTTP timeout and exponential retry up to 300 seconds. The same
event ID and payload are retried. Acknowledgements validate ID, acceptance and
disposition. Pending storage is capped at 10000 events and 64 MiB; unresolved
events are not pruned. Delivered events and closed gateway states retire after
seven days. Capacity failure is visible and cannot be treated as success.

## Resource contract and observability

`POST /internal/routing/hard-failure-alerts` requires the service Bearer credential,
the matching node header, source and node roster, known fields and a body no
larger than 64 KiB. `hard-failure-streak-v1` uses Unix millisecond timestamps,
bounded proof metadata, an episode ID and immutable sequence 1/2 raised/recovered
events. Unknown fields, changed content under the same ID, invalid evidence and
oversized input are rejected without retaining arbitrary request content.

The resource stores diagnostic incidents and informational events. It does not
change `ResourceProtection`, increment its epoch, override manual protection or
disable a route. A recovery received before its raised event creates a closed
episode; the late raised event cannot reopen it. Wrong resource generation or
epoch is recorded as stale. Receivers that enforce a local preferred rule record
a raised event under a different valid rule as `rule_mismatch`.
These dispositions are not proof of a current healthy resource.

`GET /api/routing/hard-failure-alerts` uses the existing authenticated snapshot
view permission and returns at most 64 incident summaries. The existing recent
events view receives `HARD_FAILURE_THRESHOLD_RAISED` and
`HARD_FAILURE_THRESHOLD_RECOVERED`. No new management page is included.

Gateway administrator telemetry includes `telemetry.hard_failure_alerts`: readiness,
observations, loss, missing identity, persistence errors, raised/recovered counts,
queue depth, pending deliveries and delivery failures. Queue counters are process
local; persisted outbox counts use a five-second read cache. Readiness is not proof
that the receiver has acknowledged an event.

Resource incidents are capped at 50000 and receipts at 100000, reserving two
receipt slots per incident so new raises cannot starve existing recoveries.
They follow the existing history
retention schedule. Closed, stale or mismatched episodes can retire, while active
incidents remain. A monotonic retirement fence rejects old replay as `expired`
without reopening deleted incidents. Delayed recovery of a retained episode
remains accepted even when its event predates that fence.
Silence is not a heartbeat and does not prove
that all gateway replicas are operating or that there are no faults elsewhere.

## Legacy backlog and rollout verification

Threshold does not enqueue old stream terminals/watermarks and does not send the
legacy ordered backlog. It does not delete, renumber, rewrite or mark those old
events delivered. Legacy hard-failure rows with sequence zero are paused too;
they still need separate contract review and are not converted into new alerts.

Before rollout, audit the old stream and decide its separate retention/replay
policy. Keep real gateway and resource image revisions/digests. Use paired
preflight, then verify no normal hard-failure traffic, one threshold episode,
duplicate-safe retry, one fresh recovery and unchanged billing, scoring and logs.
Mixed stream/threshold replicas are different evidence scopes and must not be
merged into one claimed complete fleet stream.
