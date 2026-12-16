import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

function readJson(path) {
  return JSON.parse(readFileSync(resolve(path), 'utf8'));
}

describe('GitHub golden fixtures', () => {
  it('keeps offline fixtures and snapshot well-formed', () => {
    const fixtures = readJson('test/fixtures/github-golden.json');
    const snapshot = readJson('test/fixtures/github-golden.snapshot.json');

    expect(Array.isArray(fixtures)).toBe(true);
    expect(fixtures.length).toBeGreaterThan(0);
    const names = fixtures.map((fixture) => fixture.name);
    expect(new Set(names).size).toBe(names.length);
    for (const fixture of fixtures) {
      expect(typeof fixture.name).toBe('string');
      expect(typeof fixture.markdown).toBe('string');
      expect(fixture.markdown.length).toBeGreaterThan(0);
    }

    expect(snapshot.map((entry) => entry.name)).toEqual(names);
    for (const entry of snapshot) {
      expect(['passed', 'findings']).toContain(entry.status);
      expect(Array.isArray(entry.diagnostics)).toBe(true);
    }
  });
});
