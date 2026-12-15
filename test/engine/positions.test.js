import { describe, expect, it } from 'vitest';
import { mapTokenLocations, offsetToLocation } from '../../src/engine/positions.js';

describe('offsetToLocation', () => {
  it('maps offsets to 1-based line and column', () => {
    const source = 'abc\ndef\n';

    expect(offsetToLocation(source, 0)).toEqual({ file: null, line: 1, column: 1 });
    expect(offsetToLocation(source, 2, 'doc.md')).toEqual({ file: 'doc.md', line: 1, column: 3 });
    expect(offsetToLocation(source, 4, 'doc.md')).toEqual({ file: 'doc.md', line: 2, column: 1 });
    expect(offsetToLocation(source, 5, 'doc.md')).toEqual({ file: 'doc.md', line: 2, column: 2 });
  });

  it('handles CRLF and lone CR line breaks', () => {
    const source = 'a\r\nbc\rd';

    expect(offsetToLocation(source, 3)).toEqual({ file: null, line: 2, column: 1 });
    expect(offsetToLocation(source, 4)).toEqual({ file: null, line: 2, column: 2 });
    expect(offsetToLocation(source, 6)).toEqual({ file: null, line: 3, column: 1 });
  });
});

describe('mapTokenLocations', () => {
  it('maps duplicate tokens on different lines sequentially', () => {
    const first = { type: 'paragraph', raw: 'one' };
    const second = { type: 'paragraph', raw: 'one' };
    const locations = mapTokenLocations([first, second], 'one\n\none\n', 'a.md');

    expect(locations.get(first)).toEqual({ file: 'a.md', line: 1, column: 1 });
    expect(locations.get(second)).toEqual({ file: 'a.md', line: 3, column: 1 });
  });

  it('normalizes CRLF when matching token raw offsets', () => {
    const token = { type: 'paragraph', raw: '$x$' };
    const locations = mapTokenLocations([token], 'a\r\n  $x$\r\n', null);

    expect(locations.get(token)).toEqual({ file: null, line: 2, column: 3 });
  });

  it('finds child tokens through blockquote and list prefixes', () => {
    const blockquoteMath = { type: 'mathInline', raw: '$x$' };
    const listMath = { type: 'mathInline', raw: '$y$' };
    const blockquote = {
      type: 'blockquote',
      raw: '> [!NOTE]\n> Hi $x$ there',
      tokens: [{
        type: 'paragraph',
        raw: '[!NOTE]\nHi $x$ there',
        tokens: [{ type: 'text', raw: '[!NOTE]\nHi ' }, blockquoteMath],
      }],
    };
    const list = {
      type: 'list',
      raw: '- item $y$',
      items: [{
        type: 'list_item',
        raw: '- item $y$',
        tokens: [{
          type: 'text',
          raw: 'item $y$',
          tokens: [{ type: 'text', raw: 'item ' }, listMath],
        }],
      }],
    };
    const locations = mapTokenLocations(
      [blockquote, list],
      '> [!NOTE]\n> Hi $x$ there\n\n- item $y$',
      null,
    );

    expect(locations.get(blockquoteMath)).toEqual({ file: null, line: 2, column: 6 });
    expect(locations.get(listMath)).toEqual({ file: null, line: 4, column: 8 });
  });

  it('advances sibling cursor after prefix-stripped blockquote children', () => {
    const firstMath = { type: 'mathInline', raw: '$x$' };
    const secondMath = { type: 'mathInline', raw: '$x$' };
    const source = '> text\n> $x$\n>\n> $x$';
    const blockquote = {
      type: 'blockquote',
      raw: source,
      tokens: [
        { type: 'paragraph', raw: 'text\n$x$', tokens: [{ type: 'text', raw: 'text\n' }, firstMath] },
        { type: 'space', raw: '\n' },
        { type: 'paragraph', raw: '$x$', tokens: [secondMath] },
      ],
    };
    const locations = mapTokenLocations([blockquote], source, null);

    expect(locations.get(firstMath)).toEqual({ file: null, line: 2, column: 3 });
    expect(locations.get(secondMath)).toEqual({ file: null, line: 4, column: 3 });
  });

  it('advances sibling cursor across raw-less table cells', () => {
    const cellMath = () => ({ type: 'mathInline', raw: '$x$' });
    const firstMath = cellMath();
    const secondMath = cellMath();
    const source = '| a | b |\n| - | - |\n| $x$ | $x$ |';
    const table = {
      type: 'table',
      raw: source,
      header: [
        { text: 'a', tokens: [{ type: 'text', raw: 'a' }] },
        { text: 'b', tokens: [{ type: 'text', raw: 'b' }] },
      ],
      rows: [
        [
          { text: '$x$', tokens: [firstMath] },
          { text: '$x$', tokens: [secondMath] },
        ],
      ],
    };
    const locations = mapTokenLocations([table], source, null);

    expect(locations.get(firstMath)).toEqual({ file: null, line: 3, column: 3 });
    expect(locations.get(secondMath)).toEqual({ file: null, line: 3, column: 9 });
  });

  it('locates prefix-stripped multi-line code tokens inside lists and blockquotes', () => {
    const listCode = {
      type: 'code',
      raw: '```mermaid\ngraph TD\nA-->',
      lang: 'mermaid',
      text: 'graph TD\nA-->',
    };
    const listItem = {
      type: 'list_item',
      raw: '- item\n\n  ```mermaid\n  graph TD\n  A-->',
      tokens: [listCode],
    };
    const list = { type: 'list', raw: listItem.raw, items: [listItem] };
    const listSource = '- item\n\n  ```mermaid\n  graph TD\n  A-->';
    const listLocations = mapTokenLocations([list], listSource, 'doc.md');
    expect(listLocations.get(listCode)).toEqual({ file: 'doc.md', line: 3, column: 3 });

    const quoteCode = {
      type: 'code',
      raw: '```mermaid\ngraph TD\nA-->',
      lang: 'mermaid',
      text: 'graph TD\nA-->',
    };
    const quoteSource = '> item\n>\n> ```mermaid\n> graph TD\n> A-->';
    const blockquote = {
      type: 'blockquote',
      raw: quoteSource,
      tokens: [
        { type: 'paragraph', raw: 'item', tokens: [{ type: 'text', raw: 'item' }] },
        quoteCode,
      ],
    };
    const quoteLocations = mapTokenLocations([blockquote], quoteSource, 'doc.md');
    expect(quoteLocations.get(quoteCode)).toEqual({ file: 'doc.md', line: 3, column: 3 });
  });

  it('falls back to the enclosing block start when a token cannot be located', () => {
    const missing = { type: 'unknown', raw: 'not-in-source' };
    const child = { type: 'mathInline', raw: '$x$' };
    const paragraph = {
      type: 'paragraph',
      raw: 'line\n$x$',
      tokens: [missing, child],
    };
    const locations = mapTokenLocations([paragraph], '> line\n> $x$', null);

    expect(locations.get(paragraph)).toEqual({ file: null, line: 1, column: 1 });
    expect(locations.get(missing)).toEqual({ file: null, line: 1, column: 1 });
    expect(locations.get(child)).toEqual({ file: null, line: 2, column: 3 });
  });
});
