import { handleLintRequest } from './lint-handler.js';

self.onmessage = (event) => {
    self.postMessage(handleLintRequest(event.data));
};
