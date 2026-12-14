const INDEX_KEY = 'docs_index';
const ACTIVE_KEY = 'active_doc';
const LEGACY_KEY = 'last_state';
const TITLE_MAX_LENGTH = 40;
const ID_LENGTH = 8;
const ID_SPACE = 36 ** ID_LENGTH;
const MAX_ID_ATTEMPTS = 100;

const contentKey = (id) => `doc_${id}`;

const stripHash = (hash) => (typeof hash === 'string' ? hash.replace(/^#/, '') : '');

const normalizeShareHash = (hash) => {
  const normalized = stripHash(hash);
  return normalized === '' ? null : normalized;
};

const randomId = () => Math.floor(Math.random() * ID_SPACE).toString(36).padStart(ID_LENGTH, '0');

const toMeta = (entry) => ({
  id: entry.id,
  title: typeof entry.title === 'string' ? entry.title : 'Untitled',
  createdAt: Number.isFinite(entry.createdAt) ? entry.createdAt : 0,
  updatedAt: Number.isFinite(entry.updatedAt) ? entry.updatedAt : 0,
  filename: typeof entry.filename === 'string' && entry.filename !== '' ? entry.filename : null,
  shareHash: normalizeShareHash(entry.shareHash),
});

const sanitizeIndex = (raw) => {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const result = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    if (typeof entry.id !== 'string' || entry.id === '') continue;
    if (seen.has(entry.id)) continue;
    seen.add(entry.id);
    result.push(toMeta(entry));
  }
  return result;
};

function deriveTitle(content) {
  if (typeof content !== 'string') return 'Untitled';
  const line = content.split(/\r?\n/).find((candidate) => candidate.trim() !== '');
  if (!line) return 'Untitled';
  const cleaned = line
    .trim()
    .replace(/^#+\s*/, '')
    .replace(/[*_`~]/g, '')
    .trim();
  if (!cleaned) return 'Untitled';
  return cleaned.length > TITLE_MAX_LENGTH ? cleaned.slice(0, TITLE_MAX_LENGTH).trim() : cleaned;
}

export function createDocumentStore({ getItem, setItem, removeItem, namespace }) {
  const readIndex = () => sanitizeIndex(getItem(namespace, INDEX_KEY));
  const writeIndex = (index) => setItem(namespace, INDEX_KEY, index);

  const readContent = (id) => {
    const value = getItem(namespace, contentKey(id));
    return typeof value === 'string' ? value : '';
  };

  const fullDoc = (meta) => ({ ...meta, content: readContent(meta.id) });

  const list = () => readIndex().map((meta) => ({ ...meta }));

  const get = (id) => {
    if (typeof id !== 'string' || id === '') return null;
    const meta = readIndex().find((entry) => entry.id === id);
    return meta ? fullDoc(meta) : null;
  };

  const generateId = (index) => {
    const taken = new Set(index.map((entry) => entry.id));
    for (let attempt = 0; attempt < MAX_ID_ATTEMPTS; attempt += 1) {
      const candidate = randomId();
      if (!taken.has(candidate)) return candidate;
    }
    throw new Error('Unable to generate unique document id');
  };

  const create = ({ content = '', filename = null, id = null, shareHash = null } = {}) => {
    const index = readIndex();
    const body = typeof content === 'string' ? content : String(content ?? '');
    const requestedId = typeof id === 'string' && id !== '' && !index.some((entry) => entry.id === id) ? id : null;
    const finalId = requestedId ?? generateId(index);
    const now = Date.now();
    const meta = {
      id: finalId,
      title: deriveTitle(body),
      createdAt: now,
      updatedAt: now,
      filename: typeof filename === 'string' && filename !== '' ? filename : null,
      shareHash: normalizeShareHash(shareHash),
    };
    index.push(meta);
    writeIndex(index);
    setItem(namespace, contentKey(finalId), body);
    return { ...meta, content: body };
  };

  const save = (id, content) => {
    if (typeof id !== 'string' || id === '') return null;
    const index = readIndex();
    const position = index.findIndex((entry) => entry.id === id);
    if (position === -1) return null;
    const body = typeof content === 'string' ? content : String(content ?? '');
    const updated = {
      ...index[position],
      title: deriveTitle(body),
      updatedAt: Date.now(),
    };
    index[position] = updated;
    writeIndex(index);
    setItem(namespace, contentKey(id), body);
    return { ...updated };
  };

  const remove = (id) => {
    if (typeof id !== 'string' || id === '') return false;
    const index = readIndex();
    const next = index.filter((entry) => entry.id !== id);
    if (next.length === index.length) return false;
    writeIndex(next);
    removeItem(namespace, contentKey(id));
    if (getItem(namespace, ACTIVE_KEY) === id) removeItem(namespace, ACTIVE_KEY);
    return true;
  };

  const getActiveId = () => {
    const active = getItem(namespace, ACTIVE_KEY);
    if (typeof active !== 'string' || active === '') return null;
    return readIndex().some((entry) => entry.id === active) ? active : null;
  };

  const setActiveId = (id) => {
    if (typeof id !== 'string' || id === '') return false;
    if (!readIndex().some((entry) => entry.id === id)) return false;
    setItem(namespace, ACTIVE_KEY, id);
    return true;
  };

  const findByShareHash = (hash) => {
    const normalized = normalizeShareHash(hash);
    if (!normalized) return null;
    const meta = readIndex().find((entry) => entry.shareHash === normalized);
    return meta ? fullDoc(meta) : null;
  };

  const setShareHash = (id, hash) => {
    if (typeof id !== 'string' || id === '') return null;
    const index = readIndex();
    const position = index.findIndex((entry) => entry.id === id);
    if (position === -1) return null;
    const updated = { ...index[position], shareHash: normalizeShareHash(hash) };
    index[position] = updated;
    writeIndex(index);
    return { ...updated };
  };

  const ensureInitialDoc = (defaultContent = '') => {
    const index = readIndex();
    if (index.length === 0) {
      const legacy = getItem(namespace, LEGACY_KEY);
      const content = typeof legacy === 'string' ? legacy : typeof defaultContent === 'string' ? defaultContent : '';
      const doc = create({ content, filename: null });
      setActiveId(doc.id);
      return doc;
    }
    const activeId = getActiveId();
    const targetId = activeId ?? index[0].id;
    if (!activeId) setActiveId(targetId);
    return get(targetId);
  };

  return {
    list,
    get,
    create,
    save,
    remove,
    getActiveId,
    setActiveId,
    findByShareHash,
    setShareHash,
    deriveTitle,
    ensureInitialDoc,
  };
}
