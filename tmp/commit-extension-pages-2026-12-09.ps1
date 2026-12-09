$ErrorActionPreference = 'Stop'
$projectPath = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $projectPath

$changeFiles = @(
    'web/HANDOFF.md'
    'web/src/components/console-redesign.css'
    'web/src/components/refinement.css'
    'web/src/components/extension-page.css'
    'web/src/components/extension-page.tsx'
    'web/src/features/ark-video-integration.tsx'
    'web/src/features/channel-traffic.tsx'
    'web/src/features/gateway-limits.tsx'
    'web/src/features/gateway-settings.css'
    'web/src/features/gateway-settings.tsx'
    'web/src/features/task-plugins.css'
    'web/src/features/task-plugins.tsx'
    'web/src/features/upstream-protection.tsx'
    'web/src/features/redemption-codes.css'
    'web/src/features/redemption-codes.tsx'
    'web/src/lib/api/redemption.ts'
    'web/src/lib/redemption-presentation.ts'
    'web/src/lib/redemption-presentation.test.ts'
    'web/src/pages/admin/index.tsx'
    'web/tests/gateway-fallback-browser.mjs'
    'web/tests/task-plugins-browser.mjs'
    'web/tests/extensions-unification-browser.mjs'
)
$documentationFiles = @(
    'tmp/admin-extension-pages-unification-analysis-2026-12-09.md'
    'tmp/admin-extension-pages-unification-implementation-2026-12-09.md'
    'tmp/commit-extension-pages-2026-12-09.ps1'
)

# Preserve any existing staging area and commit only the named task files.
git add -- @changeFiles
if ($LASTEXITCODE -ne 0) { throw 'Could not stage the page changes.' }
git add -f -- @documentationFiles
if ($LASTEXITCODE -ne 0) { throw 'Could not stage the task documentation.' }
git diff --cached --check -- @changeFiles @documentationFiles
if ($LASTEXITCODE -ne 0) { throw 'The staged task files contain whitespace errors.' }
git commit --only -m 'Unify gateway, plugin, and redemption management pages' -- @changeFiles @documentationFiles
if ($LASTEXITCODE -ne 0) { throw 'The local commit failed.' }
git log -1 --format='%h %s'
