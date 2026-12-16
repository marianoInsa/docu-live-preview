import { handleWorkerRequest } from './worker-core.js';

self.onmessage = (event) => {
    self.postMessage(handleWorkerRequest(event.data));
};
