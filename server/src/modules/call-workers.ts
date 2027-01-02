// Офисные компьютеры, которые распознают звонки: их собственный API по ключу (/api/call-worker) и управление ими (/api/admin/call-workers).
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { audit, requireRole } from '../auth.js';
import { pbxClients } from '../arizalar/pbx-job.js';
import * as T from '../call-texts.js';
import * as R from '../call-worker-release.js';

declare module 'fastify' { interface FastifyRequest { callWorker?: { id: number; name: string } } }

/** Через сколько секунд компьютеру спросить снова, если работы нет. */
const IDLE_SEC = 60, WATCH_SEC = 15;
const isId = (n: unknown): n is number => Number.isInteger(n) && (n as number) > 0 && (n as number) <= 2147483647;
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
    const b = (req.body ?? {}) as any, beat = b.beat === true;
    // обновляются между звонками; skip — версия, которая на этом компьютере не встала
    if (beat && typeof b.version === 'string') {
      const r = await R.release();
      if (r && R.newer(r.version, b.version) && b.skip !== r.version) return { job: null, wait: IDLE_SEC, update: r.version };
    }
    const job = await T.claim(req.callWorker!.id, pbxClients(), beat);
    return job ? { job } : { job: null, wait: await T.anyRunning() ? WATCH_SEC : IDLE_SEC };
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

  app.post('/api/call-worker/release', wrk, async (req, reply) => {
    const lease = leaseOf(req);
    return lease && await T.giveBack(req.callWorker!.id, lease) ? { ok: true } : lost(reply);
  });
  const sendFile = async (reply: FastifyReply) => {
    const r = await R.releaseFile();
    if (!r) return reply.code(404).send({ error: 'not_found' });
    return reply.header('content-type', 'application/octet-stream').header('content-disposition', 'attachment; filename="VoiceWorker.exe"').header('cache-control', 'no-store').send(r.body);
  };
  app.get('/api/call-worker/update', wrk, async (_req, reply) => sendFile(reply));

  /* ---------- администратор ---------- */
  const adm = { preHandler: requireRole('admin') };
  app.get('/api/admin/call-workers', adm, async () => ({ ...(await T.overview()), brands: pbxClients().size, release: await R.release().then((r) => r && { version: r.version, size: r.size, at: r.at }) }));
  app.get('/api/admin/call-workers/release', adm, async (_req, reply) => sendFile(reply));
  app.post('/api/admin/call-workers/release', adm, async (req, reply) => {
    const f = await req.file({ limits: { fileSize: R.MAX_FILE } }).catch(() => undefined), buf = await f?.toBuffer().catch(() => null);
    if (!buf) return reply.code(400).send({ error: 'no_file' });
    const r = await R.saveRelease(buf);
    if (typeof r === 'string') return reply.code(r === 'old' ? 409 : 400).send({ error: r });
    await audit(req, 'call_worker_release', r.version, { size: r.size });
    T.changed();
    return { version: r.version };
  });
  app.post('/api/admin/call-workers', adm, async (req, reply) => {
    const b = (req.body ?? {}) as any, seat = b.seat_id === undefined ? null : b.seat_id;
    if (seat !== null && !isId(seat)) return reply.code(400).send({ error: 'invalid' });
    // на столе имя берётся из плана, вне залов его вводит администратор
    const name = seat !== null ? await T.seatName(seat) : typeof b.name === 'string' ? b.name.trim().slice(0, 60) : '';
    if (name === null) return reply.code(404).send({ error: 'not_found' });
    if (!name) return reply.code(400).send({ error: 'invalid' });
    let w;
    try { w = await T.createWorker(name, req.user!.id, seat); }
    catch (e: any) { if (e?.constraint === 'call_workers_seat') return reply.code(409).send({ error: 'seat_taken' }); throw e; }
    await audit(req, 'call_worker_create', String(w.id), { name });
    return w;
  });
  app.put('/api/admin/call-workers/:id/seat', adm, async (req, reply) => {
    const id = Number((req.params as any).id), seat = (req.body as any)?.seat_id;
    if (!isId(seat)) return reply.code(400).send({ error: 'invalid' });
    const name = await T.seatName(seat);
    if (!isId(id) || !name || !(await T.moveWorker(id, seat))) return reply.code(404).send({ error: 'not_found' });
    await audit(req, 'call_worker_move', String(id), { name });
    return { ok: true };
  });
  app.delete('/api/admin/call-workers/:id', adm, async (req, reply) => {
    const id = Number((req.params as any).id);
    if (!isId(id) || !(await T.revokeWorker(id))) return reply.code(404).send({ error: 'not_found' });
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
