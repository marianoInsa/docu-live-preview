import { Marked, Renderer } from 'marked';
import GithubSlugger from 'github-slugger';
import { get as getEmoji } from 'node-emoji';
import { formatMathError, renderMath } from './math.js';
import { sortDiagnostics } from './diagnostics.js';
import { mapTokenLocations } from './positions.js';
import { checkPlatform } from './platform.js';
import { stripStylesFromHtml } from './html-styles.js';
import { collectMermaidFences, visitTokens } from './mermaid-fences.js';

const ALERT_TITLES = {
  note: 'Note',
  tip: 'Tip',
  important: 'Important',
  warning: 'Warning',
  caution: 'Caution',
};

const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[ch]);
}

function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code) => {
    if (code[0] === '#') {
      const codePoint = code[1].toLowerCase() === 'x'
        ? parseInt(code.slice(2), 16)
        : parseInt(code.slice(1), 10);
      try {
        return Number.isFinite(codePoint) ? String.fromCodePoint(codePoint) : match;
      } catch {
        return match;
      }
    }
    return NAMED_ENTITIES[code.toLowerCase()] ?? match;
  });
}

export function slugifyHeading(text) {
  const slug = String(text)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .trim()
    .replace(/\s+/g, '-');
  return slug || 'section';
}

function plainTextFromTokens(tokens) {
  let text = '';
  for (const token of tokens || []) {
    if (token.type === 'html') continue;
    if (token.type === 'br') {
      text += ' ';
      continue;
    }
    if (token.type === 'image') {
      text += token.text || '';
      continue;
    }
    if (Array.isArray(token.tokens)) {
      text += plainTextFromTokens(token.tokens);
      continue;
    }
    if (typeof token.text === 'string') text += token.text;
  }
  return decodeEntities(text);
}

function uniqueSlug(slug, used) {
  let candidate = slug;
  let suffix = 1;
  while (used.has(candidate)) {
    candidate = `${slug}-${suffix}`;
    suffix += 1;
  }
  used.add(candidate);
  return candidate;
}

function reportInvalidMath(context, token, error) {
  const location = context.locations.get(token)
    || { file: context.file, line: 1, column: 1 };
  context.diagnostics.push({
    ruleId: 'katex/invalid-math',
    severity: 'error',
    source: 'katex',
    certainty: 'exact',
    message: formatMathError(error),
    location,
  });
}

function createMathBlockExtension(context) {
  return {
    name: 'mathBlock',
    level: 'block',
    start(src) {
      const match = /\n {0,3}\$\$/.exec(src);
      return match ? match.index : -1;
    },
    tokenizer(src) {
      if (!/^ {0,3}\$\$/.test(src)) return undefined;
      const match = /^ {0,3}\$\$((?:(?!\$\$)[\s\S])+?)\$\$[ \t]*(?:\n+|$)/.exec(src);
      if (!match) return undefined;
      const text = match[1].trim();
      if (!text) return undefined;
      return { type: 'mathBlock', raw: match[0], text };
    },
    renderer(token) {
      const html = renderMath(token.text, true, (error) => reportInvalidMath(context, token, error));
      return `<div class="math-block">${html}</div>\n`;
    },
  };
}

function createMathInlineExtension(context) {
  return {
    name: 'mathInline',
    level: 'inline',
    start(src) {
      const match = /\$/.exec(src);
      return match ? match.index : -1;
    },
    tokenizer(src) {
      if (src[0] !== '$') return undefined;

      if (src.startsWith('$$')) {
        const end = src.indexOf('$$', 2);
        if (end === -1) return undefined;
        const text = src.slice(2, end);
        if (!text.trim() || text.includes('\n')) return undefined;
        return { type: 'mathInline', raw: src.slice(0, end + 2), text, display: true };
      }

      const first = src[1];
      if (!first || /\s/.test(first)) return undefined;

      for (let i = 1; i < src.length; i += 1) {
        const ch = src[i];
        if (ch === '\n') return undefined;
        if (ch === '\\') {
          i += 1;
          continue;
        }
        if (ch === '$') {
          if (i === 1) return undefined;
          if (/\s/.test(src[i - 1])) return undefined;
          if (/\d/.test(src[i + 1] || '')) return undefined;
          const text = src.slice(1, i);
          return { type: 'mathInline', raw: src.slice(0, i + 1), text, display: false };
        }
      }
      return undefined;
    },
    renderer(token) {
      return renderMath(
        token.text,
        Boolean(token.display),
        (error) => reportInvalidMath(context, token, error),
      );
    },
  };
}

function createEmojiExtension() {
  return {
    name: 'emoji',
    level: 'inline',
    start(src) {
      const match = /:[A-Za-z0-9_+-]+:/.exec(src);
      return match ? match.index : -1;
    },
    tokenizer(src) {
      if (src[0] !== ':') return undefined;
      const match = /^:([A-Za-z0-9_+-]+):/.exec(src);
      if (!match) return undefined;
      const emoji = getEmoji(match[1]);
      if (!emoji) return undefined;
      return { type: 'emoji', raw: match[0], name: match[1], emoji };
    },
    renderer(token) {
      return `<span class="emoji" role="img" aria-label=":${escapeHtml(token.name)}:">${escapeHtml(token.emoji)}</span>`;
    },
  };
}

function createHighlightExtension() {
  return {
    name: 'highlight',
    level: 'inline',
    childTokens: ['tokens'],
    start(src) {
      const match = /==/.exec(src);
      return match ? match.index : -1;
    },
    tokenizer(src) {
      if (!src.startsWith('==')) return undefined;
      const match = /^==(?!=)([^\n]+?)(?<!=)==(?!=)/.exec(src);
      if (!match) return undefined;
      const text = match[1];
      if (!text.trim()) return undefined;
      const tokens = this.lexer.inlineTokens(text);
      return { type: 'highlight', raw: match[0], text, tokens };
    },
    renderer(token) {
      return `<mark>${this.parser.parseInline(token.tokens)}</mark>`;
    },
  };
}

function detectAlert(token) {
  const first = token.tokens && token.tokens[0];
  if (!first || first.type !== 'paragraph' || typeof first.text !== 'string') return null;
  const match = /^\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:[ \t]*(?:\r?\n|$)|[ \t]+)/i.exec(first.text);
  if (!match) return null;
  const type = match[1].toLowerCase();
  return { type, title: ALERT_TITLES[type], prefixLength: match[0].length };
}

function stripPrefixFromInlineTokens(tokens, count) {
  let remaining = count;
  for (const token of tokens || []) {
    if (remaining <= 0) break;
    if (token.type !== 'text' || typeof token.text !== 'string') break;
    if (token.text.length <= remaining) {
      remaining -= token.text.length;
      token.text = '';
      token.raw = '';
    } else {
      token.text = token.text.slice(remaining);
      if (typeof token.raw === 'string') {
        token.raw = token.raw.slice(Math.min(remaining, token.raw.length));
      }
      remaining = 0;
    }
  }
  return remaining <= 0;
}

function hasInlineContent(tokens) {
  return (tokens || []).some((token) => {
    if (token.type === 'text') return Boolean(token.text && token.text.trim());
    return true;
  });
}

class MarkdownRenderer extends Renderer {
  /**
   * @param {{ githubMode?: boolean }} [options]
   */
  constructor({ githubMode = false } = {}) {
    super();
    this.githubMode = githubMode;
    this.githubSlugger = githubMode ? new GithubSlugger() : null;
    this.usedSlugs = new Set();
    this.generatedHeadingIds = new Set();
  }

  html(token) {
    const html = super.html(token);
    if (!this.githubMode) return html;
    return stripStylesFromHtml(html);
  }

  code(token) {
    const firstLangWord = (token.lang || '').trim().split(/\s+/)[0].toLowerCase();
    if (firstLangWord === 'mermaid') {
      return `<pre class="mermaid">${escapeHtml(token.text)}</pre>\n`;
    }
    return super.code(token);
  }

  heading(token) {
    const plainText = plainTextFromTokens(token.tokens);
    const id = this.githubSlugger
      ? (this.githubSlugger.slug(plainText) || 'section')
      : uniqueSlug(slugifyHeading(plainText), this.usedSlugs);
    this.generatedHeadingIds.add(id);
    return `<h${token.depth} id="${escapeHtml(id)}">${this.parser.parseInline(token.tokens)}</h${token.depth}>\n`;
  }

  blockquote(token) {
    const alert = detectAlert(token);
    if (!alert) return super.blockquote(token);

    const tokens = token.tokens.slice();
    const first = tokens[0];
    first.text = first.text.slice(alert.prefixLength);
    if (typeof first.raw === 'string') {
      first.raw = first.raw.slice(Math.min(alert.prefixLength, first.raw.length));
    }
    stripPrefixFromInlineTokens(first.tokens, alert.prefixLength);
    if (!hasInlineContent(first.tokens)) tokens.shift();

    const body = this.parser.parse(tokens);
    return `<div class="markdown-alert markdown-alert-${alert.type}">\n`
      + `<p class="markdown-alert-title">${alert.title}</p>\n`
      + body
      + '</div>\n';
  }

  list(token) {
    const html = super.list(token);
    if (!token.items.some((item) => item.task)) return html;
    return html.replace(/^<(ul|ol)([^>]*)>/, '<$1$2 class="contains-task-list">');
  }

  listitem(item) {
    const html = super.listitem(item);
    if (!item.task) return html;
    return html.replace(/^<li>/, '<li class="task-list-item">');
  }

  checkbox(token) {
    return `<input ${token.checked ? 'checked="" ' : ''}disabled="" type="checkbox" class="task-list-item-checkbox">`;
  }
}

const hookedPurifiers = new WeakSet();
let generatedHeadingIds = new Set();

function getPurifier(adapter, headingIds) {
  const purifier = adapter.createPurifier();
  generatedHeadingIds = headingIds instanceof Set ? headingIds : new Set(headingIds || []);
  if (!hookedPurifiers.has(purifier)) {
    // DOMPurify strips id/name values that match document properties (e.g. "title").
    // Keep ids we generated for headings so internal links still resolve.
    purifier.addHook('uponSanitizeAttribute', (node, data) => {
      if (data.attrName !== 'id' || !generatedHeadingIds.has(data.attrValue)) return;
      const tagName = (node.tagName || node.nodeName || '').toLowerCase();
      if (/^h[1-6]$/.test(tagName)) data.forceKeepAttr = true;
    });
    hookedPurifiers.add(purifier);
  }
  return purifier;
}

function createMarked(mathContext) {
  const marked = new Marked({ gfm: true, breaks: false });
  marked.use({
    extensions: [
      createMathBlockExtension(mathContext),
      createMathInlineExtension(mathContext),
      createEmojiExtension(),
      createHighlightExtension(),
    ],
  });
  return marked;
}

/**
 * Lexes Markdown with the same extensions used for rendering and maps token locations.
 * @param {string} markdown
 * @param {{ file?: string | null, diagnostics?: any[], mapLocations?: boolean }} [options]
 */
export function lexMarkdown(markdown, { file = null, diagnostics = [], mapLocations = true } = {}) {
  const input = typeof markdown === 'string' ? markdown : '';
  const mathContext = { diagnostics, file, locations: new WeakMap() };
  const marked = createMarked(mathContext);
  const tokens = marked.lexer(input);
  const locations = mapLocations ? mapTokenLocations(tokens, input, file) : null;
  return { tokens, locations };
}

/**
 * Parses Markdown and produces raw HTML plus diagnostics without needing a DOM.
 * @param {string} markdown
 * @param {{ platform?: string, file?: string | null, collectFences?: boolean, collectBlocks?: boolean }} [options]
 */
export function compileMarkdown(markdown, {
  platform = 'docu',
  file = null,
  collectFences = false,
  collectBlocks = false,
} = {}) {
  const input = typeof markdown === 'string' ? markdown : '';
  const diagnostics = [];
  const mathContext = { diagnostics, file, locations: new WeakMap() };
  const marked = createMarked(mathContext);
  const tokens = marked.lexer(input);
  mathContext.locations = mapTokenLocations(tokens, input, file);
  diagnostics.push(...checkPlatform(tokens, {
    platform,
    locations: mathContext.locations,
    file,
  }));
  const renderer = new MarkdownRenderer({ githubMode: platform === 'github' });
  const parserOptions = { ...marked.defaults, renderer };
  let rawHtml;
  let blocks;
  let hasRawHtml = false;
  if (!collectBlocks) {
    rawHtml = /** @type {string} */ (marked.parser(tokens, parserOptions));
  } else {
    visitTokens(tokens, (token) => {
      if (token.type === 'html') hasRawHtml = true;
    });
    if (hasRawHtml) {
      rawHtml = /** @type {string} */ (marked.parser(tokens, parserOptions));
      blocks = [{ rawHtml }];
    } else {
      blocks = [];
      let combined = '';
      for (const token of tokens) {
        const rendered = /** @type {string} */ (marked.parser([token], parserOptions));
        if (rendered.length > 0) blocks.push({ rawHtml: rendered });
        combined += rendered;
      }
      rawHtml = combined;
    }
  }
  /** @type {{ rawHtml: string, diagnostics: any[], headingIds: string[], blocks?: Array<{ rawHtml: string }>, hasRawHtml?: boolean, fences?: any[] }} */
  const compiled = {
    rawHtml: /** @type {string} */ (rawHtml),
    diagnostics: sortDiagnostics(diagnostics),
    headingIds: [...renderer.generatedHeadingIds],
  };
  if (collectBlocks) {
    compiled.blocks = blocks;
    compiled.hasRawHtml = hasRawHtml;
  }
  if (collectFences) {
    compiled.fences = collectMermaidFences(tokens, mathContext.locations, file);
  }
  return compiled;
}

/**
 * Sanitizes compiled HTML with the adapter's DOMPurify instance.
 * @param {{ rawHtml: string, headingIds?: string[] | Set<string> }} compiled
 * @param {{ adapter?: any }} options
 */
export function sanitizeCompiledHtml(compiled, { adapter } = {}) {
  const purifier = getPurifier(adapter, compiled.headingIds);
  return purifier.sanitize(compiled.rawHtml);
}

/**
 * @param {string} markdown
 * @param {{ adapter?: any, platform?: string, file?: string | null }} [options]
 */
export function renderMarkdown(markdown, { adapter, platform = 'docu', file = null } = {}) {
  const compiled = compileMarkdown(markdown, { platform, file });
  return {
    html: sanitizeCompiledHtml(compiled, { adapter }),
    diagnostics: compiled.diagnostics,
  };
}
