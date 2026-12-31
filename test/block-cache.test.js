import { describe, expect, it } from 'vitest';
import { createBlockCache } from '../src/block-cache.js';

describe('createBlockCache', () => {
    it('stores and retrieves values, returning null on misses', () => {
        const cache = createBlockCache();
        expect(cache.get('missing')).toBeNull();
        cache.set('a', '<p>a</p>');
        expect(cache.get('a')).toBe('<p>a</p>');
        expect(cache.size()).toBe(1);
    });

    it('refreshes recency on get and evicts the least recently used entry', () => {
        const cache = createBlockCache({ maxEntries: 2 });
        cache.set('a', 'A');
        cache.set('b', 'B');
        expect(cache.get('a')).toBe('A');
        cache.set('c', 'C');
        expect(cache.size()).toBe(2);
        expect(cache.get('b')).toBeNull();
        expect(cache.get('a')).toBe('A');
        expect(cache.get('c')).toBe('C');
    });

    it('refreshes recency on set and accounts for replaced values', () => {
        const cache = createBlockCache({ maxEntries: 2, maxChars: 100 });
        cache.set('a', 'one');
        cache.set('b', 'two');
        cache.set('a', 'replacement');
        cache.set('c', 'three');
        expect(cache.get('b')).toBeNull();
        expect(cache.get('a')).toBe('replacement');
        expect(cache.get('c')).toBe('three');
        expect(cache.size()).toBe(2);
    });

    it('evicts oldest entries while over the entry cap', () => {
        const cache = createBlockCache({ maxEntries: 3 });
        cache.set('a', 'A');
        cache.set('b', 'B');
        cache.set('c', 'C');
        cache.set('d', 'D');
        expect(cache.size()).toBe(3);
        expect(cache.get('a')).toBeNull();
        expect(cache.get('b')).toBe('B');
    });

    it('evicts oldest entries while key plus value chars exceed the char cap', () => {
        const cache = createBlockCache({ maxChars: 10 });
        cache.set('aa', '123'); // 5 chars
        cache.set('bb', '123'); // 10 chars total
        cache.set('cc', '1'); // 13 chars total -> evicts aa
        expect(cache.size()).toBe(2);
        expect(cache.get('aa')).toBeNull();
        expect(cache.get('bb')).toBe('123');
        expect(cache.get('cc')).toBe('1');
    });

    it('drops an entry that alone exceeds the char cap', () => {
        const cache = createBlockCache({ maxChars: 8 });
        cache.set('key', '123456'); // 9 chars
        expect(cache.size()).toBe(0);
        expect(cache.get('key')).toBeNull();
    });

    it('drops entries without hanging when caps are zero or negative', () => {
        for (const options of [
            { maxEntries: 0 },
            { maxEntries: -1 },
            { maxChars: 0 },
            { maxChars: -1 },
        ]) {
            const cache = createBlockCache(options);
            cache.set('key', 'value');
            expect(cache.size()).toBe(0);
            expect(cache.get('key')).toBeNull();
        }
    });

    it('clears all entries and resets char accounting', () => {
        const cache = createBlockCache({ maxChars: 10 });
        cache.set('aa', '12345'); // 7 chars
        cache.clear();
        expect(cache.size()).toBe(0);
        expect(cache.get('aa')).toBeNull();
        cache.set('bb', '123'); // 5 chars fits
        expect(cache.size()).toBe(1);
    });

    it('uses the default 1000 entry cap', () => {
        const cache = createBlockCache();
        for (let index = 0; index <= 1000; index += 1) {
            cache.set(`k${index}`, 'v');
        }
        expect(cache.size()).toBe(1000);
        expect(cache.get('k0')).toBeNull();
        expect(cache.get('k1')).toBe('v');
        expect(cache.get('k1000')).toBe('v');
    });
});
