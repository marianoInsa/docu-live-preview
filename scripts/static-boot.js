/* global document, location, localStorage */
(function () {
  'use strict';
  var output = document.getElementById('output');
  try {
    var hash = String(location.hash || '').replace(/^#/, '');
    if (hash.indexOf('doc=') === 0 || hash.indexOf('md=') === 0) return;
    if (localStorage.getItem('com.doculivepreview:docs_index') !== null) return;
    if (localStorage.getItem('com.doculivepreview:last_state') !== null) return;
    var dataElement = document.getElementById('default-document-data');
    if (!dataElement) return;
    var data = JSON.parse(dataElement.textContent || '{}');
    var theme = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
    var template = document.getElementById('default-preview-' + theme)
      || document.getElementById('default-preview-light');
    var textarea = document.getElementById('editor-input');
    if (!output || !template || !textarea) return;
    output.replaceChildren(template.content.cloneNode(true));
    output.dataset.snapshot = 'default';
    textarea.value = typeof data.text === 'string' ? data.text : '';
  } catch {
    if (output) {
      output.replaceChildren();
      output.removeAttribute('data-snapshot');
    }
  }
})();
