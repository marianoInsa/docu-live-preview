import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createEditorController } from '../../src/editor/controller.js';

/** @returns {Promise<void>} */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeAdapter(overrides = {}) {
  const adapter = {
    getValue: vi.fn(() => ''),
    setValue: vi.fn(),
    focus: vi.fn(),
    layout: vi.fn(),
    setTheme: vi.fn(),
    setDiagnostics: vi.fn(),
    getScrollMetrics: vi.fn(() => ({ scrollTop: 0, scrollHeight: 0, clientHeight: 0 })),
    setScrollTop: vi.fn(),
    scrollToStart: vi.fn(),
    destroy: vi.fn(),
    ...overrides,
  };
  return adapter;
}

function setup({ value = '', onUpgrade = vi.fn() } = {}) {
  const container = document.createElement('div');
  const textarea = document.createElement('textarea');
  textarea.id = 'editor-input';
  textarea.value = value;
  container.appendChild(textarea);
  document.body.appendChild(container);

  const loader = vi.fn();
  const onChange = vi.fn();
  const onScroll = vi.fn();
  const options = {
    textarea,
    container,
    initialValue: value,
    onChange,
    onScroll,
    onUpgrade,
    loadCodeMirror: () => loader(),
  };

  let controller;
  const create = () => {
    controller = createEditorController(options);
    return controller;
  };

  return { container, textarea, loader, onChange, onScroll, onUpgrade, create, getController: () => controller };
}

describe('createEditorController', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('seeds the textarea with the initial value without loading CodeMirror', () => {
    const { textarea, loader, create } = setup({ value: 'hello' });
    create();
    expect(textarea.value).toBe('hello');
    expect(loader).not.toHaveBeenCalled();
  });

  it('triggers the loader once across pointerdown/keydown/input', () => {
    const { textarea, loader, create } = setup();
    const controller = create();
    loader.mockReturnValue(deferred().promise);

    textarea.dispatchEvent(new Event('pointerdown'));
    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    textarea.dispatchEvent(new Event('input', { bubbles: true }));

    expect(loader).toHaveBeenCalledTimes(1);
    expect(controller.isUpgraded()).toBe(false);
  });

  it('preserves all input typed before the upgrade resolves', async () => {
    const { textarea, loader, onChange, create } = setup();
    create();
    const factory = makeAdapter();
    const gate = deferred();
    loader.mockReturnValue(gate.promise);

    textarea.value = 'hello';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    textarea.value = 'hello world';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));

    const createAdapter = vi.fn(() => factory);
    gate.resolve({ createCodeMirrorAdapter: createAdapter });
    await flush();

    expect(createAdapter).toHaveBeenCalledTimes(1);
    expect(/** @type {any[]} */ (createAdapter.mock.calls)[0][0].value).toBe('hello world');
    expect(/** @type {any[]} */ (createAdapter.mock.calls)[0][0].historyEdits).toEqual([
      { fromValue: '', toValue: 'hello' },
      { fromValue: 'hello', toValue: 'hello world' },
    ]);
    expect(onChange).toHaveBeenCalledWith('hello');
    expect(onChange).toHaveBeenCalledWith('hello world');
  });

  it('resets pending pre-upgrade history after programmatic setValue', async () => {
    const { textarea, loader, create } = setup({ value: 'start' });
    const controller = create();
    const adapter = makeAdapter();
    const createAdapter = vi.fn(() => adapter);
    loader.mockReturnValue(Promise.resolve({ createCodeMirrorAdapter: createAdapter }));

    textarea.value = 'start typed';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    controller.setValue('replaced');
    textarea.value = 'replaced typed';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));

    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    await flush();

    expect(createAdapter).toHaveBeenCalledTimes(1);
    expect(/** @type {any[]} */ (createAdapter.mock.calls)[0][0].historyEdits).toEqual([
      { fromValue: 'replaced', toValue: 'replaced typed' },
    ]);
  });

  it('mounts with the latest selection/scroll and restores focus only when the textarea had focus', async () => {
    const { textarea, loader, create } = setup({ value: 'abcdef' });
    const controller = create();
    const adapter = makeAdapter();
    /** @type {Record<string, any>} */
    const captured = {};
    loader.mockImplementation(() => {
      return Promise.resolve({
        createCodeMirrorAdapter: (args) => {
          Object.assign(captured, args);
          return adapter;
        },
      });
    });

    textarea.setSelectionRange(1, 3);
    textarea.scrollTop = 40;
    textarea.focus();
    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    await flush();

    expect(captured.value).toBe('abcdef');
    expect(captured.selection).toEqual({ start: 1, end: 3 });
    expect(captured.scrollTop).toBe(40);
    expect(adapter.focus).toHaveBeenCalledTimes(1);
    expect(textarea.isConnected).toBe(false);
    expect(controller.isUpgraded()).toBe(true);
  });

  it('notifies onUpgrade after swapping in the adapter', async () => {
    const { textarea, loader, onUpgrade, create } = setup({ value: 'abc' });
    create();
    const adapter = makeAdapter();
    loader.mockReturnValue(Promise.resolve({ createCodeMirrorAdapter: () => adapter }));

    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    await flush();

    expect(onUpgrade).toHaveBeenCalledTimes(1);
    expect(onUpgrade.mock.contexts[0]).toBeUndefined();
  });

  it('does not restore focus when the textarea was not focused', async () => {
    const { textarea, loader, create } = setup({ value: 'abc' });
    const controller = create();
    const adapter = makeAdapter();
    loader.mockReturnValue(Promise.resolve({ createCodeMirrorAdapter: () => adapter }));

    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    await flush();

    expect(adapter.focus).not.toHaveBeenCalled();
    expect(controller.isUpgraded()).toBe(true);
  });

  it('waits for compositionend before swapping during composition', async () => {
    const { textarea, loader, create } = setup({ value: 'x' });
    const controller = create();
    const adapter = makeAdapter();
    const createAdapter = vi.fn(() => adapter);
    loader.mockReturnValue(Promise.resolve({ createCodeMirrorAdapter: createAdapter }));

    textarea.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    textarea.value = 'x+';
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    await flush();

    // Loader resolved, but swap must wait for composition to end.
    expect(createAdapter).not.toHaveBeenCalled();
    expect(controller.isUpgraded()).toBe(false);

    textarea.value = 'x+composed';
    textarea.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    await flush();

    expect(createAdapter).toHaveBeenCalledTimes(1);
    expect(/** @type {any[]} */ (createAdapter.mock.calls)[0][0].value).toBe('x+composed');
    expect(controller.isUpgraded()).toBe(true);
  });

  it.each(['blur', 'focusout'])(
    'releases a canceled composition on %s so the swap is not permanently stalled',
    async (eventType) => {
      const { textarea, loader, create } = setup({ value: 'x' });
      const controller = create();
      const adapter = makeAdapter();
      const createAdapter = vi.fn(() => adapter);
      loader.mockReturnValue(Promise.resolve({ createCodeMirrorAdapter: createAdapter }));

      textarea.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      textarea.value = 'x+composing';
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
      await flush();

      // Loader resolved, but the active composition still blocks the swap.
      expect(createAdapter).not.toHaveBeenCalled();
      expect(controller.isUpgraded()).toBe(false);

      // compositionend never fires; focus loss must release the swap.
      textarea.dispatchEvent(new Event(eventType, { bubbles: false }));
      await flush();

      expect(createAdapter).toHaveBeenCalledTimes(1);
      expect(/** @type {any[]} */ (createAdapter.mock.calls)[0][0].value).toBe('x+composing');
      expect(controller.isUpgraded()).toBe(true);
    }
  );

  it('setValue and focus never trigger the loader or onChange', () => {
    const { textarea, loader, onChange, create } = setup({ value: 'abc' });
    const controller = create();

    controller.setValue('replaced');
    controller.focus();
    controller.setValue('');
    controller.focus();

    expect(loader).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
    expect(textarea.value).toBe('');
    expect(textarea.selectionStart).toBe(0);
    expect(textarea.selectionEnd).toBe(0);
    expect(textarea.scrollTop).toBe(0);
  });

  it('queues diagnostics before upgrade and applies them after mounting', async () => {
    const { textarea, loader, create } = setup({ value: 'abc' });
    const controller = create();
    const adapter = makeAdapter();
    /** @type {Record<string, any>} */
    const captured = {};
    loader.mockReturnValue(Promise.resolve({
      createCodeMirrorAdapter: (args) => {
        Object.assign(captured, args);
        return adapter;
      },
    }));

    const diags = [diagnostic('MD009')];
    controller.setDiagnostics(diags);
    expect(adapter.setDiagnostics).not.toHaveBeenCalled();

    textarea.dispatchEvent(new Event('pointerdown'));
    await flush();

    expect(captured.diagnostics).toEqual(diags);

    const more = [diagnostic('MD025')];
    controller.setDiagnostics(more);
    expect(adapter.setDiagnostics).toHaveBeenCalledTimes(1);
    expect(/** @type {any[]} */ (adapter.setDiagnostics.mock.calls)[0][0]).toBe(more);
  });

  it('keeps the textarea active on loader rejection and allows retry', async () => {
    const { textarea, loader, create } = setup({ value: 'abc' });
    const controller = create();

    const first = deferred();
    loader.mockReturnValueOnce(first.promise);
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    first.reject(new Error('chunk load failed'));
    await flush();

    expect(controller.isUpgraded()).toBe(false);
    expect(textarea.isConnected).toBe(true);

    const adapter = makeAdapter();
    loader.mockReturnValueOnce(Promise.resolve({ createCodeMirrorAdapter: () => adapter }));
    textarea.dispatchEvent(new Event('keydown', { bubbles: true }));
    await flush();

    expect(loader).toHaveBeenCalledTimes(2);
    expect(controller.isUpgraded()).toBe(true);
    expect(textarea.isConnected).toBe(false);
  });

  it('upgrade() resolves (never rejects) when the loader fails', async () => {
    const { textarea, loader, create } = setup();
    const controller = create();
    loader.mockReturnValue(Promise.reject(new Error('boom')));

    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    await expect(controller.upgrade()).resolves.toBeUndefined();
    expect(controller.isUpgraded()).toBe(false);
  });

  it('delegates getValue and getScrollMetrics to the adapter after upgrade', async () => {
    const { textarea, loader, create } = setup({ value: 'before' });
    const controller = create();
    const adapter = makeAdapter({
      getValue: vi.fn(() => 'after'),
      getScrollMetrics: vi.fn(() => ({ scrollTop: 5, scrollHeight: 100, clientHeight: 40 })),
    });
    loader.mockReturnValue(Promise.resolve({ createCodeMirrorAdapter: () => adapter }));

    expect(controller.getValue()).toBe('before');
    textarea.dispatchEvent(new Event('pointerdown'));
    await flush();

    expect(controller.getValue()).toBe('after');
    expect(controller.getScrollMetrics()).toEqual({ scrollTop: 5, scrollHeight: 100, clientHeight: 40 });
  });
});

/** @param {string} ruleId */
function diagnostic(ruleId) {
  return /** @type {any} */ ({
    ruleId,
    severity: 'error',
    source: 'markdownlint',
    message: `${ruleId}: message`,
    location: { file: null, line: 1, column: 1 },
  });
}
