import { EventEmitter } from 'node:events';
// «something in hiring changed»: every successful write under /api/hire emits it; open hiring screens reload on it (GET /api/hire/stream)
export const hireBus = new EventEmitter();
hireBus.setMaxListeners(0);
// новые уведомления (колокольчик): кому — список id; единый поток /api/live сообщает клиенту сразу, без опроса
export const liveBus = new EventEmitter();
liveBus.setMaxListeners(0);
