export function visitTokens(tokens, visit) {
  for (const token of tokens || []) {
    if (!token || typeof token !== 'object') continue;
    visit(token);
    if (Array.isArray(token.tokens)) visitTokens(token.tokens, visit);
    if (Array.isArray(token.items)) visitTokens(token.items, visit);
    if (Array.isArray(token.header)) visitTokens(token.header, visit);
    if (Array.isArray(token.rows)) {
      for (const row of token.rows) {
        if (Array.isArray(row)) visitTokens(row, visit);
      }
    }
  }
}

export function isMermaidFence(token) {
  if (token.type !== 'code') return false;
  const firstLangWord = String(token.lang || '').trim().split(/\s+/)[0].toLowerCase();
  return firstLangWord === 'mermaid';
}

export function collectMermaidFences(tokens, locations, file = null) {
  const fences = [];
  visitTokens(tokens, (token) => {
    if (!isMermaidFence(token)) return;
    fences.push({
      text: token.text,
      location: locations?.get(token) || { file, line: 1, column: 1 },
    });
  });
  return fences;
}
