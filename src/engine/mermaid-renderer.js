import { MERMAID_CONFIG } from './mermaid-syntax.js';
import { withMermaidLock } from './mermaid-lock.js';

let mermaidLoader;
let initializedTheme = null;
let renderSequence = 0;
const PARSE_ERROR = () => {};

function loadMermaid() {
  if (!mermaidLoader) {
    mermaidLoader = import('mermaid')
      .then((module) => module.default ?? module)
      .catch((error) => {
        mermaidLoader = undefined;
        throw error;
      });
  }
  return mermaidLoader;
}

function isInitializedForTheme(mermaid, theme) {
  if (initializedTheme !== theme) return false;
  const config = mermaid?.mermaidAPI?.getConfig?.();
  if (!config) return true;
  return config.theme === theme
    && config.layout === MERMAID_CONFIG.layout
    && config.parseError === PARSE_ERROR;
}

async function initializeForTheme(mermaid, theme) {
  if (isInitializedForTheme(mermaid, theme)) return;
  try {
    if (mermaid && typeof mermaid === 'object') mermaid.startOnLoad = false;
    mermaid.initialize(/** @type {any} */ ({
      ...MERMAID_CONFIG,
      theme,
      parseError: PARSE_ERROR,
    }));
    initializedTheme = theme;
  } catch (error) {
    initializedTheme = null;
    throw error;
  }
}

/**
 * Render a Mermaid diagram lazily through a serialized critical section.
 * @param {string} source
 * @param {{ theme?: string, renderId?: string, element?: any }} [options]
 * @returns {Promise<{ svg: string, bindFunctions: any }>}
 */
export async function renderMermaid(source, { theme = 'default', renderId, element } = {}) {
  const id = renderId || `mermaid-${Date.now()}-${++renderSequence}`;
  return withMermaidLock(async () => {
    const mermaid = await loadMermaid();
    await initializeForTheme(mermaid, theme);
    try {
      const result = await mermaid.render(id, source, element);
      if (!result || typeof result.svg !== 'string') {
        throw new Error('Mermaid render returned no SVG');
      }
      return { svg: result.svg, bindFunctions: result.bindFunctions };
    } catch (error) {
      initializedTheme = null;
      throw error;
    }
  });
}
