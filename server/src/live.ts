import { EventEmitter } from 'node:events';
// «something in hiring changed»: every successful write under /api/hire emits it; open hiring screens reload on it (GET /api/hire/stream)
export const hireBus = new EventEmitter();
hireBus.setMaxListeners(0);
