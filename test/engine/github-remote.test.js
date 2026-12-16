import { describe, expect, it, vi } from 'vitest';
import { createMarkdownEngine, verifyGitHubRemote } from '../../src/engine/index.js';
import { inspectGitHubHtml } from '../../src/engine/github-remote.js';

function response(body, { ok = true, status = 200, headers = {} } = {}) {
  return {
    ok,
    status,
    headers: new Headers(headers),
    text: async () => body,
  };
}

/** @param {() => any} impl */
function fetchMock(impl) {
  return vi.fn(impl);
}

describe('github remote verification', () => {
  it('is opt-in and does not call fetch during local validation', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    try {
      const engine = createMarkdownEngine();
      const result = await engine.validate('# Title\n\nHello', { platform: 'github' });
      expect(result.status).toBe('complete');
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('sends the expected request and passes when GitHub output matches', async () => {
    const fetchSpy = fetchMock(async () => response('<h1>Title</h1><p><mark>hi</mark></p>'));
    const result = await verifyGitHubRemote('# Title\n\n==hi==', {
      fetch: fetchSpy,
      token: 'secret-token',
      context: 'owner/repo',
    });

    expect(result.status).toBe('passed');
    expect(result.diagnostics).toEqual([]);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const calls = /** @type {any[]} */ (fetchSpy.mock.calls);
    const [url, init] = calls[0];
    expect(url).toBe('https://api.github.com/markdown');
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe('Bearer secret-token');
    expect(JSON.parse(init.body)).toEqual({
      text: '# Title\n\n==hi==',
      mode: 'gfm',
      context: 'owner/repo',
    });
  });

  it('skips empty documents without network access', async () => {
    const fetchSpy = vi.fn();
    const result = await verifyGitHubRemote('   ', { fetch: fetchSpy });
    expect(result).toMatchObject({ status: 'skipped', reason: 'empty-document' });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('detects literal markers and stripped raw HTML attributes or tags', () => {
    const diagnostics = inspectGitHubHtml(
      '# Doc\n\n==highlight== and $x$\n\n<span style="color:red">red</span>\n\n<custom-tag>gone</custom-tag>',
      '<h1>Doc</h1><p>==highlight== and $x$</p><p><span>red</span></p><p>gone</p>',
    );
    expect(diagnostics.map((item) => item.ruleId)).toEqual(expect.arrayContaining([
      'github-remote/highlight-literal',
      'github-remote/math-literal',
      'github-remote/attribute-stripped',
      'github-remote/tag-stripped',
    ]));
    expect(diagnostics.every((item) => item.source === 'github-remote')).toBe(true);
  });

  it('ignores markers inside code blocks from the GitHub response', async () => {
    const html = '<pre><code>==not-highlight== $not-math$</code></pre><p>ok</p>';
    const fetchSpy = vi.fn(async () => response(html));
    const result = await verifyGitHubRemote('```\n==not-highlight==\n```', { fetch: fetchSpy });
    expect(result.status).toBe('passed');
  });

  it('reports auth, rate-limit, network and timeout failures as failed', async () => {
    const auth = await verifyGitHubRemote('# A', {
      token: 'super-secret-token',
      fetch: vi.fn(async () => response('nope', { ok: false, status: 401 })),
    });
    expect(auth.status).toBe('failed');
    expect(auth.error.code).toBe('GITHUB_REMOTE_AUTH_ERROR');
    expect(JSON.stringify(auth)).not.toContain('super-secret-token');

    const rate = await verifyGitHubRemote('# A', {
      fetch: vi.fn(async () => response('limit', {
        ok: false,
        status: 403,
        headers: { 'x-ratelimit-remaining': '0', 'retry-after': '60' },
      })),
    });
    expect(rate.status).toBe('failed');
    expect(rate.error).toMatchObject({
      code: 'GITHUB_REMOTE_RATE_LIMIT',
      details: { status: 403, retryAfter: '60', rateLimitRemaining: '0' },
    });

    const network = await verifyGitHubRemote('# A', {
      fetch: vi.fn(async () => { throw new Error('offline'); }),
    });
    expect(network).toMatchObject({
      status: 'failed',
      error: { code: 'GITHUB_REMOTE_NETWORK_ERROR' },
    });

    const timeout = await verifyGitHubRemote('# A', {
      timeoutMs: 5,
      fetch: vi.fn((_url, init) => new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => {
          const error = new Error('aborted');
          error.name = 'AbortError';
          reject(error);
        });
      })),
    });
    expect(timeout).toMatchObject({
      status: 'failed',
      error: { code: 'GITHUB_REMOTE_TIMEOUT' },
    });
  });

  it('reports HTTP errors and missing fetch without looking clean', async () => {
    const http = await verifyGitHubRemote('# A', {
      fetch: vi.fn(async () => response('bad', { ok: false, status: 422 })),
    });
    expect(http).toMatchObject({
      status: 'failed',
      error: { code: 'GITHUB_REMOTE_HTTP_ERROR', details: { status: 422 } },
    });

    const missing = await verifyGitHubRemote('# A', { fetch: null });
    expect(missing).toMatchObject({
      status: 'failed',
      error: { code: 'GITHUB_REMOTE_RUNTIME_ERROR' },
    });
  });
});
