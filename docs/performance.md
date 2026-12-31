# Performance

Docu Live Preview is a static Markdown editor built around a small, prerendered shell. The fresh page should paint the default document from inline HTML and CSS before any Markdown, math, Mermaid, lint, or CodeMirror runtime loads. This document records the measured effect of that architecture and the checks that keep it in place.

## Architecture

1. **Prerendered shell.** `npm run prerender` writes `src/generated/default-preview.json`, containing the exact default sample rendered in light and dark themes. The Vite build injects both HTML `<template>` snapshots, the default document text, inline critical CSS, inline preview theme styles, and a classic static boot script into `dist/index.html`.
2. **Static boot before application JS.** The tiny inline boot script chooses the light or dark snapshot from the existing theme preference. It shows the snapshot only when the page is safe to hydrate: no `#md=` share hash, no legacy `last_state`, and no edited stored document selected by `docs_index`/`active_doc`. A stored document whose text still matches the default sample (including `#doc=` links after the app saves it) can use the snapshot; edited documents stay hidden until the app renders them.
3. **Immediate editor surface.** The native `#editor-input` textarea is present at first paint and accepts typing immediately. The CodeMirror 6 adapter is a lazy chunk requested only on editing intent (`pointerdown`, `keydown`, or `input`), and it preserves text typed while the chunk loads.
4. **Lazy runtime boundaries.** Markdown/KaTeX runtime, Mermaid, lint, validation, and the CodeMirror editor are split out of the entry. The default snapshot reuses its prerendered Mermaid SVG. KaTeX CSS is scheduled after first paint; KaTeX fonts follow only when the CSS is applied. Mermaid defaults to `dagre`; an explicit frontmatter `layout: elk` loads the ELK chunk on demand. Workers for large-document compilation and lint start only when needed. Idle workers terminate after 30 seconds. When the page is hidden, an idle compile worker is terminated and the lint worker is disposed; an active compile task is kept until `pagehide`.
5. **Deferred analytics.** Google Analytics is scheduled after load and idle time rather than blocking the initial module graph.

## Measured results

Measurements were taken on 2026-12-31 in this worktree (branch `feat/ultra-fast-shell`). The "before" build is commit `833cf06` (before the ultra-fast shell work). Both builds were served from `dist/` with `http-server`.

| Metric | Before (`833cf06`) | After | Change |
| --- | ---: | ---: | ---: |
| Budgeted initial shell, Brotli-11 (`index.html` + entry JS) | 929,401 B | 37,493 B | -96.0% (24.8x smaller) |
| Initial same-origin requests through preview + 1 s | 22 | 9 | -59.1% |
| FCP, Slow 4G + 4x CPU | 3,052 ms | 600 ms | -80.3% |
| LCP, Slow 4G + 4x CPU | 27,756 ms | 1,144 ms | -95.9% |
| DOMContentLoaded, Slow 4G + 4x CPU | 26,858 ms | 1,286 ms | -95.2% |
| Editor surface ready, Slow 4G + 4x CPU | 27,601 ms | 611 ms | -97.8% |
| Idle JS heap used after 5 s | 24,669,652 B | 3,653,076 B | -85.2% |
| Idle JS heap delta vs `about:blank` | 24,160,560 B | 3,143,984 B | -87.0% |
| Live DOM elements while idle | 720 | 386 | -46.4% |
| Web workers while idle | 0 | 0 | unchanged |

Current shell breakdown from `npm run check:budget` (Brotli quality 11):

| Asset | Raw bytes | Brotli bytes | Budget |
| --- | ---: | ---: | ---: |
| `dist/index.html` | 125,962 | 14,837 | 45 KB (46,080 B) |
| Entry JS (`dist/assets/index-*.js`) | 82,665 | 22,656 | 60 KB total initial JS (61,440 B) |
| Initial shell total | 208,627 | 37,493 | 107,520 B combined budgets |

### Method

- **Shell bytes:** Node `zlib.brotliCompressSync` with `BROTLI_PARAM_QUALITY: 11` over `dist/index.html` plus the entry module script and any static `modulepreload` JS, matching the budget gate. Before, CSS was fetched as separate files; after, the critical CSS is inline in `index.html`, so the gate measures all of that inline CSS as part of the HTML.
- **Load runs:** headless Chromium via Playwright, fresh browser context per run, viewport 1400x900, cache disabled. CDP Slow 4G profile: 150 ms latency, 204,800 B/s download, 96,000 B/s upload; CPU throttled 4x with `Emulation.setCPUThrottlingRate`. Two runs per build; table shows the median.
- **Timing definitions:** navigation timing and paint entries come from the browser. FCP is the `first-contentful-paint` paint entry; DCL is `domContentLoadedEventEnd`; LCP is reported by a buffered `largest-contentful-paint` `PerformanceObserver`. "Editor surface ready" is the first visible editor surface polled with `requestAnimationFrame`: `.monaco-editor` before, the native `#editor-input` after. Runs waited for the preview heading, DOMContentLoaded, and one additional second before collecting counts.
- **Requests:** same-origin network requests observed from navigation start through preview visible plus one second. The count includes the document, scripts, styles, images, and fonts; it excludes the deferred third-party analytics request.
- **Idle heap:** separate unthrottled fresh context, load, wait 5 seconds, then CDP `HeapProfiler.collectGarbage` twice and `Performance.getMetrics`. The delta subtracts a fresh `about:blank` page in the same browser context. These are local lab numbers, not field or CrUX measurements.

## Budgets and checks

`npm run check:budget` runs `scripts/check-build-budget.mjs` after a build. It fails nonzero when:

- `dist/index.html` Brotli-11 exceeds **45 KB** (46,080 B);
- the entry module script plus static `modulepreload` JS exceed **60 KB** Brotli-11 total;
- any `<link rel="stylesheet">` lacks `media="print"` (render-blocking stylesheet);
- `dist/index.html` is missing the light/dark snapshot templates, default document data, or inline light/dark theme styles.

`npm run verify` runs lint, typecheck, coverage tests, build, and the budget gate. `e2e/performance.spec.js` also exercises the runtime budgets in Chromium: fresh default network isolation, first paint/bytes, editor upgrade under an 800 ms chunk delay, Mermaid dagre vs ELK loading, idle heap/DOM/worker limits, and stored document/share-hash/dark-theme snapshot behavior.

## Commands

```bash
npm run prerender     # regenerate src/generated/default-preview.json after sample or renderer changes
npm run build         # build dist/
npm run check:budget  # enforce shell size and markup budgets
npm run verify        # lint + typecheck + coverage + build + budget gate
npm run test:e2e      # full Playwright suite, including e2e/performance.spec.js
npm run bench:large-docs
```

## Guardrails

- Keep heavy runtimes out of static imports from `src/main.js`; use the lazy boundaries in `src/engine/browser-runtime.js`, `src/engine/browser-engine.js`, `src/engine/mermaid-renderer.js`, and `src/editor/controller.js`.
- Keep KaTeX CSS deferred until after first paint and never load KaTeX JS on the default snapshot path.
- Keep the prerendered snapshot in sync with the sample and renderer versions; `test/default-preview.test.js` guards freshness and parity, and `npm run prerender` must leave no diff when it is current.
- Keep stored-document guards conservative: if stored content is edited, missing, or malformed, do not show the default snapshot before the app loads.
