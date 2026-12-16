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

Command: `npm run bench:large-docs -- --runs=1` after all changes. Same environment and generated documents as the baseline. `validationMs` is now measured from the edit start; baseline validation was recorded after render, so compare `totalMs` with baseline `renderMs + validationMs`.

| Size | Render (ms) | Validation from edit (ms) | Total settle (ms) | Initial max long task (ms) | Typing max long task (ms) | Typing max event-loop lag (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 5k | 260 | 351 | 351 | 0 | 0 | 20 |
| 25k | 914 | 375 | 914 | 0 | 0 | 17 |
| 125k | 3,489 | 419 | 3,489 | 52 | 0 | 49 |

Baseline at 125k: render 1,903 ms + validation 2,963 ms = 4,866 ms total settle; initial max long task 1,896 ms; typing max long task 2,897 ms; typing max event-loop lag 6,029 ms.

Final at 125k: render wall time increased to 3,489 ms because sanitization and parsing are deliberately sliced into small main-thread tasks. Total settle time improved to 3,489 ms, no typing long task was recorded, and the largest main-thread task during the update was 52 ms, within the budget of no task above 100 ms.

## Tests Added

- Compile/sanitize parity on the edge-case corpus, including raw HTML fallback and per-block output concatenation.
- DOM-free compile check in a Node environment, including GitHub platform style diagnostics.
- Latest-wins worker cancellation, stale message rejection, error propagation, and disposal.
- Keyed block reconciliation with identity, reorder, focus, checkbox, enhancement, and listener preservation.
- Browser validation composition parity and Mermaid fence validation from compiled locations.
- E2E stale-result test: a busy 125k compile cannot overwrite a newer edit, and the newer validation status does not get replaced by the stale incomplete result.
