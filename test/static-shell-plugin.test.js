import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { missingShellMarkers } from '../scripts/check-build-budget.mjs';
import {
  escapeStyleContent,
  staticShellPlugin,
} from '../scripts/vite-plugin-static-shell.mjs';

describe('static shell plugin', () => {
  it('escapes closing style sequences case-insensitively', () => {
    const css = 'a{content:"</style>"}\n/* </STYLE> */\n.b{background:url(x</StYlE>)}';
    const escaped = escapeStyleContent(css);

    expect(escaped).not.toMatch(/<\/style/i);
    expect(escaped).toContain('a{content:"<\\/style>"}');
    expect(escaped).toContain('</StYlE>'.replace(/<\/style/i, '<\\/style'));
    expect(escapeStyleContent('body{margin:0}')).toBe('body{margin:0}');
  });

  it('injects valid shell markers into index.html', () => {
    const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');
    const output = staticShellPlugin().transformIndexHtml(html);

    expect(output).not.toContain('<!-- INLINE_SHELL_CSS -->');
    expect(output).not.toContain('<!-- DEFAULT_PREVIEW_TEMPLATES -->');
    expect(output).not.toContain('<!-- DEFAULT_DOCUMENT_DATA -->');
    expect(output).not.toContain('<!-- STATIC_BOOT_SCRIPT -->');
    expect(missingShellMarkers(output)).toEqual([]);
  });
});
