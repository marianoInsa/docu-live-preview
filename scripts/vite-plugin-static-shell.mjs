import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_INPUT } from '../src/sample-document.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SNAPSHOT_PATH = resolve(ROOT, 'src/generated/default-preview.json');
const BOOT_PATH = resolve(ROOT, 'scripts/static-boot.js');
const STYLE_PATH = resolve(ROOT, 'public/css/style.css');
const LIGHT_CSS_PATH = resolve(ROOT, 'public/css/github-markdown-light.css');
const DARK_CSS_PATH = resolve(ROOT, 'public/css/github-markdown-dark_dimmed.css');

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

/** @param {string} css */
export function escapeStyleContent(css) {
  return css.replace(/<\/style/gi, '<\\/style');
}

function inlineShellCss() {
  const appCss = escapeStyleContent(readFileSync(STYLE_PATH, 'utf8'));
  const lightCss = escapeStyleContent(readFileSync(LIGHT_CSS_PATH, 'utf8'));
  const darkCss = escapeStyleContent(readFileSync(DARK_CSS_PATH, 'utf8'));
  return [
    `<style id="app-css" data-export-style>${appCss}</style>`,
    `<style id="preview-theme-light" media="all" data-export-style>${lightCss}</style>`,
    `<style id="preview-theme-dark" media="not all" data-export-style>${darkCss}</style>`,
  ].join('\n');
}

export function staticShellPlugin() {
  return {
    name: 'static-shell',
    transformIndexHtml(html) {
      const snapshot = readJson(SNAPSHOT_PATH);
      const bootScript = readFileSync(BOOT_PATH, 'utf8');
      const data = JSON.stringify({
        text: DEFAULT_INPUT,
        sourceHash: snapshot.sourceHash,
      }).replace(/</g, '\\u003c');
      const templates = [
        `<template id="default-preview-light">${snapshot.lightHtml}</template>`,
        `<template id="default-preview-dark">${snapshot.darkHtml}</template>`,
      ].join('\n');
      return html
        .replace('<!-- INLINE_SHELL_CSS -->', () => inlineShellCss())
        .replace('<!-- DEFAULT_PREVIEW_TEMPLATES -->', () => templates)
        .replace('<!-- DEFAULT_DOCUMENT_DATA -->', () => `<script id="default-document-data" type="application/json">${data}</script>`)
        .replace('<!-- STATIC_BOOT_SCRIPT -->', () => `<script>${bootScript}</script>`);
    },
  };
}

export default staticShellPlugin;
