import { handleCompileRequest } from './compile-handler.js';

self.onmessage = (event) => {
    self.postMessage(handleCompileRequest(event.data));
};
