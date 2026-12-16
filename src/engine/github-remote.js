const DEFAULT_ENDPOINT = 'https://api.github.com/markdown';

function errorResult(error) {
  return {
    id: 'platform',
    source: 'github-remote',
    status: 'failed',
    diagnostics: [],
    error,
  };
}

function diagnostic(ruleId, message, certainty = 'heuristic') {
  return {
    ruleId,
    severity: 'warning',
    source: 'github-remote',
    certainty,
    message,
    location: { file: null, line: 1, column: 1 },
  };
}

function stripCodeAndTags(html) {
  return String(html)
    .replace(/<pre\b[\s\S]*?<\/pre>/gi, ' ')
    .replace(/<code\b[\s\S]*?<\/code>/gi, ' ')
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ');
}

function inspectHtml(markdown, html) {
  const diagnostics = [];
  const text = stripCodeAndTags(html);

  if (/(^|[^=])==[^=\s][^=]*==(?!=)/.test(text)) {
    diagnostics.push(diagnostic(
      'github-remote/highlight-literal',
      'GitHub returned literal ==highlight== markers instead of rendered highlighting.',
      'exact',
    ));
  }
  if (/(^|[^$])\$[^$\s][^$]*\$(?!\$)/.test(text) || /\$\$[^$]+\$\$/.test(text)) {
    diagnostics.push(diagnostic(
      'github-remote/math-literal',
      'GitHub returned literal math delimiters instead of rendered math.',
      'exact',
    ));
  }

  const rawTags = String(markdown).match(/<([a-z][a-z0-9-]*)(\s[^<>]*?)?\/?>/gi) || [];
  const reportedAttrs = new Set();
  for (const rawTag of rawTags) {
    const name = /^<([a-z][a-z0-9-]*)/i.exec(rawTag)?.[1]?.toLowerCase();
    if (!name) continue;
    const outputHasTag = new RegExp(`<${name}(\\s|>|/)`, 'i').test(html);
    if (!outputHasTag && !reportedAttrs.has(`tag:${name}`)) {
      reportedAttrs.add(`tag:${name}`);
      diagnostics.push(diagnostic(
        'github-remote/tag-stripped',
        `GitHub removed the <${name}> raw HTML tag from the rendered output.`,
        'exact',
      ));
    }
    const attrPattern = /\s(style|class|id|on[a-z]+)(\s*=\s*("[^"]*"|'[^']*'|[^\s>]+))?/gi;
    let match;
    while ((match = attrPattern.exec(rawTag)) !== null) {
      const attr = match[1].toLowerCase();
      const key = `${name}:${attr}`;
      if (reportedAttrs.has(key)) continue;
      const value = match[3];
      const valuePresent = value
        ? new RegExp(`${attr}\\s*=\\s*${value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i').test(html)
        : new RegExp(`\\s${attr}(\\s|=|>)`, 'i').test(html);
      if (!valuePresent) {
        reportedAttrs.add(key);
        diagnostics.push(diagnostic(
          'github-remote/attribute-stripped',
          `GitHub stripped the ${attr} attribute from the <${name}> raw HTML tag.`,
          'exact',
        ));
      }
    }
  }

  return diagnostics;
}

/**
 * Opt-in remote verification against GitHub's Markdown API. Never called by
 * engine validation unless a consumer explicitly invokes it.
 * @param {string} markdown
 * @param {{
 *   token?: string,
 *   context?: string,
 *   mode?: string,
 *   endpoint?: string,
 *   fetch?: (input: any, init?: any) => Promise<any>,
 *   timeoutMs?: number,
 *   signal?: AbortSignal,
 * }} [options]
 */
export async function verifyGitHubRemote(markdown, {
  token,
  context,
  mode = 'gfm',
  endpoint = DEFAULT_ENDPOINT,
  fetch: fetchImpl = globalThis.fetch,
  timeoutMs = 15000,
  signal,
} = {}) {
  const text = typeof markdown === 'string' ? markdown : '';
  if (!text.trim()) {
    return {
      id: 'platform',
      source: 'github-remote',
      status: 'skipped',
      reason: 'empty-document',
      diagnostics: [],
    };
  }
  if (typeof fetchImpl !== 'function') {
    return errorResult({
      code: 'GITHUB_REMOTE_RUNTIME_ERROR',
      message: 'fetch is unavailable in this runtime',
    });
  }

  const controller = new AbortController();
  const onAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const headers = {
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  const payload = { text, mode };
  if (context) payload.context = context;

  let response;
  try {
    response = await fetchImpl(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
  } catch (error) {
    const aborted = controller.signal.aborted;
    return errorResult({
      code: aborted ? 'GITHUB_REMOTE_TIMEOUT' : 'GITHUB_REMOTE_NETWORK_ERROR',
      message: aborted
        ? `GitHub Markdown API request timed out after ${timeoutMs} ms`
        : `GitHub Markdown API request failed: ${error?.message || String(error)}`,
    });
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }

  if (!response || !response.ok) {
    const status = response?.status;
    if (status === 401) {
      return errorResult({
        code: 'GITHUB_REMOTE_AUTH_ERROR',
        message: 'GitHub Markdown API rejected the authentication token',
      });
    }
    if (status === 403 || status === 429) {
      const remaining = response?.headers?.get?.('x-ratelimit-remaining');
      const retryAfter = response?.headers?.get?.('retry-after');
      const rateLimited = status === 429 || remaining === '0';
      return errorResult({
        code: rateLimited ? 'GITHUB_REMOTE_RATE_LIMIT' : 'GITHUB_REMOTE_FORBIDDEN',
        message: rateLimited
          ? 'GitHub Markdown API rate limit exceeded'
          : 'GitHub Markdown API denied the request',
        details: {
          status,
          ...(retryAfter ? { retryAfter } : {}),
          ...(remaining !== null && remaining !== undefined ? { rateLimitRemaining: remaining } : {}),
        },
      });
    }
    return errorResult({
      code: 'GITHUB_REMOTE_HTTP_ERROR',
      message: `GitHub Markdown API returned HTTP ${status ?? 'unknown'}`,
      details: { status },
    });
  }

  let html;
  try {
    html = await response.text();
  } catch (error) {
    return errorResult({
      code: 'GITHUB_REMOTE_RUNTIME_ERROR',
      message: `GitHub Markdown API response could not be read: ${error?.message || String(error)}`,
    });
  }

  const diagnostics = inspectHtml(text, html);
  return {
    id: 'platform',
    source: 'github-remote',
    status: diagnostics.length > 0 ? 'findings' : 'passed',
    diagnostics,
    html,
  };
}

export { inspectHtml as inspectGitHubHtml };
