import simplemap from 'emojilib/simplemap.json' with { type: 'json' };

/** @type {Record<string, string>} */
const EMOJI_MAP = simplemap;

/**
 * Looks up an emoji by shortcode name.
 * @param {string} name
 * @returns {string | undefined}
 */
export function getEmoji(name) {
    if (typeof name !== 'string' || !Object.hasOwn(EMOJI_MAP, name)) return undefined;
    return EMOJI_MAP[name];
}
