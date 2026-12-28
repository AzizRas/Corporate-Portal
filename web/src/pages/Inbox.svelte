<script lang="ts">
  // «Входящие»: слева всё, что ждёт моего действия (поручения мне и заявки моей команды), справа — подробности и решение.
  import { api, ApiError } from '../lib/api';
  import { app, go } from '../lib/state.svelte';
  import { fmtDate, fmtDay } from '../lib/format';
  import { wt } from '../lib/w18n';
  import { pt } from '../team/p18n';
  import { loadAsks, type Ask } from '../lib/asks';
  import PageHelp from '../components/PageHelp.svelte';
  import Avatar from '../components/Avatar.svelte';
  import Icon from '../components/Icon.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import ErrorState from '../components/ErrorState.svelte';
  import EmptyState from '../components/EmptyState.svelte';
  import Tasks from '../team/Tasks.svelte';

  const T = (ru: string, uz: string) => (app.lang === 'uz' ? uz : ru);
  type Row = { key: string; group: 'ask' | 'task' | 'done'; title: string; sub: string; when: string; late: boolean; icon: string; tone: number; uid: number | null; who: string; tag: string; text: string; facts: [string, string][]; ask?: Ask; task?: any };
  let tasks: any[] = $state([]), asks: Ask[] = $state([]), partial = $state(false), loading = $state(true), fail: unknown = $state(null);
  let kind = $state<'all' | 'ask' | 'task' | 'done'>('all'), board = $state(false), busy = $state(false), err = $state(''), photoBad = $state(false);
  const fromUrl = () => new URLSearchParams(location.hash.split('?')[1] ?? '').get('id') ?? '';
  let sel = $state(fromUrl()), opened = $state(!!fromUrl());   // opened — на телефоне открыта карточка, а не список
  // «Входящие» уже открыты, а из поиска выбрали другое поручение
  $effect(() => { void app.route; const id = fromUrl(); if (id) { sel = id; opened = true; } });

  async function load() {
    fail = null;
    try { const [a, b] = await Promise.all([api.get('/api/tasks'), loadAsks()]); tasks = a.items; asks = b.items; partial = b.failed; } catch (e) { fail = e; } finally { loading = false; }
  }
  void load();

  const due = (x: any) => (x.due ? fmtDate(`${x.due}T12:00:00Z`) : pt('t_no_due'));
  const STATUS: Record<string, () => string> = { todo: () => T('К выполнению', 'Bajarilishi kerak'), in_progress: () => T('В работе', 'Ishda'), review: () => T('На проверке', 'Tekshiruvda'), done: () => T('Готово', 'Bajarildi') };
  const PRIO: Record<string, () => string> = { low: () => T('низкая', 'past'), normal: () => T('обычная', 'oddiy'), high: () => T('высокая', 'yuqori'), urgent: () => T('срочная', 'shoshilinch') };
  const rows = $derived<Row[]>([
    ...asks.map((a): Row => ({ key: a.key, group: 'ask', title: a.title, sub: a.name, when: a.sub.split(' – ')[0], late: false, icon: a.icon, tone: a.tone, uid: a.uid, who: a.name, tag: T('Нужно ваше решение', 'Sizning qaroringiz kerak'), text: a.text, facts: a.facts, ask: a })),
    ...tasks.map((x): Row => ({ key: `task-${x.id}`, group: x.done_at ? 'done' : 'task', title: x.title, sub: x.by_name ?? T('Поручение', 'Topshiriq'), when: x.due ? fmtDay(`${x.due}T12:00:00Z`) : '', late: x.overdue, icon: x.done_at ? 'check' : 'tasks', tone: x.done_at ? 1 : 0, uid: x.by_id ?? null, who: x.by_name ?? T('Поручение', 'Topshiriq'), tag: x.from_ai ? pt('t_ai') : T('Поручение вам', 'Sizga topshiriq'), text: x.note ?? '', task: x,
      facts: [[T('Срок', 'Muddat'), due(x) + (x.overdue ? ` · ${pt('t_overdue')}` : '')], [T('Статус', 'Holat'), (STATUS[x.status] ?? STATUS.todo)()], [T('Важность', 'Muhimligi'), PRIO[x.priority]?.() ?? x.priority]] })),
  ]);
  const open = $derived(rows.filter((r) => r.group !== 'done'));
  const inKind = (k: typeof kind) => (k === 'all' ? open : rows.filter((r) => r.group === k));
  const KINDS = $derived([['all', T('Все', 'Hammasi')], ...(asks.length ? [['ask', T('На согласование', 'Tasdiqlash')]] : []), ['task', T('Поручения', 'Topshiriqlar')], ['done', T('Выполненные', 'Bajarilgan')]] as [typeof kind, string][]);
  const list = $derived(inKind(kind));
  const cur = $derived(list.find((r) => r.key === sel) ?? list[0]);
  function pick(k: string) { sel = k; opened = true; err = ''; photoBad = false; }
  // решённую заявку убрали — фильтр «На согласование» мог исчезнуть вместе с ней
  $effect(() => { if (!KINDS.some(([k]) => k === kind)) kind = 'all'; });

  async function run(f: () => Promise<unknown>) {
    busy = true; err = '';
    try { await f(); opened = false; await load(); }
    catch (e) { err = e instanceof ApiError && e.status === 403 ? pt('p_forbidden') : e instanceof ApiError && e.status === 409 ? T('Эту заявку уже решили. Список обновлён.', 'Bu ariza allaqachon hal qilingan. Ro‘yxat yangilandi.') : pt('t_err'); if (e instanceof ApiError && e.status === 409) await load(); }
    finally { busy = false; }
  }
  const status = (x: any, s: string) => run(() => api.post(`/api/tasks/${x.id}/status`, { status: s }));
  async function write(uid: number) {
    busy = true; err = '';
    try { go(`/chat/${encodeURIComponent((await api.post('/api/chat/dm', { user_id: uid })).channel)}`); } catch { err = T('Не удалось открыть чат', 'Chatni ochib bo‘lmadi'); } finally { busy = false; }
  }
</script>

<svelte:window onhashchange={() => { const id = fromUrl(); if (id) pick(id); }} />

<section class="pk-strip">
  <div><h1>{wt('i2_inbox')}<PageHelp topic="tasks" /></h1>
    <p>{loading || fail ? wt('hs_home') : open.length ? T(`Ждут вашего ответа: ${open.length}`, `Sizdan ${open.length} ta javob kutilmoqda`) : T('Вы ответили на всё', 'Hamma ishga javob berdingiz')}</p></div>
</section>

<div class="ib-bar">
  <div class="tabs" role="group" aria-label={T('Фильтр', 'Saralash')}>
    {#each KINDS as [k, name] (k)}<button type="button" class:on={!board && kind === k} aria-pressed={!board && kind === k} onclick={() => { kind = k; board = false; opened = false; }}>{name} <em>{inKind(k).length}</em></button>{/each}
    <button type="button" class:on={board} aria-pressed={board} onclick={() => (board = true)}>{T('Доска', 'Doska')}</button>
  </div>
</div>

{#if board}<Tasks board onchange={load} />
{:else if loading}<div class="card"><Skeleton rows={5} /></div>
{:else if fail}<ErrorState error={fail} retry={load} />
{:else}
  {#if partial}<p class="alert info ib-part">{T('Часть заявок не загрузилась.', 'Arizalarning bir qismi yuklanmadi.')} <button type="button" class="pk-lnk" onclick={load}>{T('Повторить', 'Qayta urinish')}</button></p>{/if}
  {#if !cur}<EmptyState title={kind === 'done' ? T('Выполненных пока нет', 'Hali bajarilganlari yo‘q') : T('Здесь дел не осталось', 'Bu yerda ish qolmadi')} hint={T('Новые поручения и заявки появятся здесь.', 'Yangi topshiriq va arizalar shu yerda ko‘rinadi.')} />
  {:else}
    <div class="split" class:opened>
      <div class="card ib-list">
        {#each list as r (r.key)}
          <button type="button" class="pick" class:sel={r.key === cur.key} aria-pressed={r.key === cur.key} onclick={() => pick(r.key)}>
            <span class="pk-tile t{r.tone}"><Icon name={r.icon} /></span><span class="pk"><b>{r.title}</b><small>{r.sub}</small></span><time class:late={r.late}>{r.when}</time>
          </button>
        {/each}
      </div>
      <article class="card ib-one">
        <button type="button" class="pk-lnk ib-back" onclick={() => (opened = false)}>← {T('К списку', 'Ro‘yxat')}</button>
        <div class="pk-who-l">{#if cur.uid}<Avatar zoom u={{ id: cur.uid, name: cur.who }} size={44} />{:else}<span class="pk-tile t{cur.tone}"><Icon name={cur.icon} /></span>{/if}<div><b>{cur.who}</b><small>{cur.tag}</small></div></div>
        <h2>{cur.title}</h2>
        {#if cur.text}<p>{cur.text}</p>{/if}
        {#if cur.ask?.photo && !photoBad}<img src={cur.ask.photo} alt={T('Фото отметки', 'Belgi surati')} onerror={() => (photoBad = true)} />{/if}
        <dl class="pk-facts">{#each cur.facts as [k, x]}<div><dt>{k}</dt><dd>{x}</dd></div>{/each}</dl>
        {#if err}<p class="alert">{err}</p>{/if}
        <div class="pk-acts">
          {#if cur.ask}{@const a = cur.ask}
            <button type="button" class="btn grad" disabled={busy} onclick={() => run(() => a.decide(true))}>{T('Согласовать', 'Tasdiqlash')}</button>
            <button type="button" class="btn" disabled={busy} onclick={() => run(() => a.decide(false))}>{T('Отклонить', 'Rad etish')}</button>
          {:else if cur.task}{@const x = cur.task}
            {#if x.done_at}<button type="button" class="btn" disabled={busy} onclick={() => status(x, 'todo')}>{T('Вернуть в работу', 'Ishga qaytarish')}</button>
            {:else}<button type="button" class="btn grad" disabled={busy} onclick={() => status(x, 'done')}>{T('Готово', 'Bajarildi')}</button>
              {#if x.status === 'in_progress'}<button type="button" class="btn" disabled={busy} onclick={() => status(x, 'review')}>{T('На проверку', 'Tekshiruvga')}</button>
              {:else}<button type="button" class="btn" disabled={busy} onclick={() => status(x, 'in_progress')}>{x.status === 'review' ? T('Вернуть в работу', 'Ishga qaytarish') : T('Взять в работу', 'Ishga olish')}</button>{/if}{/if}
          {/if}
          {#if cur.uid && cur.uid !== app.user?.id}{@const uid = cur.uid}<button type="button" class="pk-lnk" disabled={busy} onclick={() => write(uid)}>{T('Написать в чат', 'Chatda yozish')}</button>{/if}
        </div>
      </article>
    </div>
  {/if}
{/if}

<style>
  .ib-bar .tabs { margin-bottom: 16px; } .ib-bar em { margin-left: 5px; font-style: normal; font-size: 12px; opacity: .8; }
  .ib-part { margin-bottom: 14px; }
  .split { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.3fr); gap: 20px; align-items: start; }
  .ib-list { padding: 12px; }
  .pick { display: flex; align-items: center; gap: 14px; width: 100%; margin-bottom: 4px; padding: 13px 14px; border: 0; border-radius: 14px; background: none; color: inherit; text-align: left; cursor: pointer; }
  .pick:last-child { margin: 0; } .pick:hover, .pick.sel { background: var(--nav-on); } .pick.sel .pk-tile.t0 { background: var(--card); }
  .pk { flex: 1; min-width: 0; } .pk b { display: block; font-weight: 700; letter-spacing: -.018em; overflow-wrap: anywhere; }
  .pk small { display: block; overflow: hidden; color: var(--muted); font-size: 13px; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; }
  .pick time { color: var(--muted); font-size: 13px; font-weight: 600; white-space: nowrap; } .pick time.late { color: var(--bad); }
  .ib-one { padding: 30px 32px; } .ib-one h2 { margin: 18px 0 10px; font-size: 27px; font-weight: 800; letter-spacing: -.035em; line-height: 1.2; overflow-wrap: anywhere; }
  .ib-one > p { max-width: 62ch; font-size: 16px; line-height: 1.6; white-space: pre-line; overflow-wrap: anywhere; }
  .ib-one img { display: block; max-width: 220px; margin-top: 14px; border-radius: 14px; }
  .ib-one .alert { margin-bottom: 12px; font-size: 14px; } .ib-back { display: none; }
  @media (min-width: 881px) { .ib-one { position: sticky; top: calc(var(--hdr) + 20px); } }
  @media (max-width: 880px) {
    .split { grid-template-columns: minmax(0, 1fr); } .ib-one { display: none; padding: 20px 16px; } .ib-one h2 { font-size: 22px; } .ib-one > p { font-size: 15px; }
    .split.opened .ib-list { display: none; } .split.opened .ib-one { display: block; } .ib-back { display: inline-flex; min-height: var(--tap); margin-bottom: 8px; }
  }
</style>
