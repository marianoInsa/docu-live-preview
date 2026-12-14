const LEGACY_KEYS = {
  'com.markdownlivepreview:last_state': '27cf344e7411b69e8a80b95a99c321e7',
  'com.markdownlivepreview:scroll_bar_settings': '92b880804fd6f41708de8b8a9d98ac7b',
  'com.markdownlivepreview:theme_settings': 'ded92d13657bf7ffddf4b18f8c110bed',
};

const storageKey = (namespace, key) => `${namespace}:${key}`;

const legacyKeyFor = (namespace, key) => LEGACY_KEYS[storageKey(namespace, key)] ?? null;

const getStorage = () => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

const removeLegacy = (storage, legacyKey) => {
  if (!storage || !legacyKey) return;
  try {
    storage.removeItem(legacyKey);
  } catch {
    // ignore storage errors
  }
};

const isExpired = (expire) => {
  if (expire === undefined || expire === null) return false;
  const expiresAt = typeof expire === 'number' ? expire : Date.parse(expire);
  return Number.isFinite(expiresAt) && expiresAt <= Date.now();
};

const readLegacy = (namespace, key) => {
  const storage = getStorage();
  const legacyKey = legacyKeyFor(namespace, key);
  if (!storage || !legacyKey) return undefined;

  let raw;
  try {
    raw = storage.getItem(legacyKey);
  } catch {
    return undefined;
  }
  if (raw === null || raw === undefined) return undefined;

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!parsed || typeof parsed !== 'object') return undefined;

  if (isExpired(parsed.expire)) {
    removeLegacy(storage, legacyKey);
    return undefined;
  }

  const value = parsed.value;
  try {
    storage.setItem(storageKey(namespace, key), JSON.stringify(value));
    storage.removeItem(legacyKey);
  } catch {
    // migration failed (quota/security); still return the legacy value
  }
  return value;
};

export function getItem(namespace, key) {
  const storage = getStorage();
  if (!storage) return undefined;

  let raw;
  try {
    raw = storage.getItem(storageKey(namespace, key));
  } catch {
    return undefined;
  }
  if (raw === null || raw === undefined) return readLegacy(namespace, key);

  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

export function setItem(namespace, key, value) {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(storageKey(namespace, key), JSON.stringify(value));
  } catch {
    // quota/security errors must not crash the app
  }
}

export function removeItem(namespace, key) {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.removeItem(storageKey(namespace, key));
  } catch {
    // ignore storage errors
  }
  removeLegacy(storage, legacyKeyFor(namespace, key));
}
