import { describe, it, expect, vi, afterEach } from 'vitest';
import { createDocumentStore } from '../src/documents.js';

function createFakeStorage() {
  const data = new Map();
  return {
    data,
    getItem(namespace, key) {
      const raw = data.get(`${namespace}:${key}`);
      if (raw === undefined) return undefined;
      try {
        return JSON.parse(raw);
      } catch {
        return undefined;
      }
    },
    setItem(namespace, key, value) {
      data.set(`${namespace}:${key}`, JSON.stringify(value));
    },
    removeItem(namespace, key) {
      data.delete(`${namespace}:${key}`);
    },
  };
}

const NS = 'com.markdownlivepreview';

function makeStore() {
  const fake = createFakeStorage();
  const store = createDocumentStore({ ...fake, namespace: NS });
  return { fake, store };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('documents store: create/list/get/save/remove', () => {
  it('creates doc with full shape and does not change active id', () => {
    const { store } = makeStore();
    vi.spyOn(Date, 'now').mockReturnValue(1000);
    const doc = store.create({ content: '# Hello\nbody' });
    expect(doc).toEqual({
      id: doc.id,
      title: 'Hello',
      createdAt: 1000,
      updatedAt: 1000,
      filename: null,
      shareHash: null,
      content: '# Hello\nbody',
    });
    expect(doc.id).toMatch(/^[0-9a-z]{8}$/);
    expect(store.getActiveId()).toBeNull();
    expect(store.list()).toEqual([
      {
        id: doc.id,
        title: 'Hello',
        createdAt: 1000,
        updatedAt: 1000,
        filename: null,
        shareHash: null,
      },
    ]);
  });

  it('lists metadata in creation order and keeps order on save', () => {
    const { store } = makeStore();
    const a = store.create({ content: 'A' });
    const b = store.create({ content: 'B' });
    const c = store.create({ content: 'C' });
    store.save(a.id, 'A2');
    expect(store.list().map((d) => d.id)).toEqual([a.id, b.id, c.id]);
    expect(store.list().every((d) => !('content' in d))).toBe(true);
  });

  it('get returns full doc or null and falls back to empty content', () => {
    const { store, fake } = makeStore();
    const doc = store.create({ content: 'hello' });
    expect(store.get(doc.id)).toEqual({ ...doc, content: 'hello' });
    expect(store.get('missing')).toBeNull();
    fake.removeItem(NS, `doc_${doc.id}`);
    expect(store.get(doc.id).content).toBe('');
  });

  it('save updates content title updatedAt and preserves fields and position', () => {
    const { store } = makeStore();
    vi.spyOn(Date, 'now').mockReturnValueOnce(100).mockReturnValue(200);
    const doc = store.create({ content: 'first', filename: 'notes.md', shareHash: '#abc' });
    const second = store.create({ content: 'second' });
    const saved = store.save(doc.id, '## New Title\nbody');
    expect(saved).toEqual({
      id: doc.id,
      title: 'New Title',
      createdAt: 100,
      updatedAt: 200,
      filename: 'notes.md',
      shareHash: 'abc',
    });
    expect(store.list().map((d) => d.id)).toEqual([doc.id, second.id]);
    expect(store.get(doc.id).content).toBe('## New Title\nbody');
    expect(store.save('nope', 'x')).toBeNull();
  });

  it('remove deletes content and index entry and clears active when matching', () => {
    const { store, fake } = makeStore();
    const a = store.create({ content: 'a' });
    const b = store.create({ content: 'b' });
    expect(store.setActiveId(a.id)).toBe(true);
    expect(store.remove(a.id)).toBe(true);
    expect(store.remove(a.id)).toBe(false);
    expect(store.list().map((d) => d.id)).toEqual([b.id]);
    expect(fake.getItem(NS, `doc_${a.id}`)).toBeUndefined();
    expect(store.getActiveId()).toBeNull();
    expect(fake.data.has(`${NS}:active_doc`)).toBe(false);
  });

  it('remove keeps active when removing another doc', () => {
    const { store, fake } = makeStore();
    const a = store.create({ content: 'a' });
    const b = store.create({ content: 'b' });
    store.setActiveId(a.id);
    store.remove(b.id);
    expect(store.getActiveId()).toBe(a.id);
    expect(fake.getItem(NS, 'active_doc')).toBe(a.id);
  });

  it('create accepts explicit id and shareHash normalized', () => {
    const { store } = makeStore();
    const doc = store.create({ id: 'custom01', content: 'x', filename: 'x.md', shareHash: '#hash1' });
    expect(doc.id).toBe('custom01');
    expect(doc.shareHash).toBe('hash1');
    expect(doc.filename).toBe('x.md');
  });

  it('retries id generation on collision', () => {
    const { store } = makeStore();
    const values = [0, 0, 0.5];
    vi.spyOn(Math, 'random').mockImplementation(() => values.shift() ?? 0.5);
    const first = store.create({ content: 'first' });
    const second = store.create({ content: 'second' });
    expect(first.id).not.toBe(second.id);
    expect(second.id).toMatch(/^[0-9a-z]{8}$/);
  });
});

describe('deriveTitle', () => {
  const { store } = makeStore();

  it('handles empty and blank content', () => {
    expect(store.deriveTitle('')).toBe('Untitled');
    expect(store.deriveTitle('   \n\n  ')).toBe('Untitled');
    expect(store.deriveTitle('#   ')).toBe('Untitled');
    expect(store.deriveTitle(null)).toBe('Untitled');
  });

  it('strips heading markers and emphasis', () => {
    expect(store.deriveTitle('# Hello **world**\nmore')).toBe('Hello world');
    expect(store.deriveTitle('\n\n  ### `code` _em_ ~~strike~~  \nrest')).toBe('code em strike');
  });

  it('truncates long lines to at most 40 chars', () => {
    const title = store.deriveTitle('a'.repeat(80));
    expect(title.length).toBeLessThanOrEqual(40);
    expect(title.length).toBeGreaterThanOrEqual(30);
  });
});

describe('active id validation', () => {
  it('ignores unknown active id and rejects setting unknown id', () => {
    const { store, fake } = makeStore();
    expect(store.getActiveId()).toBeNull();
    expect(store.setActiveId('nope')).toBe(false);
    const doc = store.create({ content: 'x' });
    fake.setItem(NS, 'active_doc', 'ghost');
    expect(store.getActiveId()).toBeNull();
    expect(store.setActiveId('')).toBe(false);
    expect(store.setActiveId(doc.id)).toBe(true);
    expect(store.getActiveId()).toBe(doc.id);
  });
});

describe('shareHash', () => {
  it('sets, normalizes, finds and clears share hash', () => {
    const { store } = makeStore();
    const doc = store.create({ content: 'shared' });
    expect(store.setShareHash('missing', 'abc')).toBeNull();
    const meta = store.setShareHash(doc.id, '#abc123');
    expect(meta.shareHash).toBe('abc123');
    expect(meta.title).toBe('shared');
    expect(store.findByShareHash('#abc123')).toEqual({ ...meta, content: 'shared' });
    expect(store.findByShareHash('abc123').id).toBe(doc.id);
    expect(store.findByShareHash('other')).toBeNull();
    expect(store.findByShareHash('#')).toBeNull();
    expect(store.findByShareHash(null)).toBeNull();

    const cleared = store.setShareHash(doc.id, '');
    expect(cleared.shareHash).toBeNull();
    expect(store.findByShareHash('abc123')).toBeNull();

    store.setShareHash(doc.id, 'xyz');
    expect(store.setShareHash(doc.id, null).shareHash).toBeNull();
    expect(store.findByShareHash('#xyz')).toBeNull();
  });

  it('findByShareHash returns first matching doc in creation order', () => {
    const { store } = makeStore();
    const a = store.create({ content: 'a', shareHash: 'dup' });
    store.create({ content: 'b', shareHash: 'dup' });
    expect(store.findByShareHash('#dup').id).toBe(a.id);
  });
});

describe('ensureInitialDoc', () => {
  it('migrates legacy last_state string and sets active', () => {
    const { store, fake } = makeStore();
    fake.setItem(NS, 'last_state', '# Legacy\ncontent');
    const doc = store.ensureInitialDoc('default');
    expect(doc.content).toBe('# Legacy\ncontent');
    expect(doc.title).toBe('Legacy');
    expect(doc.filename).toBeNull();
    expect(store.getActiveId()).toBe(doc.id);
    expect(fake.getItem(NS, 'last_state')).toBe('# Legacy\ncontent');
  });

  it('uses defaultContent when legacy value is not a string', () => {
    const { store, fake } = makeStore();
    fake.setItem(NS, 'last_state', { value: 'not a string' });
    const doc = store.ensureInitialDoc('default body');
    expect(doc.content).toBe('default body');
    expect(store.getActiveId()).toBe(doc.id);
  });

  it('uses defaultContent when legacy is missing', () => {
    const { store } = makeStore();
    const doc = store.ensureInitialDoc('hello default');
    expect(doc.content).toBe('hello default');
  });

  it('returns existing active doc without creating more', () => {
    const { store } = makeStore();
    const a = store.create({ content: 'a' });
    const b = store.create({ content: 'b' });
    store.setActiveId(b.id);
    const doc = store.ensureInitialDoc('ignored');
    expect(doc.id).toBe(b.id);
    expect(doc.content).toBe('b');
    expect(store.list()).toHaveLength(2);
    expect(store.getActiveId()).toBe(b.id);
    expect(a.id).not.toBe(b.id);
  });

  it('falls back to first doc and sets active when active is missing or invalid', () => {
    const { store, fake } = makeStore();
    const a = store.create({ content: 'a' });
    store.create({ content: 'b' });
    fake.setItem(NS, 'active_doc', 'ghost');
    const doc = store.ensureInitialDoc('ignored');
    expect(doc.id).toBe(a.id);
    expect(store.getActiveId()).toBe(a.id);

    fake.removeItem(NS, 'active_doc');
    const again = store.ensureInitialDoc('ignored');
    expect(again.id).toBe(a.id);
    expect(store.getActiveId()).toBe(a.id);
  });
});

describe('corrupt storage handling', () => {
  it('returns empty list on missing or corrupt index', () => {
    const { store, fake } = makeStore();
    expect(store.list()).toEqual([]);
    fake.data.set(`${NS}:docs_index`, '{not json');
    expect(store.list()).toEqual([]);
    fake.setItem(NS, 'docs_index', { nope: true });
    expect(store.list()).toEqual([]);
  });

  it('filters corrupt metadata entries safely', () => {
    const { store, fake } = makeStore();
    fake.setItem(NS, 'docs_index', [
      null,
      'bad',
      { id: 5, title: 'numeric id' },
      { id: '', title: 'empty id' },
      { id: 'ok1', title: 'Valid' },
      { id: 'ok1', title: 'Duplicate' },
      { id: 'ok2', title: 42, createdAt: 'x', updatedAt: null, filename: 7, shareHash: 9 },
    ]);
    const list = store.list();
    expect(list.map((d) => d.id)).toEqual(['ok1', 'ok2']);
    expect(list[0]).toEqual({
      id: 'ok1',
      title: 'Valid',
      createdAt: 0,
      updatedAt: 0,
      filename: null,
      shareHash: null,
    });
    expect(list[1].title).toBe('Untitled');
  });

  it('get falls back to empty string for corrupt or non-string content', () => {
    const { store, fake } = makeStore();
    const doc = store.create({ content: 'hi' });
    fake.data.set(`${NS}:doc_${doc.id}`, '{broken');
    expect(store.get(doc.id).content).toBe('');
    fake.setItem(NS, `doc_${doc.id}`, { wrong: 'type' });
    expect(store.get(doc.id).content).toBe('');
  });
});
