import DOMPurify from 'dompurify';

function createDomUnavailableError() {
  const error = /** @type {Error & { code: string }} */ (
    new Error('DOM is unavailable in this runtime. Use a DOM adapter or createNodeEngine().')
  );
  error.code = 'DOM_UNAVAILABLE';
  return error;
}

export function createBrowserDomAdapter() {
  let purifier;

  const getWindow = () => {
    if (typeof window === 'undefined' || !window.document) {
      throw createDomUnavailableError();
    }
    return window;
  };

  return {
    get window() {
      return getWindow();
    },
    get document() {
      return getWindow().document;
    },
    parseHtml(html) {
      return new (getWindow().DOMParser)().parseFromString(html, 'text/html');
    },
    createPurifier() {
      if (!purifier) purifier = DOMPurify(getWindow());
      return purifier;
    },
  };
}
