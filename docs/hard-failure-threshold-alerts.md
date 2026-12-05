# Threshold hard failure alerts

The `threshold` mode reports node-local fault episodes, not a complete attempt
stream or a fleet-wide failure ratio. Normal attempt metadata, rating minutes,
catalog synchronization and existing protection workflows remain independent.

## Paired configuration

Open **Gateway settings > Limits > Hard failure alerts** to change the failure
count (2–100) and window (1–86400 seconds). The code defaults to five consecutive
failures within 300 seconds. New replicas load the saved database options.
Saving publishes both settings together; partial streaks restart and committed
incidents retain their original rule for recovery.

With a configured resource destination, the gateway defaults to threshold
reporting. Without a destination, an unconfigured gateway stays off. The
resource receiver authenticates the service credential and checks the expected
gateway identity from its existing `NODE_NAME`. The paired Compose overlay
passes the same node name to both services. New threshold alerts use that name
for both source and node, and send the matching `X-Protection-Node` header.
The receiver validates all three values against its expected node. Threshold
reporting needs no node roster. This pair represents one gateway node.
The receiver accepts legacy v1 alerts from the original protection source
and the same expected node, allowing immutable retries during upgrades.

**Upgrading an existing pair.** Upgrade the receiver before the gateway.
The receiver must receive the gateway's existing `NODE_NAME`. The new gateway
retains the original source, contract, event ID and payload for old queued
events. It loads legacy active episodes under the new node lookup identity,
then emits recovery with the original episode identity. New episodes use v2.
Rule fingerprints and event ID hashing retain their v1 namespace for replay
compatibility. An overlapping legacy and v2 active identity stops collection
with a visible error and requires investigation.
Previously saved gateway limits take precedence over the code defaults.
Compose interpolation only passes variables referenced by its service
definition. Before recreating a deployment that intentionally uses off, the
legacy stream, or a receiver pinned to its own rule, preserve its explicit
container environment using a service-specific Compose override. A setting
left only in the old project's .env file will no longer be forwarded. For off,
pass `ROUTING_HARD_FAILURE_REPORT_MODE=off` to both services. For stream, pass
the original mode, detector, contract, node roster, window and lateness
settings to their respective services. Keep the existing databases and review
the old pending queue before resuming stream delivery. The standard pair
needs no hard-failure mode, enable, threshold or window environment settings.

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
the matching source, node and node header, known fields and a body no
larger than 64 KiB. `hard-failure-streak-v2` uses Unix millisecond timestamps,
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
