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
