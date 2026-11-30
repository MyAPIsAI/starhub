# Native Gemini catalog

`GET /v1beta/models` and `GET /v1beta/models/{publicModelID}` accept `x-goog-api-key` or `Authorization: Bearer` using the existing customer API key authorization. They are read-only: an exhausted generation quota does not prevent discovery, but disabled/expired keys, IP restrictions, owner status and group access remain enforced. API keys in query strings are not accepted.

The list response uses `models` and optional `nextPageToken`; entries contain `name: "models/<publicModelID>"`, `baseModelId`, `displayName` and `supportedGenerationMethods`. Only `generateContent` and `streamGenerateContent` are advertised. Configured descriptions and explicit input/output token limits are included when known. Provider model versions, default sampling settings and token limits are not guessed.

The catalog intersects token model limits, admitted groups, deployment-region policy, enabled native Gemini channels, model group restrictions and active publication permissions. OpenAI-only models and revoked resource publications are excluded. A get request outside that same catalog returns a native 404 without exposing another scope's metadata. No upstream request, generation charge or usage log is produced.

`pageSize` defaults to 50; zero uses the default, values above 1000 are capped at 1000, and negative/non-integer or repeated parameters are rejected. Pass `nextPageToken` as `pageToken` with the same page size. The cursor records the last public model and page size; each page re-evaluates authorization and current catalog state. It is not a stable snapshot across catalog edits. Unknown models may disappear between pages. Token alteration cannot grant additional access.

The response field names and pagination follow the [official Gemini listing contract](https://aistudio.google.com/api-reference/models/list-models). Gateway aliases do not provide a verified provider `version`, so that field is omitted. `internal/router/gemini_catalog_test.go` exercises the actual route table, native errors, read-only quota, pagination, private cache headers and scope isolation; `model/gemini_catalog_test.go` verifies publication revocation.
