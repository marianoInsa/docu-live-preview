# Markdown Engine

The Markdown engine is the shared implementation used by the browser app and available to Node consumers. It renders Markdown to sanitized HTML, converts HTML back to Markdown, runs Markdown linting, and validates a document through four checks: `markdownlint`, `math`, `mermaid`, and `platform`.

The engine is intentionally an approximation of a rendering platform. A clean validation result means the checks below completed without findings; it does not guarantee pixel or platform parity. See [What "no rendering errors" means](#what-no-rendering-errors-means).

## Entry points and runtimes

### Browser and custom DOM

```js
import { createMarkdownEngine } from './src/engine/index.js';

const engine = createMarkdownEngine();
```

`createMarkdownEngine(options)` accepts:

- `dom`: a DOM adapter. Defaults to the browser adapter created by `createBrowserDomAdapter()`.
- `platform`: default platform profile, either `'docu'` or `'github'`. Defaults to `'docu'`.
- `lintConfig`: default lint config for this engine instance. Defaults to `DEFAULT_LINT_CONFIG`.

The browser adapter resolves `window` lazily from the global scope and throws an `Error` with `code: 'DOM_UNAVAILABLE'` when `window` or `window.document` is missing.

### Node

```js
import { createNodeEngine } from './src/engine/node.js';

const engine = createNodeEngine({ platform: 'github' });
```

`createNodeEngine(options)` accepts `platform` and `lintConfig` and creates a `createMarkdownEngine` with a JSDOM-backed adapter. It creates one JSDOM window per engine (with URL `http://localhost/`) and caches a DOMPurify instance bound to that window.

`src/engine/node.js` is the only engine module that imports `jsdom`. The browser entry `src/engine/index.js` and the UI (`src/main.js`) do not import it, so JSDOM stays out of the browser bundle.

### DOM adapter shape

A custom adapter must provide:

- `window`: the window object used by DOMPurify.
- `document`: the document object.
- `parseHtml(html)`: returns a parsed document whose `body.childNodes` can be traversed. Used by `htmlToMarkdown`.
- `createPurifier()`: returns a DOMPurify-compatible sanitizer with `sanitize` and `addHook`.

The browser adapter exposes `window` and `document` through getters that throw `DOM_UNAVAILABLE` on access when the runtime has no DOM.

### Lint without a DOM

`engine.lint()` does not use the DOM adapter. It works in a runtime without a browser or JSDOM. Calling `engine.render()` or `engine.htmlToMarkdown()` without a DOM throws `DOM_UNAVAILABLE`. In `engine.validate()`, a render failure is captured and reported as failed `math` and `platform` checks with error code `RENDER_ERROR` instead of being thrown; lint and Mermaid checks still run.

For rendering or validation in Node, use `createNodeEngine()` or pass a DOM adapter to `createMarkdownEngine()`.

## Engine methods

The object returned by `createMarkdownEngine` (and `createNodeEngine`) has four methods.

| Method | Options | Returns |
| --- | --- | --- |
| `render(markdown, options)` | `platform`, `file` | Synchronous `{ html, diagnostics }` |
| `lint(markdown, options)` | `config`, `file`, `maxLength` | Synchronous `CheckResult` with `id: 'markdownlint'` |
| `validate(markdown, options)` | `config`, `file`, `maxLength`, `platform` | `Promise<ValidationResult>` |
| `htmlToMarkdown(html)` | None | Markdown string |

Non-string Markdown inputs are treated as an empty string. Options default to the engine's `platform` and `lintConfig`, except that `maxLength` has no engine-level default.

### `render`

Renders Markdown with Marked (GFM enabled, line breaks disabled) plus extensions for math, emoji shortcodes, `==highlight==`, alerts, task lists, heading ids, and Mermaid fences. Raw HTML and generated HTML are sanitized through the adapter's DOMPurify instance before returning.

Returns:

```js
{
  html: '...',
  diagnostics: [/* katex and platform diagnostics */],
}
```

`render` reports malformed math and platform compatibility findings. It does not run Markdown lint or parse Mermaid diagrams. A Mermaid fence renders as `<pre class="mermaid">` containing escaped source; diagram parsing and browser rendering are handled elsewhere. `render` can throw when the DOM is unavailable or when the adapter or sanitizer fails.

`render` returns diagnostics in collection order rather than location order. `lint`, each `validate` check, and the aggregated `validate` diagnostics are location-sorted.

### `lint`

Runs markdownlint synchronously and normalizes its output. It never throws; configuration and runtime failures become failed `CheckResult` values.

Returns a `CheckResult` with `id: 'markdownlint'` and status `passed`, `findings`, `skipped`, or `failed`.

A finite numeric `maxLength` skips linting when the string length exceeds the limit. The check then returns:

```js
{
  id: 'markdownlint',
  status: 'skipped',
  reason: 'size-limit',
  details: { length: 120000, maxLength: 100000 },
  diagnostics: [],
}
```

There is no engine default size limit. Only the UI passes `maxLength: 100000`.

### `validate`

Runs all four checks and combines them:

1. `markdownlint`: the same check as `engine.lint()`.
2. `math` and `platform`: collected from one `render` pass by filtering diagnostics with `source === 'katex'` and `source === 'platform'`.
3. `mermaid`: lexes the document and parses each Mermaid fence.

If the render pass throws, both `math` and `platform` become failed checks with error code `RENDER_ERROR` and empty diagnostics. Lint and Mermaid still run.

`validate` always resolves to a `ValidationResult` in normal operation; check failures are represented in check results rather than rejected promises.

### `htmlToMarkdown`

Converts an HTML string to Markdown using the adapter's `parseHtml`. Returns `''` for `null`, `undefined`, or whitespace-only input. Output uses LF line endings, trims surrounding whitespace, collapses repeated blank lines outside fenced code, and ends with a newline when non-empty.

Supported conversions include headings, paragraphs, lists and task lists, blockquotes, tables, links, images, fenced and inline code, horizontal rules, and common inline emphasis/strikethrough/highlight/underline markup. Inline `style` declarations for bold and underline are also recognized. Tags in `script`, `style`, `head`, `title`, `meta`, `link`, `template`, `noscript`, and `base` are skipped. Conversion is intentionally lossy and is not a full HTML parser or DOM serializer. Without a DOM it throws `DOM_UNAVAILABLE`.

## Diagnostics and result schemas

### Diagnostic

```ts
{
  ruleId: string,
  severity: 'error' | 'warning' | 'info',
  source: 'markdownlint' | 'katex' | 'mermaid' | 'platform',
  message: string,
  location: {
    file: string | null,
    line: number,
    column: number,
    endLine?: number,
    endColumn?: number,
  },
}
```

Locations are 1-based. `file` comes from the `file` option or is `null`. Lint diagnostics add `endColumn` when markdownlint reports a non-empty `errorRange`. Other diagnostics currently provide only `line` and `column`.

### Diagnostic ordering

`sortDiagnostics` returns a sorted copy and drops non-object entries. It compares, in order:

1. `location.file`, with `null` and `undefined` treated as an empty string.
2. `location.line`, then `column`, then `endLine`, then `endColumn` (missing or non-finite values count as `0`).
3. `source`, then `ruleId`, then `message`.

String comparisons are lexicographic.

### CheckResult

```ts
{
  id: 'markdownlint' | 'math' | 'mermaid' | 'platform',
  status: 'passed' | 'findings' | 'skipped' | 'failed',
  diagnostics: Diagnostic[],
  reason?: string,
  details?: { length: number, maxLength: number },
  error?: { code: string, message: string, details?: any },
}
```

- `passed`: the check ran and produced no diagnostics.
- `findings`: the check ran and produced one or more diagnostics.
- `skipped`: the check did not run. Currently only `markdownlint` uses this, with `reason: 'size-limit'` and `details: { length, maxLength }`.
- `failed`: the check could not complete. `error` holds `{ code, message, details? }`, and `diagnostics` is empty.

### ValidationResult

```ts
{
  status: 'complete' | 'incomplete' | 'error',
  diagnostics: Diagnostic[],
  checks: CheckResult[],
}
```

`checks` are always ordered by `CHECK_ORDER`: `markdownlint`, `math`, `mermaid`, `platform`. Unknown check ids, if passed directly to `combineChecks`, are placed after known ids. `diagnostics` is the flattened, sorted list from all checks.

Aggregate status uses this precedence:

1. `error` if any check has status `failed`.
2. `incomplete` if any check has status `skipped`.
3. `complete` otherwise.

Findings do not change `complete` to another aggregate status. A document can be `complete` and still have diagnostics, and it can be `incomplete` while carrying findings from checks that did run.

### Clean definition

A result is clean only when:

- `status === 'complete'`, and
- `diagnostics.length === 0`.

Any diagnostic, including a `warning` from the `github` platform profile, makes the result not clean. The engine has no separate `clean` status.

### Error codes

| Code | Where it appears | Meaning |
| --- | --- | --- |
| `DOM_UNAVAILABLE` | Thrown error with `.code` from the browser DOM adapter | `window` or `window.document` is missing while rendering or converting HTML |
| `INVALID_CONFIG` | Failed `markdownlint` check `error` | The supplied lint config failed validation; `error.details` has `{ key, value }` |
| `LINT_RUNTIME_ERROR` | Failed `markdownlint` check `error` | markdownlint threw while running |
| `RENDER_ERROR` | Failed `math` and `platform` checks during `validate` | The render pass threw; both checks receive the same error message |
| `MERMAID_RUNTIME_ERROR` | Failed `mermaid` check `error` | Mermaid failed to load, initialize, or parse unexpectedly, or lexing failed |

## Rule catalog

### markdownlint rules

All default-enabled markdownlint rules are active except the two disabled by the canonical config: `MD013` (line length) and `MD033` (inline HTML). Rule ids are the standard markdownlint codes such as `MD009`, `MD012`, and `MD025`.

Normalization:

- `ruleId` is the first reported rule name, falling back to `markdownlint`.
- `source` is `markdownlint`.
- `severity` is taken from markdownlint, lowercased, and limited to `error`, `warning`, or `info`; anything else becomes `error`.
- `message` uses the format `RULE/alias: Description [detail]`. The alias and detail are omitted when absent. For example: `MD009/no-trailing-spaces: Trailing spaces [Expected: 0 or 2; Actual: 1]`.
- `location.line` is the markdownlint line number. `column` comes from `errorRange[0]` and defaults to `1`; `endColumn` is `column + errorRange[1]` when `errorRange[1]` is at least `1`.

Malformed markdownlint entries (missing or non-positive line numbers, non-objects) are ignored.

### Math rules

| Rule id | Severity | Source | Message |
| --- | --- | --- | --- |
| `katex/invalid-math` | `error` | `katex` | KaTeX error message with HTML tags and repeated whitespace removed; fallback `Invalid math expression` |

Inline math uses `$...$` or single-line `$$...$$`; display block math uses `$$ ... $$` with the delimiters on their own block. Escaped dollars, currency-like input, inline code, fenced code, and Mermaid fences are not treated as math. Unclosed delimiters stay literal and do not produce a diagnostic.

When KaTeX throws, the diagnostic is recorded and rendering continues using KaTeX with `throwOnError: false`, falling back to escaped source if that also throws. The location is the math token start. Invalid math is a `findings` result for the `math` check, not a failed check.

### Mermaid rules

| Rule id | Severity | Source | Message |
| --- | --- | --- | --- |
| `mermaid/syntax-error` | `error` | `mermaid` | Single-line parser message, or `Invalid Mermaid syntax` |

Only fenced code blocks whose first language word is `mermaid` (case-insensitive) are checked. Extra words after the language are allowed. Inline code and other fences are ignored.

Each Mermaid fence is validated independently with `mermaid.parse`; the engine never calls `mermaid.render`. The parser is initialized with `startOnLoad: false`, `securityLevel: 'strict'`, and `suppressErrorRendering: true`. This is a syntax-only policy:

- No SVG, layout, theme, styling, or semantic browser-render check is performed.
- Diagnostics contain only diagnostic data, never rendered diagram output.
- Syntax errors are classified from parser error shapes (`hash` object, `UnknownDiagramError`, or `MermaidParseError`). Any other rejection, including an infrastructure or parser crash whose message happens to contain "parse error", becomes a failed `mermaid` check with `MERMAID_RUNTIME_ERROR`. A manager or parser infrastructure failure is never reported as clean.

Diagnostic locations start from the opening fence location. Mermaid parser line/column offsets are applied when the error provides them; otherwise the relative line falls back to `1` and the column to `1`. Fences nested in lists and blockquotes resolve to the mapped fence location.

Node DOM setup and caveat:

- Mermaid's parser sanitizes some diagram types with DOMPurify, which normally needs browser globals in Node.
- When `globalThis.window`, `globalThis.document`, and `globalThis.DOMParser` are not all defined, the Mermaid check temporarily installs those three globals from the DOM adapter, binds the cached DOMPurify default export to the adapter window, runs parsing, and restores the previous descriptors (or deletes the globals) in a `finally` block.
- If any of those three globals already exists, the check does not install the adapter globals and uses the existing environment as-is.
- While async parsing is in progress, the temporary globals are visible to other code in the same Node process. The check restores them afterward and tests verify that they are removed, but concurrent code that inspects browser globals can observe them during parsing.

### GitHub platform rules

Only the `github` platform emits platform diagnostics. The default `docu` profile emits none.

| Rule id | Severity | Source | Message | When emitted |
| --- | --- | --- | --- | --- |
| `platform/github/highlight-unsupported` | `warning` | `platform` | `GitHub Markdown does not support ==highlight==; markers will render literally.` | A `==highlight==` token is present |
| `platform/github/raw-html-style-stripped` | `warning` | `platform` | `GitHub Markdown strips style attributes from raw HTML.` | A raw HTML token contains a `style` attribute |

Highlight and raw HTML markup inside inline code or fenced code is ignored. KaTeX-generated styles are not raw HTML tokens and do not trigger the style rule. Diagnostics use the token start location and respect `file` and CRLF input.

## GitHub platform profile

Profiles are defined in `src/engine/platform.js` as `PLATFORM_PROFILES`. The default profile is `docu`. Passing `platform: 'github'` to the engine factory or a call selects GitHub mode. In the UI, the GitHub Markdown checkbox maps to `platform: 'github'`; unchecked maps to `docu`.

| Capability | `docu` | `github` |
| --- | --- | --- |
| CommonMark, GFM | Supported | Supported |
| Tables, task lists | Supported | Supported |
| Alerts | Supported | Supported |
| Mermaid fences | Supported | Supported |
| Math | Supported | Supported, with a documented render difference |
| Highlight `==text==` | Supported | Unsupported and diagnosed |
| Raw HTML styles | Supported | Style attributes stripped and diagnosed |
| Emoji shortcodes | Supported | Not guaranteed to match GitHub's emoji set |

The `github` profile records:

- `supports`: `commonmark`, `gfm`, `tables`, `task-lists`, `alerts`, `mermaid-fences`, `math`.
- `unsupported`: `highlight`.
- `transforms`: `raw-html-style-stripped`.
- `renderDifferences`: `math`.
- `notGuaranteed`: `sanitization-parity`, `emoji-set`, `heading-slug-parity`, `math-context-rendering`, `alert-context-rendering`, `mermaid-context-rendering`.

The `docu` profile supports `commonmark`, `gfm`, `tables`, `task-lists`, `alerts`, `mermaid-fences`, `math`, `highlight`, `raw-html-styles`, and `emoji`, and has empty `unsupported`, `transforms`, `renderDifferences`, and `notGuaranteed` lists.

GitHub mode behavior:

- Highlight still renders as `<mark>` in the preview HTML, while the diagnostic warns that GitHub renders the markers literally.
- Raw HTML `style` attributes are removed from rendered HTML. KaTeX-generated styles remain.
- Math rendering, alert rendering, Mermaid context rendering, heading slug generation, emoji names, and sanitizer behavior are approximations, not GitHub guarantees. Heading ids use the engine's own slugify logic (lowercase, strip punctuation, spaces to hyphens, duplicate `-1`/`-2` suffixes) and are not guaranteed to match GitHub.
- The GitHub profile is a compatibility diagnostic and preview approximation, not a reproduction of GitHub's renderer or sanitizer.

## Lint configuration

### Canonical config

The canonical rules live in `markdownlint.config.json`:

```json
{
  "default": true,
  "MD013": false,
  "MD033": false
}
```

This single file is the source of truth for:

- The app engine, through `DEFAULT_LINT_CONFIG` in `src/engine/lint.js`, a frozen shallow copy of the JSON import.
- markdownlint-cli2, through `.markdownlint-cli2.jsonc`, which sets `gitignore: true`, ignores only `e2e/fixtures/**`, and extends `./markdownlint.config.json`.
- Local hooks and CI: `pre-commit` runs `lint-staged`, which runs `markdownlint-cli2` on staged `*.md` files; `pre-push` runs `npm run verify`; CI runs `npm run verify`.
- `npm run lint:md`, defined as `markdownlint-cli2 "**/*.md"`, which covers all repository Markdown files not excluded by gitignore or the fixtures ignore.

### Precedence and overrides

Configuration is resolved per call:

1. Start from canonical defaults in `DEFAULT_LINT_CONFIG`.
2. If the call passes `config`, use that value; otherwise if the engine was created with `lintConfig`, use that value; otherwise use the defaults.
3. Shallow-merge the chosen config object over `DEFAULT_LINT_CONFIG`: `{ ...DEFAULT_LINT_CONFIG, ...config }`.

Per-call `config` overrides the engine-level `lintConfig` rather than merging on top of it. Neither object is mutated. The default object is frozen shallowly; the current rules use primitive values, so a deep freeze would only matter if object-valued rules are added.

### Validation rules

Before running markdownlint, the chosen config is validated:

- It must be a non-null, non-array object.
- `default` must be a boolean.
- Every other rule value must be a boolean or a non-null, non-array object.
- If a rule object has its own `severity` property, it must be one of `error`, `warning`, or `info` (lowercase).

Invalid config returns a failed `markdownlint` check with `error.code: 'INVALID_CONFIG'`, a message naming the offending key and JSON value, and `error.details: { key, value }`. For a bad severity, `key` is `RULE.severity`. For a non-object config, `key` is `config`. Unknown rule ids are passed through and tolerated; they do not throw.

### Loading from disk

The engine accepts in-memory config objects only. There is no filesystem config loader in the engine yet; loading config files from disk is left to a future CLI or consumer.

## UI validation behavior

The UI creates one browser engine (`createMarkdownEngine()`) and uses `validate` with the selected platform.

- Validation is debounced by `200` ms on edits and flushed on demand.
- Empty or whitespace-only editor content clears validation immediately without calling the engine.
- `LINT_MAX_CHARS` is `100000`. The UI passes `maxLength: 100000`, so Markdown lint is skipped for longer documents while math, Mermaid, and platform checks still run. This produces an `incomplete` result if no check failed.
- Outdated async validation results are ignored using a version counter.
- Status display:
  - `error`: shows `Validation failed: <message>` from the first failed check.
  - `incomplete`: lists skipped checks. For the size limit it shows `Markdown lint skipped for documents over 100,000 characters.`; other skipped checks show the check id and optional reason.
  - `complete` with diagnostics: shows `<count> problem(s)`, including warnings.
  - `complete` with no diagnostics: hides the status as clean.
- Diagnostics are mapped to Monaco markers with `toMonacoMarkers`. Malformed diagnostics and locations without positive finite line/column values are ignored; missing end positions fall back to a one-character range.

## What "no rendering errors" means

Clean validation means the engine's checks ran to completion and found nothing:

- markdownlint completed with canonical or overridden config and produced no diagnostics.
- KaTeX produced no invalid-math diagnostics.
- Every Mermaid fence passed syntax parsing.
- The selected platform profile produced no compatibility diagnostics.

It does not check or guarantee:

- Remote links, images, embeds, or any network resource.
- GitHub or other platform rendering parity, sanitization parity, CSS, layout, or pixel output.
- Full Mermaid layout, theme, or browser rendering; Mermaid is syntax-only.
- Heading slug parity, emoji set parity, or context-specific rendering for math, alerts, or Mermaid.
- That raw HTML or sanitization behavior matches a target platform.

The renderer does sanitize HTML with DOMPurify before returning it, but that sanitization is not tested against any platform's sanitizer.

### Status examples

Clean result:

```json
{
  "status": "complete",
  "diagnostics": [],
  "checks": [
    { "id": "markdownlint", "status": "passed", "diagnostics": [] },
    { "id": "math", "status": "passed", "diagnostics": [] },
    { "id": "mermaid", "status": "passed", "diagnostics": [] },
    { "id": "platform", "status": "passed", "diagnostics": [] }
  ]
}
```

Findings result (still `complete`, not clean): a trailing space produces `MD009` in the `markdownlint` check with status `findings`; `validate` returns `status: 'complete'` with a non-empty `diagnostics` array.

Incomplete result: a document longer than `maxLength` produces `markdownlint` status `skipped` with `reason: 'size-limit'`. `validate` returns `status: 'incomplete'` even if other checks passed or reported findings.

Failed result (aggregate `error`): an invalid lint config fails `markdownlint` with `INVALID_CONFIG`; a render failure fails `math` and `platform` with `RENDER_ERROR`; a Mermaid parser infrastructure failure fails `mermaid` with `MERMAID_RUNTIME_ERROR`. These are errors, not clean results.

## Limitations and known caveats

- Locations are best-effort token mappings. CRLF and lone CR input, nested lists and blockquotes, alerts, and tables are handled, but when a token cannot be matched to source text, its location falls back to the enclosing block or line 1, column 1. Only markdownlint diagnostics include end columns.
- Mermaid locations are derived from the opening fence plus parser offsets when available. Parser versions can report missing or coarse offsets, which fall back to column 1 or relative line 1.
- The Node Mermaid check temporarily touches global browser globals while parsing; see [Mermaid rules](#mermaid-rules).
- The engine validates Mermaid syntax only. A diagram can parse and still render differently or fail in a browser due to layout or renderer issues.
- The GitHub profile covers only highlight and raw HTML style diagnostics plus style stripping. Other platform differences are explicitly non-guaranteed.
- Lint per-call config replaces the engine-level `lintConfig` instead of merging with it, and merging over canonical defaults is shallow.
- There is no filesystem lint config loader yet.
- `lint` is synchronous and can block on very large inputs; the UI skips lint above `100000` characters with an `incomplete` status.
- `htmlToMarkdown` is a pragmatic converter, not a lossless round-trip serializer. Unsupported markup or attributes are dropped.
- The UI skips validation entirely for empty or whitespace-only content and treats that as no status rather than a clean engine result.
- `render` diagnostics are in collection order, not location order. Use `sortDiagnostics` from `src/engine/diagnostics.js` if a consumer needs deterministic location ordering.
