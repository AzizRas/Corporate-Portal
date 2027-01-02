// Единый поток событий на вкладку (GET /api/live), как у Telegram: одно соединение вместо опросов и нескольких потоков.
// Несёт события всех чатов человека (сообщения с содержимым, правки, реакции, прочтения, «печатает»), «Ответы»,
// новые уведомления и изменения в найме. Доступ к чату проверяется по кэшу на соединение, а не запросом на каждое событие.
import type { FastifyInstance } from 'fastify';
import { COOKIE, hasRole, isLead, loadUser, requireAuth } from '../auth.js';
import { channelsFor, chatAccess } from '../chat-core.js';
import { hireBus, liveBus } from '../live.js';
import { isControl, isLocked, mine, type LiveBreaks, type Rooms } from '../breaks.js';
import { chatBus, eventFor } from './chat.js';
import type { ArizaEvent } from '../arizalar/notices.js';

export async function liveRoutes(app: FastifyInstance) {
  app.get('/api/live', { preHandler: requireAuth }, async (req, reply) => {
    const u = req.user!;
    let allowed = new Set((await channelsFor(u)).map((c) => c.id));
    const denied = new Map<string, number>();
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    res.write('retry: 2000\n\n');
    // экран перерыва: сообщения чатов и уведомления на закрытый экран не идут, после возвращения вкладка перечитывает всё сама
    const ua = req.headers['user-agent'];
    let quiet = await isLocked(u, ua).catch(() => false);
    const send = (ev: { scope?: string; [k: string]: unknown }) => { if (quiet && ev.scope && ev.scope !== 'breaks') return; if (!res.writableEnded) res.write(`data: ${JSON.stringify(ev)}\n\n`); };
    send({ type: 'hello' });
    // чат, которого нет в кэше (новая личка или группа), проверяем один раз; отказ помним минуту
    const may = async (ch: string) => {
      if (allowed.has(ch)) return true;
      const no = denied.get(ch);
      if (no && Date.now() - no < 60_000) return false;
      if (await chatAccess(u, ch).catch(() => null)) { allowed.add(ch); return true; }
      denied.set(ch, Date.now()); return false;
    };
    const onChat = async (ev: { channel?: string; type?: string; userId?: number }) => {
      if (!ev?.channel || !(await may(ev.channel))) return;
      if (ev.type === 'typing' && ev.userId === u.id) return;
      send({ ...eventFor(ev, u.id), scope: 'chat' });
    };
    const onChange = async (ch: string, cause?: string) => { if (cause !== 'msg' && await may(ch)) send({ scope: 'chat', type: 'list', channel: ch }); };
    const onReplies = (ev: { userId: number }) => { if (ev.userId === u.id) send({ scope: 'chat', type: 'replies' }); };
    // реакции на мои сообщения: n — сколько ещё не увидено у этого сообщения (0 — увидены или сняты)
    const onRx = (id: number, ev: object) => { if (id === u.id) send({ ...ev, scope: 'chat', type: 'rx' }); };
    const onNotify = (ids: number[]) => { if (ids.includes(u.id)) send({ scope: 'notify' }); };
    // карточка нового сообщения: кому показать, уже решено по составу чата и настройкам (push.ts, alertTo)
    const onAlert = (ids: number[], a: object) => { if (ids.includes(u.id)) send({ ...a, scope: 'alert' }); };
    const hireOk = isLead(u) || hasRole(u, 'hr', 'recruiter');
    let ht: ReturnType<typeof setTimeout> | undefined;
    const onHire = () => { if (!hireOk || ht) return; ht = setTimeout(() => { ht = undefined; send({ scope: 'hire' }); }, 150); };
    chatBus.on('chat:*', onChat); chatBus.on('change', onChange); chatBus.on('replies', onReplies); chatBus.on('rx', onRx);
    // заявки: только признак «изменилось» — тем, кто эти данные видит; сами данные вкладка запрашивает с проверкой прав
    // звонки — отдельная область: они приходят каждые полминуты, и списки заявок из-за них не перечитываются
    const ar = u.arizalar_role, wide = { eta: ['admin', 'senior', 'supervisor', 'operator'], akt: ['admin', 'senior', 'brand', 'akt'], data: ['admin', 'senior', 'supervisor', 'operator', 'manager', 'brand', 'akt'], calls: ['admin', 'senior', 'supervisor', 'operator'] };
    // остальным — пустой сигнал «карточки заявок в чатах могли измениться»: что в них, решает сервер при запросе
    const onAriza = (ev: ArizaEvent) => {
      if (ar && (wide[ev.kind].includes(ar) || ev.manager === u.id || ev.to.includes(u.id))) send({ scope: ev.kind === 'calls' ? 'ariza_calls' : 'ariza', type: ev.kind });
      else if (ev.kind === 'eta' || ev.kind === 'data') send({ scope: 'ariza_card' });
    };
    // перерывы: контролёру — все, руководителю — люди его ветки, сотруднику — он сам. Внутри готовое состояние; без people — «перечитайте»
    let cur = u;   // права свежие: роль контролёра могли снять при открытой вкладке
    const onBreaks = async (ev: LiveBreaks) => {
      const self = ev.ids.includes(u.id);
      if (self) quiet = await isLocked(cur, ua).catch(() => false);
      if (isControl(cur)) return send({ scope: 'breaks', v: ev.v, people: ev.people });
      if (!ev.people) { if (self) send({ scope: 'breaks', v: ev.v }); return; }
      const team = ev.people.filter((p) => { const n = ev.nodes?.[p.user_id]; return p.user_id !== u.id && n != null && !cur.external && cur.branch_nodes.includes(n); });
      const own = mine({ v: ev.v, people: ev.people.filter((p) => p.user_id === u.id) }).people!;
      if (own.length || team.length) send({ scope: 'breaks', v: ev.v, people: [...own, ...team] });
    };
    const onRooms = (ev: { v: number; rooms: Rooms }) => { if (!cur.external) send({ scope: 'breaks_rooms', ...ev }); };
    // компьютеры для звонков: только признак «изменилось», данные страница запрашивает сама
    const onCallPc = () => { if (hasRole(cur, 'admin')) send({ scope: 'call_workers' }); };
    liveBus.on('call_workers', onCallPc);
    liveBus.on('breaks_rooms', onRooms); liveBus.on('breaks', onBreaks); liveBus.on('notify', onNotify); liveBus.on('alert', onAlert); liveBus.on('ariza', onAriza); hireBus.on('change', onHire);
    // состав чатов меняется (исключили, вышел) — кэш доступа освежаем раз в минуту
    // сеанс закрыт (выход, смена пароля, увольнение) — поток от имени этого человека тоже закрываем
    const check = () => { void loadUser(req.cookies[COOKIE]).then((x) => { if (x?.id !== u.id) res.end(); else cur = x; }).catch(() => {}); };
    const onSessions = (id: number) => { if (id === u.id) check(); };
    liveBus.on('sessions', onSessions);
    const refresh = setInterval(() => { check(); void channelsFor(u).then((l) => { allowed = new Set(l.map((c) => c.id)); denied.clear(); }).catch(() => {}); }, 60_000);
    const beat = setInterval(() => { if (!res.writableEnded) res.write(': ping\n\n'); }, 25_000);
    res.on('close', () => {
      clearInterval(refresh); clearInterval(beat); clearTimeout(ht);
      chatBus.off('chat:*', onChat); chatBus.off('change', onChange); chatBus.off('replies', onReplies); chatBus.off('rx', onRx);
      liveBus.off('sessions', onSessions); liveBus.off('call_workers', onCallPc); liveBus.off('breaks_rooms', onRooms); liveBus.off('breaks', onBreaks); liveBus.off('notify', onNotify); liveBus.off('alert', onAlert); liveBus.off('ariza', onAriza); hireBus.off('change', onHire);
    });
  });
}
