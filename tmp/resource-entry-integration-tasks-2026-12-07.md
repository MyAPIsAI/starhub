# Resource entry integration tasks

The original analysis is preserved verbatim in `resource-entry-integration-analysis-2026-12-07.md`.

Implementation scope: consume the resource managed catalog in StarHub, preserve explicit publication, and never silently discard unsupported routing or connection semantics. No remote deployment or changes to the sibling resource repository.

1. [x] Preserve the analysis and record the implementation plan.
2. [x] Define and validate the export contract, provider mappings, and import conversion.
3. [x] Implement transactional, source-owned imports, credential storage, revision replay protection, and safe reconciliation into the existing publication workflow.
4. [x] Add authenticated manual pull, optional background reconciliation, configuration, and deployment documentation.
5. [x] Add integration coverage, run build/vet/tests, and review bugs and risks; fix findings before the final local commit.

Each task is implemented sequentially and committed locally with an English commit message. Validation and remaining limitations are recorded below as work progresses.

## Execution log

- Started from a clean working tree. Read repository AGENTS.md. No live deployment actions are authorized or planned.
- Task 1: saved the previous response verbatim as Markdown and recorded five sequential tasks. The requested documents are force-added because `tmp/` is ignored by this repository.
- Task 2: added the schema 1 contract, seven explicit provider mappings, endpoint/capability conversion, deterministic resource identities, generation propagation, and fail-closed validation. Nonzero resource limits and unsupported connection options are rejected rather than lost. Imported placements start disabled. Added Ark to the existing advanced publication protocol checks. Targeted contract, advanced gateway, and directory tests passed.
- Task 3: added atomic imports, encrypted local channels, durable external-to-local mappings, source/revision/digest checks, local configuration conflict detection, and safe archive/restore. Local operational disables survive synchronization. Changed configurations revoke publication; unchanged imports preserve it. Source resource groups constrain placements and publication. SQLite tests passed for all seven providers through publication, exact upstream aliases/groups, encryption, rotation, archive/restore, rollback injection, concurrent replay, and empty group scopes.
- Task 4: added administrator-only status/manual pull endpoints, optional startup/periodic imports, bounded HTTP reads without redirects, two stable export observations, strict JSON parsing, and sanitized errors. Added validated environment configuration, paired Compose wiring and deployment/operation documentation. Configuration, service HTTP/security and Compose tests passed. No remote services were changed.
- Task 5: added actual-router end-to-end coverage, pinned importer-owned inventory against competing writers, supported official default base URLs, preserved explicit empty group scopes, projected published upstream aliases into the outgoing catalog, and resolved imported aliases/groups for registered-channel probes. Added successful-check freshness independently from configuration revisions. The final targeted suite, build, vet, and full Go suite passed. Review findings, supported limits and remaining integration risks are documented in `resource-entry-integration-review-2026-12-07.md`.

## Final verification

- `go build ./...` — passed; `resource-entry-integration-build-final.log`.
- `go vet ./...` — passed; `resource-entry-integration-vet-final.log`.
- `go test ./... -count=1 -timeout 20m -p 2` — all packages passed; `resource-entry-integration-test-final.log`.
- Targeted contract/import/HTTP/authorization/publication/relay/probe tests passed; `resource-entry-integration-targeted.log` and `resource-entry-integration-alias-tests.log`.
- The first full run used a 10-minute package timeout. Controller reached that limit without a recorded assertion failure; the final run above completed successfully with the final code and a longer timeout.
- `git diff --check` and the staged equivalent passed. Changes are committed locally only; no push, deployment, restart or sibling repository edits were performed.
