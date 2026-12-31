/**
 * Bounded LRU cache keyed by strings with entry and key+value character caps.
 * @param {{ maxEntries?: number, maxChars?: number }} [options]
 * @returns {{ get(key: string): any, set(key: string, value: any): void, clear(): void, size(): number }}
 */
export function createBlockCache({ maxEntries = 1000, maxChars = 500000 } = {}) {
    /** @type {Map<string, { value: any, chars: number }>} */
    const entries = new Map();
    let totalChars = 0;

    const charCount = (key, value) => key.length
        + (typeof value === 'string' ? value.length : String(value ?? '').length);

    const evictOldest = () => {
        const oldestKey = entries.keys().next().value;
        if (oldestKey === undefined) return;
        const oldest = entries.get(oldestKey);
        entries.delete(oldestKey);
        if (oldest) totalChars -= oldest.chars;
    };

    return {
        get(key) {
            const entry = entries.get(key);
            if (!entry) return null;
            entries.delete(key);
            entries.set(key, entry);
            return entry.value;
        },
        set(key, value) {
            const existing = entries.get(key);
            if (existing) {
                totalChars -= existing.chars;
                entries.delete(key);
            }
            const chars = charCount(key, value);
            entries.set(key, { value, chars });
            totalChars += chars;
            while (entries.size > 0 && (entries.size > maxEntries || totalChars > maxChars)) {
                evictOldest();
            }
        },
        clear() {
            entries.clear();
            totalChars = 0;
        },
        size() {
            return entries.size;
        },
    };
}
