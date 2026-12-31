import { resolve } from 'node:path';
import { cssFiles, updateCssVersions } from './scripts/update-css-version.mjs';
import { staticShellPlugin } from './scripts/vite-plugin-static-shell.mjs';

export default {
    worker: {
        format: 'es'
    },
    resolve: {
        alias: {
            // The browser build of this package touches document at module load, which breaks Web Workers.
            'decode-named-character-reference': resolve('node_modules/decode-named-character-reference/index.js')
        }
    },
    plugins: [staticShellPlugin(), {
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
        }
    }]
};
