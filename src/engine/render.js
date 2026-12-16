import { Marked, Renderer } from 'marked';
import GithubSlugger from 'github-slugger';
import { get as getEmoji } from 'node-emoji';
import { formatMathError, renderMath } from './math.js';
import { sortDiagnostics } from './diagnostics.js';
import { mapTokenLocations } from './positions.js';
import { checkPlatform } from './platform.js';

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

const RAW_TEXT_TAGS = new Set(['script', 'style', 'textarea', 'title']);

function findTagEnd(html, start) {
  let quote = '';
  let afterEquals = false;
  let inUnquotedValue = false;
  for (let index = start; index < html.length; index += 1) {
    const char = html[index];
    if (quote) {
      if (char === quote) quote = '';
      continue;
    }
    if (inUnquotedValue) {
      if (char === '>') return index;
      if (/\s/.test(char)) inUnquotedValue = false;
      continue;
    }
    if (char === '>') return index;
    if (char === '=') {
      afterEquals = true;
      continue;
    }
    if (afterEquals) {
      if (char === '"' || char === "'") {
        quote = char;
        afterEquals = false;
      } else if (!/\s/.test(char)) {
        inUnquotedValue = true;
        afterEquals = false;
      }
    }
  }
  return -1;
}

function findCommentEnd(html, start) {
  if (html.startsWith('<!-->', start)) return start + 5;
  if (html.startsWith('<!--->', start)) return start + 6;
  const normal = html.indexOf('-->', start + 4);
  const bang = html.indexOf('--!>', start + 4);
  let end = -1;
  if (normal !== -1) end = normal + 3;
  if (bang !== -1 && (end === -1 || bang + 4 < end)) end = bang + 4;
  return end;
}

function cleanStartTag(tag) {
  let index = 1;
  while (index < tag.length - 1 && !/[\s/>]/.test(tag[index])) index += 1;
  let result = tag.slice(0, index);
  while (index < tag.length - 1) {
    const whitespaceStart = index;
    while (index < tag.length - 1 && /\s/.test(tag[index])) index += 1;
    const whitespace = tag.slice(whitespaceStart, index);
    if (index >= tag.length - 1) {
      result += whitespace;
      break;
    }
    if (tag[index] === '/' || tag[index] === '=') {
      result += whitespace + tag[index];
      index += 1;
      continue;
    }
    const nameStart = index;
    while (index < tag.length - 1 && !/[\s=/>]/.test(tag[index])) index += 1;
    const name = tag.slice(nameStart, index);
    let end = index;
    while (end < tag.length - 1 && /\s/.test(tag[end])) end += 1;
    if (tag[end] === '=') {
      end += 1;
      while (end < tag.length - 1 && /\s/.test(tag[end])) end += 1;
      const quote = tag[end];
      if (quote === '"' || quote === "'") {
        end += 1;
        while (end < tag.length - 1 && tag[end] !== quote) end += 1;
        if (end < tag.length - 1) end += 1;
      } else {
        while (end < tag.length - 1 && !/\s/.test(tag[end]) && tag[end] !== '>') end += 1;
      }
    }
    const rawAttribute = tag.slice(nameStart, end);
    if (name.toLowerCase() !== 'style') result += whitespace + rawAttribute;
    index = end > nameStart ? end : nameStart + 1;
  }
  return `${result}>`;
}

function stripStylesFromHtml(html) {
  let result = '';
  let index = 0;
  while (index < html.length) {
    const tagStart = html.indexOf('<', index);
    if (tagStart === -1) {
      result += html.slice(index);
      break;
    }
    result += html.slice(index, tagStart);

    if (html.startsWith('<!--', tagStart)) {
      const end = findCommentEnd(html, tagStart);
      if (end === -1) {
        result += html.slice(tagStart);
        break;
      }
      result += html.slice(tagStart, end);
      index = end;
      continue;
    }
    if (html.startsWith('</', tagStart) || html.startsWith('<!', tagStart) || html.startsWith('<?', tagStart)) {
      const end = html.indexOf('>', tagStart + 2);
      const stop = end === -1 ? html.length : end + 1;
      result += html.slice(tagStart, stop);
      index = stop;
      continue;
    }
    if (!/[A-Za-z]/.test(html[tagStart + 1] || '')) {
      result += '<';
      index = tagStart + 1;
      continue;
    }

    const tagEnd = findTagEnd(html, tagStart + 1);
    if (tagEnd === -1) {
      result += html.slice(tagStart);
      break;
    }
    const rawTag = html.slice(tagStart, tagEnd + 1);
    result += cleanStartTag(rawTag);
    index = tagEnd + 1;

    const tagName = rawTag.slice(1).match(/^[^\s/>]+/)?.[0]?.toLowerCase() || '';
    if (RAW_TEXT_TAGS.has(tagName)) {
      const rest = html.slice(index);
      const closing = new RegExp(`</${tagName}(?=[\\s/>])`, 'i').exec(rest);
      if (!closing) {
        result += rest;
        break;
      }
      const closeStart = index + closing.index;
      result += html.slice(index, closeStart);
      index = closeStart;
    }
  }
  return result;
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
  generatedHeadingIds = headingIds;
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
 * @param {string} markdown
 * @param {{ adapter?: any, platform?: string, file?: string | null }} [options]
 */
export function renderMarkdown(markdown, { adapter, platform = 'docu', file = null } = {}) {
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
    adapter,
  }));
  const renderer = new MarkdownRenderer({ githubMode: platform === 'github' });
  const rawHtml = marked.parser(tokens, { ...marked.defaults, renderer });
  const purifier = getPurifier(adapter, renderer.generatedHeadingIds);
  return {
    html: purifier.sanitize(/** @type {string} */ (rawHtml)),
    diagnostics: sortDiagnostics(diagnostics),
  };
}
