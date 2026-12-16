const nodeKeys = new WeakMap();

function nodeSignature(node) {
    if (node.nodeType === 1) return `e:${node.outerHTML}`;
    if (node.nodeType === 3) return `t:${node.nodeValue}`;
    if (node.nodeType === 8) return `c:${node.nodeValue}`;
    return `n:${node.nodeType}:${node.textContent}`;
}

/**
 * Reconciles top-level preview blocks against sanitized HTML. Blocks whose
 * markup is unchanged keep their DOM node (and enhancements/listeners/focus).
 * @param {Element} output
 * @param {string} html
 * @param {{ document?: Document }} [options]
 */
export function reconcilePreviewBlocks(output, html, { document: doc = output.ownerDocument } = {}) {
    const template = doc.createElement('template');
    template.innerHTML = html;

    const occurrences = new Map();
    const desired = [];
    const changed = [];
    for (const node of Array.from(template.content.childNodes)) {
        const signature = nodeSignature(node);
        const occurrence = occurrences.get(signature) || 0;
        occurrences.set(signature, occurrence + 1);
        const key = `${signature}\u0000${occurrence}`;
        desired.push({ node, key });
    }

    const oldByKey = new Map();
    const oldNodes = Array.from(output.childNodes);
    for (const node of oldNodes) {
        const key = nodeKeys.get(node);
        if (key && !oldByKey.has(key)) oldByKey.set(key, node);
    }

    const ordered = [];
    for (const entry of desired) {
        const reused = oldByKey.get(entry.key);
        if (reused) {
            oldByKey.delete(entry.key);
            ordered.push(reused);
        } else {
            nodeKeys.set(entry.node, entry.key);
            ordered.push(entry.node);
            changed.push(entry.node);
        }
    }

    let cursor = output.firstChild;
    for (const node of ordered) {
        if (node === cursor) {
            cursor = cursor.nextSibling;
            continue;
        }
        output.insertBefore(node, cursor);
    }
    while (cursor) {
        const next = cursor.nextSibling;
        cursor.remove();
        cursor = next;
    }

    return { changed };
}

/**
 * Reads the current top-level DOM grouped by stored block key.
 * @param {Element} output
 * @returns {Map<string, Node[]>}
 */
export function readPreviewBlockMap(output) {
    const blocks = new Map();
    for (const node of Array.from(output.childNodes)) {
        const key = nodeKeys.get(node);
        if (!key) continue;
        let nodes = blocks.get(key);
        if (!nodes) {
            nodes = [];
            blocks.set(key, nodes);
        }
        nodes.push(node);
    }
    return blocks;
}

/**
 * Parses one sanitized block into detached top-level nodes tagged with its key.
 * @param {string} html
 * @param {string} key
 * @param {{ document?: Document }} [options]
 */
export function createPreviewBlockNodes(html, key, { document: doc = document } = {}) {
    const template = doc.createElement('template');
    template.innerHTML = html;
    const nodes = Array.from(template.content.childNodes);
    for (const node of nodes) nodeKeys.set(node, key);
    return nodes;
}

/**
 * Applies already-parsed blocks in order, reusing existing nodes and removing leftovers.
 * @param {Element} output
 * @param {Array<{ key: string, nodes: Node[] }>} blocks
 */
export function applyPreviewBlocks(output, blocks) {
    let cursor = output.firstChild;
    for (const block of blocks) {
        for (const node of block.nodes) {
            if (node === cursor) {
                cursor = cursor.nextSibling;
                continue;
            }
            output.insertBefore(node, cursor);
        }
    }
    while (cursor) {
        const next = cursor.nextSibling;
        cursor.remove();
        cursor = next;
    }
}
