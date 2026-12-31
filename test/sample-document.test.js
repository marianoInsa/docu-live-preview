import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { DEFAULT_INPUT } from '../src/sample-document.js';

const GOLDEN_HASH = '8ca636a1ecc4caf2311ef82a522d43b24c7835ad1e82a518f1657bbe194576c5';

describe('default sample document', () => {
  it('matches the golden length, line count and SHA-256', () => {
    expect(DEFAULT_INPUT.length).toBe(1529);
    expect(DEFAULT_INPUT.split('\n').length).toBe(86);
    expect(createHash('sha256').update(DEFAULT_INPUT).digest('hex')).toBe(GOLDEN_HASH);
  });

  it('contains the sample Markdown features and exact boundaries', () => {
    expect(DEFAULT_INPUT.startsWith('# Markdown syntax guide')).toBe(true);
    expect(DEFAULT_INPUT).toContain('```mermaid');
    expect(DEFAULT_INPUT).toContain('$$');
    expect(DEFAULT_INPUT.endsWith('\\frac{1}{3}\n$$\n')).toBe(true);
  });
});
