# Large-Document Responsiveness Design (Issue #4)

## Goal

Keep editing responsive in documents of 125,000 characters and above without changing Markdown output, validation meaning, or visible incomplete states.

## Measured Baseline

Command (run on the base commit before production changes):

```sh
npm run bench:large-docs -- --runs=1 --json=baseline.json
```

Environment: Windows, Node v24.14.0, Playwright Chromium 160.0.8195.19. Documents contain unique inline math in every paragraph and one trailing-space lint finding at the end. `validationMs` includes the 200 ms UI debounce and covers markdownlint, math, Mermaid, and platform checks. `typing*` measures six keystrokes spaced 80 ms apart while the preview and validation react.

| Size | Render (ms) | Validation (ms) | Max long task (ms) | Typing max long task (ms) | Typing total long task (ms) |
| --- | ---: | ---: | ---: | ---: | ---: |
| 5k | 112 | 302 | 105 | 121 | 764 |
| 25k | 442 | 607 | 435 | 544 | 5,435 |
| 125k | 1,903 | 2,963 | 1,896 | 2,897 | 19,370 |

At 125k, main-thread work blocks typing for multi-second stretches. Markdown lint is already skipped above 100,000 characters with the visible `incomplete` status; rendering, math, Mermaid, and platform checks still run.

## Efficiency Budget

- No single main-thread task above 100 ms during an edit at 125k; p95 under 50 ms.
- Typing key events stay responsive while render and validation run in workers.
- Preview and validation eventually settle on the newest revision; stale results never overwrite newer state.
- Wall-clock render/validation time is recorded but not forced below the baseline; correctness and non-blocking behavior come first.

## Candidate Approaches

### 1. Off-main-thread parsing and validation

Move Marked parsing, KaTeX rendering, platform scanning, and markdownlint into module Web Workers. DOMPurify needs a real DOM, so sanitization stays on the main thread with the browser adapter; JSDOM must not enter the browser bundle. Mermaid syntax parsing also needs DOM-backed sanitization and stays on the main thread under the existing `withMermaidLock` queue, receiving fence locations from the worker.

The worker compile result feeds both preview and validation: render diagnostics become the `math` and `platform` checks, so validation does not parse the document twice.

### 2. Incremental parsing by Markdown block

Rejected for the first pass. Markdown context crosses blank-line boundaries: reference-link definitions apply document-wide, fenced code and raw HTML can span blocks, heading slug suffixes depend on earlier headings, and lists/blockquotes/alerts change token boundaries. A safe cache would need context keys that are nearly a re-parse. If the worker approach misses budget, safe independent units (KaTeX expression cache, Mermaid fence parse cache) are smaller and have no cross-block state.

### 3. DOM update strategy

Replace whole-DOM `innerHTML` assignment with keyed reconcile of top-level preview blocks. A block key is its sanitized HTML hash plus occurrence order. Unchanged top-level nodes are kept as-is, so Mermaid SVGs, code-copy buttons, listeners, task inputs, and focus survive. Changed, inserted, or reordered blocks are replaced or moved, then enhanced again. A generic morphing dependency is not needed.

### 4. `content-visibility`

Added only after the worker and DOM changes are measured, and only for top-level preview blocks. Off-screen layout/paint is skipped with an intrinsic-size fallback. Disabled for print and export/PDF so those paths still see complete layout; scroll sync is re-measured.

## Chosen Architecture

1. `compileMarkdown()` performs Marked lexing/parsing, KaTeX rendering, heading slug generation, platform checks, and Mermaid fence collection without requiring a DOM. Platform raw-HTML style detection becomes a DOM-free tag scanner shared with style stripping.
2. `sanitizeCompiledHtml()` runs DOMPurify with the generated heading-id hook. Node `render()` composes compile + sanitize synchronously, preserving its public contract.
3. A compile worker serves preview and render diagnostics. A lint worker runs markdownlint. Each worker carries a revision; a busy worker is terminated and recreated when superseded. Results for older revisions are discarded.
4. Validation is composed from the compile result for the same revision, the lint check, and Mermaid parsing on the main thread. The existing `maxLength: 100000` skip and `incomplete` status text are unchanged.
5. The preview reconciles top-level blocks and re-runs enhancement only for new or changed blocks.
6. Worker startup or runtime failure falls back to the synchronous engine path; the browser app must still work where module workers are unavailable.

## Tradeoffs and Limits

- Sanitization and HTML parsing still run on the main thread; they are the remaining blocking risk and are measured by the benchmark. If they exceed budget, per-block sanitization is not safe with cross-block raw HTML, so the next step would be measuring a browser-safe DOM strategy, not switching to JSDOM.
- Mermaid parsing remains on the main thread because it needs DOM-backed sanitization. Large numbers of diagram edits can still compete with rendering; version checks prevent stale results.
- Only top-level blocks are reused. A single huge block is still re-sanitized and re-parsed as a whole.
- `content-visibility` can change scroll heights while off-screen content is estimated; it is opt-in per measured result and disabled for export/print.

## Verification Plan

- Unit parity corpus: duplicate headings, reference links, nested lists/blockquotes, alerts, tables, fences, math, Mermaid, raw HTML, XSS sanitization, strict oversized incomplete result.
- Unit tests for keyed reconciliation and stale/cancelled worker results.
- Existing E2E suite plus new fast-edit stale-result, Mermaid theme race, copy/export, scroll-sync, and oversized incomplete coverage.
- Final benchmark comparison recorded in this document and `docs/engine.md`.
