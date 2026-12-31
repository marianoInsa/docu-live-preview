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
 * Creates the CodeMirror 6 editor handle. Statically imports every CodeMirror
 * package so Vite emits this module as its own lazy chunk.
 *
 * @param {{
 *   parent: HTMLElement,
 *   value: string,
 *   selection?: { start: number, end: number },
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
  scrollTop = 0,
  dark = false,
  diagnostics = [],
  onChange = () => {},
  onScroll = () => {},
}) {
  let suppressChange = false;

  const state = EditorState.create({
    doc: value || '',
    selection: { anchor: selection.start, head: selection.end },
    extensions: [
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
      EditorView.updateListener.of((update) => {
        if (update.docChanged && !suppressChange) {
          onChange(update.state.doc.toString());
        }
      }),
    ],
  });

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
