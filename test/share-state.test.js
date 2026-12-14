import { describe, expect, it } from 'vitest';
import {
  encodeShareHash,
  decodeShareHash,
  encodeDocHash,
  parseLocationHash,
} from '../src/share-state.js';

describe('share-state', () => {
  it('roundtrips unicode and large markdown', () => {
    const samples = [
      '# Hola mundo',
      '# Título 🚀\n\nTexto con acentos: ñ á é í ó ú ü — 中文 日本語',
      Array.from({ length: 2000 }, (_, i) => `- línea ${i} con **negrita** y ~tilde~`).join('\n'),
      '',
    ];
    for (const sample of samples) {
      const hash = encodeShareHash(sample);
      expect(hash.startsWith('md=')).toBe(true);
      expect(decodeShareHash(hash)).toEqual({ content: sample });
      expect(decodeShareHash(`#${hash}`)).toEqual({ content: sample });
    }
  });

  it('returns null for invalid or empty share hashes without throwing', () => {
    const badInputs = [
      '',
      null,
      undefined,
      'md=',
      '#md=',
      'md=%%%',
      'md=not-a-valid-lz-string',
      'plain-heading',
      '#',
    ];
    for (const input of badInputs) {
      expect(() => decodeShareHash(input)).not.toThrow();
      expect(decodeShareHash(input)).toBeNull();
    }
  });

  it('does not accept arbitrary lz payload without md= prefix', () => {
    const hash = encodeShareHash('hello');
    expect(decodeShareHash(hash.slice(3))).toBeNull();
  });

  it('encodes and parses doc hashes', () => {
    const hash = encodeDocHash('doc id/42');
    expect(hash).toBe('doc=doc%20id%2F42');
    expect(parseLocationHash(hash)).toEqual({ type: 'doc', id: 'doc id/42' });
    expect(parseLocationHash(`#${hash}`)).toEqual({ type: 'doc', id: 'doc id/42' });
  });

  it('returns null for empty or malformed doc hashes', () => {
    expect(parseLocationHash('doc=')).toBeNull();
    expect(parseLocationHash('doc=%E0%A4%A')).toBeNull();
  });

  it('parses heading hashes', () => {
    expect(parseLocationHash('Getting%20Started')).toEqual({ type: 'heading', id: 'Getting Started' });
    expect(parseLocationHash('#Getting%20Started')).toEqual({ type: 'heading', id: 'Getting Started' });
    expect(parseLocationHash('#plain')).toEqual({ type: 'heading', id: 'plain' });
  });

  it('returns null for malformed or empty hashes', () => {
    expect(parseLocationHash('')).toBeNull();
    expect(parseLocationHash('#')).toBeNull();
    expect(parseLocationHash(null)).toBeNull();
    expect(parseLocationHash('%E0%A4%A')).toBeNull();
    expect(parseLocationHash('#md=broken')).toBeNull();
  });

  it('parseLocationHash handles share hashes', () => {
    const hash = encodeShareHash('# Shared\n\nHello 🌍');
    expect(parseLocationHash(hash)).toEqual({ type: 'share', content: '# Shared\n\nHello 🌍' });
    expect(parseLocationHash(`#${hash}`)).toEqual({ type: 'share', content: '# Shared\n\nHello 🌍' });
  });
});
