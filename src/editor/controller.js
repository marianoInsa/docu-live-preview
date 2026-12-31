import { createTextareaAdapter } from './textarea-adapter.js';

/**
 * @typedef {{
 *   getValue(): string,
 *   setValue(value: string): void,
 *   focus(): void,
 *   layout(): void,
 *   setTheme(dark: boolean): void,
 *   setDiagnostics(diagnostics: any[]): void,
 *   upgrade(): Promise<void>,
 *   isUpgraded(): boolean,
 *   getScrollMetrics(): { scrollTop: number, scrollHeight: number, clientHeight: number },
 *   setScrollTop(top: number): void,
 *   scrollToStart(): void,
 *   destroy(): void,
 * }} EditorHandle
 */

/**
 * Textarea-first editor controller. The textarea is writable immediately and
 * the CodeMirror chunk only loads on real editing intent (`pointerdown`,
 * `keydown` or `input`), never on a programmatic `focus()` or `setValue()`.
 *
 * @param {{
 *   textarea: HTMLTextAreaElement,
 *   container: HTMLElement,
 *   initialValue?: string,
 *   onChange?: (value: string) => void,
 *   onScroll?: () => void,
 *   onUpgrade?: () => void,
 *   loadCodeMirror?: () => Promise<{ createCodeMirrorAdapter: (options: object) => any }>,
 * }} options
 * @returns {EditorHandle}
 */
export function createEditorController({
  textarea,
  container,
  initialValue = '',
  onChange = () => {},
  onScroll = () => {},
  onUpgrade = () => {},
  loadCodeMirror = () => import('./codemirror-adapter.js'),
}) {
  /** @type {any} */
  let adapter = null;
  let upgraded = false;
  /** @type {Promise<void> | null} */
  let upgradePromise = null;
  /** @type {any[]} */
  let pendingDiagnostics = [];
  let darkTheme = false;
  let destroyed = false;
  let composing = false;
  /** @type {Array<() => void>} */
  let compositionEndWaiters = [];
  /** @type {Array<{ fromValue: string, toValue: string }>} */
  let pendingHistory = [];
  let trackedValue = '';

  if (textarea) {
    if (typeof initialValue === 'string') {
      textarea.value = initialValue;
    }
    trackedValue = textarea.value;
    adapter = createTextareaAdapter({ textarea, onChange, onScroll });

    textarea.addEventListener('input', () => {
      const next = textarea.value;
      if (next === trackedValue) return;
      pendingHistory.push({ fromValue: trackedValue, toValue: next });
      trackedValue = next;
    });

    textarea.addEventListener('compositionstart', () => {
      composing = true;
    });
    const releaseComposition = () => {
      composing = false;
      const waiters = compositionEndWaiters.slice();
      compositionEndWaiters = [];
      for (const resolve of waiters) resolve();
    };
    textarea.addEventListener('compositionend', releaseComposition);
    // A canceled IME composition on focus loss can omit `compositionend` in some
    // browsers; releasing on blur/focusout prevents a permanently stalled swap.
    textarea.addEventListener('blur', releaseComposition);
    textarea.addEventListener('focusout', releaseComposition);

    const triggerUpgrade = () => {
      void upgrade();
    };
    textarea.addEventListener('pointerdown', triggerUpgrade);
    textarea.addEventListener('keydown', triggerUpgrade);
    textarea.addEventListener('input', triggerUpgrade);
  }

  const waitForCompositionEnd = () => (composing
    ? new Promise((resolve) => {
      compositionEndWaiters.push(/** @type {() => void} */ (resolve));
    })
    : Promise.resolve());

  const mount = async () => {
    if (!textarea || !container || upgraded || destroyed) return;

    /** @type {any} */
    let codeMirrorModule;
    try {
      codeMirrorModule = await loadCodeMirror();
    } catch {
      // Loader failed: keep the textarea active and allow a later retry.
      upgradePromise = null;
      return;
    }
    if (destroyed || upgraded) return;

    if (composing) {
      await waitForCompositionEnd();
    }
    if (destroyed || upgraded) return;

    const value = textarea.value;
    const start = Number.isFinite(textarea.selectionStart) ? textarea.selectionStart : value.length;
    const end = Number.isFinite(textarea.selectionEnd) ? textarea.selectionEnd : start;
    const scrollTop = textarea.scrollTop;
    const hadFocus = document.activeElement === textarea;

    /** @type {any} */
    let cmAdapter;
    try {
      cmAdapter = codeMirrorModule.createCodeMirrorAdapter({
        parent: container,
        value,
        selection: { start, end },
        historyEdits: pendingHistory.slice(),
        scrollTop,
        dark: darkTheme,
        diagnostics: pendingDiagnostics,
        onChange,
        onScroll,
      });
    } catch {
      // Adapter construction failure: keep the textarea active for retry.
      upgradePromise = null;
      return;
    }

    adapter.destroy();
    textarea.remove();
    pendingHistory = [];
    adapter = cmAdapter;
    upgraded = true;
    upgradePromise = null;
    try {
      onUpgrade();
    } catch {
      // Layout refresh after upgrade is best effort.
    }
    if (hadFocus) adapter.focus();
  };

  const upgrade = () => {
    if (upgraded || destroyed) return Promise.resolve();
    if (!upgradePromise) upgradePromise = mount();
    return upgradePromise;
  };

  return {
    getValue: () => (adapter ? adapter.getValue() : ''),
    setValue: (value) => {
      if (adapter) adapter.setValue(typeof value === 'string' ? value : '');
      if (!upgraded && textarea) {
        trackedValue = textarea.value;
        pendingHistory = [];
      }
    },
    focus: () => {
      if (adapter) adapter.focus();
    },
    layout: () => {
      if (adapter) adapter.layout();
    },
    setTheme: (dark) => {
      darkTheme = Boolean(dark);
      if (adapter) adapter.setTheme(darkTheme);
    },
    setDiagnostics: (diagnostics) => {
      pendingDiagnostics = Array.isArray(diagnostics) ? diagnostics : [];
      if (upgraded) adapter.setDiagnostics(pendingDiagnostics);
    },
    upgrade,
    isUpgraded: () => upgraded && !destroyed,
    getScrollMetrics: () => (adapter
      ? adapter.getScrollMetrics()
      : { scrollTop: 0, scrollHeight: 0, clientHeight: 0 }),
    setScrollTop: (top) => {
      if (adapter) adapter.setScrollTop(top);
    },
    scrollToStart: () => {
      if (adapter) adapter.scrollToStart();
    },
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      if (adapter) adapter.destroy();
      adapter = null;
    },
  };
}
