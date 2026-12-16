# GitHub Compatibility Guarantees

## Goal

The `github` platform profile is a fast, deterministic, offline approximation of GitHub Markdown. This document makes its contract explicit: exact rules, heuristic approximations, unchecked features, context assumptions, and optional remote confirmation.

## Context Assumptions

Local rules are context-independent. GitHub behavior can vary between repository README files, issues, comments, pull requests, and other surfaces. The profile models a common GFM Markdown pipeline with `gfm` mode. Consumers needing certainty for a specific surface should use optional remote verification with the relevant `context` (`owner/repo`) and review the result themselves.

## Guarantee Matrix

| Area | Local behavior | Certainty | Verification |
| --- | --- | --- | --- |
| `==highlight==` | Diagnosed as unsupported; preview renders `<mark>` as a local approximation | Exact for diagnosed GitHub incompatibility; preview is heuristic | Local diagnostic + optional remote |
| Raw HTML `style` attributes | Stripped in GitHub preview and diagnosed | Exact for the GitHub incompatibility rule | Local diagnostic + optional remote |
| Raw HTML sanitizer allowlist | DOMPurify sanitizes preview output; `hast-util-sanitize` default schema is a test reference only | Heuristic | Optional remote |
| Heading anchors | GitHub mode uses `github-slugger` for heading ids, punctuation, emoji and duplicate suffixes (`renderCertainty: exact`) | Exact for the slugger contract, context may vary | Local unit tests + optional remote |
| Alerts, math, Mermaid, tables, task lists | Parsed and previewed locally | Heuristic for GitHub output | Optional remote |
| Emoji shortcodes | Local `node-emoji` lookup | Heuristic; GitHub emoji set may differ | Optional remote |

The `docu` profile remains unchanged and has no GitHub compatibility diagnostics.

## Structured Confidence Contract

Validation results add metadata without removing or changing existing fields:

- `Diagnostic.certainty?: 'exact' | 'heuristic'` on diagnostics. Existing consumers that ignore unknown fields keep working.
- `ValidationResult.schemaVersion: 1`.
- `ValidationResult.coverage`: `performedChecks`, `skippedChecks`, `failedChecks`, and `uncheckedFeatures`.

`uncheckedFeatures` for the `github` profile lists the non-guaranteed areas (`sanitization-parity`, `emoji-set`, `math-context-rendering`, `alert-context-rendering`, `mermaid-context-rendering`) plus `remote-github-render`. Remote verification is never part of local validation, so local clean results still mean "configured local checks passed", not "GitHub output is identical".

### Schema evolution

Additive fields may be added in a future schema version. Removing or changing the meaning of existing fields requires incrementing `schemaVersion` and documenting the migration. Consumers should ignore unknown fields and check `schemaVersion` before relying on new shapes. The UI and existing tests remain compatible because old fields are unchanged.

## Optional Remote Verification

`verifyGitHubRemote(markdown, options)` is an explicit engine-level adapter in `src/engine/github-remote.js` and is re-exported from the engine entry point. It is never called automatically by `validate()` or `render()`.

- Endpoint: `POST https://api.github.com/markdown` with `{ text, mode: 'gfm', context? }`.
- Opt-in only: callers decide when to send document text. Document text leaves the machine, so private content requires explicit user consent.
- Optional token: sent as `Authorization: Bearer <token>`; tokens are never included in returned diagnostics or error messages.
- Failures (`GITHUB_REMOTE_AUTH_ERROR`, `GITHUB_REMOTE_RATE_LIMIT`, `GITHUB_REMOTE_FORBIDDEN`, `GITHUB_REMOTE_HTTP_ERROR`, `GITHUB_REMOTE_NETWORK_ERROR`, `GITHUB_REMOTE_TIMEOUT`, `GITHUB_REMOTE_RUNTIME_ERROR`) return `status: 'failed'`; empty documents return `status: 'skipped'`. Neither is ever clean.
- HTML inspection reports literal unsupported markers (`==highlight==`, raw math delimiters) and stripped raw HTML tags or `style`/`class`/`id`/`on*` attributes as findings. Code blocks are ignored. The inspection is pattern-based and heuristic; for example, distant currency amounts with dollar signs can look like literal math, so findings are warnings, not exact parity guarantees.
- Tests use mocked fetch responses and perform no network access.

## Golden Master Procedure

`test/fixtures/github-golden.json` contains edge-case fixtures (highlight, style, heading anchors, alert, math, Mermaid). Local tests remain deterministic and offline. The scheduled/opt-in workflow `.github/workflows/github-golden.yml` and `npm run github:golden` compare fixtures with the real Markdown API:

1. Run with `GITHUB_TOKEN` (and optionally `GITHUB_REPOSITORY` for context) outside normal PR CI.
2. Review `github-golden-report.json` (also uploaded as a workflow artifact). The script compares the report with the committed `test/fixtures/github-golden.snapshot.json` and fails when it is missing or different. Network or API failures fail the run and never overwrite the snapshot.
3. To accept changed output, run `node scripts/check-github-golden.mjs --update`, review the snapshot diff, and commit it with the fixture change.
4. An offline test checks that fixtures and snapshot stay well-formed and ordered. Normal pull-request CI never depends on GitHub's API.

The workflow uses the scoped `GITHUB_TOKEN` secret and uploads only the non-secret report.
