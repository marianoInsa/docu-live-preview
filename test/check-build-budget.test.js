import { describe, expect, it } from 'vitest';
import { missingShellMarkers, parseAttr } from '../scripts/check-build-budget.mjs';

const validShell = `<!doctype html>
<template id="default-preview-light"><h1>Light</h1></template>
<template id="default-preview-dark"><h1>Dark</h1></template>
<script id="default-document-data" type="application/json">{"text":"# Default","sourceHash":"hash"}</script>
<style id="app-css">body{margin:0}</style>
<style id="preview-theme-light">body{color:black}</style>
<style id="preview-theme-dark">body{color:white}</style>`;

describe('parseAttr', () => {
  it('matches attributes only at a whitespace or attribute-start boundary', () => {
    expect(parseAttr('<template id="x">', 'id')).toBe('x');
    expect(parseAttr("<script type='module'>", 'type')).toBe('module');
    expect(parseAttr('<template data-id="x" id="y">', 'id')).toBe('y');
    expect(parseAttr('<script data-type="module">', 'type')).toBeNull();
    expect(parseAttr('<link data-rel="stylesheet">', 'rel')).toBeNull();
  });
});

describe('missingShellMarkers', () => {
  it('accepts a complete non-empty shell', () => {
    expect(missingShellMarkers(validShell)).toEqual([]);
  });

  it.each([
    [
      'empty light snapshot template',
      validShell.replace(
        '<template id="default-preview-light"><h1>Light</h1></template>',
        '<template id="default-preview-light">   </template>',
      ),
      'light snapshot template',
    ],
    [
      'empty dark snapshot template',
      validShell.replace(
        '<template id="default-preview-dark"><h1>Dark</h1></template>',
        '<template id="default-preview-dark"></template>',
      ),
      'dark snapshot template',
    ],
    [
      'empty default document data',
      validShell.replace(
        /<script id="default-document-data"[^>]*>.*?<\/script>/,
        '<script id="default-document-data" type="application/json"></script>',
      ),
      'default document data',
    ],
    [
      'malformed default document data',
      validShell.replace(
        /<script id="default-document-data"[^>]*>.*?<\/script>/,
        '<script id="default-document-data" type="application/json">{not-json</script>',
      ),
      'default document data',
    ],
    [
      'empty app style',
      validShell.replace(
        /<style id="app-css">.*?<\/style>/,
        '<style id="app-css"></style>',
      ),
      'inline app style',
    ],
    [
      'app style id only as a data attribute',
      validShell.replace(
        '<style id="app-css">body{margin:0}</style>',
        '<style data-id="app-css">body{margin:0}</style>',
      ),
      'inline app style',
    ],
    [
      'empty light inline theme style',
      validShell.replace(
        /<style id="preview-theme-light">.*?<\/style>/,
        '<style id="preview-theme-light"></style>',
      ),
      'light inline theme style',
    ],
  ])('rejects %s', (_label, html, expectedLabel) => {
    expect(missingShellMarkers(html)).toContain(expectedLabel);
  });
});
