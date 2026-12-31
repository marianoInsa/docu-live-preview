/* global document, location, localStorage */
(function () {
  'use strict';
  var output = document.getElementById('output');
  try {
    var hash = String(location.hash || '').replace(/^#/, '');
    if (hash.indexOf('md=') === 0) return;
    if (localStorage.getItem('com.doculivepreview:last_state') !== null) return;
    var dataElement = document.getElementById('default-document-data');
    if (!dataElement) return;
    var data = JSON.parse(dataElement.textContent || '{}');
    var docIdFromHash = hash.indexOf('doc=') === 0 ? hash.slice(4) : null;
    var indexRaw = localStorage.getItem('com.doculivepreview:docs_index');
    var index = null;
    if (indexRaw !== null) {
      index = JSON.parse(indexRaw);
      if (!Array.isArray(index)) return;
    }
    var target = null;
    if (docIdFromHash !== null) {
      for (var h = 0; h < (index ? index.length : 0); h += 1) {
        if (index[h] && index[h].id === docIdFromHash) {
          target = index[h];
          break;
        }
      }
      if (!target) return;
    } else if (index !== null) {
      if (index.length === 0) return;
      target = index[0];
      var activeRaw = localStorage.getItem('com.doculivepreview:active_doc');
      var activeId = activeRaw === null ? null : JSON.parse(activeRaw);
      for (var i = 0; i < index.length; i += 1) {
        if (index[i] && index[i].id === activeId) {
          target = index[i];
          break;
        }
      }
    }
    if (target) {
      if (typeof target.id !== 'string') return;
      var contentRaw = localStorage.getItem('com.doculivepreview:doc_' + target.id);
      if (contentRaw === null) return;
      if (JSON.parse(contentRaw) !== data.text) return;
    }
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
