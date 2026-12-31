/**
 * Editor handle over a plain <textarea>. This is the live, dependency-free
 * editor that is writable from first paint; the controller swaps it for the
 * CodeMirror adapter once that lazy chunk loads.
 *
 * @param {{
 *   textarea: HTMLTextAreaElement,
 *   onChange?: (value: string) => void,
 *   onScroll?: () => void,
 * }} options
 */
export function createTextareaAdapter({ textarea, onChange = () => {}, onScroll = () => {} }) {
  const handleInput = () => onChange(textarea.value);
  const handleScroll = () => onScroll();

  textarea.addEventListener('input', handleInput);
  textarea.addEventListener('scroll', handleScroll);

  return {
    getValue: () => textarea.value,
    /** setValue never fires onChange; resets caret to start and scroll to 0. */
    setValue(value) {
      textarea.value = value;
      textarea.setSelectionRange(0, 0);
      textarea.scrollTop = 0;
      textarea.scrollLeft = 0;
    },
    focus: () => textarea.focus(),
    layout: () => {},
    setTheme: () => {},
    getScrollMetrics: () => ({
      scrollTop: textarea.scrollTop,
      scrollHeight: textarea.scrollHeight,
      clientHeight: textarea.clientHeight,
    }),
    setScrollTop: (top) => {
      textarea.scrollTop = top;
    },
    scrollToStart: () => {
      textarea.scrollTop = 0;
      textarea.scrollLeft = 0;
    },
    destroy: () => {
      textarea.removeEventListener('input', handleInput);
      textarea.removeEventListener('scroll', handleScroll);
    },
  };
}
