import LZString from 'lz-string';

const stripHash = (hash) => (typeof hash === 'string' ? hash.replace(/^#/, '') : '');

const safeDecodeURIComponent = (value) => {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
};

export function encodeShareHash(markdown) {
  return `md=${LZString.compressToEncodedURIComponent(String(markdown ?? ''))}`;
}

export function decodeShareHash(hash) {
  const raw = stripHash(hash);
  if (!raw.startsWith('md=')) return null;
  const payload = raw.slice(3);
  if (!payload) return null;

  try {
    const content = LZString.decompressFromEncodedURIComponent(payload);
    if (typeof content !== 'string') return null;
    // lz-string is lenient on garbage input; only canonical encodings are accepted.
    if (LZString.compressToEncodedURIComponent(content) !== payload) return null;
    return { content };
  } catch {
    return null;
  }
}

export function encodeDocHash(id) {
  return `doc=${encodeURIComponent(String(id ?? ''))}`;
}

export function parseLocationHash(hash) {
  const raw = stripHash(hash);
  if (!raw) return null;

  if (raw.startsWith('md=')) {
    const decoded = decodeShareHash(raw);
    return decoded ? { type: 'share', content: decoded.content } : null;
  }

  if (raw.startsWith('doc=')) {
    const id = safeDecodeURIComponent(raw.slice(4));
    if (!id) return null;
    return { type: 'doc', id };
  }

  const heading = safeDecodeURIComponent(raw);
  if (!heading) return null;
  return { type: 'heading', id: heading };
}
