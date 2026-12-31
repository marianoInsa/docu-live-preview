import { resolve } from 'node:path';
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
    plugins: [staticShellPlugin()]
};
