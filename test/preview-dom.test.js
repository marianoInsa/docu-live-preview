import { describe, expect, it } from 'vitest';
import {
    applyPreviewBlocks,
    createPreviewBlockNodes,
    readPreviewBlockMap,
    reconcilePreviewBlocks,
} from '../src/preview-dom.js';

function setup() {
    document.body.innerHTML = '<div id="output" class="markdown-body"></div>';
    return document.querySelector('#output');
}

describe('preview block reconciliation', () => {
    it('replaces the first render, then keeps identical blocks untouched', () => {
        const output = setup();
        const html = '<h1 id="a">A</h1>\n<p>one</p>\n<pre><code>x</code></pre>\n';
        const first = reconcilePreviewBlocks(output, html);

        expect(output.innerHTML).toBe(html);
        expect(first.changed).toHaveLength(6);
        const heading = output.querySelector('h1');
        const paragraph = output.querySelector('p');
        const pre = output.querySelector('pre');

        const second = reconcilePreviewBlocks(output, html);
        expect(second.changed).toEqual([]);
        expect(output.querySelector('h1')).toBe(heading);
        expect(output.querySelector('p')).toBe(paragraph);
        expect(output.querySelector('pre')).toBe(pre);
    });

    it('patches only changed, inserted, removed and reordered blocks', () => {
        const output = setup();
        reconcilePreviewBlocks(output, '<h1>A</h1>\n<p>one</p>\n<p>two</p>\n');
        const [heading, one, two] = Array.from(output.childNodes).filter((node) => node.nodeType === 1);

        reconcilePreviewBlocks(output, '<p>zero</p>\n<h1>A</h1>\n<p>changed</p>\n');
        const elements = Array.from(output.children);

        expect(elements.map((node) => node.outerHTML)).toEqual([
            '<p>zero</p>',
            '<h1>A</h1>',
            '<p>changed</p>',
        ]);
        expect(elements[1]).toBe(heading);
        expect(elements[0]).not.toBe(one);
        expect(elements[2]).not.toBe(two);
        expect(two.isConnected).toBe(false);
    });

    it('keeps node identity when duplicate blocks are reordered', () => {
        const output = setup();
        const html = '<p>same</p>\n<p>same</p>\n<p>other</p>\n';
        reconcilePreviewBlocks(output, html);
        const [firstSame, secondSame, other] = Array.from(output.children);

        reconcilePreviewBlocks(output, '<p>same</p>\n<p>other</p>\n<p>same</p>\n');
        const elements = Array.from(output.children);

        expect(elements[0]).toBe(firstSame);
        expect(elements[1]).toBe(other);
        expect(elements[2]).toBe(secondSame);
    });

    it('preserves enhancement nodes, listeners, focus and checkbox state in unchanged blocks', () => {
        const output = setup();
        reconcilePreviewBlocks(output, '<p>keep</p>\n<pre><code>copy me</code></pre>\n<p>edit</p>\n');
        const keep = output.querySelector('p');
        const pre = output.querySelector('pre');
        const button = document.createElement('button');
        button.className = 'code-copy-button';
        let clicks = 0;
        button.addEventListener('click', () => {
            clicks += 1;
        });
        pre.appendChild(button);
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        keep.appendChild(checkbox);
        checkbox.checked = true;
        checkbox.focus();

        reconcilePreviewBlocks(output, '<p>keep</p>\n<pre><code>copy me</code></pre>\n<p>edited</p>\n');

        expect(output.querySelector('p')).toBe(keep);
        expect(output.querySelector('pre')).toBe(pre);
        expect(output.querySelector('.code-copy-button')).toBe(button);
        button.click();
        expect(clicks).toBe(1);
        expect(checkbox.checked).toBe(true);
        expect(document.activeElement).toBe(checkbox);
    });

    it('applies pre-parsed keyed blocks without reparsing reused block nodes', () => {
        const output = setup();
        const first = createPreviewBlockNodes('<p>one</p>\n', 'k:one');
        const second = createPreviewBlockNodes('<p>two</p>\n', 'k:two');
        applyPreviewBlocks(output, [
            { key: 'k:one', nodes: first },
            { key: 'k:two', nodes: second },
        ]);
        const oldOne = output.querySelector('p');
        const oldTwo = output.querySelectorAll('p')[1];

        const oldMap = readPreviewBlockMap(output);
        expect(oldMap.get('k:one')).toEqual(first);
        expect(oldMap.get('k:two')).toEqual(second);

        const replacement = createPreviewBlockNodes('<p>new</p>\n', 'k:new');
        const desired = [
            { key: 'k:two', nodes: oldMap.get('k:two') },
            { key: 'k:new', nodes: replacement },
            { key: 'k:one', nodes: oldMap.get('k:one') },
        ];
        applyPreviewBlocks(output, desired);

        const paragraphs = Array.from(output.querySelectorAll('p'));
        expect(paragraphs.map((node) => node.textContent)).toEqual(['two', 'new', 'one']);
        expect(paragraphs[0]).toBe(oldTwo);
        expect(paragraphs[2]).toBe(oldOne);
        expect(output.children).toHaveLength(3);
    });

    it('replaces the whole block when its markup changes', () => {
        const output = setup();
        reconcilePreviewBlocks(output, '<pre><code>old</code></pre>\n<p>other</p>\n');
        const pre = output.querySelector('pre');
        const oldButton = document.createElement('button');
        oldButton.className = 'code-copy-button';
        pre.appendChild(oldButton);

        reconcilePreviewBlocks(output, '<pre><code>new</code></pre>\n<p>other</p>\n');

        expect(output.querySelector('pre')).not.toBe(pre);
        expect(output.querySelector('.code-copy-button')).toBeNull();
        expect(output.querySelector('pre').textContent).toBe('new');
        expect(oldButton.isConnected).toBe(false);
    });

    it('reuses keyed blocks across repeated updates while preserving enhancements and focus', () => {
        const output = setup();
        const applyBlocks = (blocks) => {
            const oldByKey = readPreviewBlockMap(output);
            const occurrences = new Map();
            const desired = [];
            const changed = [];
            for (const html of blocks) {
                const occurrence = occurrences.get(html) || 0;
                occurrences.set(html, occurrence + 1);
                const key = `${html}\u0000${occurrence}`;
                const existing = oldByKey.get(key);
                if (existing) {
                    oldByKey.delete(key);
                    desired.push({ key, nodes: existing });
                } else {
                    const nodes = createPreviewBlockNodes(html, key, { document });
                    desired.push({ key, nodes });
                    changed.push(...nodes);
                }
            }
            applyPreviewBlocks(output, desired);
            return changed;
        };

        const firstChanged = applyBlocks(['<p>keep</p>\n', '<p>keep</p>\n', '<pre><code>a</code></pre>\n']);
        expect(firstChanged.length).toBeGreaterThan(0);

        const [firstKeep, secondKeep] = Array.from(output.querySelectorAll('p'));
        const pre = output.querySelector('pre');
        const button = document.createElement('button');
        button.className = 'code-copy-button';
        let clicks = 0;
        button.addEventListener('click', () => {
            clicks += 1;
        });
        pre.appendChild(button);
        const input = document.createElement('input');
        firstKeep.appendChild(input);
        input.focus();

        // Repeated update: second duplicate removed, new block inserted, kept blocks preserved
        const secondChanged = applyBlocks(['<p>keep</p>\n', '<pre><code>a</code></pre>\n', '<p>added</p>\n']);
        expect(secondChanged.map((node) => node.textContent).join('')).toBe('added\n');
        expect(output.querySelector('p')).toBe(firstKeep);
        expect(secondKeep.isConnected).toBe(false);
        expect(output.querySelector('pre')).toBe(pre);
        expect(output.querySelector('.code-copy-button')).toBe(button);
        button.click();
        expect(clicks).toBe(1);
        expect(document.activeElement).toBe(input);

        // Third update: identical blocks produce zero changed nodes
        const thirdChanged = applyBlocks(['<p>keep</p>\n', '<pre><code>a</code></pre>\n', '<p>added</p>\n']);
        expect(thirdChanged).toEqual([]);
    });
});
