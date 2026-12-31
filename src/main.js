import * as monaco from 'monaco-editor';
import mermaid from 'mermaid';
import 'katex/dist/katex.min.css';
// Boot now runs before window load; stop Mermaid's own load listener from racing the scheduled render.
mermaid.startOnLoad = false;
import { getItem, setItem, removeItem } from './storage.js';
import { encodeShareHash, encodeDocHash, parseLocationHash } from './share-state.js';
import { createDocumentStore } from './documents.js';
import { createMarkdownEngine } from './engine/index.js';
import { createBrowserDomAdapter } from './engine/dom.js';
import { compileMarkdown, sanitizeCompiledHtml } from './engine/render.js';
import { getUncheckedFeatures } from './engine/platform.js';
import { checkMermaidFences, withMermaidLock } from './engine/mermaid.js';
import { composeValidation } from './engine/validation.js';
import {
    applyPreviewBlocks,
    createPreviewBlockNodes,
    readPreviewBlockMap,
    reconcilePreviewBlocks,
} from './preview-dom.js';
import { blockCacheKey, createLatestWorkerTask } from './preview-runtime.js';
import {
    getDocumentTitle,
    sanitizeFilename,
    downloadBlob,
    collectDocumentStyles,
    exportHtml,
    exportDoc,
    inlineTableStyles,
    exportPdf
} from './export.js';
import { copyPreviewToClipboard } from './clipboard.js';
import { toMonacoMarkers } from './engine/diagnostics.js';
import { scheduleAnalytics } from './analytics.js';

const NAMESPACE = 'com.doculivepreview';
const STORAGE_KEYS = {
    scroll: 'scroll_bar_settings',
    theme: 'theme_settings',
    rtl: 'rtl_settings',
    github: 'github_markdown_settings',
    problems: 'problems_settings'
};
const BOOT_THEME_KEY = 'com.doculivepreview_theme';
const CONFIRM_RESET_MESSAGE = 'Are you sure you want to reset? Your changes will be lost.';
const CONFIRM_CLEAR_MESSAGE = 'Are you sure you want to clear this document? Your changes will be lost.';
const CONFIRM_DELETE_MESSAGE = 'Delete this document?';
const LINT_DELAY_MS = 200;
const LINT_MAX_CHARS = 100000; // shortcut: oversized documents stay explicitly incomplete until the lint budget changes
const MERMAID_DELAY_MS = 150;
const BLOCK_SLICE_MS = 8;
const BLOCK_CACHE_LIMIT = 5000;
const SYNC_RENDER_MAX_CHARS = 2000;
const LONG_PREVIEW_CHARS = 20000;

// default template
const defaultInput = `# Markdown syntax guide

## Headers

# This is a Heading h1
## This is a Heading h2
###### This is a Heading h6

## Emphasis

*This text will be italic*  
_This will also be italic_

**This text will be bold**  
__This will also be bold__

_You **can** combine them_

## Lists

### Unordered

* Item 1
* Item 2
* Item 2a
* Item 2b
    * Item 3a
    * Item 3b

### Ordered

1. Item 1
2. Item 2
3. Item 3
    1. Item 3a
    2. Item 3b

## Images

![This is an alt text.](/image/Markdown-mark.svg "This is a sample image.")

## Links

You may be using [Docu Live Preview](https://docu-live-preview.marianoinsaurralde5.workers.dev/).

## Blockquotes

> Markdown is a lightweight markup language with plain-text-formatting syntax, created in 2004 by John Gruber with Aaron Swartz.
>
>> Markdown is often used to format readme files, for writing messages in online discussion forums, and to create rich text using a plain text editor.

## Tables

| Left columns  | Center columns | Right columns |
| :------------ | :------------: | ------------: |
| left foo      | center foo     | right foo     |
| left bar      | center bar     | right bar     |
| left baz      | center baz     | right baz     |

## Blocks of code

${"`"}${"`"}${"`"}
let message = 'Hello world';
alert(message);
${"`"}${"`"}${"`"}

## Mermaid diagrams
${"`"}${"`"}${"`"}mermaid
graph TD
  A[Start] --> B{Decision}
  B -->|Yes| C[Finish]
  B -->|No| D[Alternate]
${"`"}${"`"}${"`"}

## Inline code

This web site is using ${"`"}markedjs/marked${"`"}.

## Math

Inline math: $x^2 + y^2 = z^2$

$$
\\int_0^1 x^2 \\, dx = \\frac{1}{3}
$$
`;

const init = async () => {
    if (!Object.hasOwn(HTMLElement.prototype, 'popover')) {
        await import('@oddbird/popover-polyfill');
    }

    let editor = null;
    let hasEdited = false;
    let scrollBarSync = false;
    let githubMode = false;
    let showProblems = false;
    let currentDocId = null;
    let activeShareHash = null;
    let pendingHeading = null;
    let suppressEditorChange = false;
    let isScrolling = false;
    let scrollGuardRaf = null;
    let scrollGuardTimer = null;
    let headingScrollToken = 0;
    let headingScrollRaf = null;
    let mermaidRenderTimer = null;
    let mermaidRenderVersion = 0;
    let lintTimer = null;
    let renderTimer = null;
    let revision = 0;
    let currentState = null;
    let lastCompileMs = 0;
    let workersEnabled = typeof Worker !== 'undefined';
    let compileTask = null;
    let lintTask = null;
    const blockCache = new Map();
    let exportInProgress = false;
    const engineAdapter = createBrowserDomAdapter();
    const engine = createMarkdownEngine({ dom: engineAdapter });
    const createEngineWorker = () => new Worker(new URL('./engine/worker.js', import.meta.url), { type: 'module' });

    const normalizeBoolean = (value, fallback = false) => {
        if (value === true || value === 'true' || value === 1 || value === '1') return true;
        if (value === false || value === 'false' || value === 0 || value === '0') return false;
        return fallback;
    };

    const loadSetting = (key, fallback = false) => normalizeBoolean(getItem(NAMESPACE, key), fallback);

    const saveSetting = (key, value) => {
        setItem(NAMESPACE, key, Boolean(value));
    };

    const loadThemeSettings = () => {
        const stored = getItem(NAMESPACE, STORAGE_KEYS.theme);
        if (stored !== undefined && stored !== null) {
            return normalizeBoolean(stored, false);
        }
        try {
            // fallback to raw localStorage boot key used by inline script
            const raw = localStorage.getItem(BOOT_THEME_KEY);
            if (raw === 'dark') return true;
            if (raw === 'light') return false;
        } catch {
            // ignore storage errors
        }
        return false;
    };

    const saveThemeSettings = (enabled) => {
        saveSetting(STORAGE_KEYS.theme, enabled);
        try {
            localStorage.setItem(BOOT_THEME_KEY, enabled ? 'dark' : 'light');
        } catch {
            // ignore storage errors
        }
    };

    // ----- button feedback -----

    const buttonFlashState = new WeakMap();

    const clearButtonFlash = (button) => {
        if (!button) return;
        const state = buttonFlashState.get(button);
        if (!state) return;
        clearTimeout(state.timer);
        if (state.extraClass) button.classList.remove(state.extraClass);
        button.textContent = state.original;
        buttonFlashState.delete(button);
    };

    const flashButtonLabel = (button, message, duration = 1200, extraClass = '') => {
        if (!button) return;
        let state = buttonFlashState.get(button);
        if (state) {
            clearTimeout(state.timer);
            if (state.extraClass && state.extraClass !== extraClass) {
                button.classList.remove(state.extraClass);
            }
        } else {
            state = { original: button.textContent };
        }
        if (extraClass) button.classList.add(extraClass);
        button.textContent = message;
        state.extraClass = extraClass;
        state.timer = setTimeout(() => {
            button.textContent = state.original;
            if (state.extraClass) button.classList.remove(state.extraClass);
            buttonFlashState.delete(button);
        }, duration);
        buttonFlashState.set(button, state);
    };

    // ----- clipboard utils -----

    const copyTextToClipboard = async (text) => {
        const value = String(text ?? '');
        const clipboard = navigator.clipboard;
        if (clipboard && typeof clipboard.writeText === 'function') {
            try {
                await clipboard.writeText(value);
                return;
            } catch {
                // fall through to the execCommand fallback
            }
        }
        const textarea = document.createElement('textarea');
        textarea.value = value;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.top = '-1000px';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        let copied;
        try {
            copied = document.execCommand('copy');
        } catch {
            copied = false;
        }
        textarea.remove();
        if (!copied) throw new Error('Clipboard copy failed');
    };

    // ----- documents -----

    const docStore = createDocumentStore({
        getItem,
        setItem,
        removeItem,
        namespace: NAMESPACE
    });

    const replaceUrlHash = (hash) => {
        const raw = String(hash || '');
        const normalized = raw.startsWith('#') ? raw : `#${raw}`;
        const url = `${location.pathname}${location.search}${normalized}`;
        try {
            history.replaceState(null, '', url);
        } catch {
            location.hash = normalized;
        }
    };

    // ----- editor -----

    self.MonacoEnvironment = {
        getWorker() {
            return /** @type {any} */ (new Proxy({}, { get: () => () => {} }));
        }
    };

    const setupEditor = () => {
        const createdEditor = monaco.editor.create(document.querySelector('#editor'), {
            fontSize: 14,
            language: 'markdown',
            minimap: { enabled: false },
            scrollBeyondLastLine: false,
            automaticLayout: true,
            scrollbar: {
                vertical: 'visible',
                horizontal: 'visible'
            },
            wordWrap: 'on',
            hover: { enabled: true },
            quickSuggestions: false,
            suggestOnTriggerCharacters: false,
            folding: false
        });

        createdEditor.onDidChangeModelContent(() => {
            if (suppressEditorChange) return;
            const value = createdEditor.getValue();
            if (value !== defaultInput) {
                hasEdited = true;
            }
            updatePreviewAndValidation(value);
            if (currentDocId) {
                const saved = docStore.save(currentDocId, value);
                updateActiveTabTitle(saved?.title ?? docStore.deriveTitle(value));
                if (activeShareHash) {
                    docStore.setShareHash(currentDocId, null);
                    activeShareHash = null;
                    replaceUrlHash(encodeDocHash(currentDocId));
                }
            }
        });

        createdEditor.onDidScrollChange((event) => {
            if (!scrollBarSync || isScrolling) return;
            const preview = document.querySelector('#preview');
            if (!preview) return;
            const layoutHeight = createdEditor.getLayoutInfo().height;
            const editorScrollHeight = Number.isFinite(event.scrollHeight)
                ? event.scrollHeight
                : createdEditor.getScrollHeight();
            const editorMax = editorScrollHeight - layoutHeight;
            const previewMax = preview.scrollHeight - preview.clientHeight;
            if (!(editorMax > 0) || !(previewMax > 0)) return;
            const ratio = Math.min(1, Math.max(0, event.scrollTop / editorMax));
            holdScrollGuard();
            requestAnimationFrame(() => {
                preview.scrollTop = ratio * previewMax;
            });
        });

        return createdEditor;
    };

    // ----- mermaid -----

    const configureMermaid = (theme) => {
        mermaid.initialize(/** @type {any} */ ({
            startOnLoad: false,
            securityLevel: 'strict',
            theme,
            suppressErrorRendering: true,
            parseError: () => {}
        }));
    };

    const showMermaidError = (element, error) => {
        const message = error && error.message ? error.message : 'Unable to render Mermaid chart.';
        element.classList.add('mermaid-error');
        element.textContent = `Mermaid render error: ${message}`;
    };

    const getMermaidTheme = () => {
        return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'default';
    };

    const cleanupMermaidStray = (renderId) => {
        const tempDiv = document.getElementById(`d${renderId}`);
        if (tempDiv && tempDiv.parentNode === document.body) tempDiv.remove();
        const straySvg = document.getElementById(renderId);
        if (straySvg && straySvg.parentNode === document.body) straySvg.remove();
    };

    const renderMermaidDiagramsNow = async (theme = getMermaidTheme(), { force = false } = {}) => {
        const outputElement = document.querySelector('#output');
        if (!outputElement) {
            return;
        }
        const pendingElements = () => /** @type {HTMLElement[]} */ (Array.from(outputElement.querySelectorAll('.mermaid')))
            .filter((element) => force || element.dataset.mermaidRenderedTheme !== theme);
        if (pendingElements().length === 0) {
            return;
        }

        const version = ++mermaidRenderVersion;
        return withMermaidLock(async () => {
            if (version !== mermaidRenderVersion) {
                return;
            }
            configureMermaid(theme);

            const elements = pendingElements();
            for (const [index, element] of elements.entries()) {
                if (version !== mermaidRenderVersion) {
                    return;
                }
                if (!element.isConnected) {
                    continue;
                }

                const source = element.dataset.mermaidSource || element.textContent;
                element.dataset.mermaidSource = source;
                element.classList.remove('mermaid-error');

                const renderId = `mermaid-${Date.now()}-${version}-${index}`;
                try {
                    const { svg, bindFunctions } = await mermaid.render(renderId, source, element);
                    if (version !== mermaidRenderVersion) {
                        return;
                    }
                    element.innerHTML = svg;
                    element.dataset.mermaidRenderedTheme = theme;
                    if (typeof bindFunctions === 'function') {
                        bindFunctions(element);
                    }
                } catch (error) {
                    if (version === mermaidRenderVersion) {
                        showMermaidError(element, error);
                        element.dataset.mermaidRenderedTheme = theme;
                    }
                } finally {
                    cleanupMermaidStray(renderId);
                }
            }
        });
    };

    const scheduleMermaidRender = () => {
        if (mermaidRenderTimer) {
            clearTimeout(mermaidRenderTimer);
        }
        mermaidRenderTimer = setTimeout(() => {
            mermaidRenderTimer = null;
            renderMermaidDiagramsNow().catch(() => {});
        }, MERMAID_DELAY_MS);
    };

    const renderMermaidDiagrams = (theme) => {
        if (mermaidRenderTimer) {
            clearTimeout(mermaidRenderTimer);
            mermaidRenderTimer = null;
        }
        return renderMermaidDiagramsNow(theme, { force: true });
    };

    // ----- preview rendering -----

    const collectPreviewPreBlocks = (nodes) => {
        const blocks = [];
        for (const node of nodes) {
            if (!node || node.nodeType !== 1) continue;
            if (node.matches && node.matches('pre')) blocks.push(node);
            if (node.querySelectorAll) blocks.push(...node.querySelectorAll('pre'));
        }
        return blocks;
    };

    const enhancePreview = (nodes = null) => {
        const output = document.querySelector('#output');
        if (!output) return;
        const preBlocks = nodes
            ? collectPreviewPreBlocks(nodes)
            : Array.from(output.querySelectorAll('pre'));
        for (const pre of preBlocks) {
            if (pre.classList.contains('mermaid')) continue;
            if (pre.querySelector('.code-copy-button')) continue;
            const codeElement = pre.querySelector('code');
            const codeText = (codeElement || pre).textContent || '';
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'code-copy-button';
            button.setAttribute('aria-label', 'Copy code');
            button.textContent = 'Copy';
            button.addEventListener('click', async (event) => {
                event.preventDefault();
                event.stopPropagation();
                try {
                    await copyTextToClipboard(codeText);
                    flashButtonLabel(button, 'Copied!', 1200, 'copied');
                } catch {
                    flashButtonLabel(button, 'Failed', 1200);
                }
            });
            pre.appendChild(button);
        }
    };

    const applyPreviewHtml = (html) => {
        const output = document.querySelector('#output');
        if (!output) return;
        const { changed } = reconcilePreviewBlocks(output, html);
        if (changed.length > 0) enhancePreview(changed);
        scheduleMermaidRender();
        if (pendingHeading) {
            const headingId = pendingHeading;
            pendingHeading = null;
            requestAnimationFrame(() => scrollToHeading(headingId, 'auto'));
        }
    };

    const getCachedBlock = (rawHtml) => {
        if (!blockCache.has(rawHtml)) return null;
        const sanitized = blockCache.get(rawHtml);
        blockCache.delete(rawHtml);
        blockCache.set(rawHtml, sanitized);
        return sanitized;
    };

    const cacheBlock = (rawHtml, sanitized) => {
        if (blockCache.has(rawHtml)) blockCache.delete(rawHtml);
        blockCache.set(rawHtml, sanitized);
        if (blockCache.size > BLOCK_CACHE_LIMIT) {
            blockCache.delete(blockCache.keys().next().value);
        }
    };

    const yieldToMain = () => new Promise((resolve) => setTimeout(resolve, 0));

    const resolveCompiledBlock = (block, headingIds, oldByKey, occurrences, doc) => {
        const cacheKey = blockCacheKey(block.rawHtml, headingIds);
        let sanitized = getCachedBlock(cacheKey);
        if (sanitized === null) {
            sanitized = sanitizeCompiledHtml(
                { rawHtml: block.rawHtml, headingIds },
                { adapter: engineAdapter },
            );
            cacheBlock(cacheKey, sanitized);
        }
        const occurrence = occurrences.get(sanitized) || 0;
        occurrences.set(sanitized, occurrence + 1);
        const key = `${sanitized}\u0000${occurrence}`;
        const existing = oldByKey.get(key);
        if (existing) {
            oldByKey.delete(key);
            return { entry: { key, nodes: existing }, changed: [] };
        }
        const nodes = createPreviewBlockNodes(sanitized, key, { document: doc });
        return { entry: { key, nodes }, changed: nodes };
    };

    const finalizeBlockPreview = (output, desired, changedNodes, isLongPreview) => {
        output.classList.toggle('long-preview', isLongPreview);
        applyPreviewBlocks(output, desired);
        if (changedNodes.length > 0) enhancePreview(changedNodes);
        scheduleMermaidRender();
        if (pendingHeading) {
            const headingId = pendingHeading;
            pendingHeading = null;
            requestAnimationFrame(() => scrollToHeading(headingId, 'auto'));
        }
    };

    const applyPerBlockPreview = (output, compiled, { isLongPreview }) => {
        if (!output) return;
        if (compiled.hasRawHtml) {
            const sanitized = sanitizeCompiledHtml(compiled, { adapter: engineAdapter });
            output.classList.toggle('long-preview', isLongPreview);
            applyPreviewHtml(sanitized);
            return;
        }
        const rawBlocks = Array.isArray(compiled.blocks) && compiled.blocks.length > 0
            ? compiled.blocks
            : [{ rawHtml: compiled.rawHtml }];
        const oldByKey = readPreviewBlockMap(output);
        const occurrences = new Map();
        const desired = [];
        const changedNodes = [];
        const doc = output.ownerDocument;
        for (const block of rawBlocks) {
            const { entry, changed } = resolveCompiledBlock(block, compiled.headingIds, oldByKey, occurrences, doc);
            desired.push(entry);
            if (changed.length > 0) changedNodes.push(...changed);
        }
        finalizeBlockPreview(output, desired, changedNodes, isLongPreview);
    };

    const prepareCompiledBlocks = async (state, compiled) => {
        const output = document.querySelector('#output');
        if (!output) return false;
        const isLongPreview = state.text.length > LONG_PREVIEW_CHARS;
        if (compiled.hasRawHtml) {
            if (state !== currentState || state.previewCancelled) return false;
            const sanitized = sanitizeCompiledHtml(compiled, { adapter: engineAdapter });
            output.classList.toggle('long-preview', isLongPreview);
            applyPreviewHtml(sanitized);
            state.previewApplied = true;
            return true;
        }
        const rawBlocks = Array.isArray(compiled.blocks) && compiled.blocks.length > 0
            ? compiled.blocks
            : [{ rawHtml: compiled.rawHtml }];
        const oldByKey = readPreviewBlockMap(output);
        const occurrences = new Map();
        const desired = [];
        const changedNodes = [];
        const doc = output.ownerDocument;
        let sliceStart = performance.now();

        for (const block of rawBlocks) {
            if (state !== currentState || state.previewCancelled) return false;
            const { entry, changed } = resolveCompiledBlock(block, compiled.headingIds, oldByKey, occurrences, doc);
            desired.push(entry);
            if (changed.length > 0) changedNodes.push(...changed);
            if (performance.now() - sliceStart >= BLOCK_SLICE_MS) {
                await yieldToMain();
                sliceStart = performance.now();
            }
        }

        if (state !== currentState || state.previewCancelled) return false;
        finalizeBlockPreview(output, desired, changedNodes, isLongPreview);
        state.previewApplied = true;
        return true;
    };

    // ----- validation -----

    const MARKER_OWNER = 'docu-validation';

    const setValidationMarkers = (diagnostics) => {
        if (!editor || !monaco.editor || typeof monaco.editor.setModelMarkers !== 'function') return;
        const model = editor.getModel();
        if (!model) return;
        monaco.editor.setModelMarkers(model, MARKER_OWNER, toMonacoMarkers(diagnostics, monaco));
    };

    const updateValidationStatus = ({ severity, text }) => {
        const element = /** @type {HTMLElement | null} */ (document.querySelector('#validation-status'));
        if (!element) return;
        if (!text) {
            element.hidden = true;
            element.textContent = '';
            element.className = 'validation-status';
            return;
        }
        element.hidden = false;
        element.textContent = text;
        element.className = `validation-status validation-status-${severity}`;
    };

    const describeValidationResult = (result) => {
        if (result.status === 'error') {
            const failed = (result.checks || []).find((check) => check.status === 'failed');
            const message = failed?.error?.message || 'Unknown validation error';
            return { severity: 'error', text: `Validation failed: ${message}` };
        }
        if (result.status === 'incomplete') {
            const skipped = (result.checks || []).filter((check) => check.status === 'skipped');
            const descriptions = skipped.map((check) => {
                if (check.id === 'markdownlint' && check.reason === 'size-limit') {
                    const maxLength = check.details?.maxLength;
                    const limit = Number.isFinite(maxLength)
                        ? maxLength.toLocaleString('en-US')
                        : 'the size limit';
                    return `Markdown lint skipped for documents over ${limit} characters.`;
                }
                const reason = check.reason ? ` (${check.reason})` : '';
                return `${check.id} check skipped${reason}.`;
            });
            return {
                severity: 'incomplete',
                text: `Validation incomplete: ${descriptions.join(' ') || 'some checks were skipped.'}`
            };
        }
        const count = Array.isArray(result.diagnostics) ? result.diagnostics.length : 0;
        if (count > 0) {
            return { severity: 'findings', text: `${count} ${count === 1 ? 'problem' : 'problems'}` };
        }
        return { severity: 'clean', text: '' };
    };

    const clearValidationUi = () => {
        setValidationMarkers([]);
        updateValidationStatus({ severity: 'clean', text: '' });
    };

    const applyValidationResult = (result, error, failed = false) => {
        try {
            if (failed) {
                setValidationMarkers([]);
                const message = error && typeof error.message === 'string' ? error.message : String(error);
                updateValidationStatus({ severity: 'error', text: `Validation failed: ${message}` });
            } else {
                setValidationMarkers(result.diagnostics);
                updateValidationStatus(describeValidationResult(result));
            }
        } catch {
            // Marker and status updates are best-effort UI work.
        }
    };

    const isCancelledError = (error) => Boolean(error) && error.code === 'WORKER_CANCELLED';

    const skippedLintCheck = (length) => ({
        id: 'markdownlint',
        status: 'skipped',
        reason: 'size-limit',
        details: { length, maxLength: LINT_MAX_CHARS },
        diagnostics: [],
    });

    const renderSyncPreview = (state) => {
        if (state.syncPreviewAttempted || state.previewApplied) return;
        state.syncPreviewAttempted = true;
        try {
            const compiled = compileMarkdown(state.text, {
                platform: state.platform,
                collectBlocks: true,
            });
            if (state !== currentState) return;
            const output = document.querySelector('#output');
            if (output) {
                applyPerBlockPreview(output, compiled, {
                    isLongPreview: state.text.length > LONG_PREVIEW_CHARS,
                });
            }
            state.previewApplied = true;
        } catch {
            // Keep the previous preview if the synchronous fallback also fails.
        }
    };

    const runSyncValidation = async (state) => {
        if (!showProblems || state.syncValidationStarted || state.validationApplied) return;
        state.syncValidationStarted = true;
        const runId = ++state.validationRunId;
        let result;
        let error;
        let failed = false;
        try {
            result = await engine.validate(state.text, {
                maxLength: LINT_MAX_CHARS,
                platform: state.platform,
            });
        } catch (caught) {
            failed = true;
            error = caught;
        }
        if (state !== currentState || state.validationRunId !== runId) return;
        state.validationOutcome = { result, error, failed };
        state.validationApplied = true;
        if (!showProblems) return;
        applyValidationResult(result, error, failed);
    };

    const startMermaidValidation = (state) => {
        if (!showProblems || state.mermaidStarted || !state.compiled) return;
        state.mermaidStarted = true;
        const runId = state.activeValidationRunId;
        const fences = Array.isArray(state.compiled.fences) ? state.compiled.fences : [];
        checkMermaidFences(fences, {
            file: null,
            isCancelled: () => state !== currentState || !showProblems || state.validationRunId !== runId,
        }).then((check) => {
            if (state !== currentState || !showProblems || state.validationRunId !== runId) return;
            state.mermaid = check;
            maybeCompleteWorkerValidation(state);
        }).catch((error) => {
            if (state !== currentState || !showProblems || state.validationRunId !== runId) return;
            state.mermaid = {
                id: 'mermaid',
                status: 'failed',
                diagnostics: [],
                error: {
                    code: 'MERMAID_RUNTIME_ERROR',
                    message: error && typeof error.message === 'string' ? error.message : String(error),
                },
            };
            maybeCompleteWorkerValidation(state);
        });
    };

    const maybeCompleteWorkerValidation = (state) => {
        if (state !== currentState || !showProblems || !state.validationRequested || state.validationApplied) return;
        if (!state.lint || !state.compiled || !state.mermaid) return;
        state.validationApplied = true;
        const result = composeValidation({
            lintCheck: state.lint,
            compileResult: state.compiled,
            mermaidCheck: state.mermaid,
            uncheckedFeatures: getUncheckedFeatures(state.platform),
        });
        state.validationOutcome = { result, error: null, failed: false };
        applyValidationResult(result, null, false);
    };

    const requestWorkerValidation = (state) => {
        if (!showProblems || state !== currentState || state.validationRequested) return;
        state.validationRequested = true;
        const runId = ++state.validationRunId;
        state.activeValidationRunId = runId;
        if (state.text.length > LINT_MAX_CHARS) {
            state.lint = skippedLintCheck(state.text.length);
        } else {
            state.lintRequested = true;
            if (!lintTask) lintTask = createLatestWorkerTask(createEngineWorker);
            lintTask.run({
                type: 'lint',
                markdown: state.text,
                options: { maxLength: LINT_MAX_CHARS },
            }).then((check) => {
                if (state !== currentState || !showProblems || state.validationRunId !== runId) return;
                state.lint = check;
                maybeCompleteWorkerValidation(state);
            }).catch((error) => {
                if (isCancelledError(error) || state !== currentState || !showProblems || state.validationRunId !== runId) return;
                fallbackToSync(state);
            });
        }
        if (state.compiled) {
            startMermaidValidation(state);
            maybeCompleteWorkerValidation(state);
        }
    };

    const fallbackToSync = (state) => {
        workersEnabled = false;
        if (renderTimer) {
            clearTimeout(renderTimer);
            renderTimer = null;
        }
        if (compileTask) {
            compileTask.dispose();
            compileTask = null;
        }
        if (lintTask) {
            lintTask.dispose();
            lintTask = null;
        }
        if (state !== currentState) return;
        state.previewCancelled = true;
        if (!state.previewApplied && !state.syncPreviewAttempted) renderSyncPreview(state);
        if (showProblems && state.validationRequested && !state.syncValidationStarted && !state.validationApplied) {
            if (lintTimer) {
                clearTimeout(lintTimer);
                lintTimer = null;
            }
            runSyncValidation(state);
        }
    };

    const runWorkerCompile = (state) => {
        if (!compileTask) compileTask = createLatestWorkerTask(createEngineWorker);
        const started = performance.now();
        compileTask.run({
            type: 'compile',
            markdown: state.text,
            options: { platform: state.platform },
        }).then((compiled) => {
            if (state !== currentState) return;
            lastCompileMs = Math.min(5000, performance.now() - started);
            state.compiled = compiled;
            if (showProblems && state.validationRequested) {
                startMermaidValidation(state);
                maybeCompleteWorkerValidation(state);
            }
            prepareCompiledBlocks(state, compiled).catch(() => {
                if (state !== currentState || state.previewCancelled) return;
                fallbackToSync(state);
            });
        }).catch((error) => {
            if (isCancelledError(error) || state !== currentState) return;
            fallbackToSync(state);
        });
    };

    const scheduleValidationForState = (state, { immediate = false } = {}) => {
        if (lintTimer) {
            clearTimeout(lintTimer);
            lintTimer = null;
        }
        if (!state) return;
        const isEmpty = state.text.length <= LINT_MAX_CHARS && state.text.trim() === '';
        if (!showProblems || isEmpty) {
            clearValidationUi();
            return;
        }
        if (state.validationApplied && state.validationOutcome) {
            const { result, error, failed } = state.validationOutcome;
            applyValidationResult(result, error, failed);
            return;
        }
        const useWorker = workersEnabled && state.text.length > SYNC_RENDER_MAX_CHARS;
        if (immediate) {
            if (useWorker) requestWorkerValidation(state);
            else runSyncValidation(state);
            return;
        }
        lintTimer = setTimeout(() => {
            lintTimer = null;
            if (state !== currentState || !showProblems) return;
            if (workersEnabled && state.text.length > SYNC_RENDER_MAX_CHARS) {
                requestWorkerValidation(state);
            } else {
                runSyncValidation(state);
            }
        }, LINT_DELAY_MS);
    };

    const handleContentChange = (value, { immediateValidation = false } = {}) => {
        cancelHeadingScroll();
        compileTask?.cancel();
        lintTask?.cancel();
        if (renderTimer) {
            clearTimeout(renderTimer);
            renderTimer = null;
        }
        if (lintTimer) {
            clearTimeout(lintTimer);
            lintTimer = null;
        }
        const text = typeof value === 'string' ? value : '';
        const state = {
            revision: ++revision,
            text,
            platform: githubMode ? 'github' : 'docu',
            compiled: null,
            lint: null,
            lintRequested: false,
            validationRequested: false,
            validationApplied: false,
            validationRunId: 0,
            activeValidationRunId: 0,
            validationOutcome: null,
            syncValidationStarted: false,
            mermaidStarted: false,
            mermaid: null,
            previewApplied: false,
            syncPreviewAttempted: false,
            previewCancelled: false,
        };
        currentState = state;

        if (workersEnabled && text.length > SYNC_RENDER_MAX_CHARS) {
            const delay = Math.min(400, Math.max(16, Math.round(lastCompileMs / 2)));
            renderTimer = setTimeout(() => {
                renderTimer = null;
                if (state === currentState) runWorkerCompile(state);
            }, delay);
            scheduleValidationForState(state, { immediate: immediateValidation });
            return;
        }

        renderSyncPreview(state);
        scheduleValidationForState(state, { immediate: immediateValidation });
    };

    const updatePreviewAndValidation = (value, options = {}) => {
        handleContentChange(value, options);
    };

    // ----- scroll sync + headings -----

    const holdScrollGuard = () => {
        isScrolling = true;
        if (scrollGuardTimer) clearTimeout(scrollGuardTimer);
        if (scrollGuardRaf) cancelAnimationFrame(scrollGuardRaf);
        scrollGuardRaf = requestAnimationFrame(() => {
            scrollGuardRaf = null;
            scrollGuardTimer = setTimeout(() => {
                scrollGuardTimer = null;
                isScrolling = false;
            }, 80);
        });
    };

    const findOutputElementById = (id) => {
        const output = document.querySelector('#output');
        if (!output || !id) return null;
        const candidates = output.querySelectorAll('[id]');
        for (const element of candidates) {
            if (element.id === id) return element;
        }
        return null;
    };

    const cancelHeadingScroll = () => {
        headingScrollToken += 1;
        if (headingScrollRaf) {
            cancelAnimationFrame(headingScrollRaf);
            headingScrollRaf = null;
        }
    };

    /** @param {string} id @param {ScrollBehavior} [behavior] */
    const scrollToHeading = (id, behavior = 'smooth') => {
        cancelHeadingScroll();
        const preview = document.querySelector('#preview');
        const output = document.querySelector('#output');
        const target = findOutputElementById(id);
        if (!preview || !target) return false;
        if (!output || !output.classList.contains('long-preview')) {
            const previewRect = preview.getBoundingClientRect();
            const targetRect = target.getBoundingClientRect();
            const top = preview.scrollTop + (targetRect.top - previewRect.top) - 8;
            preview.scrollTo({ top: Math.max(0, top), behavior });
            return true;
        }
        target.scrollIntoView({ block: 'start', behavior: 'auto' });
        const initialDelta = target.getBoundingClientRect().top - preview.getBoundingClientRect().top - 8;
        preview.scrollTop = Math.max(0, preview.scrollTop + initialDelta);
        const token = headingScrollToken;
        let frames = 0;
        let stableFrames = 0;
        const settle = () => {
            headingScrollRaf = null;
            if (token !== headingScrollToken || !target.isConnected) return;
            frames += 1;
            const delta = target.getBoundingClientRect().top - preview.getBoundingClientRect().top - 8;
            if (Math.abs(delta) <= 2) {
                stableFrames += 1;
                if (stableFrames >= 2 || frames >= 12) return;
                headingScrollRaf = requestAnimationFrame(settle);
                return;
            }
            stableFrames = 0;
            const maxTop = Math.max(0, preview.scrollHeight - preview.clientHeight);
            const nextTop = Math.min(maxTop, Math.max(0, preview.scrollTop + delta));
            if (Math.abs(nextTop - preview.scrollTop) >= 1) {
                preview.scrollTop = nextTop;
            }
            if (frames < 12) {
                headingScrollRaf = requestAnimationFrame(settle);
            }
        };
        headingScrollRaf = requestAnimationFrame(settle);
        return true;
    };

    const scrollBothTop = () => {
        cancelHeadingScroll();
        const preview = document.querySelector('#preview');
        if (preview) preview.scrollTop = 0;
        if (editor) {
            try {
                editor.setScrollPosition({ scrollTop: 0, scrollLeft: 0 });
            } catch {
                // editor layout may not be measured yet
            }
        }
    };

    const setupPreviewScrollSync = () => {
        const preview = document.querySelector('#preview');
        if (!preview) return;
        preview.addEventListener('scroll', () => {
            if (!scrollBarSync || isScrolling || !editor) return;
            const previewMax = preview.scrollHeight - preview.clientHeight;
            if (!(previewMax > 0)) return;
            const editorMax = editor.getScrollHeight() - editor.getLayoutInfo().height;
            if (!(editorMax > 0)) return;
            const ratio = Math.min(1, Math.max(0, preview.scrollTop / previewMax));
            holdScrollGuard();
            requestAnimationFrame(() => {
                if (editor) editor.setScrollTop(ratio * editorMax);
            });
        });
    };

    // ----- tabs / document actions -----

    const updateActiveTabTitle = (title) => {
        const container = document.querySelector('#document-tabs');
        if (!container || !currentDocId) return;
        const tabs = /** @type {NodeListOf<HTMLElement>} */ (container.querySelectorAll('.doc-tab'));
        for (const tab of tabs) {
            if (tab.dataset.id !== currentDocId) continue;
            const titleElement = tab.querySelector('.doc-tab-title');
            if (titleElement) titleElement.textContent = title || 'Untitled';
            const closeButton = tab.querySelector('.doc-tab-close');
            if (closeButton) closeButton.setAttribute('aria-label', `Close ${title || 'Untitled'}`);
            break;
        }
    };

    const renderTabs = () => {
        const container = document.querySelector('#document-tabs');
        if (!container) return;
        const newButton = container.querySelector('#new-document-button');
        container.querySelectorAll('.doc-tab').forEach((tab) => tab.remove());
        const fragment = document.createDocumentFragment();
        let activeTab = null;

        for (const doc of docStore.list()) {
            const isActive = doc.id === currentDocId;
            const tab = document.createElement('div');
            tab.className = isActive ? 'doc-tab active' : 'doc-tab';
            tab.dataset.id = doc.id;
            tab.setAttribute('role', 'tab');
            tab.setAttribute('aria-selected', isActive ? 'true' : 'false');
            tab.tabIndex = 0;
            const title = document.createElement('span');
            title.className = 'doc-tab-title';
            title.textContent = doc.title || 'Untitled';
            title.title = doc.title || 'Untitled';
            const closeButton = document.createElement('button');
            closeButton.type = 'button';
            closeButton.className = 'doc-tab-close';
            closeButton.setAttribute('aria-label', `Close ${doc.title || 'Untitled'}`);
            closeButton.textContent = '×';
            closeButton.addEventListener('click', (event) => {
                event.stopPropagation();
                deleteDocument(doc.id);
            });
            tab.addEventListener('click', () => {
                if (doc.id === currentDocId) return;
                const target = docStore.get(doc.id);
                if (target) loadDoc(target, { updateHash: true });
            });
            tab.addEventListener('keydown', (event) => {
                if (event.target !== tab) return;
                if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    tab.click();
                }
            });
            tab.append(title, closeButton);
            fragment.appendChild(tab);
            if (isActive) activeTab = tab;
        }

        if (newButton) container.insertBefore(fragment, newButton);
        else container.appendChild(fragment);

        if (activeTab) {
            const containerRect = container.getBoundingClientRect();
            const tabRect = activeTab.getBoundingClientRect();
            if (tabRect.left < containerRect.left) {
                container.scrollLeft += tabRect.left - containerRect.left - 8;
            } else if (tabRect.right > containerRect.right) {
                container.scrollLeft += tabRect.right - containerRect.right + 8;
            }
        }
    };

    const presetValue = (value) => {
        if (!editor) return;
        suppressEditorChange = true;
        try {
            editor.setValue(typeof value === 'string' ? value : '');
            editor.revealPosition({ lineNumber: 1, column: 1 });
            editor.focus();
        } finally {
            suppressEditorChange = false;
        }
        hasEdited = false;
    };

    const loadDoc = (doc, { updateHash = true } = {}) => {
        if (!doc) return;
        currentDocId = doc.id;
        activeShareHash = doc.shareHash || null;
        docStore.setActiveId(doc.id);
        const content = typeof doc.content === 'string' ? doc.content : '';
        presetValue(content);
        renderTabs();
        updatePreviewAndValidation(content, { immediateValidation: true });
        if (updateHash) replaceUrlHash(encodeDocHash(doc.id));
        scrollBothTop();
        hasEdited = false;
    };

    const deleteDocument = (documentId) => {
        if (!window.confirm(CONFIRM_DELETE_MESSAGE)) return;
        const before = docStore.list();
        const removedIndex = before.findIndex((doc) => doc.id === documentId);
        if (removedIndex === -1) return;
        const wasActive = documentId === currentDocId;
        if (!docStore.remove(documentId)) return;
        if (!wasActive) {
            renderTabs();
            return;
        }
        const remaining = docStore.list();
        if (remaining.length > 0) {
            const nextMeta = remaining[Math.min(removedIndex, remaining.length - 1)];
            const nextDoc = docStore.get(nextMeta.id);
            if (nextDoc) {
                loadDoc(nextDoc, { updateHash: true });
                return;
            }
        }
        const blank = docStore.create({ content: '' });
        loadDoc(blank, { updateHash: true });
    };

    const openDocumentFromContent = (content, filename = null, shareHash = null) => {
        try {
            const doc = docStore.create({ content, filename, shareHash });
            loadDoc(doc, { updateHash: true });
            return true;
        } catch {
            if (editor) {
                presetValue(content);
                updatePreviewAndValidation(content);
                if (currentDocId) {
                    const saved = docStore.save(currentDocId, content);
                    updateActiveTabTitle(saved?.title ?? docStore.deriveTitle(content));
                }
                scrollBothTop();
            }
            return false;
        }
    };

    const setContentForCurrentDoc = (value) => {
        if (!editor) return;
        presetValue(value);
        updatePreviewAndValidation(value, { immediateValidation: true });
        if (currentDocId) {
            const saved = docStore.save(currentDocId, value);
            updateActiveTabTitle(saved?.title ?? docStore.deriveTitle(value));
            docStore.setShareHash(currentDocId, null);
            activeShareHash = null;
            replaceUrlHash(encodeDocHash(currentDocId));
        }
        scrollBothTop();
        hasEdited = false;
    };

    const resetDocument = () => {
        if (!editor) return;
        const changed = editor.getValue() !== defaultInput;
        if (hasEdited || changed) {
            if (!window.confirm(CONFIRM_RESET_MESSAGE)) return;
        }
        setContentForCurrentDoc(defaultInput);
    };

    const clearDocument = () => {
        if (!editor) return;
        if (editor.getValue() !== '') {
            if (!window.confirm(CONFIRM_CLEAR_MESSAGE)) return;
        }
        setContentForCurrentDoc('');
    };

    const ensureMarkdownFilename = (name) => {
        const cleaned = sanitizeFilename(name, 'document');
        if (/\.md$/i.test(cleaned)) return cleaned;
        if (/\.(?:markdown|mdown|mkd|txt)$/i.test(cleaned)) {
            return cleaned.replace(/\.[^.]+$/, '.md');
        }
        return `${cleaned}.md`;
    };

    const saveMarkdownFile = () => {
        if (!editor) return;
        const button = document.querySelector('#save-button');
        try {
            const value = editor.getValue();
            const activeDoc = currentDocId ? docStore.get(currentDocId) : null;
            const baseName = activeDoc?.filename || getDocumentTitle(value);
            const filename = ensureMarkdownFilename(baseName);
            downloadBlob(new Blob([value], { type: 'text/markdown;charset=utf-8' }), filename);
            flashButtonLabel(button, 'Saved!');
        } catch {
            window.alert('Unable to save the file. Please try again.');
        }
    };

    const saveShareState = () => {
        if (!editor) return;
        const value = editor.getValue();
        const compressed = encodeShareHash(value);
        if (currentDocId) {
            try {
                docStore.save(currentDocId, value);
                docStore.setShareHash(currentDocId, compressed);
                activeShareHash = compressed;
            } catch {
                // metadata persistence is best effort
            }
        }
        replaceUrlHash(compressed);
        flashButtonLabel(document.querySelector('#save-button'), 'Saved!');
    };

    // ----- preview CSS / theme -----

    const PREVIEW_CSS_LIGHT = 'css/github-markdown-light.css?v=a1a198514565';
    const PREVIEW_CSS_DARK = 'css/github-markdown-dark_dimmed.css?v=5d3f5d9d207c';

    const setPreviewCss = (useDark) => {
        const link = document.getElementById('gh-markdown-link');
        const desired = useDark ? PREVIEW_CSS_DARK : PREVIEW_CSS_LIGHT;
        if (!link) {
            const newLink = document.createElement('link');
            newLink.id = 'gh-markdown-link';
            newLink.rel = 'stylesheet';
            newLink.href = desired;
            document.head.appendChild(newLink);
            return new Promise((resolve) => {
                newLink.addEventListener('load', resolve, { once: true });
                newLink.addEventListener('error', resolve, { once: true });
            });
        }

        if (link.getAttribute('href') === desired) {
            return Promise.resolve();
        }

        return new Promise((resolve) => {
            link.addEventListener('load', resolve, { once: true });
            link.addEventListener('error', resolve, { once: true });
            link.setAttribute('href', desired);
        });
    };

    const setTheme = (enabled) => {
        document.documentElement.setAttribute('data-theme', enabled ? 'dark' : 'light');
    };

    const initThemeToggle = (settings) => {
        const checkbox = /** @type {HTMLInputElement | null} */ (document.querySelector('#theme-checkbox'));
        if (!checkbox) return;
        checkbox.checked = settings;
        setTheme(settings);

        if (monaco && monaco.editor && typeof monaco.editor.setTheme === 'function') {
            monaco.editor.setTheme(settings ? 'vs-dark' : 'vs');
        }
        setPreviewCss(settings).catch(() => {});

        checkbox.addEventListener('change', (event) => {
            const checked = /** @type {HTMLInputElement} */ (event.currentTarget).checked;
            setTheme(checked);
            saveThemeSettings(checked);
            setPreviewCss(checked).catch(() => {});
            if (monaco && monaco.editor && typeof monaco.editor.setTheme === 'function') {
                monaco.editor.setTheme(checked ? 'vs-dark' : 'vs');
            }
            renderMermaidDiagrams().catch(() => {});
        });
    };

    const initScrollBarSync = (settings) => {
        const checkbox = /** @type {HTMLInputElement | null} */ (document.querySelector('#sync-scroll-checkbox'));
        if (!checkbox) return;
        checkbox.checked = settings;
        scrollBarSync = settings;
        checkbox.addEventListener('change', (event) => {
            scrollBarSync = /** @type {HTMLInputElement} */ (event.currentTarget).checked;
            saveSetting(STORAGE_KEYS.scroll, scrollBarSync);
        });
    };

    const applyRtl = (enabled) => {
        const wrapper = document.querySelector('#preview-wrapper');
        if (wrapper) wrapper.classList.toggle('rtl', Boolean(enabled));
    };

    const initRtlToggle = (settings) => {
        const checkbox = /** @type {HTMLInputElement | null} */ (document.querySelector('#rtl-checkbox'));
        if (!checkbox) return;
        checkbox.checked = settings;
        applyRtl(settings);
        checkbox.addEventListener('change', (event) => {
            const checked = /** @type {HTMLInputElement} */ (event.currentTarget).checked;
            applyRtl(checked);
            saveSetting(STORAGE_KEYS.rtl, checked);
        });
    };

    const initGithubMarkdownToggle = (settings) => {
        const checkbox = /** @type {HTMLInputElement | null} */ (document.querySelector('#github-markdown-checkbox'));
        if (!checkbox) return;
        githubMode = settings;
        checkbox.checked = settings;
        checkbox.addEventListener('change', (event) => {
            githubMode = /** @type {HTMLInputElement} */ (event.currentTarget).checked;
            saveSetting(STORAGE_KEYS.github, githubMode);
            if (editor) {
                const value = editor.getValue();
                updatePreviewAndValidation(value);
            }
        });
    };

    // ----- layout controls -----

    const setupLayoutControls = () => {
        const container = document.querySelector('#container');
        const previewOnlyButton = document.querySelector('#preview-only-button');
        const swapButton = document.querySelector('#swap-layout-button');
        if (!container) return;
        let previewOnly = false;
        let swapped = false;

        if (previewOnlyButton) {
            previewOnlyButton.addEventListener('click', () => {
                previewOnly = !previewOnly;
                container.classList.toggle('preview-only', previewOnly);
                previewOnlyButton.setAttribute('aria-pressed', String(previewOnly));
                previewOnlyButton.textContent = previewOnly ? 'Show editor' : 'Preview only';
                if (editor) editor.layout();
            });
        }

        if (swapButton) {
            swapButton.addEventListener('click', () => {
                swapped = !swapped;
                container.classList.toggle('swapped', swapped);
                swapButton.setAttribute('aria-pressed', String(swapped));
                if (editor) editor.layout();
            });
        }
    };

    const setupDivider = () => {
        let lastVisualLeftRatio = 0.5;
        const divider = document.getElementById('split-divider');
        const editPane = document.getElementById('edit');
        const previewPane = document.getElementById('preview');
        const container = document.getElementById('container');
        if (!divider || !editPane || !previewPane || !container) return;

        let isDragging = false;
        let dragOffset = 0;

        const getVisualPanes = () => {
            const swapped = container.classList.contains('swapped');
            return swapped ? { left: previewPane, right: editPane } : { left: editPane, right: previewPane };
        };

        const applyWidths = (leftWidth, rightWidth) => {
            const panes = getVisualPanes();
            panes.left.style.width = `${leftWidth}px`;
            panes.right.style.width = `${rightWidth}px`;
        };

        divider.addEventListener('mouseenter', () => {
            divider.classList.add('hover');
        });

        divider.addEventListener('mouseleave', () => {
            if (!isDragging) {
                divider.classList.remove('hover');
            }
        });

        divider.addEventListener('mousedown', (event) => {
            isDragging = true;
            divider.classList.add('active');
            document.body.style.cursor = 'col-resize';
            const dividerRect = divider.getBoundingClientRect();
            dragOffset = event.clientX - dividerRect.left;
            event.preventDefault();
        });

        divider.addEventListener('dblclick', () => {
            const containerRect = container.getBoundingClientRect();
            const dividerWidth = divider.offsetWidth;
            const availableWidth = containerRect.width - dividerWidth;
            if (!(availableWidth > 0)) return;
            const halfWidth = availableWidth / 2;
            applyWidths(halfWidth, halfWidth);
            lastVisualLeftRatio = 0.5;
            if (editor) editor.layout();
        });

        document.addEventListener('mousemove', (event) => {
            if (!isDragging) return;
            document.body.style.userSelect = 'none';
            const containerRect = container.getBoundingClientRect();
            const dividerWidth = divider.offsetWidth;
            const availableWidth = containerRect.width - dividerWidth;
            if (!(availableWidth > 0)) return;
            const minWidth = Math.min(100, availableWidth / 2);
            const maxWidth = availableWidth - minWidth;
            const offsetX = event.clientX - containerRect.left;
            const desiredLeftWidth = offsetX - dragOffset;
            const leftWidth = Math.max(minWidth, Math.min(desiredLeftWidth, maxWidth));
            const rightWidth = availableWidth - leftWidth;
            applyWidths(leftWidth, rightWidth);
            lastVisualLeftRatio = leftWidth / availableWidth;
        });

        document.addEventListener('mouseup', () => {
            if (!isDragging) return;
            isDragging = false;
            divider.classList.remove('active');
            divider.classList.remove('hover');
            document.body.style.cursor = '';
            document.body.style.userSelect = '';
            if (editor) editor.layout();
        });

        window.addEventListener('resize', () => {
            const containerRect = container.getBoundingClientRect();
            const dividerWidth = divider.offsetWidth;
            const availableWidth = containerRect.width - dividerWidth;
            if (!(availableWidth > 0)) return;
            const leftWidth = availableWidth * lastVisualLeftRatio;
            const rightWidth = availableWidth - leftWidth;
            applyWidths(leftWidth, rightWidth);
        });
    };

    // ----- open / convert -----

    const looksLikeHtml = (text) => typeof text === 'string' && /<[a-z!/][^>]*>/i.test(text);

    const setupOpenButton = () => {
        const button = /** @type {HTMLButtonElement | null} */ (document.querySelector('#open-button'));
        const input = /** @type {HTMLInputElement | null} */ (document.querySelector('#open-file-input'));
        if (!button || !input) return;

        button.addEventListener('click', () => {
            input.click();
        });

        input.addEventListener('change', async () => {
            const file = input.files && input.files[0];
            // Allow the same file to be selected again, including after a failed read.
            input.value = '';
            if (!file) return;

            button.disabled = true;
            try {
                let content;
                try {
                    content = await file.text();
                } catch {
                    window.alert('Unable to read this file. Please try again.');
                    return;
                }

                const fileName = file.name || 'document.md';
                const isHtmlFile = /\.html?$/i.test(fileName)
                    || /^\s*(?:<!doctype\s+html|<html[\s>])/i.test(content);
                let markdown = content;
                let newFilename = fileName;
                if (isHtmlFile) {
                    try {
                        markdown = engine.htmlToMarkdown(content);
                    } catch {
                        window.alert('Unable to convert this HTML file. Please try again.');
                        return;
                    }
                    newFilename = `${fileName.replace(/\.html?$/i, '') || 'document'}.md`;
                }
                openDocumentFromContent(markdown, newFilename);
            } catch {
                window.alert('Unable to read this file. Please try again.');
            } finally {
                button.disabled = false;
            }
        });
    };

    const setupHtmlToMarkdownButton = () => {
        const button = /** @type {HTMLButtonElement | null} */ (document.querySelector('#html-to-markdown-button'));
        if (!button) return;
        button.title = 'Convert HTML from clipboard to Markdown';
        button.addEventListener('click', async () => {
            if (button.disabled) return;
            button.disabled = true;
            try {
                const clipboard = navigator.clipboard;
                if (!clipboard) {
                    throw new Error('Clipboard API unavailable');
                }
                let html = '';
                let readFailed = typeof clipboard.read !== 'function' && typeof clipboard.readText !== 'function';
                if (typeof clipboard.read === 'function' && typeof ClipboardItem !== 'undefined') {
                    try {
                        const items = await clipboard.read();
                        for (const item of items || []) {
                            const types = item && item.types ? Array.from(item.types) : [];
                            if (types.includes('text/html') && typeof item.getType === 'function') {
                                const blob = await item.getType('text/html');
                                const text = await blob.text();
                                if (text && text.trim()) {
                                    html = text;
                                    break;
                                }
                            }
                        }
                    } catch {
                        readFailed = true;
                    }
                }
                if (!html && typeof clipboard.readText === 'function') {
                    try {
                        const text = await clipboard.readText();
                        readFailed = false;
                        if (looksLikeHtml(text)) {
                            html = text;
                        }
                    } catch {
                        readFailed = true;
                    }
                }
                if (readFailed && !html) {
                    throw new Error('Unable to read clipboard');
                }
                if (!html || !html.trim()) {
                    window.alert('No HTML content found in clipboard.');
                    return;
                }
                let markdown = '';
                try {
                    markdown = engine.htmlToMarkdown(html);
                } catch {
                    markdown = '';
                }
                if (!markdown.trim()) {
                    window.alert('No HTML content found in clipboard.');
                    return;
                }
                openDocumentFromContent(markdown, null);
            } catch {
                window.alert('Unable to read HTML from clipboard. Allow clipboard access and copy the HTML again.');
            } finally {
                button.disabled = false;
            }
        });
    };

    // ----- copy / save / reset / clear -----

    const setupResetButton = () => {
        const button = document.querySelector('#reset-button');
        if (!button) return;
        button.addEventListener('click', (event) => {
            event.preventDefault();
            resetDocument();
        });
    };

    const setupClearButton = () => {
        const button = document.querySelector('#clear-button');
        if (!button) return;
        button.addEventListener('click', (event) => {
            event.preventDefault();
            clearDocument();
        });
    };

    const setupSaveButton = () => {
        const button = document.querySelector('#save-button');
        if (!button) return;
        button.addEventListener('click', (event) => {
            event.preventDefault();
            saveMarkdownFile();
        });
    };

    const setupCopyButton = () => {
        const button = document.querySelector('#copy-button');
        if (!button) return;
        button.addEventListener('click', async (event) => {
            event.preventDefault();
            if (!editor) return;
            try {
                await copyTextToClipboard(editor.getValue());
                flashButtonLabel(button, 'Copied!');
            } catch {
                window.alert('Unable to copy to clipboard. Please try again.');
            }
        });
    };

    const setupCopyPreviewButton = () => {
        const button = document.querySelector('#copy-preview-button');
        if (!button) return;
        button.addEventListener('click', async (event) => {
            event.preventDefault();
            try {
                await runWithoutCodeCopyButtons((output) => copyPreviewToClipboard(output));
                flashButtonLabel(button, 'Copied!');
            } catch {
                window.alert('Unable to copy preview. Please try again.');
            }
        });
    };

    // ----- export -----

    const closeExportMenu = (restoreFocus = false) => {
        const menu = document.querySelector('#export-menu');
        const trigger = /** @type {HTMLButtonElement | null} */ (document.querySelector('#export-button'));
        if (!menu) return;
        menu.classList.remove('open');
        if (trigger) {
            trigger.setAttribute('aria-expanded', 'false');
            if (restoreFocus) trigger.focus();
        }
    };

    const setExportMenuOpen = (open) => {
        const menu = document.querySelector('#export-menu');
        const trigger = document.querySelector('#export-button');
        if (!menu || !trigger) return;
        menu.classList.toggle('open', open);
        trigger.setAttribute('aria-expanded', open ? 'true' : 'false');
    };

    const setupExportMenu = () => {
        const menu = document.querySelector('#export-menu');
        const trigger = document.querySelector('#export-button');
        if (!menu || !trigger) return;
        trigger.addEventListener('click', (event) => {
            event.preventDefault();
            if (exportInProgress) return;
            setExportMenuOpen(!menu.classList.contains('open'));
        });
        document.addEventListener('click', (event) => {
            if (!menu.classList.contains('open')) return;
            if (event.target instanceof Node && menu.contains(event.target)) return;
            closeExportMenu();
        });
    };

    const setupAppMenu = () => {
        const button = document.querySelector('#menu-toggle-button');
        const menu = document.querySelector('#app-menu');
        if (!(button instanceof HTMLButtonElement) || !(menu instanceof HTMLElement)) return;
        menu.addEventListener('toggle', () => {
            const open = menu.matches(':popover-open');
            button.setAttribute('aria-expanded', String(open));
            button.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
        });
    };

    const runWithoutCodeCopyButtons = async (task) => {
        const output = document.querySelector('#output');
        if (!output) throw new Error('Missing preview');
        output.querySelectorAll('.code-copy-button').forEach((button) => button.remove());
        output.classList.add('exporting');
        try {
            return await task(output);
        } finally {
            output.classList.remove('exporting');
            enhancePreview();
        }
    };

    const withLightPreview = async (task) => {
        const wasDark = document.documentElement.getAttribute('data-theme') === 'dark';
        if (wasDark) {
            document.documentElement.setAttribute('data-theme', 'light');
            await setPreviewCss(false);
        }
        try {
            await renderMermaidDiagrams('default');
            try {
                await document.fonts?.ready;
            } catch {
                // font loading is best effort
            }
            return await task();
        } finally {
            if (wasDark) {
                document.documentElement.setAttribute('data-theme', 'dark');
                try {
                    await setPreviewCss(true);
                } catch {
                    // restore best effort
                }
                try {
                    await renderMermaidDiagrams('dark');
                } catch {
                    // restore best effort
                }
            }
        }
    };

    const runExport = async (progressLabel, task) => {
        if (exportInProgress) return false;
        const trigger = /** @type {HTMLButtonElement | null} */ (document.querySelector('#export-button'));
        const items = /** @type {HTMLButtonElement[]} */ (
            Array.from(document.querySelectorAll('#export-html, #export-doc, #export-pdf'))
        );
        const baseLabel = trigger ? (trigger.dataset.label || trigger.textContent || 'Export') : 'Export';
        if (trigger) {
            clearButtonFlash(trigger);
            trigger.dataset.label = baseLabel;
        }
        exportInProgress = true;
        if (trigger) {
            trigger.disabled = true;
            trigger.textContent = progressLabel;
        }
        items.forEach((item) => {
            item.disabled = true;
        });
        try {
            await task((label) => {
                if (trigger) trigger.textContent = label;
            });
            return true;
        } finally {
            exportInProgress = false;
            if (trigger) {
                trigger.disabled = false;
                trigger.textContent = baseLabel;
            }
            items.forEach((item) => {
                item.disabled = false;
            });
        }
    };

    const handleExportHtml = async () => {
        try {
            const ran = await runExport('Exporting…', async () => {
                await withLightPreview(async () => {
                    await runWithoutCodeCopyButtons(async (output) => {
                        const styles = collectDocumentStyles(document);
                        const title = getDocumentTitle(editor.getValue());
                        exportHtml({ bodyHtml: output.innerHTML, title, styles });
                    });
                });
            });
            if (ran) {
                flashButtonLabel(document.querySelector('#export-button'), 'Downloaded!');
            }
        } catch {
            window.alert('Unable to export HTML. Please try again.');
        }
    };

    const handleExportDoc = async () => {
        try {
            const ran = await runExport('Exporting…', async () => {
                await withLightPreview(async () => {
                    await runWithoutCodeCopyButtons(async (output) => {
                        const title = getDocumentTitle(editor.getValue());
                        const bodyHtml = inlineTableStyles(output);
                        exportDoc({ bodyHtml, title });
                    });
                });
            });
            if (ran) {
                flashButtonLabel(document.querySelector('#export-button'), 'Downloaded!');
            }
        } catch {
            window.alert('Unable to export DOC. Please try again.');
        }
    };

    const handleExportPdf = async () => {
        try {
            const ran = await runExport('Exporting…', async (setProgressLabel) => {
                await withLightPreview(async () => {
                    await runWithoutCodeCopyButtons(async (output) => {
                        const title = getDocumentTitle(editor.getValue());
                        await exportPdf({
                            sourceEl: output,
                            title,
                            onProgress: (page, total) => {
                                setProgressLabel(`Exporting ${page}/${total}…`);
                            }
                        });
                    });
                });
            });
            if (ran) {
                flashButtonLabel(document.querySelector('#export-button'), 'Downloaded!');
            }
        } catch {
            window.alert('Unable to export PDF. Please try again.');
        }
    };

    const setupExportActions = () => {
        const htmlItem = document.querySelector('#export-html');
        const docItem = document.querySelector('#export-doc');
        const pdfItem = document.querySelector('#export-pdf');
        if (htmlItem) {
            htmlItem.addEventListener('click', () => {
                closeExportMenu();
                handleExportHtml();
            });
        }
        if (docItem) {
            docItem.addEventListener('click', () => {
                closeExportMenu();
                handleExportDoc();
            });
        }
        if (pdfItem) {
            pdfItem.addEventListener('click', () => {
                closeExportMenu();
                handleExportPdf();
            });
        }
    };

    // ----- misc setup -----

    const setupNewDocumentButton = () => {
        const button = document.querySelector('#new-document-button');
        if (!button) return;
        button.addEventListener('click', () => {
            try {
                const doc = docStore.create({ content: '' });
                loadDoc(doc, { updateHash: true });
            } catch {
                // storage failure; keep current document
            }
        });
    };

    const setupInternalLinks = () => {
        const output = document.querySelector('#output');
        if (!output) return;
        output.addEventListener('click', (event) => {
            const target = /** @type {Element | null} */ (event.target);
            const link = target && typeof target.closest === 'function' ? target.closest('a[href]') : null;
            if (!link || !output.contains(link)) return;
            const href = link.getAttribute('href');
            if (!href || !href.startsWith('#')) return;
            if (href.startsWith('#doc=') || href.startsWith('#md=')) return;
            let id = href.slice(1);
            try {
                id = decodeURIComponent(id);
            } catch {
                // keep raw id
            }
            if (scrollToHeading(id, 'smooth')) {
                event.preventDefault();
            }
        });
    };

    const setupKeyboardShortcuts = () => {
        document.addEventListener('keydown', (event) => {
            const key = (event.key || '').toLowerCase();
            if ((event.ctrlKey || event.metaKey) && !event.altKey && key === 's') {
                event.preventDefault();
                saveShareState();
                return;
            }
            if (event.key === 'Escape') {
                const menu = document.querySelector('#export-menu');
                if (menu && menu.classList.contains('open')) {
                    event.preventDefault();
                    closeExportMenu(true);
                }
            }
        });
    };

    const setupHashRouting = () => {
        window.addEventListener('hashchange', () => {
            const parsed = parseLocationHash(location.hash);
            if (!parsed) return;
            if (parsed.type === 'share') {
                const normalized = location.hash.replace(/^#/, '');
                let doc = docStore.findByShareHash(normalized);
                if (!doc) {
                    try {
                        doc = docStore.create({ content: parsed.content, shareHash: normalized });
                    } catch {
                        doc = null;
                    }
                }
                if (doc) loadDoc(doc, { updateHash: false });
                return;
            }
            if (parsed.type === 'doc') {
                if (parsed.id === currentDocId) return;
                const doc = docStore.get(parsed.id);
                if (doc) {
                    loadDoc(doc, { updateHash: false });
                    return;
                }
                const fallback = docStore.get(docStore.getActiveId()) || docStore.ensureInitialDoc(defaultInput);
                loadDoc(fallback, { updateHash: true });
                return;
            }
            if (parsed.type === 'heading') {
                pendingHeading = null;
                scrollToHeading(parsed.id, 'smooth');
            }
        });
    };

    const updateProblemsButton = (button, enabled) => {
        if (!button) return;
        button.setAttribute('aria-pressed', String(enabled));
        button.textContent = enabled ? 'Hide problems' : 'Show problems';
    };

    const setProblemsVisible = (enabled) => {
        showProblems = Boolean(enabled);
        if (!showProblems) {
            if (lintTimer) {
                clearTimeout(lintTimer);
                lintTimer = null;
            }
            lintTask?.cancel();
            if (currentState && !currentState.validationApplied) {
                currentState.validationRunId += 1;
                currentState.validationRequested = false;
                currentState.lintRequested = false;
                currentState.lint = null;
                currentState.mermaidStarted = false;
                currentState.mermaid = null;
                currentState.syncValidationStarted = false;
            }
            clearValidationUi();
        } else if (currentState) {
            scheduleValidationForState(currentState, { immediate: true });
        }
        if (editor) editor.layout();
    };

    const initProblemsToggle = (settings) => {
        showProblems = Boolean(settings);
        const button = /** @type {HTMLButtonElement | null} */ (document.querySelector('#toggle-problems-button'));
        if (!button) return;
        updateProblemsButton(button, showProblems);
        button.addEventListener('click', () => {
            const next = !showProblems;
            updateProblemsButton(button, next);
            saveSetting(STORAGE_KEYS.problems, next);
            setProblemsVisible(next);
        });
    };

    const loadInitialDocument = () => {
        const parsed = parseLocationHash(location.hash);
        if (parsed && parsed.type === 'share') {
            const normalized = location.hash.replace(/^#/, '');
            let doc = docStore.findByShareHash(normalized);
            if (!doc) {
                try {
                    doc = docStore.create({ content: parsed.content, shareHash: normalized });
                } catch {
                    doc = docStore.ensureInitialDoc(defaultInput);
                    loadDoc(doc, { updateHash: true });
                    return;
                }
            }
            docStore.setActiveId(doc.id);
            loadDoc(doc, { updateHash: false });
            return;
        }
        if (parsed && parsed.type === 'doc') {
            const doc = docStore.get(parsed.id);
            if (doc) {
                docStore.setActiveId(doc.id);
                loadDoc(doc, { updateHash: false });
                return;
            }
            const fallback = docStore.ensureInitialDoc(defaultInput);
            loadDoc(fallback, { updateHash: true });
            return;
        }
        if (parsed && parsed.type === 'heading') {
            pendingHeading = parsed.id;
            const doc = docStore.ensureInitialDoc(defaultInput);
            loadDoc(doc, { updateHash: false });
            return;
        }
        const doc = docStore.ensureInitialDoc(defaultInput);
        loadDoc(doc, { updateHash: true });
    };

    // ----- entry point -----
    editor = setupEditor();
    initThemeToggle(loadThemeSettings());
    initScrollBarSync(loadSetting(STORAGE_KEYS.scroll, false));
    initRtlToggle(loadSetting(STORAGE_KEYS.rtl, false));
    initGithubMarkdownToggle(loadSetting(STORAGE_KEYS.github, false));
    initProblemsToggle(loadSetting(STORAGE_KEYS.problems, false));
    setupPreviewScrollSync();
    setupOpenButton();
    setupHtmlToMarkdownButton();
    setupResetButton();
    setupClearButton();
    setupSaveButton();
    setupCopyButton();
    setupCopyPreviewButton();
    setupExportMenu();
    setupAppMenu();
    setupExportActions();
    setupLayoutControls();
    setupNewDocumentButton();
    setupDivider();
    setupInternalLinks();
    setupKeyboardShortcuts();
    setupHashRouting();
    loadInitialDocument();
    scheduleAnalytics();
};

init().catch(console.error);
