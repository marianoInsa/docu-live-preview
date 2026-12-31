// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mermaidMock = vi.hoisted(() => ({
  startOnLoad: true,
  mermaidAPI: /** @type {any} */ (undefined),
  initialize: vi.fn(),
  render: vi.fn(async (id, source) => ({
    svg: `<svg data-id="${id}">${source}</svg>`,
    bindFunctions: vi.fn(),
  })),
}));

vi.mock('mermaid', () => ({ default: mermaidMock }));

async function loadRenderer() {
  vi.resetModules();
  return import('../../src/engine/mermaid-renderer.js');
}

beforeEach(() => {
  mermaidMock.startOnLoad = true;
  mermaidMock.mermaidAPI = undefined;
  mermaidMock.initialize.mockReset();
  mermaidMock.render.mockReset();
  mermaidMock.render.mockImplementation(async (id, source) => ({
    svg: `<svg data-id="${id}">${source}</svg>`,
    bindFunctions: vi.fn(),
  }));
});

describe('lazy mermaid renderer', () => {
  it('loads Mermaid on demand and caches initialization per theme', async () => {
    const { renderMermaid } = await loadRenderer();
    expect(mermaidMock.initialize).not.toHaveBeenCalled();
    expect(mermaidMock.render).not.toHaveBeenCalled();

    const first = await renderMermaid('graph TD\nA-->B', { theme: 'default', renderId: 'r1' });
    await renderMermaid('graph TD\nC-->D', { theme: 'default', renderId: 'r2' });
    expect(first.svg).toContain('graph TD');
    expect(typeof first.bindFunctions).toBe('function');
    expect(mermaidMock.startOnLoad).toBe(false);
    expect(mermaidMock.initialize).toHaveBeenCalledTimes(1);
    expect(mermaidMock.initialize).toHaveBeenCalledWith(expect.objectContaining({
      startOnLoad: false,
      securityLevel: 'strict',
      suppressErrorRendering: true,
      layout: 'dagre',
      theme: 'default',
      parseError: expect.any(Function),
    }));

    await renderMermaid('graph TD\nE-->F', { theme: 'dark', renderId: 'r3' });
    expect(mermaidMock.initialize).toHaveBeenCalledTimes(2);
    expect(mermaidMock.initialize).toHaveBeenLastCalledWith(expect.objectContaining({ theme: 'dark' }));

    await renderMermaid('graph TD\nG-->H', { theme: 'default', renderId: 'r4' });
    expect(mermaidMock.initialize).toHaveBeenCalledTimes(3);
    expect(mermaidMock.initialize).toHaveBeenLastCalledWith(expect.objectContaining({ theme: 'default' }));
  });

  it('reinitializes when another Mermaid consumer resets the shared config', async () => {
    const { renderMermaid } = await loadRenderer();
    let currentConfig = {};
    mermaidMock.mermaidAPI = {
      getConfig: () => currentConfig,
    };
    mermaidMock.initialize.mockImplementation((config) => {
      currentConfig = { ...config };
    });
    await renderMermaid('graph TD\nA-->B', { theme: 'dark', renderId: 'r1' });
    expect(mermaidMock.initialize).toHaveBeenCalledTimes(1);

    currentConfig = { theme: 'default', layout: 'dagre' };
    await renderMermaid('graph TD\nC-->D', { theme: 'dark', renderId: 'r2' });
    expect(mermaidMock.initialize).toHaveBeenCalledTimes(2);
    expect(currentConfig.theme).toBe('dark');
  });

  it('clears failed render state and rejects cleanly', async () => {
    const { renderMermaid } = await loadRenderer();
    mermaidMock.render.mockRejectedValueOnce(new Error('bad diagram'));

    await expect(renderMermaid('graph TD\nA-->', { theme: 'default', renderId: 'r1' }))
      .rejects.toThrow('bad diagram');

    const next = await renderMermaid('graph TD\nA-->B', { theme: 'default', renderId: 'r2' });
    expect(next.svg).toContain('graph TD');
    expect(mermaidMock.initialize).toHaveBeenCalledTimes(2);
  });

  it('clears initialization failure so a later render can retry', async () => {
    const { renderMermaid } = await loadRenderer();
    mermaidMock.initialize.mockImplementationOnce(() => {
      throw new Error('init failed');
    });

    await expect(renderMermaid('graph TD\nA-->B', { theme: 'default' }))
      .rejects.toThrow('init failed');

    const next = await renderMermaid('graph TD\nA-->B', { theme: 'default' });
    expect(next.svg).toContain('graph TD');
    expect(mermaidMock.initialize).toHaveBeenCalledTimes(2);
  });
});
