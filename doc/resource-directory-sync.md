# Resource directory synchronization v1

This contract imports complete inventory from a resource platform. It is independent of the scoring/protection snapshots accepted at `POST /api/metric/runtime/summary`. Scoring `items` never supply missing inventory metadata.

## Request

`POST /api/resource-platform/inventory/snapshots`, `Content-Type: application/json`, `Authorization: Bearer <resource service credential>`.

Use the dedicated, rotatable resource credential (bootstrapped by `METRIC_AUTHORIZATION`). Customer API keys and browser sessions cannot authorize this endpoint. An optional `RESOURCE_DIRECTORY_SOURCE` pins the permitted source before the first push. Otherwise the first successful automatic receipt pins it. Source changes require an explicit migration; replaying under another source cannot take ownership.

The strict request contains `schema: "resource_directory_v1"`, `source`, `checksum`, and `snapshot`. Unknown fields, including embedded credentials, are rejected. The body is limited to 1 MiB plus 4096 bytes for its envelope; serialized inventory itself is limited to 1 MiB.

The snapshot uses the existing `model.ResourceSnapshot` contract:

```json
{
  "id": "directory-20261130-001",
  "sequence": 1,
  "publishedAt": "2026-11-30T01:00:00Z",
  "receivedAt": "",
  "source": "resource-platform-production",
  "channels": [{"id":"supplier-1","name":"Supplier","provider":"Provider","enabled":true}],
  "instances": [{
    "id":"supplier-1:model-1:t10","channelId":"supplier-1",
    "upstreamModel":"gpt-4o","canonicalModel":"gpt-4o",
    "protocols":["OpenAI"],"capabilities":["text"],
    "contextLength":128000,"region":"","status":"available","latencyMs":0
  }]
}
```

Envelope source must equal snapshot source. IDs are stable opaque identifiers; suppliers are explicitly bound to gateway channels during publication. Do not infer that matching numeric IDs prove a binding. Sequence is an integer from 1 to 9007199254740991, strictly increasing across imports, including an existing manual inventory. New versions use a new snapshot ID and a later publication timestamp. Publication more than one minute in the future is rejected. Arrays are mandatory; send empty arrays for an empty inventory. Protocols are `OpenAI`, `Anthropic`, `Gemini`; capabilities follow the existing resource catalog validator. No capability, protocol or region is inferred from scoring evidence.

## Checksum

The normative implementation is `model.ResourceDirectoryPush.ContentChecksum()` in `model/resource_directory_sync.go`. Set `snapshot.receivedAt` to the empty string, marshal the typed object `{schema,source,snapshot}` with Go `encoding/json`, hash those bytes using SHA-256, and prefix its lowercase hexadecimal digest with `sha256:`. Typed field order is significant; array order is retained. All fields in the snapshot, channel and instance types are included even when empty. Go JSON string escaping is used. The inbound JSON object key order does not affect verification because the receiver decodes the typed object first. The checksum field itself is excluded.

Publishers written in Go can construct `model.ResourceDirectoryPush`, assign `push.Checksum = push.ContentChecksum()`, and marshal it. Publishers in other languages should use the typed field order and escaping above, with a fixture produced by that function as a compatibility check. Gateway receive time is assigned locally and cannot change the checksum or refresh a duplicate receipt.

## Receipt and authorization

A successful response is `{success:true,data:{receipt,duplicate,published:false}}`. The durable receipt contains schema, source, snapshot ID, sequence, checksum, resource revision, receive/publication times and `scope: "database_inventory"`. Directory and receipt commit in one database transaction. A duplicate of the last accepted automatic version returns the original receipt without changing catalog revision, mapping, receive time or publication. This is a historical acknowledgement; it does not promise that no later administrator action changed the inventory or publication.

Old versions, a reused ID at a newer sequence, and conflicting content at the same sequence return 409. Invalid envelopes, checksums and metadata return 400; oversized bodies return 413. Database failures return 500 without a partial import. A source mismatch against configuration returns 400; a change from the pinned source returns 409.

Unchanged resource identities keep their mappings. New resources are disabled and unmapped. Changes revoke affected managed gateway publication; changed model/channel identities and retired resources are disabled. Removed resources lose placements. A first automatic adoption from a different manual source revokes prior managed publications and disables existing placements, so matching opaque IDs cannot inherit authorization. Import never publishes or restores a revoked publication. An administrator must review mapping, bindings and the current publication digest before publishing.

## Process loading and deployment acceptance

Routing snapshots commit independently. Each gateway process validates and reloads durable routing state every five seconds, retaining its last valid state on corruption or rollback. A cold process cannot open its startup gate from a stored snapshot older than three minutes; it waits for fresh synchronization from the publisher. Administrative routing status distinguishes database receipt, serving-process loaded version, recent per-process heartbeats, current inventory and the last automatic inventory receipt. A receive acknowledgement or a list of recent heartbeats does not establish that every deployed process is synchronized.

`go test ./e2e -run TestReportDirectoryReceptionPublicationRelayAndLedger` runs an isolated local publisher-to-gateway test with a mock upstream, a real published route, persisted request provenance and ledger verification. Model tests cover concurrent duplicates, immutable receipts, ownership, out-of-order versions, new-resource authorization, identity revocation and rollback on receipt failure. These checks do not replace deployment acceptance: both the actual 3008 and 3009 services must implement this contract and correlate the same directory version, publication receipt, request trace and ledger entry.
