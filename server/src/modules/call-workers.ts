// Офисные компьютеры, которые распознают звонки: их собственный API по ключу (/api/call-worker) и управление ими (/api/admin/call-workers).
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { audit, requireRole } from '../auth.js';
import { pbxClients } from '../arizalar/pbx-job.js';
import * as T from '../call-texts.js';

declare module 'fastify' { interface FastifyRequest { callWorker?: { id: number; name: string } } }

/** Через сколько секунд компьютеру спросить снова, если работы нет. */
const IDLE_SEC = 60;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export async function callWorkerRoutes(app: FastifyInstance) {
  /* ---------- компьютер ---------- */
  const byKey = async (req: FastifyRequest, reply: FastifyReply) => {
    req.callWorker = (await T.workerByKey(req.headers.authorization, (req.body as any)?.version)) ?? undefined;
    if (!req.callWorker) return reply.code(401).send({ error: 'key' });
  };
  const wrk = { preHandler: byKey };
  const leaseOf = (req: FastifyRequest): string | null => { const l = (req.body as any)?.lease; return typeof l === 'string' && UUID.test(l) ? l : null; };
  const lost = (reply: FastifyReply) => reply.code(409).send({ error: 'lease_lost' });

  app.post('/api/call-worker/claim', wrk, async (req) => {
    const job = await T.claim(req.callWorker!.id, pbxClients());
    return job ? { job } : { job: null, wait: IDLE_SEC };
  });
  // продлевает аренду; без lease — просто «я на связи» (им же программа проверяет ключ при установке)
  app.post('/api/call-worker/heartbeat', wrk, async (req, reply) => {
    if ((req.body as any)?.lease === undefined) return { ok: true, name: req.callWorker!.name };
    const lease = leaseOf(req);
    return lease && await T.extendLease(req.callWorker!.id, lease) ? { ok: true, name: req.callWorker!.name } : lost(reply);
  });
  app.post('/api/call-worker/complete', { ...wrk, bodyLimit: 4 * 1024 * 1024 }, async (req, reply) => {
    const b = (req.body ?? {}) as any, lease = leaseOf(req), words = T.parseWords(b.words);
    const sec = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n < 86_400;
    if (!lease || !words || !/^[a-z]{2}$/.test(b.lang) || !sec(b.audio_s) || !sec(b.work_s)) return reply.code(400).send({ error: 'invalid' });
    return await T.complete(req.callWorker!.id, lease, { words, lang: b.lang, audio_s: b.audio_s, work_s: b.work_s }) ? { ok: true } : lost(reply);
  });
  app.post('/api/call-worker/failed', wrk, async (req, reply) => {
    const lease = leaseOf(req), error = (req.body as any)?.error;
    if (!lease || typeof error !== 'string' || !error.trim()) return reply.code(400).send({ error: 'invalid' });
    return await T.fail(req.callWorker!.id, lease, error.replaceAll('\0', '').slice(0, 200)) ? { ok: true } : lost(reply);
  });

  /* ---------- администратор ---------- */
  const adm = { preHandler: requireRole('admin') };
  app.get('/api/admin/call-workers', adm, async () => ({ ...(await T.overview()), brands: pbxClients().size }));
  app.post('/api/admin/call-workers', adm, async (req, reply) => {
    const raw = (req.body as any)?.name, name = typeof raw === 'string' ? raw.trim().slice(0, 60) : '';
    if (!name) return reply.code(400).send({ error: 'invalid' });
    const w = await T.createWorker(name, req.user!.id);
    await audit(req, 'call_worker_create', String(w.id), { name });
    return w;
  });
  app.delete('/api/admin/call-workers/:id', adm, async (req, reply) => {
    const id = Number((req.params as any).id);
    if (!Number.isInteger(id) || id < 1 || id > 2147483647 || !(await T.revokeWorker(id))) return reply.code(404).send({ error: 'not_found' });
    await audit(req, 'call_worker_revoke', String(id));
    return { ok: true };
  });
  app.put('/api/admin/call-workers/settings', adm, async (req, reply) => {
    const on = (req.body as any)?.on;
    if (typeof on !== 'boolean') return reply.code(400).send({ error: 'invalid' });
    const c = await T.setOn(on);
    if (on) await T.enqueueCalls([...pbxClients().keys()]);
    await audit(req, 'call_texts_switch', String(on));
    return c;
  });
  app.post('/api/admin/call-workers/retry', adm, async (req) => {
    const n = await T.retryFailed();
    await audit(req, 'call_texts_retry', String(n));
    return { n };
  });
}
