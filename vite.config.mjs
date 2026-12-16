import { execSync } from 'node:child_process';
import { resolve } from 'node:path';
import { cssFiles, updateCssVersions } from './scripts/update-css-version.mjs';

function resolveCommitHash() {
    const fromEnv = (process.env.GITHUB_SHA || process.env.COMMIT_SHA || process.env.VITE_COMMIT_SHA || '').trim();
    if (fromEnv) return fromEnv.slice(0, 7);
    try {
        return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim().slice(0, 7) || 'dev';
    } catch {
        return 'dev';
    }
}

const commitHash = resolveCommitHash();

export default {
    define: {
        __COMMIT_HASH__: JSON.stringify(commitHash)
    },
    worker: {
        format: 'es'
    },
    resolve: {
        alias: {
            // The browser build of this package touches document at module load, which breaks Web Workers.
            'decode-named-character-reference': resolve('node_modules/decode-named-character-reference/index.js')
        }
    },
    plugins: [{
        name: 'update-css-versions',
        buildStart() {
            updateCssVersions();
        },
        configureServer(server) {
            server.watcher.add(cssFiles);
            server.watcher.on('change', path => {
                if (cssFiles.includes(resolve(path))) {
                    updateCssVersions();
                }
            });
        },
        transformIndexHtml() {
            return [{
                tag: 'meta',
                attrs: { name: 'commit-hash', content: commitHash },
                injectTo: 'head'
            }];
        }
    }]
};
