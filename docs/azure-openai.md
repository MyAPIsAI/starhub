# Azure OpenAI channels

StarHub channel type `3` supports Azure's deployment-based Chat Completions API
using an API Key and a date-based API version. Both JSON and SSE streaming chat
responses use the existing OpenAI response and usage processing.

## Manual configuration

In channel management, choose **Azure OpenAI** and configure:

- **Resource URL:** the resource root, such as `https://example.openai.azure.com`.
  A trailing `/openai` is normalized away. Deployment paths, query strings,
  credentials in the URL and the v1 API prefix are not accepted. A custom proxy
  root is allowed under the existing address rules.
- **API Key:** the Azure resource key. Existing encrypted storage and multi-key
  selection apply. Authentication uses `api-key`, not a Bearer API Key.
  Azure inference and probe requests do not follow HTTP redirects.
- **Deployment names:** the exact Azure deployment identifiers. Model discovery
  is unavailable for this channel type; enter deployments manually.
- **API version:** a date version, optionally ending in `-preview`. An empty value
  defaults to `2025-04-01-preview` and the effective value is saved. This default
  matches resource's entry form; it is not a claim that every deployment or
  region accepts that version or every OpenAI request parameter.

The channel administration API uses `api_version`. Updates that omit this field
preserve the saved version. Switching away from Azure clears its saved version
when the field is omitted; clients should not send a nonempty Azure version for
another channel type.

Clients call StarHub's `/v1/chat/completions`. StarHub sends requests to:

```text
{resource-root}/openai/deployments/{deployment}/chat/completions?api-version={version}
```

## Resource entry imports

The managed catalog schema remains version 1. Source type `3` and `apiVersion`
are converted into the Azure channel and `api_version`. The resource's public
model name remains the authorization and pricing identity; `upstreamModel`
selects the deployment for the request path and body. Imported channels remain
staged until an administrator enables placements and explicitly publishes them.

Import revisions remain atomic and idempotent. Unsupported options or endpoints
reject the entire import and preserve the last committed configuration. Change
imported connection fields at the source; local edits can cause a synchronization
conflict under the existing ownership rules.

Version changes invalidate saved protocol results and observations, change the
connection identity used by protection and stale-probe checks, and revoke the
dependent resource publication. Review and publish again before serving traffic.
Non-Azure channels retain their previous fingerprint and generation algorithms.

## Scope and verification

Native and explicit **OpenAI** chat probes retain Azure's URL and authentication.
Other protocol probes and non-chat endpoint modes are unsupported. Responses,
embeddings, images, audio, rerank, realtime, video tasks, Microsoft Entra ID token
management and the newer v1 API are not enabled by this implementation.

Automated coverage uses local HTTP upstreams and isolated SQLite databases. It
checks deployment aliases, independent concurrent API versions, authentication,
SSE usage and failures, configuration changes, import rollback, explicit
publication and revocation, and legacy schema compatibility. Browser checks
cover create/edit/version persistence and multilingual responsive layouts.

Real Azure resource availability, deployment-specific parameters, supported API
versions and credentials still require a live test in the intended environment.
An Azure 400 is not silently retried after stripping request parameters.

Protocol reference: [Microsoft Azure REST authentication and versioning](https://learn.microsoft.com/en-us/azure/foundry/openai/reference-preview?view=foundry-classic).
