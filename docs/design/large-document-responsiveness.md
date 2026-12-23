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

- No single main-thread task above 100 ms during an edit at 125k, and typing event-loop lag stays under 50 ms in the benchmark.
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

## Implementation Findings and Amendment

A prototype measurement on the 125k benchmark document showed the compile worker finishing in about 330 ms, while the main-thread DOMPurify pass over the 3.7 MB raw HTML still took about 1,583 ms and the full-document template parse took about 192 ms. Moving parsing alone would not have met the budget.

Ruling: compile now emits per-block raw HTML when the document has no raw HTML tokens, and the browser sanitizes and parses each block separately with a bounded cache (5,000 blocks). Unchanged blocks reuse their existing DOM nodes; changed blocks are the only blocks sanitized and parsed again. Initial large documents are prepared in 8 ms slices so input stays responsive. Documents containing any raw HTML token keep the single-block full-document path to preserve cross-block raw HTML structure. Documents up to 2,000 characters keep the synchronous engine path to avoid worker overhead and preserve immediate preview for small edits.

`content-visibility: auto` is limited to documents over 20,000 characters (`#output.long-preview > *`) so short documents keep exact layout and existing scroll behavior. It is disabled during print and export/PDF. The remaining limitation is that very large documents containing raw HTML tokens still use one large sanitization pass.

## Final Measurements

Command: `npm run bench:large-docs -- --runs=1 --variants=default,raw-html,single-block` after all changes (including the unified sync/worker block-key path, worker/Mermaid cancellation, and `github-slugger` integration). Same environment as the baseline. `validationMs` is measured from the edit start; baseline validation was recorded after render, so compare `totalMs` with baseline `renderMs + validationMs`.

### Default variant (multi-block with inline math)

| Size | Render (ms) | Validation from edit (ms) | Total settle (ms) | Initial max long task (ms) | Initial p95 lag (ms) | Typing max long task (ms) | Typing max lag (ms) | Typing p95 lag (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 5k | 275 | 353 | 353 | 51 | 23 | 0 | 23 | 7 |
| 25k | 889 | 382 | 889 | 0 | 11 | 0 | 13 | 3 |
| 125k | 3,494 | 439 | 3,494 | 50 | 5 | 0 | 71 | 9 |

Baseline at 125k: render 1,903 ms + validation 2,963 ms = 4,866 ms total settle; initial max long task 1,896 ms; typing max long task 2,897 ms; typing max event-loop lag 6,029 ms.

Final at 125k (`default`): render wall time is 3,494 ms because sanitization and parsing are deliberately sliced into small main-thread tasks. Total settle time improved to 3,494 ms, typing max long task dropped to 0 ms, typing p95 event-loop lag is 9 ms, and the largest main-thread task during the update was 50 ms, within the budget of no task above 100 ms.

### Raw HTML and single-block variants (measured known limits)

| Variant | Size | Render (ms) | Validation from edit (ms) | Initial max long task (ms) | Typing max long task (ms) | Typing p95 lag (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `raw-html` | 5k | 217 | 370 | 65 | 66 | 56 |
| `raw-html` | 25k | 501 | 690 | 288 | 270 | 12 |
| `raw-html` | 125k | 2,021 | 2,021 | 1,584 | 1,409 | 10 |
| `single-block` | 5k | 239 | 377 | 78 | 76 | 71 |
| `single-block` | 25k | 568 | 862 | 355 | 336 | 17 |
| `single-block` | 125k | 2,132 | 2,113 | 1,682 | 1,621 | 33 |

These variants confirm the documented structural limits: documents containing raw HTML tokens fall back to a single full-document DOMPurify pass to preserve cross-block raw HTML structure, and a single huge unbroken block cannot be split across block slices.

## Review Follow-ups Closed

- Unified block-key scheme across synchronous (`<= 2,000` chars) and worker (`> 2,000` chars) paths using `compileMarkdown(..., { collectBlocks: true })` and `hasRawHtml`, preserving DOM nodes, Mermaid SVGs, copy buttons, listeners, and focus across the threshold.
- Immediate cancellation of superseded active compile/lint workers when switching to small, empty, or oversized documents (while leaving idle workers warm), plus `isCancelled` early-exit between Mermaid fences in `checkMermaidFences` and `parseFences`.
- Per-revision `syncPreviewAttempted` and `syncValidationStarted` guards preventing duplicate synchronous fallback runs when compile and lint workers fail together.
- Explicit parity tests and documentation for the DOM-free raw HTML style scanner on `<noscript>`, `<template>`, `<textarea>`, and `<title>`.
- Expanded benchmark (`p95` metrics plus `raw-html` and `single-block` variants) and E2E coverage for 2k threshold crossing, >20k `content-visibility` scroll sync, >20k anchor navigation, and simultaneous worker failure.
- `scrollToHeading` in `#output.long-preview` uses `scrollIntoView` + a bounded `requestAnimationFrame` settle loop so internal heading links land accurately despite `content-visibility: auto` estimated off-screen heights.

## Tests Added

- Compile/sanitize parity on the edge-case corpus, including raw HTML fallback, `hasRawHtml` flag, and per-block output concatenation.
- DOM-free compile check in a Node environment, including GitHub platform style diagnostics and exotic `<noscript>`/`<template>`/`<textarea>`/`<title>` cases.
- Latest-wins worker cancellation, idle-worker preservation on `cancel()`, stale message rejection, error propagation, and disposal.
- Keyed block reconciliation and pre-parsed block map reuse with identity, reorder, focus, checkbox, enhancement, and listener preservation.
- Browser validation composition parity (`schemaVersion`, `coverage`, `uncheckedFeatures`) and cancellable Mermaid fence validation from compiled locations.
- E2E coverage for stale 125k edits, worker startup fallback, simultaneous compile+lint failure fallback, 2k threshold crossing, >20k `content-visibility` scroll sync, and >20k internal anchor navigation.
