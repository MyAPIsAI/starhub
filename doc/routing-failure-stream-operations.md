# Routing failure stream operations

The gateway producer and the resource receiver must be enabled as a pair.
The resource receiver rejects the stream with HTTP 503 when hard-failure
detection is disabled. A healthy `/api/health` does not validate this contract.

The gateway defaults `ROUTING_HARD_FAILURE_STREAM_ENABLED` to disabled when the
variable is absent or empty. Paired Compose deployments also default it to `0`.
This pauses both gateway stream production and delivery without deleting
queued events. Catalog notifications, snapshots and ordinary protection events
remain independent. Setting `RESOURCE_CATALOG_NOTIFY_URL` alone does not enable
this stream. Set `1` to opt in after configuring the receiver; the resource URL
must also be present. Every other value leaves production and delivery disabled.
Existing deployments that need this stream must now explicitly set `1`.

Before enabling the stream, configure the resource receiver with detection,
the `attempt-http-v1` contract, the exact gateway node roster and an agreed
lateness budget. The receiver's execution switch is separate: do not enable
automatic routing actions merely to make event ingestion succeed. Follow the
resource project's deployment instructions for the complete contract.

For the deployment audited on 2026-12-03, the receiver has none of the
`ROUTING_HARD_FAILURE_*` detection settings. The gateway therefore needs a
pause until the detection contract is intentionally configured. The default-off
gateway behavior provides this pause without requiring a deployment variable.

Before a rollout, take a consistent SQLite backup and preserve the current
image and configuration. Pausing does not repair or remove the existing backlog.
Once both sides agree, drain the original ordered queue using its existing
event IDs, retaining receiver acknowledgement checks and retry backoff. Do not
skip an old stream, delete pending rows, or fabricate acknowledgements.
If the receiver cannot accept historical evidence, agree on an explicit stream
retirement and audit procedure before changing persisted data.

Validate the resulting deployment with read-only status and logs first. Verify
that pending counts stop growing when paused, or decrease through acknowledged
delivery when enabled. A local code fix alone is not evidence of deployment.

The administrator routing-status endpoint includes `failure_delivery` with
`enabled`, `state`, `pending`, `failed`, oldest pending age, head retry metadata
and last delivery time. `paused` explicitly means retained events are not being
sent; it is not an ingestion success. The worker checks delivery health every
30 seconds and throttles repeated alerts to five minutes. Monitoring reads do
not send webhooks. A restored receiver drains batches of at most 64 in original
order; each batch acknowledgement or backoff is persisted with one update.
