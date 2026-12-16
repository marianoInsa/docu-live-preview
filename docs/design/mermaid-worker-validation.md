# Mermaid Validation Without the Process-Wide Node Lock

## Problem

Node Mermaid validation used one process-wide promise queue and temporarily installed `window`, `document`, and `DOMParser` on `globalThis`. Concurrent calls were serialized, unrelated libraries could observe browser globals, and long-running tasks blocked all other Mermaid work.

## Alternatives Considered

1. **`node:worker_threads` pool with persistent JSDOM per worker (chosen).** Each worker owns its V8 isolate, DOM, DOMPurify instance, and Mermaid instance. The main Node process never mutates globals and can validate concurrently. Workers start lazily and are unref'ed while idle.
2. **Permanent read-only DOM setup.** Simpler, but permanently exposes browser globals in the main process and keeps parsing CPU-bound on the event loop.
3. **`node:vm` isolated contexts.** Avoids global mutation but still shares the main thread and makes ESM loading fragile.
4. **Direct parser access or stub DOMPurify.** Fastest, but couples to Mermaid internals and breaks on upgrades.

## Baseline and Result

Measured on Node v24.14.0, win32-x64, 4 logical CPUs, 8 concurrent `validate()` calls on one engine with mixed diagram types (flowchart, class, gantt, mindmap):

| Implementation | 8 concurrent validations | Notes |
| --- | --- | --- |
| Previous process-wide queue | ~211 ms wall time | Serializable; JSDOM globals mutated temporarily |
| Worker pool, cold first use | ~3.1 s wall time | One-time worker, JSDOM, and Mermaid startup |
| Worker pool, warm pool | ~96 ms wall time | 4 workers, no main-process globals |
| Worker pool, 4 engines warm | ~44.5 ms wall time | Separate pools per engine |

The measured RSS for four engines with concurrent pools was about 1.0 GB, or roughly 250 MB per engine/worker set on this machine. Single-task validation starts only one worker lazily; the pool grows up to `min(4, availableParallelism())` only when work is queued. Reproduce with `npm run bench:mermaid`.

## Behavior and Lifecycle

- Syntax-only validation is preserved: workers call `mermaid.parse()` only, never `mermaid.render()`.
- Diagnostics, locations, finding status, and `MERMAID_RUNTIME_ERROR` semantics are unchanged.
- Worker startup, unavailable `worker_threads`, worker crashes, and parse-time runtime errors produce failed checks, never clean results. Crashed workers are replaced for subsequent tasks.
- Idle workers call `unref()`, so a CLI process exits after validation without explicit cleanup.
- `createNodeEngine()` returns `close()` to terminate workers early and reject queued work. Closing is idempotent.
- Browser rendering and the fallback in-process parser for custom adapters keep the existing shared Mermaid lock.
- `new Worker(...)` receives `execArgv: []` because inherited flags such as `--input-type=module` break file-based worker entrypoints.

## Limitations

- Each worker loads JSDOM and Mermaid independently; memory grows with active workers and engines. Use `close()` in long-running hosts that create engines dynamically.
- `mermaid` and `dompurify` are imported dynamically inside the worker, so Vite/browser bundles do not include the worker module.
- Bundlers shipping a Node CLI must preserve the `mermaid-worker.js` URL next to `mermaid-pool.js` or configure worker bundling in the future CLI package (#2).
