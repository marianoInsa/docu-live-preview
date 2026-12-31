import { EditorState } from '@codemirror/state';
import {
  EditorView,
  drawSelection,
  dropCursor,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
} from '@codemirror/view';
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
} from '@codemirror/commands';
import {
  HighlightStyle,
  indentOnInput,
  syntaxHighlighting,
} from '@codemirror/language';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { lintGutter, setDiagnostics } from '@codemirror/lint';
import { search, searchKeymap } from '@codemirror/search';
import { tags } from '@lezer/highlight';
import { toCodeMirrorDiagnostics } from './diagnostics.js';

const markdownHighlightStyle = HighlightStyle.define([
  { tag: tags.heading, fontWeight: 'bold', color: 'var(--text)' },
  { tag: tags.strong, fontWeight: 'bold' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.link, color: 'var(--link)', textDecoration: 'underline' },
  { tag: tags.url, color: 'var(--link)' },
  { tag: tags.monospace, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace' },
]);

// Theme relies on the app's CSS custom properties so it re-resolves when
// `data-theme` flips; setTheme below is therefore a documented no-op.
const editorTheme = EditorView.theme({
  '&': {
    height: '100%',
    color: 'var(--text)',
    backgroundColor: 'var(--page-bg)',
  },
  '.cm-scroller': {
    fontFamily: 'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace',
    fontSize: '14px',
    lineHeight: '1.5',
  },
  '.cm-content': {
    caretColor: 'var(--text)',
    padding: '10px 0',
  },
  '.cm-gutters': {
    backgroundColor: 'var(--page-bg)',
    color: 'var(--text-muted)',
    border: 'none',
  },
  '.cm-activeLine': { backgroundColor: 'var(--surface)' },
  '.cm-activeLineGutter': { backgroundColor: 'var(--surface)' },
  '.cm-cursor': { borderLeftColor: 'var(--text)' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
    backgroundColor: 'var(--surface-2)',
  },
});

/**
 * @param {string} from
 * @param {string} to
 */
function computeEdit(from, to) {
  let start = 0;
  const maxStart = Math.min(from.length, to.length);
  while (start < maxStart && from[start] === to[start]) start += 1;
  let fromEnd = from.length;
  let toEnd = to.length;
  while (fromEnd > start && toEnd > start && from[fromEnd - 1] === to[toEnd - 1]) {
    fromEnd -= 1;
    toEnd -= 1;
  }
  return { from: start, to: fromEnd, insert: to.slice(start, toEnd) };
}

/**
 * Creates the CodeMirror 6 editor handle. Statically imports every CodeMirror
 * package so Vite emits this module as its own lazy chunk.
 *
 * @param {{
 *   parent: HTMLElement,
 *   value: string,
 *   selection?: { start: number, end: number },
 *   historyEdits?: Array<{ fromValue: string, toValue: string }>,
 *   scrollTop?: number,
 *   dark?: boolean,
 *   diagnostics?: any[],
 *   onChange?: (value: string) => void,
 *   onScroll?: () => void,
 * }} options
 */
export function createCodeMirrorAdapter({
  parent,
  value,
  selection = { start: 0, end: 0 },
  historyEdits = [],
  scrollTop = 0,
  dark = false,
  diagnostics = [],
  onChange = () => {},
  onScroll = () => {},
}) {
  let suppressChange = false;
  const documentValue = value || '';
  const extensions = [
    lineNumbers(),
    highlightActiveLineGutter(),
    highlightSpecialChars(),
    history(),
    drawSelection(),
    dropCursor(),
    highlightActiveLine(),
    indentOnInput(),
    syntaxHighlighting(markdownHighlightStyle),
    markdown({ base: markdownLanguage }),
    EditorView.lineWrapping,
    lintGutter(),
    search({ top: true }),
    keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap, indentWithTab]),
    editorTheme,
    EditorView.contentAttributes.of({ 'aria-label': 'Markdown input' }),
    EditorView.updateListener.of((update) => {
      if (update.docChanged && !suppressChange) {
        onChange(update.state.doc.toString());
      }
    }),
  ];

  /** @type {EditorState | null} */
  let state = null;
  if (Array.isArray(historyEdits) && historyEdits.length > 0) {
    const first = historyEdits[0];
    const last = historyEdits[historyEdits.length - 1];
    if (
      first
      && last
      && typeof first.fromValue === 'string'
      && typeof last.toValue === 'string'
      && last.toValue === documentValue
    ) {
      let replayed = EditorState.create({ doc: first.fromValue, extensions });
      let valid = true;
      for (const edit of historyEdits) {
        if (!edit || typeof edit.fromValue !== 'string' || typeof edit.toValue !== 'string') {
          valid = false;
          break;
        }
        if (edit.fromValue === edit.toValue) continue;
        replayed = replayed.update({ changes: computeEdit(edit.fromValue, edit.toValue) }).state;
      }
      if (valid && replayed.doc.toString() === documentValue) {
        state = replayed.update({
          selection: { anchor: selection.start, head: selection.end },
        }).state;
      }
    }
  }
  if (state === null) {
    state = EditorState.create({
      doc: documentValue,
      selection: { anchor: selection.start, head: selection.end },
      extensions,
    });
  }

  const view = new EditorView({ state, parent });

  view.scrollDOM.addEventListener('scroll', onScroll);

  if (scrollTop > 0) {
    view.scrollDOM.scrollTop = scrollTop;
  }

  const initialDiagnostics = Array.isArray(diagnostics) ? diagnostics : [];
  if (initialDiagnostics.length > 0) {
    view.dispatch(setDiagnostics(view.state, toCodeMirrorDiagnostics(initialDiagnostics, view.state)));
  }

  void dark; // theme adapts via CSS custom properties

  return {
    getValue: () => view.state.doc.toString(),
    setValue: (nextValue) => {
      suppressChange = true;
      try {
        view.dispatch({
          changes: { from: 0, to: view.state.doc.length, insert: nextValue },
          selection: { anchor: 0 },
          scrollIntoView: false,
        });
      } finally {
        suppressChange = false;
      }
      view.scrollDOM.scrollTop = 0;
      view.scrollDOM.scrollLeft = 0;
    },
    focus: () => view.focus(),
    layout: () => view.requestMeasure(),
    setTheme: () => {},
    setDiagnostics: (nextDiagnostics) => {
      view.dispatch(setDiagnostics(view.state, toCodeMirrorDiagnostics(nextDiagnostics, view.state)));
    },
    getScrollMetrics: () => ({
      scrollTop: view.scrollDOM.scrollTop,
      scrollHeight: view.scrollDOM.scrollHeight,
      clientHeight: view.scrollDOM.clientHeight,
    }),
    setScrollTop: (top) => {
      view.scrollDOM.scrollTop = top;
    },
    scrollToStart: () => {
      view.scrollDOM.scrollTop = 0;
      view.scrollDOM.scrollLeft = 0;
    },
    destroy: () => view.destroy(),
  };
}
