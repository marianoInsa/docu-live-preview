const BLOCK_TAGS = new Set([
  'p', 'div', 'section', 'article', 'main', 'header', 'footer', 'aside', 'nav',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'blockquote', 'pre',
  'table', 'hr', 'figure', 'figcaption', 'details', 'summary', 'form', 'fieldset',
  'address', 'dl', 'dt', 'dd', 'center',
]);

const SKIP_TAGS = new Set([
  'script', 'style', 'head', 'title', 'meta', 'link', 'template', 'noscript', 'base',
]);

const BOLD_STYLE_RE = /font-weight\s*:\s*(bold|bolder|[6-9]00)/i;
const UNDERLINE_STYLE_RE = /text-decoration(?:-line)?\s*:\s*[^;]*\bunderline\b/i;

const collapseText = (value) => String(value ?? '').replace(/[ \t\r\n\f]+/g, ' ');

const wrapIfContent = (inner, open, close = open) => (inner.trim() ? open + inner + close : inner);

const formatDestination = (url) => (/[\s()]/.test(url) ? `<${url.replace(/>/g, '%3E')}>` : url);

const formatTitle = (title) => (title ? ` "${title.replace(/"/g, '\\"')}"` : '');

function inlineCode(raw) {
  const content = String(raw ?? '').replace(/\r\n?/g, '\n').replace(/\n/g, ' ');
  if (!content) return '``';
  /** @type {string[]} */
  const runs = content.match(/`+/g) || [];
  const maxRun = runs.reduce((max, run) => Math.max(max, run.length), 0);
  const fence = '`'.repeat(maxRun + 1);
  const pad = content.startsWith('`') || content.endsWith('`')
    || (content.startsWith(' ') && content.endsWith(' '));
  return fence + (pad ? ` ${content} ` : content) + fence;
}

function renderPre(el) {
  const codeEl = el.querySelector('code');
  const raw = (codeEl || el).textContent || '';
  let code = raw.replace(/\r\n?/g, '\n');
  if (code.startsWith('\n')) code = code.slice(1);
  if (code.endsWith('\n')) code = code.slice(0, -1);
  if (!code) return '';

  const className = `${codeEl?.getAttribute('class') || ''} ${el.getAttribute('class') || ''}`;
  const langMatch = className.match(/(?:^|\s)(?:language|lang)-([^\s]+)/i);
  const lang = langMatch ? langMatch[1] : '';

  const runs = code.match(/`{3,}/g) || [];
  const fenceLength = Math.max(3, ...runs.map((run) => run.length + 1));
  const fence = '`'.repeat(fenceLength);
  return `${fence}${lang}\n${code}\n${fence}`;
}

function cellAlign(cell) {
  let align = (cell.getAttribute('align') || '').trim().toLowerCase();
  if (!align) {
    const style = cell.getAttribute('style') || '';
    const match = style.match(/text-align\s*:\s*(left|center|right)/i);
    if (match) align = match[1].toLowerCase();
  }
  if (align === 'center') return ':---:';
  if (align === 'right') return '---:';
  if (align === 'left') return ':---';
  return '---';
}

function collectRows(table) {
  const rows = [];
  for (const child of table.children) {
    const tag = child.tagName.toLowerCase();
    if (tag === 'thead' || tag === 'tbody' || tag === 'tfoot') {
      for (const row of child.children) {
        if (row.tagName.toLowerCase() === 'tr') rows.push(row);
      }
    } else if (tag === 'tr') {
      rows.push(child);
    }
  }
  return rows;
}

function cellToMarkdown(cell, ctx) {
  const text = renderInlineChildren(cell, ctx).replace(/\s*\n+\s*/g, ' ').trim();
  return text.replace(/\|/g, '\\|');
}

function expandCells(cells, ctx) {
  const texts = [];
  const aligns = [];
  for (const cell of cells) {
    const colspan = Math.max(1, Math.min(50, parseInt(cell.getAttribute('colspan'), 10) || 1));
    const text = cellToMarkdown(cell, ctx);
    const align = cellAlign(cell);
    for (let i = 0; i < colspan; i += 1) {
      texts.push(text);
      aligns.push(align);
    }
  }
  return { texts, aligns };
}

function renderTable(table, ctx) {
  const rows = collectRows(table)
    .map((row) => Array.from(row.children).filter((cell) => {
      const tag = cell.tagName.toLowerCase();
      return tag === 'th' || tag === 'td';
    }))
    .filter((cells) => cells.length > 0);
  if (!rows.length) return '';

  const header = expandCells(rows[0], ctx);
  const body = rows.slice(1).map((cells) => expandCells(cells, ctx).texts);
  const colCount = Math.max(header.texts.length, ...body.map((cells) => cells.length));

  const pad = (items, filler) => {
    const copy = items.slice(0, colCount);
    while (copy.length < colCount) copy.push(filler);
    return copy;
  };

  const aligns = pad(header.aligns, '---');
  const lines = [
    `| ${pad(header.texts, '').join(' | ')} |`,
    `| ${aligns.join(' | ')} |`,
  ];
  for (const cells of body) {
    lines.push(`| ${pad(cells, '').join(' | ')} |`);
  }
  return lines.join('\n');
}

function findCheckbox(nodes) {
  for (const node of nodes) {
    if (node.nodeType !== 1) continue;
    const tag = node.tagName.toLowerCase();
    if (tag === 'ul' || tag === 'ol') continue;
    if (tag === 'input') {
      if ((node.getAttribute('type') || '').toLowerCase() === 'checkbox') return node;
      continue;
    }
    const found = findCheckbox(node.childNodes);
    if (found) return found;
  }
  return null;
}

function renderListItem(li, ctx, marker) {
  const depth = ctx.listDepth || 0;
  const baseIndent = '    '.repeat(depth);
  const nestedLists = [];
  const mainNodes = [];
  for (const child of li.childNodes) {
    if (child.nodeType === 1) {
      const tag = child.tagName.toLowerCase();
      if (tag === 'ul' || tag === 'ol') {
        nestedLists.push(child);
        continue;
      }
    }
    mainNodes.push(child);
  }

  const checkbox = findCheckbox(mainNodes);
  const checked = checkbox
    ? (checkbox.checked || checkbox.hasAttribute('checked'))
    : false;
  const task = checkbox ? `[${checked ? 'x' : ' '}] ` : '';
  const content = renderNodes(mainNodes, ctx).trim();
  const contentLines = content ? content.split('\n') : [];

  let out;
  if (!contentLines.length) {
    out = (baseIndent + marker + task).trimEnd();
  } else {
    out = baseIndent + marker + task + contentLines[0];
    for (let i = 1; i < contentLines.length; i += 1) {
      out += '\n' + (contentLines[i] ? baseIndent + '    ' + contentLines[i] : '');
    }
  }

  const childCtx = { ...ctx, listDepth: depth + 1 };
  for (const nested of nestedLists) {
    const nestedMd = renderList(nested, childCtx);
    if (nestedMd) out += '\n' + nestedMd;
  }
  return out;
}

function renderList(listEl, ctx) {
  const ordered = listEl.tagName.toLowerCase() === 'ol';
  let index = ordered ? parseInt(listEl.getAttribute('start'), 10) : 1;
  if (!Number.isFinite(index)) index = 1;

  const lines = [];
  for (const li of listEl.children) {
    if (li.tagName.toLowerCase() !== 'li') continue;
    const marker = ordered ? `${index}. ` : '- ';
    index += 1;
    lines.push(renderListItem(li, ctx, marker));
  }
  return lines.join('\n');
}

function renderBlockElement(el, ctx) {
  const tag = el.tagName.toLowerCase();

  if (/^h[1-6]$/.test(tag)) {
    const content = renderInlineChildren(el, ctx).replace(/\n+/g, ' ').trim();
    if (!content) return '';
    return `${'#'.repeat(Number(tag[1]))} ${content}`;
  }
  if (tag === 'p') return renderNodes(el.childNodes, ctx);
  if (tag === 'hr') return '---';
  if (tag === 'br' || tag === 'input') return '';
  if (tag === 'pre') return renderPre(el);
  if (tag === 'table') return renderTable(el, ctx);
  if (tag === 'ul' || tag === 'ol') return renderList(el, ctx);
  if (tag === 'li') return renderListItem(el, ctx, '- ');

  if (tag === 'blockquote') {
    const inner = renderNodes(el.childNodes, ctx);
    if (!inner) return '';
    return inner.split('\n').map((line) => (line ? `> ${line}` : '>')).join('\n');
  }

  return renderNodes(el.childNodes, ctx);
}

function renderLink(node, ctx) {
  const href = (node.getAttribute('href') || '').trim();
  const title = node.getAttribute('title');
  const text = renderInlineChildren(node, ctx).trim() || href;
  if (!href) return text;
  return `[${text}](${formatDestination(href)}${formatTitle(title)})`;
}

function renderImage(node) {
  const src = (node.getAttribute('src') || '').trim();
  const alt = node.getAttribute('alt') || '';
  const title = node.getAttribute('title');
  return `![${alt}](${formatDestination(src)}${formatTitle(title)})`;
}

function renderInlineNode(node, ctx) {
  if (node.nodeType === 3) return collapseText(node.nodeValue);
  if (node.nodeType !== 1) return '';

  const tag = node.tagName.toLowerCase();
  if (SKIP_TAGS.has(tag)) return '';

  if (tag === 'br') return '\n';
  if (tag === 'hr') return '---';
  if (tag === 'input') return '';
  if (tag === 'img') return renderImage(node);
  if (tag === 'a') return renderLink(node, ctx);
  if (tag === 'code') return inlineCode(node.textContent);

  let inner = renderInlineChildren(node, ctx);
  if (!inner.trim()) return inner;

  const style = node.getAttribute('style') || '';
  const boldTag = tag === 'strong' || tag === 'b';
  const italicTag = tag === 'em' || tag === 'i';
  const strikeTag = tag === 'del' || tag === 's' || tag === 'strike';
  const markTag = tag === 'mark';
  const underlineTag = tag === 'u';
  const boldStyle = !boldTag && BOLD_STYLE_RE.test(style);
  const underlineStyle = !underlineTag && UNDERLINE_STYLE_RE.test(style);

  if (italicTag) inner = wrapIfContent(inner, '*');
  if (strikeTag) inner = wrapIfContent(inner, '~~');
  if (markTag) inner = wrapIfContent(inner, '==');
  if (underlineTag || underlineStyle) inner = wrapIfContent(inner, '<u>', '</u>');
  if (boldTag || boldStyle) inner = wrapIfContent(inner, '**');
  return inner;
}

function renderInlineChildren(el, ctx) {
  let result = '';
  for (const child of el.childNodes) {
    result += renderInlineNode(child, ctx);
  }
  return result;
}

function renderNodes(nodes, ctx) {
  const blocks = [];
  let inlineBuffer = '';
  const flush = () => {
    const md = inlineBuffer.trim();
    if (md) blocks.push(md);
    inlineBuffer = '';
  };

  for (const node of nodes) {
    if (node.nodeType === 3) {
      inlineBuffer += collapseText(node.nodeValue);
    } else if (node.nodeType === 1) {
      const tag = node.tagName.toLowerCase();
      if (SKIP_TAGS.has(tag)) continue;
      if (BLOCK_TAGS.has(tag)) {
        flush();
        const md = renderBlockElement(node, ctx);
        if (md) blocks.push(md);
      } else {
        inlineBuffer += renderInlineNode(node, ctx);
      }
    }
  }
  flush();
  return blocks.join('\n\n');
}

function collapseBlankLinesOutsideFences(md) {
  const out = [];
  let fence = null;
  for (const line of md.split('\n')) {
    if (fence) {
      out.push(line);
      if (line.trim() === fence) fence = null;
      continue;
    }
    const open = line.match(/^\s*(`{3,})/);
    if (open) {
      fence = open[1];
      out.push(line);
      continue;
    }
    if (line === '') {
      if (out.length && out[out.length - 1] !== '') out.push('');
      continue;
    }
    out.push(line);
  }
  while (out.length && out[out.length - 1] === '') out.pop();
  return out.join('\n');
}

/**
 * @param {string | null | undefined} html
 * @param {any} adapter
 */
export function htmlToMarkdown(html, adapter) {
  if (html === null || html === undefined) return '';
  const source = String(html);
  if (!source.trim()) return '';

  const root = adapter.parseHtml(source);
  const md = renderNodes(root.body.childNodes, { listDepth: 0 });
  const trimmed = md.replace(/\r\n?/g, '\n').trim();
  if (!trimmed) return '';
  return collapseBlankLinesOutsideFences(trimmed) + '\n';
}
