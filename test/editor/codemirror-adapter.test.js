import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCodeMirrorAdapter } from '../../src/editor/codemirror-adapter.js';

function makeContainer() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  return container;
}

describe('createCodeMirrorAdapter', () => {
  /** @type {Array<{ destroy: () => void }>} */
  let adapters = [];

  beforeEach(() => {
    document.body.innerHTML = '';
    adapters = [];
  });

  afterEach(() => {
    for (const adapter of adapters) adapter.destroy();
    document.body.innerHTML = '';
  });

  it('mounts CodeMirror with the initial value and exposes editor operations', () => {
    const parent = makeContainer();
    const onChange = vi.fn();
    const onScroll = vi.fn();
    const adapter = createCodeMirrorAdapter({
      parent,
      value: '# Hello\n\nworld',
      selection: { start: 2, end: 7 },
      scrollTop: 30,
      dark: true,
      diagnostics: [
        {
          ruleId: 'MD009',
          severity: 'error',
          source: 'markdownlint',
          message: 'Trailing spaces',
          location: { file: null, line: 1, column: 1 },
        },
      ],
      onChange,
      onScroll,
    });
    adapters.push(adapter);

    expect(parent.querySelector('.cm-editor')).not.toBeNull();
    expect(parent.querySelector('.cm-content')?.getAttribute('aria-label')).toBe('Markdown input');
    expect(parent.querySelector('.cm-content')?.getAttribute('role')).toBe('textbox');
    expect(adapter.getValue()).toBe('# Hello\n\nworld');

    const scroller = parent.querySelector('.cm-scroller');
    scroller?.dispatchEvent(new Event('scroll'));
    expect(onScroll).toHaveBeenCalledTimes(1);

    adapter.setValue('replaced');
    expect(adapter.getValue()).toBe('replaced');
    expect(onChange).not.toHaveBeenCalled();

    adapter.focus();
    adapter.layout();
    adapter.setTheme();
    adapter.setDiagnostics([{
      ruleId: 'MD013',
      severity: 'warning',
      source: 'markdownlint',
      message: 'Line length',
      location: { file: null, line: 1, column: 1 },
    }]);

    expect(adapter.getScrollMetrics()).toEqual({
      scrollTop: 0,
      scrollHeight: expect.any(Number),
      clientHeight: expect.any(Number),
    });
    adapter.setScrollTop(12);
    expect(adapter.getScrollMetrics().scrollTop).toBe(12);
    adapter.scrollToStart();
    expect(adapter.getScrollMetrics().scrollTop).toBe(0);

    adapter.destroy();
    expect(parent.querySelector('.cm-editor')).toBeNull();
  });

  it('uses safe default callbacks and empty document', () => {
    const parent = makeContainer();
    const adapter = createCodeMirrorAdapter({ parent, value: '' });
    adapters.push(adapter);

    expect(adapter.getValue()).toBe('');
    adapter.setValue('x');
    expect(adapter.getValue()).toBe('x');
  });

  it('seeds undo history from textarea edits so pre-upgrade typing is undoable', () => {
    const parent = makeContainer();
    const adapter = createCodeMirrorAdapter({
      parent,
      value: 'hello world',
      selection: { start: 11, end: 11 },
      historyEdits: [
        { fromValue: 'hello', toValue: 'hello w' },
        { fromValue: 'hello w', toValue: 'hello world' },
      ],
    });
    adapters.push(adapter);

    expect(adapter.getValue()).toBe('hello world');
    const content = parent.querySelector('.cm-content');
    content?.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'z',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    }));
    expect(adapter.getValue()).toBe('hello');
  });
});
