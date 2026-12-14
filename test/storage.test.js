import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { getItem, setItem, removeItem } from '../src/storage.js';

const NS = 'com.markdownlivepreview';
const LEGACY_LAST_STATE = '27cf344e7411b69e8a80b95a99c321e7';
const LEGACY_THEME = 'ded92d13657bf7ffddf4b18f8c110bed';

describe('storage', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('roundtrips primitive values', () => {
    setItem(NS, 'last_state', '# Hello');
    expect(getItem(NS, 'last_state')).toBe('# Hello');
    expect(localStorage.getItem(`${NS}:last_state`)).toBe(JSON.stringify('# Hello'));

    setItem(NS, 'flag', true);
    expect(getItem(NS, 'flag')).toBe(true);

    setItem(NS, 'count', 42);
    expect(getItem(NS, 'count')).toBe(42);
  });

  it('roundtrips objects and arrays', () => {
    const obj = { a: 1, nested: { b: ['x', 'y'] }, ok: true };
    setItem(NS, 'obj', obj);
    expect(getItem(NS, 'obj')).toEqual(obj);

    setItem(NS, 'list', [1, 2, 3]);
    expect(getItem(NS, 'list')).toEqual([1, 2, 3]);
  });

  it('returns undefined for missing keys', () => {
    expect(getItem(NS, 'missing')).toBeUndefined();
    expect(getItem('other.namespace', 'missing')).toBeUndefined();
  });

  it('removes an item', () => {
    setItem(NS, 'last_state', 'content');
    removeItem(NS, 'last_state');
    expect(getItem(NS, 'last_state')).toBeUndefined();
    expect(localStorage.getItem(`${NS}:last_state`)).toBeNull();
  });

  it('reads and migrates legacy Storehouse data', () => {
    const legacy = {
      namespace: NS,
      key: 'last_state',
      value: '# legacy',
      expire: '2099-01-01T00:00:00.000Z',
    };
    localStorage.setItem(LEGACY_LAST_STATE, JSON.stringify(legacy));

    expect(getItem(NS, 'last_state')).toBe('# legacy');
    expect(localStorage.getItem(`${NS}:last_state`)).toBe(JSON.stringify('# legacy'));
    expect(localStorage.getItem(LEGACY_LAST_STATE)).toBeNull();
    expect(getItem(NS, 'last_state')).toBe('# legacy');
  });

  it('honors expired legacy entries', () => {
    localStorage.setItem(
      LEGACY_THEME,
      JSON.stringify({
        namespace: NS,
        key: 'theme_settings',
        value: true,
        expire: '2000-01-01T00:00:00.000Z',
      }),
    );

    expect(getItem(NS, 'theme_settings')).toBeUndefined();
    expect(localStorage.getItem(LEGACY_THEME)).toBeNull();
    expect(localStorage.getItem(`${NS}:theme_settings`)).toBeNull();
  });

  it('honors numeric timestamp expiry on legacy data', () => {
    localStorage.setItem(
      LEGACY_LAST_STATE,
      JSON.stringify({
        namespace: NS,
        key: 'last_state',
        value: 'old',
        expire: Date.now() - 1000,
      }),
    );
    expect(getItem(NS, 'last_state')).toBeUndefined();
    expect(localStorage.getItem(LEGACY_LAST_STATE)).toBeNull();
  });

  it('accepts non-expired numeric timestamp on legacy data', () => {
    localStorage.setItem(
      LEGACY_LAST_STATE,
      JSON.stringify({
        namespace: NS,
        key: 'last_state',
        value: 'fresh',
        expire: Date.now() + 60000,
      }),
    );
    expect(getItem(NS, 'last_state')).toBe('fresh');
  });

  it('does not throw on corrupted JSON', () => {
    localStorage.setItem(`${NS}:last_state`, '{not json');
    expect(() => getItem(NS, 'last_state')).not.toThrow();
    expect(getItem(NS, 'last_state')).toBeUndefined();

    localStorage.setItem(LEGACY_LAST_STATE, '{also broken');
    expect(getItem(NS, 'last_state')).toBeUndefined();
  });

  it('does not throw on quota/security errors', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('QuotaExceededError');
    });
    expect(() => setItem(NS, 'last_state', 'value')).not.toThrow();
    expect(getItem(NS, 'last_state')).toBeUndefined();

    vi.restoreAllMocks();
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('SecurityError');
    });
    expect(() => getItem(NS, 'last_state')).not.toThrow();
    expect(getItem(NS, 'last_state')).toBeUndefined();
  });

  it('does not throw when localStorage is unavailable', () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('SecurityError');
      },
    });
    try {
      expect(() => setItem(NS, 'k', 'v')).not.toThrow();
      expect(() => getItem(NS, 'k')).not.toThrow();
      expect(getItem(NS, 'k')).toBeUndefined();
      expect(() => removeItem(NS, 'k')).not.toThrow();
    } finally {
      if (original) Object.defineProperty(globalThis, 'localStorage', original);
    }
  });
});
