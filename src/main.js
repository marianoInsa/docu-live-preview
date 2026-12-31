import { getItem, setItem, removeItem } from './storage.js';
import { encodeShareHash, encodeDocHash, parseLocationHash } from './share-state.js';
import { createDocumentStore } from './documents.js';
import { getUncheckedFeatures } from './engine/platform.js';
import { composeValidation } from './engine/validation.js';
import {
    applyPreviewBlocks,
    createPreviewBlockNodes,
    readPreviewBlockMap,
    reconcilePreviewBlocks,
} from './preview-dom.js';
import { blockCacheKey, createLatestWorkerTask } from './preview-runtime.js';
import { createBlockCache } from './block-cache.js';
import { yieldToMain } from './yield.js';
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
import { applyTheme, isPreviewDark } from './theme-runtime.js';
import { createEditorController } from './editor/controller.js';
import { renderMermaid } from './engine/mermaid-renderer.js';
import { ensureMathStyles } from './engine/math-styles.js';
import {
    activateDefaultSnapshot,
    captureMermaidSnapshots,
    clearDefaultSnapshot,
    ensureDefaultSnapshot,
    getSnapshotMermaidSvg,
    isDefaultSnapshotActive,
} from './default-snapshot.js';
import { scheduleAnalytics } from './analytics.js';
import { DEFAULT_INPUT } from './sample-document.js';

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
const MAX_SNAPSHOT_CACHE_ENTRIES = 32;
const SYNC_RENDER_MAX_CHARS = 2000;
const LONG_PREVIEW_CHARS = 20000;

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
    let isScrolling = false;
    let scrollGuardRaf = null;
    let scrollGuardTimer = null;
    let scrollSyncRaf = null;
    /** @type {{ target: 'editor' | 'preview', ratio: number } | null} */
    let pendingScrollSync = null;
    let previewScrollMax = 0;
    let editorScrollMax = 0;
    let editorScrollTop = 0;
    let headingScrollToken = 0;
    let headingScrollRaf = null;
    let mermaidRenderTimer = null;
    let mermaidRenderVersion = 0;
    let pendingMermaidRender = false;
    let lintTimer = null;
    let pendingLintState = null;
    let renderTimer = null;
    let pendingRenderState = null;
    let activeCompileState = null;
    let workPaused = false;
    let revision = 0;
    let themeRevision = 0;
    let currentState = null;
    let lastCompileMs = 0;
    let workersEnabled = typeof Worker !== 'undefined';
    let compileTask = null;
    let lintTask = null;
    const blockCache = createBlockCache();
    let exportInProgress = false;
    let previewRuntimePromise = null;
    let browserEnginePromise = null;
    /** @type {Map<string, string>} */
    const mermaidSnapshotCache = new Map();
    const captureSnapshots = (root, theme) => {
        captureMermaidSnapshots(mermaidSnapshotCache, root, theme);
        while (mermaidSnapshotCache.size > MAX_SNAPSHOT_CACHE_ENTRIES) {
            mermaidSnapshotCache.delete(mermaidSnapshotCache.keys().next().value);
        }
    };
    /** @type {'light' | 'dark' | null} */
    let activeSnapshotTheme = null;
    const ensureMathStylesSafely = () => ensureMathStyles()
        .catch(() => {})
        .then(() => refreshScrollMetrics());
    const loadPreviewRuntime = () => {
        if (!previewRuntimePromise) {
            previewRuntimePromise = import('./engine/browser-runtime.js').then((runtime) => ({
                compileMarkdown: runtime.compileMarkdown,
                sanitizeCompiledHtml: runtime.sanitizeCompiledHtml,
                adapter: runtime.createBrowserDomAdapter(),
            })).catch((error) => {
                previewRuntimePromise = null;
                throw error;
            });
        }
        return previewRuntimePromise;
    };
    const loadBrowserEngine = () => {
        if (!browserEnginePromise) {
            browserEnginePromise = import('./engine/browser-engine.js').catch((error) => {
                browserEnginePromise = null;
                throw error;
            });
        }
        return browserEnginePromise;
    };
    const createCompileWorker = () => new Worker(new URL('./engine/compile-worker.js', import.meta.url), { type: 'module' });
    const createLintWorker = () => new Worker(new URL('./engine/lint-worker.js', import.meta.url), { type: 'module' });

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

    // ----- editor (created via createEditorController at the entry point) -----

    // ----- mermaid -----

    const showMermaidError = (element, error) => {
        const message = error && error.message ? error.message : 'Unable to render Mermaid chart.';
        element.classList.add('mermaid-error');
        element.textContent = `Mermaid render error: ${message}`;
    };

    const getMermaidTheme = () => {
        return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'default';
    };

    // Template theme ('light' | 'dark') for the snapshot, distinct from the
    // Mermaid render theme ('default' | 'dark') used by the cache keys.
    const getSnapshotTheme = () => (isPreviewDark() ? 'dark' : 'light');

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
        captureSnapshots(outputElement, theme);
        const pendingElements = () => /** @type {HTMLElement[]} */ (Array.from(outputElement.querySelectorAll('.mermaid')))
            .filter((element) => force || element.dataset.mermaidRenderedTheme !== theme);
        if (pendingElements().length === 0) {
            return;
        }

        const version = ++mermaidRenderVersion;
        const elements = pendingElements();
        for (const [index, element] of elements.entries()) {
            if (version !== mermaidRenderVersion) {
                return;
            }
            if (!element.isConnected) {
                continue;
            }

            const source = element.dataset.mermaidSource || element.textContent || '';
            element.dataset.mermaidSource = source;
            element.classList.remove('mermaid-error');

            const snapshotSvg = getSnapshotMermaidSvg(mermaidSnapshotCache, source, theme);
            if (snapshotSvg !== null) {
                if (version !== mermaidRenderVersion) {
                    return;
                }
                element.innerHTML = snapshotSvg;
                element.dataset.mermaidRenderedTheme = theme;
                refreshScrollMetrics();
                continue;
            }

            const renderId = `mermaid-${Date.now()}-${version}-${index}`;
            try {
                const { svg, bindFunctions } = await renderMermaid(source, { theme, renderId, element });
                if (version !== mermaidRenderVersion) {
                    return;
                }
                element.innerHTML = svg;
                element.removeAttribute('data-mermaid-prerendered');
                element.dataset.mermaidRenderedTheme = theme;
                if (typeof bindFunctions === 'function') {
                    bindFunctions(element);
                }
                refreshScrollMetrics();
            } catch (error) {
                if (version === mermaidRenderVersion) {
                    showMermaidError(element, error);
                    element.dataset.mermaidRenderedTheme = theme;
                    refreshScrollMetrics();
                }
            } finally {
                cleanupMermaidStray(renderId);
            }
        }
    };

    const scheduleMermaidRender = () => {
        pendingMermaidRender = true;
        if (mermaidRenderTimer) {
            clearTimeout(mermaidRenderTimer);
        }
        mermaidRenderTimer = setTimeout(() => {
            mermaidRenderTimer = null;
            pendingMermaidRender = false;
            renderMermaidDiagramsNow().catch(() => {});
        }, MERMAID_DELAY_MS);
    };

    const renderMermaidDiagrams = (theme) => {
        pendingMermaidRender = false;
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
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'code-copy-button';
            button.setAttribute('aria-label', 'Copy code');
            button.textContent = 'Copy';
            pre.appendChild(button);
        }
    };

    const setupPreviewCodeCopy = () => {
        const output = document.querySelector('#output');
        if (!output) return;
        output.addEventListener('click', async (event) => {
            const target = /** @type {Element | null} */ (event.target);
            const button = target && typeof target.closest === 'function'
                ? target.closest('.code-copy-button')
                : null;
            if (!button || !output.contains(button)) return;
            const pre = button.closest('pre');
            if (!pre) return;
            event.preventDefault();
            event.stopPropagation();
            const codeElement = pre.querySelector('code');
            const codeText = codeElement
                ? (codeElement.textContent || '')
                : Array.from(pre.childNodes)
                    .filter((node) => node !== button)
                    .map((node) => node.textContent || '')
                    .join('');
            try {
                await copyTextToClipboard(codeText);
                flashButtonLabel(/** @type {HTMLElement} */ (button), 'Copied!', 1200, 'copied');
            } catch {
                flashButtonLabel(/** @type {HTMLElement} */ (button), 'Failed', 1200);
            }
        });
    };

    const applyPreviewHtml = (html) => {
        const output = document.querySelector('#output');
        if (!output) return;
        const { changed } = reconcilePreviewBlocks(output, html);
        if (changed.length > 0) enhancePreview(changed);
        refreshScrollMetrics();
        scheduleMermaidRender();
        if (pendingHeading) {
            const headingId = pendingHeading;
            pendingHeading = null;
            requestAnimationFrame(() => scrollToHeading(headingId, 'auto'));
        }
    };

    const resolveCompiledBlock = (block, headingIds, oldByKey, occurrences, doc, runtime) => {
        const cacheKey = blockCacheKey(block.rawHtml, headingIds);
        let sanitized = blockCache.get(cacheKey);
        if (sanitized === null) {
            sanitized = runtime.sanitizeCompiledHtml(
                { rawHtml: block.rawHtml, headingIds },
                { adapter: runtime.adapter },
            );
            blockCache.set(cacheKey, sanitized);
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
        refreshScrollMetrics();
        scheduleMermaidRender();
        if (pendingHeading) {
            const headingId = pendingHeading;
            pendingHeading = null;
            requestAnimationFrame(() => scrollToHeading(headingId, 'auto'));
        }
    };

    const applyPerBlockPreview = (output, compiled, { isLongPreview, runtime }) => {
        if (!output) return;
        if (compiled.hasRawHtml) {
            const sanitized = runtime.sanitizeCompiledHtml(compiled, { adapter: runtime.adapter });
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
            const { entry, changed } = resolveCompiledBlock(block, compiled.headingIds, oldByKey, occurrences, doc, runtime);
            desired.push(entry);
            if (changed.length > 0) changedNodes.push(...changed);
        }
        finalizeBlockPreview(output, desired, changedNodes, isLongPreview);
    };

    const prepareCompiledBlocks = async (state, compiled, runtime) => {
        const output = document.querySelector('#output');
        if (!output) return false;
        if (typeof compiled.rawHtml === 'string' && compiled.rawHtml.includes('class="katex')) {
            await ensureMathStylesSafely();
            if (state !== currentState || state.previewCancelled) return false;
        }
        const isLongPreview = state.text.length > LONG_PREVIEW_CHARS;
        if (compiled.hasRawHtml) {
            if (state !== currentState || state.previewCancelled) return false;
            const sanitized = runtime.sanitizeCompiledHtml(compiled, { adapter: runtime.adapter });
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
            const { entry, changed } = resolveCompiledBlock(block, compiled.headingIds, oldByKey, occurrences, doc, runtime);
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

    const setValidationMarkers = (diagnostics) => {
        if (!editor) return;
        editor.setDiagnostics(diagnostics);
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

    const renderSyncPreview = async (state) => {
        if (state.syncPreviewAttempted || state.previewApplied) return;
        state.syncPreviewAttempted = true;
        try {
            const runtime = await loadPreviewRuntime();
            if (state !== currentState) return;
            const compiled = runtime.compileMarkdown(state.text, {
                platform: state.platform,
                collectBlocks: true,
            });
            if (state !== currentState) return;
            if (typeof compiled.rawHtml === 'string' && compiled.rawHtml.includes('class="katex')) {
                await ensureMathStylesSafely();
                if (state !== currentState) return;
            }
            const output = document.querySelector('#output');
            if (output) {
                applyPerBlockPreview(output, compiled, {
                    isLongPreview: state.text.length > LONG_PREVIEW_CHARS,
                    runtime,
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
            const { validateMarkdown } = await loadBrowserEngine();
            if (state !== currentState || state.validationRunId !== runId) return;
            result = await validateMarkdown(state.text, {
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
        loadBrowserEngine()
            .then(({ checkMermaidFences }) => checkMermaidFences(fences, {
                file: null,
                isCancelled: () => state !== currentState || !showProblems || state.validationRunId !== runId,
            }))
            .then((check) => {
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
            if (!lintTask) lintTask = createLatestWorkerTask(createLintWorker);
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
                fallbackToSync(state).catch(() => {});
            });
        }
        if (state.compiled) {
            startMermaidValidation(state);
            maybeCompleteWorkerValidation(state);
        }
    };

    const fallbackToSync = async (state) => {
        workersEnabled = false;
        if (renderTimer) {
            clearTimeout(renderTimer);
            renderTimer = null;
        }
        pendingRenderState = null;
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
        if (!state.previewApplied && !state.syncPreviewAttempted) await renderSyncPreview(state);
        if (state !== currentState) return;
        if (showProblems && state.validationRequested && !state.syncValidationStarted && !state.validationApplied) {
            if (lintTimer) {
                clearTimeout(lintTimer);
                lintTimer = null;
            }
            pendingLintState = null;
            await runSyncValidation(state);
        }
    };

    const runWorkerCompile = async (state) => {
        if (activeCompileState === state) return;
        activeCompileState = state;
        try {
            if (!compileTask) compileTask = createLatestWorkerTask(createCompileWorker, { idleTimeoutMs: 30000 });
            const started = performance.now();
            let compiled;
            try {
                compiled = await compileTask.run({
                    type: 'compile',
                    markdown: state.text,
                    options: { platform: state.platform },
                });
            } catch (error) {
                if (isCancelledError(error) || state !== currentState) return;
                fallbackToSync(state).catch(() => {});
                return;
            }
            if (state !== currentState) return;
            lastCompileMs = Math.min(5000, performance.now() - started);
            state.compiled = compiled;
            if (showProblems && state.validationRequested) {
                startMermaidValidation(state);
                maybeCompleteWorkerValidation(state);
            }
            try {
                const runtime = await loadPreviewRuntime();
                if (state !== currentState) return;
                await prepareCompiledBlocks(state, compiled, runtime);
            } catch {
                if (state !== currentState || state.previewCancelled) return;
                fallbackToSync(state).catch(() => {});
            }
        } finally {
            if (activeCompileState === state) activeCompileState = null;
        }
    };

    const scheduleValidationForState = (state, { immediate = false } = {}) => {
        pendingLintState = null;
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
        pendingLintState = state;
        lintTimer = setTimeout(() => {
            lintTimer = null;
            pendingLintState = null;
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
        pendingRenderState = null;
        if (lintTimer) {
            clearTimeout(lintTimer);
            lintTimer = null;
        }
        pendingLintState = null;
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
            snapshotActive: false,
        };
        currentState = state;

        // Untouched default document reuses the prerendered snapshot instead of
        // compiling: no engine, KaTeX JS, Mermaid, CodeMirror or lint load here.
        if (!githubMode && text === DEFAULT_INPUT) {
            const output = document.querySelector('#output');
            const theme = getSnapshotTheme();
            if (output && ensureDefaultSnapshot(output, theme, activeSnapshotTheme)) {
                output.classList.remove('long-preview');
                captureSnapshots(output, getMermaidTheme());
                enhancePreview();
                refreshScrollMetrics();
                activeSnapshotTheme = theme;
                state.previewApplied = true;
                state.snapshotActive = true;
                if (pendingHeading) {
                    const headingId = pendingHeading;
                    pendingHeading = null;
                    requestAnimationFrame(() => scrollToHeading(headingId, 'auto'));
                }
                if (showProblems) {
                    scheduleValidationForState(state, { immediate: immediateValidation });
                }
                return;
            }
            // Activation failed (missing or empty template): fall through to
            // the runtime compile path instead of claiming a snapshot is shown.
        }
        clearDefaultSnapshot(document.querySelector('#output'));
        activeSnapshotTheme = null;

        if (workersEnabled && text.length > SYNC_RENDER_MAX_CHARS) {
            const delay = Math.min(400, Math.max(16, Math.round(lastCompileMs / 2)));
            pendingRenderState = state;
            renderTimer = setTimeout(() => {
                renderTimer = null;
                if (pendingRenderState === state) pendingRenderState = null;
                if (state === currentState) runWorkerCompile(state).catch(() => {});
            }, delay);
            scheduleValidationForState(state, { immediate: immediateValidation });
            return;
        }

        renderSyncPreview(state).catch(() => {});
        scheduleValidationForState(state, { immediate: immediateValidation });
    };

    const updatePreviewAndValidation = (value, options = {}) => {
        handleContentChange(value, options);
    };

    // ----- scroll sync + headings -----

    const refreshScrollMetrics = () => {
        const preview = document.querySelector('#preview');
        if (preview) {
            previewScrollMax = Math.max(0, preview.scrollHeight - preview.clientHeight);
        }
        if (editor) {
            const metrics = editor.getScrollMetrics();
            editorScrollMax = Math.max(0, metrics.scrollHeight - metrics.clientHeight);
            editorScrollTop = metrics.scrollTop;
        }
    };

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
        target.scrollIntoView({ block: 'start', behavior });
        if (!output || !output.classList.contains('long-preview')) return true;
        const token = headingScrollToken;
        headingScrollRaf = requestAnimationFrame(() => {
            headingScrollRaf = null;
            if (token !== headingScrollToken || !target.isConnected) return;
            const delta = target.getBoundingClientRect().top - preview.getBoundingClientRect().top - 8;
            if (Math.abs(delta) <= 2) return;
            const maxTop = Math.max(0, preview.scrollHeight - preview.clientHeight);
            const nextTop = Math.min(maxTop, Math.max(0, preview.scrollTop + delta));
            if (Math.abs(nextTop - preview.scrollTop) >= 1) preview.scrollTop = nextTop;
        });
        return true;
    };

    const cancelScrollSync = () => {
        if (scrollSyncRaf !== null) {
            cancelAnimationFrame(scrollSyncRaf);
            scrollSyncRaf = null;
        }
        pendingScrollSync = null;
    };

    const scheduleScrollSync = (target, ratio) => {
        pendingScrollSync = { target, ratio };
        if (scrollSyncRaf !== null) return;
        scrollSyncRaf = requestAnimationFrame(() => {
            scrollSyncRaf = null;
            const pending = pendingScrollSync;
            pendingScrollSync = null;
            if (!pending) return;
            if (pending.target === 'editor') {
                if (editor) editor.setScrollTop(pending.ratio * editorScrollMax);
                return;
            }
            const preview = document.querySelector('#preview');
            if (preview) preview.scrollTop = pending.ratio * previewScrollMax;
        });
    };

    const scrollBothTop = () => {
        cancelHeadingScroll();
        cancelScrollSync();
        const preview = document.querySelector('#preview');
        if (preview) preview.scrollTop = 0;
        if (editor) editor.scrollToStart();
        editorScrollTop = 0;
    };

    const setupScrollMetricsObserver = () => {
        refreshScrollMetrics();
        if (typeof ResizeObserver === 'function') {
            const observer = new ResizeObserver(() => refreshScrollMetrics());
            for (const selector of ['#editor', '#preview', '#preview-wrapper', '#output']) {
                const element = document.querySelector(selector);
                if (element) observer.observe(element);
            }
        }
        const output = document.querySelector('#output');
        if (output) {
            output.addEventListener('load', () => refreshScrollMetrics(), true);
        }
        const fonts = document.fonts;
        if (fonts) {
            if (typeof fonts.addEventListener === 'function') {
                fonts.addEventListener('loadingdone', () => refreshScrollMetrics());
            }
            if (fonts.ready && typeof fonts.ready.then === 'function') {
                fonts.ready.then(() => refreshScrollMetrics()).catch(() => {});
            }
        }
    };

    const setupPreviewScrollSync = () => {
        const preview = document.querySelector('#preview');
        if (!preview) return;
        preview.addEventListener('scroll', () => {
            if (!scrollBarSync || isScrolling || !editor) return;
            if (!(previewScrollMax > 0) || !(editorScrollMax > 0)) return;
            const ratio = Math.min(1, Math.max(0, preview.scrollTop / previewScrollMax));
            holdScrollGuard();
            scheduleScrollSync('editor', ratio);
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
        editor.setValue(typeof value === 'string' ? value : '');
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
        const changed = editor.getValue() !== DEFAULT_INPUT;
        if (hasEdited || changed) {
            if (!window.confirm(CONFIRM_RESET_MESSAGE)) return;
        }
        setContentForCurrentDoc(DEFAULT_INPUT);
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

    const initThemeToggle = (settings) => {
        const checkbox = /** @type {HTMLInputElement | null} */ (document.querySelector('#theme-checkbox'));
        if (!checkbox) return;
        checkbox.checked = settings;
        applyTheme(settings);
        if (editor) editor.setTheme(settings);

        checkbox.addEventListener('change', (event) => {
            const checked = /** @type {HTMLInputElement} */ (event.currentTarget).checked;
            themeRevision += 1;
            applyTheme(checked);
            refreshScrollMetrics();
            saveThemeSettings(checked);
            if (editor) editor.setTheme(checked);
            if (currentState && currentState.snapshotActive) {
                // Swap the snapshot template for the new theme without loading
                // the Mermaid runtime; the prerendered SVG ships in the template.
                const theme = checked ? 'dark' : 'light';
                const output = document.querySelector('#output');
                if (output && activateDefaultSnapshot(output, theme)) {
                    captureSnapshots(output, getMermaidTheme());
                    enhancePreview();
                    refreshScrollMetrics();
                    activeSnapshotTheme = theme;
                    return;
                }
                // Template missing: fall back to the runtime path and stop
                // claiming a snapshot is active.
                currentState.snapshotActive = false;
                clearDefaultSnapshot(output);
                activeSnapshotTheme = null;
                refreshScrollMetrics();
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
        refreshScrollMetrics();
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
                        const { convertHtmlToMarkdown } = await loadBrowserEngine();
                        markdown = await convertHtmlToMarkdown(content);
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
                    const { convertHtmlToMarkdown } = await loadBrowserEngine();
                    markdown = await convertHtmlToMarkdown(html);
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
        const wasDark = isPreviewDark();
        const output = document.querySelector('#output');
        const startState = currentState;
        const startRevision = revision;
        const startThemeRevision = themeRevision;
        const startSnapshotTheme = activeSnapshotTheme;
        const snapshotWasActive = Boolean(
            output
            && currentState
            && currentState.snapshotActive
            && isDefaultSnapshotActive(output)
        );
        try {
            await ensureMathStylesSafely();
            if (isPreviewDark()) {
                applyTheme(false);
            }
            const snapshotNowActive = Boolean(
                output
                && currentState
                && currentState.snapshotActive
                && isDefaultSnapshotActive(output)
            );
            if (snapshotNowActive && output) {
                // The prerendered light template already contains KaTeX and the
                // Mermaid SVG; no runtime render is needed for export.
                if (activateDefaultSnapshot(output, 'light')) {
                    captureSnapshots(output, 'default');
                    enhancePreview();
                    activeSnapshotTheme = 'light';
                } else {
                    clearDefaultSnapshot(output);
                    activeSnapshotTheme = null;
                    if (currentState) currentState.snapshotActive = false;
                    await renderMermaidDiagrams('default');
                }
            } else {
                await renderMermaidDiagrams('default');
            }
            try {
                await document.fonts?.ready;
            } catch {
                // font loading is best effort
            }
            return await task();
        } finally {
            const stateUnchanged = currentState === startState && revision === startRevision;
            const themeUnchanged = themeRevision === startThemeRevision;
            if (themeUnchanged) {
                // Restore the theme even if the user edited during export; the
                // edit changed the content, not the user's theme preference.
                if (wasDark) applyTheme(true);
                if (stateUnchanged && snapshotWasActive && output) {
                    // Snapshot DOM is only restored when the content state did
                    // not change during export.
                    const theme = startSnapshotTheme || (wasDark ? 'dark' : 'light');
                    if (activateDefaultSnapshot(output, theme)) {
                        captureSnapshots(output, wasDark ? 'dark' : 'default');
                        enhancePreview();
                        activeSnapshotTheme = theme;
                        if (currentState) currentState.snapshotActive = true;
                    } else {
                        clearDefaultSnapshot(output);
                        activeSnapshotTheme = null;
                        if (currentState) currentState.snapshotActive = false;
                    }
                } else if (wasDark) {
                    try {
                        await renderMermaidDiagrams('dark');
                    } catch {
                        // restore best effort
                    }
                }
            }
            refreshScrollMetrics();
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
                const fallback = docStore.get(docStore.getActiveId()) || docStore.ensureInitialDoc(DEFAULT_INPUT);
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
            pendingLintState = null;
            if (lintTask) {
                lintTask.dispose();
                lintTask = null;
            }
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
        } else {
            if (editor) editor.upgrade();
            if (currentState) {
                scheduleValidationForState(currentState, { immediate: true });
            }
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
                    doc = docStore.ensureInitialDoc(DEFAULT_INPUT);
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
            const fallback = docStore.ensureInitialDoc(DEFAULT_INPUT);
            loadDoc(fallback, { updateHash: true });
            return;
        }
        if (parsed && parsed.type === 'heading') {
            pendingHeading = parsed.id;
            const doc = docStore.ensureInitialDoc(DEFAULT_INPUT);
            loadDoc(doc, { updateHash: false });
            return;
        }
        const doc = docStore.ensureInitialDoc(DEFAULT_INPUT);
        loadDoc(doc, { updateHash: true });
    };

    // ----- page lifecycle -----

    const cancelScheduledWork = () => {
        if (mermaidRenderTimer) {
            clearTimeout(mermaidRenderTimer);
            mermaidRenderTimer = null;
        }
        if (lintTimer) {
            clearTimeout(lintTimer);
            lintTimer = null;
        }
        if (renderTimer) {
            clearTimeout(renderTimer);
            renderTimer = null;
        }
        if (scrollGuardTimer) {
            clearTimeout(scrollGuardTimer);
            scrollGuardTimer = null;
        }
        if (scrollGuardRaf) {
            cancelAnimationFrame(scrollGuardRaf);
            scrollGuardRaf = null;
        }
        isScrolling = false;
        cancelHeadingScroll();
        cancelScrollSync();
    };

    const resumeDeferredWork = () => {
        if (pendingMermaidRender) {
            pendingMermaidRender = false;
            scheduleMermaidRender();
        }
        const renderState = pendingRenderState;
        pendingRenderState = null;
        if (renderState && renderState === currentState) {
            runWorkerCompile(renderState).catch(() => {});
        } else if (
            currentState
            && !currentState.previewApplied
            && !currentState.snapshotActive
            && activeCompileState !== currentState
        ) {
            if (workersEnabled && currentState.text.length > SYNC_RENDER_MAX_CHARS) {
                runWorkerCompile(currentState).catch(() => {});
            } else {
                renderSyncPreview(currentState).catch(() => {});
            }
        }
        const lintState = pendingLintState;
        pendingLintState = null;
        if (!showProblems) return;
        if (lintState && lintState === currentState) {
            scheduleValidationForState(lintState);
            return;
        }
        if (currentState && currentState.validationRequested && !currentState.validationApplied) {
            currentState.validationRunId += 1;
            currentState.activeValidationRunId = 0;
            currentState.validationRequested = false;
            currentState.lintRequested = false;
            currentState.lint = null;
            currentState.mermaidStarted = false;
            currentState.mermaid = null;
            scheduleValidationForState(currentState);
        }
    };

    const setupPageLifecycle = () => {
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'hidden') {
                workPaused = true;
                cancelScheduledWork();
                compileTask?.terminateIdleWorker();
                if (lintTask) {
                    lintTask.dispose();
                    lintTask = null;
                }
                return;
            }
            if (!workPaused) return;
            workPaused = false;
            resumeDeferredWork();
        });
        window.addEventListener('pagehide', () => {
            workPaused = true;
            cancelScheduledWork();
            if (compileTask) {
                compileTask.dispose();
                compileTask = null;
            }
            activeCompileState = null;
            if (lintTask) {
                lintTask.dispose();
                lintTask = null;
            }
            mermaidSnapshotCache.clear();
        });
        window.addEventListener('pageshow', (event) => {
            if (!event.persisted && !workPaused) return;
            workPaused = false;
            resumeDeferredWork();
        });
    };

    // ----- entry point -----

    const editorInput = /** @type {HTMLTextAreaElement | null} */ (document.querySelector('#editor-input'));
    const editorContainer = document.querySelector('#editor');
    editor = createEditorController({
        textarea: /** @type {HTMLTextAreaElement} */ (editorInput),
        container: /** @type {HTMLElement} */ (editorContainer),
        initialValue: editorInput ? editorInput.value : '',
        onChange: (value) => {
            if (value !== DEFAULT_INPUT) {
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
        },
        onScroll: () => {
            if (!scrollBarSync || isScrolling) return;
            if (!(editorScrollMax > 0) || !(previewScrollMax > 0)) return;
            const ratio = Math.min(1, Math.max(0, editorScrollTop / editorScrollMax));
            scheduleScrollSync('preview', ratio);
        },
        onUpgrade: () => refreshScrollMetrics(),
    });
    if (editorContainer) {
        editorContainer.addEventListener('scroll', (event) => {
            const target = /** @type {HTMLElement | null} */ (event.target);
            if (target && typeof target.scrollTop === 'number') {
                editorScrollTop = target.scrollTop;
            }
        }, true);
    }

    initThemeToggle(loadThemeSettings());
    initScrollBarSync(loadSetting(STORAGE_KEYS.scroll, false));
    initRtlToggle(loadSetting(STORAGE_KEYS.rtl, false));
    initGithubMarkdownToggle(loadSetting(STORAGE_KEYS.github, false));
    initProblemsToggle(loadSetting(STORAGE_KEYS.problems, false));
    if (showProblems) {
        // Restored diagnostics need markers, so upgrade CodeMirror up front.
        editor.upgrade();
    }
    setupPreviewScrollSync();
    setupScrollMetricsObserver();
    setupPageLifecycle();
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
    setupPreviewCodeCopy();
    setupKeyboardShortcuts();
    setupHashRouting();
    // Inline boot already cloned the snapshot for a fresh default context:
    // capture its Mermaid cache and hydrate copy buttons before first paint,
    // then let loadInitialDocument reuse it without compiling.
    const bootOutput = document.querySelector('#output');
    if (bootOutput && isDefaultSnapshotActive(bootOutput)) {
        activeSnapshotTheme = getSnapshotTheme();
        captureSnapshots(bootOutput, getMermaidTheme());
        enhancePreview();
    }
    loadInitialDocument();
    refreshScrollMetrics();
    const loadMathStylesAfterFirstPaint = () => {
        let loaded = false;
        /** @type {PerformanceObserver | null} */
        let observer = null;
        const load = () => {
            if (loaded) return;
            loaded = true;
            if (observer) observer.disconnect();
            setTimeout(() => {
                ensureMathStylesSafely();
            }, 0);
        };
        if (typeof PerformanceObserver === 'function') {
            const paintObserver = new PerformanceObserver((list) => {
                if (list.getEntries().some((entry) => entry.name === 'first-paint'
                    || entry.name === 'first-contentful-paint')) {
                    load();
                }
            });
            observer = paintObserver;
            try {
                paintObserver.observe({ type: 'paint', buffered: true });
                return;
            } catch {
                observer = null;
                paintObserver.disconnect();
            }
        }
        requestAnimationFrame(() => {
            requestAnimationFrame(load);
        });
    };
    loadMathStylesAfterFirstPaint();
    scheduleAnalytics();
};

init().catch(console.error);
