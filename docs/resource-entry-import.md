# Importing the resource managed catalog

StarHub can pull the sibling resource platform's schema 1 managed-catalog export.
This is separate from the legacy `POST /api/resource-entries` model-append flow.
The importer runs in StarHub; the resource UI and database remain authoritative
for source connection settings and resource definitions.

## Configuration

Configure resource with a new private `CATALOG_EXPORT_TOKEN` (at least 24
characters). Keep `/internal/catalog-entry/export` reachable only over the
trusted service network or authenticated TLS. The response contains plaintext
upstream keys in transit. Do not save or log the response body.

Configure StarHub with:

```dotenv
RESOURCE_ENTRY_IMPORT_URL=http://starhub-resource:3001
RESOURCE_ENTRY_IMPORT_TOKEN=<the resource CATALOG_EXPORT_TOKEN>
RESOURCE_ENTRY_IMPORT_SOURCE=primary
RESOURCE_ENTRY_IMPORT_INTERVAL=0
RESOURCE_ENTRY_IMPORT_TIMEOUT=30s
```

The export token is separate from `METRIC_AUTHORIZATION`. `SOURCE` is a stable
name using 1–64 ASCII letters, digits, underscores or hyphens. Changing it after
an import is rejected. The URL is a resource base URL, without query, fragment
or user information; the export path is appended by StarHub.

Leave URL and token empty to disable imports. Interval `0` permits manual pulls
only. A duration from `1m` to `24h` enables a pull on startup and periodic pulls.
Timeout is the total budget for both HTTP reads and the database transaction,
from `1s` to `2m`. Environment changes require a process restart.

The paired Compose override passes these settings to StarHub and sets resource's
`CATALOG_EXPORT_TOKEN` from the same import token. Both applications need an image
containing their managed-catalog implementation. No containers are changed by
editing this repository.

## Manual operation and publication

Using an administrator/root browser session:

- `GET /api/resource/entry-import` reports configuration readiness, the last
  committed revision, import time, last successful check time (`checked_at`),
  and source-to-local channel bindings. It
  returns no keys, connection URLs or export tokens.
- `POST /api/resource/entry-import` with JSON `{}` performs one pull. Arbitrary
  URLs, tokens and import bodies cannot be supplied through this endpoint.
  The write is audited by the existing administrator audit middleware.

A successful receipt includes `bindings`, `resource_revision`, `channel_revision`,
`duplicate`, and `published: false`. The import creates encrypted local channels
with inactive Resource Gateway ownership markers. Resource placements start
disabled and contain the source's public model and effective groups.

Use the existing resource inventory console/APIs to enable the desired
placements, then preview and commit a resource publication with the receipt's
bindings. Resource groups can be narrowed locally but cannot be expanded beyond
the imported source scope. Existing model metadata and billing prices are not
overwritten. Configure local group prices, model pricing, user/token permissions,
and any required resource routing snapshots before serving customer traffic.
Import, publication, a successful probe and commercial routing admission remain
separate operations.

## Reconciliation behavior

- Local IDs are allocated independently. Source channel 100000 does not overwrite
  local channel 100000. Durable mappings retain local IDs across archive/restore.
  Resource's existing comparison screen still compares original channel IDs and
  provider codes directly. It does not consume these mappings; use StarHub's
  import bindings/status for reconciliation until that resource-side screen is
  adapted. Historical metrics are not reassigned to new local IDs.
- Only one managed-catalog source owns the resource inventory. Initial import
  refuses an existing inventory owned by another producer. No automatic adoption
  or destructive reset endpoint is provided. Once initialized, manual inventory
  replacement and the legacy directory push endpoint reject replacement attempts;
  placements and the normal publication workflow remain available.
- Imports are atomic, including channels, encrypted credentials, mappings,
  inventory, placements and the committed revision. Errors roll back all writes.
- Older revisions and changed content at the same revision are rejected.
  Identical repeated imports preserve current publications and local operational
  disables. Two consecutive exports must agree, excluding response timestamps,
  to reduce exposure to the upstream export's separate database reads.
- Changes to a channel's managed configuration, credentials or resources revoke
  its existing publication. New/changed resource identities or groups require
  placement review. Credentials are not an authorization grant.
- A channel absent from the full export is archived locally: routing is revoked,
  the channel is disabled and its stored keys are cleared. Historical mappings
  and publication receipts remain. Restoration stages the same local channel
  without automatically restoring routing.
- Locally edited source-owned connection/model fields, deleted channels or
  released/rebound ownership cause conflicts instead of being overwritten.
  Restore the source-controlled fields/ownership using normal administrative
  procedures before retrying. Operational status, priority, weight, counters and
  per-key failure state remain local; a changed upstream enable/disable decision
  is applied on the next new source revision.
- Export/network/database errors preserve the last committed state. There is no
  automatic expiry of an already published configuration on import failure;
  monitor synchronization and revoke a publication if freshness is required.
  Unchanged successful pulls refresh `checked_at` without changing catalog or
  channel revisions, so monitoring can distinguish a quiet catalog from failures.

## Supported schema 1 subset

| Resource provider code | StarHub provider code | Provider |
|---|---|---|
| 1 | 1 | OpenAI compatible |
| 3 | 3 | Azure OpenAI (deployment-based chat) |
| 14 | 14 | Anthropic |
| 24 | 25 | Gemini |
| 25 | 24 | Moonshot |
| 26 | 26 | Zhipu |
| 43 | 45 | DeepSeek |
| 45 | 32 | Ark |

Random key selection is preserved. Resource `polling` becomes StarHub
`round_robin`. Only enabled, decryptable, unique single-line keys are imported;
an export with nonzero `keyErrors` is rejected in full. Source endpoint/resource
generations are retained for publication invalidation. DeepSeek's API prefix
is adapted to StarHub's adaptor path construction. An empty base URL uses the
matching resource provider's official default, rather than a different local
provider's default.

Published upstream aliases are included in StarHub's outgoing platform catalog.
Registered-channel diagnostic probes use the imported upstream model and its
resource groups. Diagnostic probes do not change publication or billing.

Native chat endpoints are accepted for each supported provider. OpenAI and Ark
also accept Responses, embeddings and image generation; OpenAI also accepts
rerank. Capabilities are limited to those exported endpoint families. Unsupported
or mixed protocol declarations are rejected, rather than inferred from names.

The importer explicitly rejects unsupported provider types, special Coding Plan
base identifiers, multiline credentials, organization/proxy settings and API
versions on non-Azure channels,
nonempty header/parameter overrides, and nonzero max-output/RPM/TPM/concurrency
limits. These semantics need dedicated adaptor or enforcement support before
they can be accepted. An unsupported channel/resource rejects the entire export;
it is never partially imported. Validation also enforces the existing inventory
limits (500 channels, 10000 resources, 1 MiB converted inventory), field lengths,
and an 8 MiB export limit. Unknown JSON fields are rejected so schema additions
cannot silently lose configuration.

Azure accepts `apiVersion`, defaults an empty value to `2025-04-01-preview`, and
stores the effective version on the local channel. It requires a resource root
URL and API Key, uses the resource's `upstreamModel` as the Azure deployment name,
and accepts only the `openai` chat endpoint family. A version change revokes the
old publication and requires explicit republication. Other unsupported options
and limits still reject the complete export. See [Azure channel support](azure-openai.md).

## Failure responses

| Status | Meaning |
|---|---|
| 400 | Unsupported/invalid source configuration or invalid manual request |
| 401/403 | Missing administrator session or insufficient role |
| 409 | Source/revision/ownership conflict or local edits |
| 502 | Export HTTP error, redirect, invalid/oversized JSON, or unstable reads |
| 503 | Import URL/token configuration is missing or invalid |
| 500 | Local persistence failed |

Errors, worker logs, API responses and status output do not contain export bodies
or upstream credentials. The worker logs failure categories; the manual endpoint
returns a more specific validation/conflict message. Never turn on HTTP body
logging for the export endpoint.
