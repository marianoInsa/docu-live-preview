import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { getEmoji } from '../../src/engine/emoji.js';
import { createMarkdownEngine } from '../../src/engine/index.js';

const map = JSON.parse(
    readFileSync(resolve(process.cwd(), 'node_modules/emojilib/simplemap.json'), 'utf8'),
);

describe('emoji map', () => {
    it('uses the emojilib simplemap with 1570 keys', () => {
        expect(Object.keys(map)).toHaveLength(1570);
        expect(getEmoji('grin')).toBe('😁');
        expect(getEmoji('smile')).toBe('😄');
        expect(getEmoji('+1')).toBe('👍');
        expect(getEmoji('not_an_emoji_xyz')).toBeUndefined();
        expect(getEmoji('toString')).toBeUndefined();
    });

    it('renders emoji spans through Markdown', () => {
        const engine = createMarkdownEngine();
        const html = engine.render(':grin:').html;
        expect(html).toContain('<span class="emoji" role="img" aria-label=":grin:">😁</span>');
    });
});
