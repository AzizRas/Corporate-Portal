<script lang="ts">
  // Карточка команды в окне «Спросить ИИ»: перерыв, сообщение коллеге, переход на страницу. Ничего не делает сама — ждёт кнопку.
  import { onMount } from 'svelte';
  import Icon from './Icon.svelte';
  import Avatar from './Avatar.svelte';
  import { ApiError, api } from '../lib/api';
  import { personName } from '../lib/deleted';
  import { app, go } from '../lib/state.svelte';
  import { fmtDay } from '../lib/format';
  import { dtf } from '../lib/dtf';
  import { loadDay, type Day } from '../lib/ai-day';
  import { wt } from '../lib/w18n';
  import { ask, chat, goPage, saveChat } from '../lib/ai-chat.svelte';
  import type { Act } from '../lib/ai-chat-core';
  import { bt, btErr } from '../breaks/b18n';
  import { PICK_KINDS, canBreak, exitsUsed, lunchSpent, noExits, openOf, roomFull, spent, type Kind } from '../breaks/core';
  import { KI } from '../breaks/icons';
  import { serverNow, timed } from '../breaks/server-clock';

  let { act = $bindable(), question }: { act: Act; question: string } = $props();
  let busy = $state(''), err = $state(''), note = $state(''), d: any = $state(null);
  const done = (state: 'done' | 'off') => { act.state = state; saveChat(); };

  /* ----- перерыв: лимиты берём свежие, решает всё равно сервер ----- */
  const load = () => timed(() => api.get('/api/breaks/me')).then((r) => { d = r; if (act.pick && blocked(act.pick as Kind)) act.pick = null; chat.rev++; }).catch((e) => (err = btErr(e)));
  onMount(() => { if (!act.state) chat.rev++;      // карточка подгрузилась и стала выше: показываем её от вопроса
    if (act.kind === 'break' && !act.state) void load();
    if (act.kind === 'day') void loadDay().then((x) => { day = x; chat.rev++; }).catch(() => { err = wt('ac_err'); }); });
  const blocked = (k: Kind) => !d?.member || roomFull(d.room) || noExits(d, d.limits, k) || (k === 'lunch' && lunchSpent(d, d.limits, serverNow()));
  const stop = $derived(!d ? '' : !d.member ? bt('notMember') : openOf(d.items) ? bt('e_already_out') : !canBreak(d) ? bt('e_not_in') : roomFull(d.room) ? bt('e_room_full') : '');
  const exits = $derived(d?.member ? exitsUsed(d.items) : 0), lunch = $derived(d?.member ? (lunchSpent(d, d.limits, serverNow()) ? 0 : Math.max(0, Math.ceil(d.limits.lunch - spent(d, 'lunch', serverNow()) / 60))) : 0);
  async function out() {
    if (busy || !act.pick) return;
    busy = 'go'; err = '';
    try { await api.post('/api/breaks/start', { kind: act.pick, note: act.pick === 'other' ? note.trim() : undefined, via: 'ai' }); done('done'); } catch (e) { err = btErr(e); void load(); }
    busy = '';
  }

  /* ----- сообщение ----- */
  const cyr = $derived(/[а-яёўқғҳ]/i.test(act.body ?? ''));
  function choose(p: any) { act.to = p; saveChat(); }
  async function reword(style: string) {
    if (busy || !act.body?.trim()) return;
    busy = style; err = '';
    try { act.body = (await api.post('/api/search/chat/rewrite', { text: act.body, style })).text; saveChat(); }
    catch (e) { err = wt(e instanceof ApiError && e.code === 'has_number' ? 'ac_num' : 'ac_noai'); }
    busy = '';
  }
  async function send() {
    const body = act.body?.trim();
    if (busy || !body || !act.to) return;
    busy = 'go'; err = '';
    try {
      act.channel = (await api.post('/api/chat/dm', { user_id: act.to.id })).channel;
      await api.post(`/api/chat/${encodeURIComponent(act.channel!)}`, { body, client_id: act.id, via: 'ai' });
      done('done');
    } catch (e) { err = wt(e instanceof ApiError && e.code === 'moderation' ? 'ac_mod' : 'ac_fail'); }
    busy = '';
  }
  const retry = () => ask(question, true);

  /* ----- группа: перед отправкой ещё раз спрашиваем, называя группу и число людей ----- */
  let sure = $state(false);
  const seen = (n: HTMLElement) => n.scrollIntoView({ block: 'end' });      // вопрос появился ниже края окна
  const gname = (g: any) => (app.lang === 'uz' ? g.name_uz : g.name_ru) || g.name_ru;
  async function run(call: () => Promise<unknown>, codes: Record<string, string> = {}) {
    if (busy) return;
    busy = 'go'; err = '';
    try { await call(); done('done'); } catch (e) { err = wt(codes[e instanceof ApiError ? e.code : ''] ?? 'ac_fail'); }
    busy = ''; sure = false;
  }
  const toGroup = () => run(async () => { act.channel = act.to.id; await api.post(`/api/chat/${encodeURIComponent(act.to.id)}`, { body: act.body!.trim(), client_id: act.id, via: 'ai' }); }, { moderation: 'ac_mod', no_rights: 'ac_norights', channel_readonly: 'ac_norights' });

  /* ----- выходной на день идёт в график, отпуск и больничный — заявкой ----- */
  const today = dtf('en-CA', { timeZone: 'Asia/Tashkent' }).format(new Date());
  const offOk = $derived(!!act.from && (act.mode === 'day' || (!!act.to_day && act.to_day >= act.from)));
  const askOff = () => run(() => (act.mode === 'day'
    ? api.post('/api/schedule/off', { day: act.from, note: act.note?.trim() ?? '', via: 'ai' })
    : api.post('/api/leaves/request', { kind: act.mode, from: act.from, to: act.to_day, note: act.note?.trim() ?? '', via: 'ai' })), { past: 'ac_past', already_off: 'ac_already', exists: 'ac_exists', overlap: 'ac_exists', too_long: 'ac_long' });
  const date = (d?: string | null) => (d ? fmtDay(`${d}T12:00:00Z`) : '');

  /* ----- задачи ----- */
  const giveTask = () => run(() => api.post('/api/tasks', { user_ids: [act.to.id], title: act.title!.trim(), due: act.due || null, via: 'ai', client_id: act.id }), { forbidden: 'ac_lead_p' });
  async function tick(t: { id: number; ok?: boolean }) {
    if (busy) return;
    busy = 't' + t.id; err = '';
    try { await api.post(`/api/tasks/${t.id}/done`, { done: !t.ok }); t.ok = !t.ok; saveChat(); } catch { err = wt('ac_fail'); }
    busy = '';
  }

  /* ----- вопрос руководству, мой день ----- */
  const toBoss = () => run(() => api.post('/api/questions', { body: act.body!.trim(), kind: act.ask, anonymous: act.anon, via: 'ai', client_id: act.id }));
  let day: Day | null = $state(null);
</script>

{#snippet ok(title: string, sub: string)}
  <div class="ok" role="status"><i><Icon inline name="check" /></i><div><b>{title}</b>{#if sub}<small>{sub}</small>{/if}</div></div>
{/snippet}
{#snippet pages()}
  {#each act.pages ?? [] as p}<button class="line" onclick={() => { goPage(p); }}><span><b>{p.title}</b></span><Icon inline name="chev" /></button>{/each}
{/snippet}
{#snippet foot(label: string, off: boolean, act_: () => void, icon = 'send')}
  {#if err}<p class="bad" role="alert">{err}</p>{/if}
  <div class="row"><button class="yes" disabled={!!busy || off} onclick={act_}><Icon inline name={icon} />{label}</button><button class="pill" disabled={!!busy} onclick={() => done('off')}>{wt('ac_cancel')}</button></div>
{/snippet}
{#snippet who()}
  <p>{wt(act.guess ? 'ac_who_g' : act.kind === 'task' ? 'ac_who_t' : 'ac_who')}</p>
  {#each act.people ?? [] as p}<button class="line" onclick={() => choose(p)}><Avatar u={p} size={44} /><span><b>{personName(p.name)}</b><small>{p.position ?? ''}</small></span><Icon inline name="chev" /></button>{/each}
  {#if act.more}<p class="mut">{wt('ac_more')}</p>{/if}
{/snippet}
{#snippet asq()}<button class="pill" disabled={chat.busy} onclick={retry}>{wt('ac_asq')}</button>{/snippet}

<div class="act">
  {#if act.state === 'off'}<p class="mut" role="status">{wt('ac_off')}</p>

  {:else if act.kind === 'break'}
    {#if act.state === 'done'}{@render ok(wt('ac_brk_ok'), bt(act.pick as Kind))}
    {:else}
      <p>{wt(stop ? 'ac_brk_off' : 'ac_brk')}</p>
      <div class="box">
        {#if stop}<p class="bad" role="alert">{stop}</p>
        {:else if d}
          <p class="mut">{d.limits.max_exits ? wt('ac_brk_left', { a: exits, b: d.limits.max_exits }) : wt('ac_brk_all', { a: exits })}. {wt('ac_lunch_left', { n: lunch })}</p>
          <div class="kinds" role="group" aria-label={wt('ac_pick')}>{#each PICK_KINDS as k}<button aria-pressed={act.pick === k} disabled={!!busy || blocked(k)} onclick={() => { act.pick = k; err = ''; }}><Icon d={KI[k]} /><span>{bt(k)}</span></button>{/each}</div>
          {#if noExits(d, d.limits, 'tea')}<p class="mut">{bt('e_exits_used')}</p>{/if}
          {#if act.pick === 'other'}<label>{wt('ac_why')}<textarea rows="2" maxlength="200" placeholder={bt('notePh')} bind:value={note}></textarea></label>{/if}
        {/if}
        {#if err}<p class="bad" role="alert">{err}</p>{/if}
        <div class="row">
          {#if !stop}<button class="yes" disabled={!!busy || !d || !act.pick || (act.pick === 'other' && note.trim().length < 3)} onclick={out}><Icon inline name="check" />{wt('ac_go')}</button>{/if}
          <button class="pill" disabled={!!busy} onclick={() => done('off')}>{wt('ac_cancel')}</button>
        </div>
      </div>
      {#if !stop}<p class="mut">{wt('ac_brkh')}</p>{/if}
    {/if}

  {:else if act.kind === 'write'}
    {#if act.state === 'done'}
      {@render ok(wt('ac_sent'), wt('ac_sent_s', { name: personName(act.to.name) }))}
      <p class="said">{act.body}</p>
      <div class="row"><button class="pill" onclick={() => go('/chat/' + encodeURIComponent(act.channel!))}>{wt('ac_to_chat')}</button></div>
    {:else if act.to}
      <p>{wt(act.body?.trim() ? 'ac_msg' : 'ac_msg_e')}</p>
      <div class="box">
        <div class="who"><Avatar u={act.to} size={44} /><div><b>{personName(act.to.name)}</b><small>{act.to.position ?? ''}</small></div></div>
        <label>{wt('ac_text')}<textarea rows="3" maxlength="1000" bind:value={act.body} onchange={saveChat} disabled={!!busy}></textarea></label>
        <div class="row">{#each ['polite', 'short', cyr ? 'uz' : 'ru'] as s}<button class="pill" class:wait={busy === s} disabled={!!busy || !act.body?.trim()} onclick={() => reword(s)}>{wt('ac_' + s)}</button>{/each}</div>
        {#if err}<p class="bad" role="alert">{err}</p>{/if}
        <div class="row"><button class="yes" disabled={!!busy || !act.body?.trim()} onclick={send}><Icon inline name="send" />{wt('ac_send')}</button><button class="pill" disabled={!!busy} onclick={() => done('off')}>{wt('ac_cancel')}</button></div>
      </div>
    {:else if act.people?.length}
      {@render who()}
    {:else}<p>{wt('ac_who_no')}</p><div class="row">{@render asq()}</div>{/if}

  {:else if act.kind === 'group'}
    {#if act.state === 'done'}
      {@render ok(wt('ac_sent'), gname(act.to))}<p class="said">{act.body}</p>
      <div class="row"><button class="pill" onclick={() => go('/chat/' + encodeURIComponent(act.channel!))}>{wt('ac_to_chat')}</button></div>
    {:else if act.to}
      <p>{wt(act.body?.trim() ? 'ac_msg' : 'ac_msg_e')}</p>
      <div class="box">
        <div class="who"><span class="gi"><Icon inline name="users" /></span><div><b>{gname(act.to)}</b><small>{wt('ac_g_n', { n: act.to.n })}</small></div></div>
        <label>{wt('ac_text')}<textarea rows="3" maxlength="1000" bind:value={act.body} oninput={() => (sure = false)} onchange={saveChat} disabled={!!busy}></textarea></label>
        {#if err}<p class="bad" role="alert">{err}</p>{/if}
        {#if sure}
          <p class="warn" role="alert"><b>{wt('ac_g_sure', { g: gname(act.to), n: act.to.n })}</b></p>
          <div class="row" use:seen><button class="yes" disabled={!!busy} onclick={toGroup}><Icon inline name="send" />{wt('ac_g_yes')}</button><button class="pill" disabled={!!busy} onclick={() => (sure = false)}>{wt('ac_back')}</button></div>
        {:else}<div class="row"><button class="yes" disabled={!act.body?.trim()} onclick={() => (sure = true)}><Icon inline name="send" />{wt('ac_send')}</button><button class="pill" onclick={() => done('off')}>{wt('ac_cancel')}</button></div>{/if}
      </div>
    {:else if act.groups?.length}
      <p>{wt('ac_g_who')}</p>
      {#each act.groups as g}<button class="line" onclick={() => choose(g)}><span class="gi"><Icon inline name="users" /></span><span><b>{gname(g)}</b><small>{wt('ac_g_n', { n: g.n })}</small></span><Icon inline name="chev" /></button>{/each}
      {#if act.more}<div class="row"><button class="pill" onclick={() => go('/chat')}>{wt('ac_to_chats')}</button></div>{/if}
    {:else}<p>{wt('ac_g_no')}</p><div class="row">{@render asq()}</div>{/if}

  {:else if act.kind === 'off'}
    {#if act.state === 'done'}{@render ok(wt('ac_off_ok'), `${wt('ac_m_' + act.mode)}, ${date(act.from)}${act.mode !== 'day' && act.to_day !== act.from ? ` – ${date(act.to_day)}` : ''}`)}<p class="mut">{wt('ac_off_w')}</p>
    {:else}
      <p>{wt(act.from ? 'ac_off_h' : 'ac_off_d')}</p>
      <div class="box">
        <div class="seg" role="group" aria-label={wt('ac_off_k')}>{#each ['day', 'vacation', 'sick'] as const as m}<button aria-pressed={act.mode === m} disabled={!!busy} onclick={() => { act.mode = m; if (m !== 'day' && !act.to_day) act.to_day = act.from; err = ''; }}>{wt('ac_m_' + m)}</button>{/each}</div>
        <div class="two"><label>{wt(act.mode === 'day' ? 'ac_date' : 'ac_from')}<input type="date" min={act.mode === 'sick' ? undefined : today} bind:value={act.from} /></label>{#if act.mode !== 'day'}<label>{wt('ac_to_d')}<input type="date" min={act.from || today} bind:value={act.to_day} /></label>{/if}</div>
        <label>{wt('ac_note')}<textarea rows="2" maxlength="200" bind:value={act.note}></textarea></label>
        {@render foot(wt('ac_off_go'), !offOk, askOff)}
      </div>
    {/if}

  {:else if act.kind === 'task'}
    {#if act.state === 'done'}{@render ok(wt('ac_t_ok'), `${personName(act.to.name)}${act.due ? `, ${wt('ac_till', { d: date(act.due) })}` : ''}`)}<p class="said">{act.title}</p>
    {:else if act.to}
      <p>{wt('ac_t_h')}</p>
      <div class="box">
        <div class="who"><Avatar u={act.to} size={44} /><div><b>{personName(act.to.name)}</b><small>{act.to.position ?? ''}</small></div></div>
        <label>{wt('ac_t_t')}<textarea rows="2" maxlength="200" bind:value={act.title} onchange={saveChat}></textarea></label>
        <label>{wt('ac_t_d')}<input type="date" min={today} bind:value={act.due} /></label>
        {@render foot(wt('ac_t_go'), !act.title?.trim(), giveTask, 'check')}
      </div>
    {:else if act.people?.length}{@render who()}
    {:else}<p>{wt('ac_t_no')}</p><div class="row"><button class="pill" onclick={() => goPage({ title: '', href: '/team/tasks' })}>{wt('ac_t_page')}</button>{@render asq()}</div>{/if}

  {:else if act.kind === 'done'}
    {#if act.tasks?.length}
      <p>{wt('ac_d_h')}</p>
      {#each act.tasks as t}<div class="line still"><span class:off={t.ok}><b>{t.title}</b>{#if t.due}<small>{wt('ac_till', { d: date(t.due) })}</small>{/if}</span><button class="pill" aria-pressed={!!t.ok} disabled={!!busy} onclick={() => tick(t)}>{wt(t.ok ? 'ac_d_back' : 'ac_d_go')}</button></div>{/each}
      {#if err}<p class="bad" role="alert">{err}</p>{/if}
    {:else}<p>{wt('ac_d_no')}</p>{/if}

  {:else if act.kind === 'ask'}
    {#if act.state === 'done'}{@render ok(wt('ac_a_ok'), wt(act.anon ? 'ac_a_anon' : 'ac_q2s'))}<p class="said">{act.body}</p>
    {:else}
      <p>{wt(act.body?.trim() ? 'ac_a_h' : 'ac_msg_e')}</p>
      <div class="box">
        <div class="seg" role="group" aria-label={wt('ac_a_k')}>{#each ['question', 'suggestion'] as const as k}<button aria-pressed={act.ask === k} onclick={() => (act.ask = k)}>{wt('ac_a_' + k)}</button>{/each}</div>
        <label>{wt('ac_text')}<textarea rows="3" maxlength="1000" bind:value={act.body} onchange={saveChat}></textarea></label>
        <label class="chk"><input type="checkbox" bind:checked={act.anon} /><span>{wt('ac_a_hide')}</span></label>
        {@render foot(wt('ac_send'), (act.body?.trim().length ?? 0) < 3, toBoss)}
      </div>
    {/if}

  {:else if act.kind === 'day'}
    {#if day}
      <p class="head">{wt('ac_day')}</p>
      <div class="box">
        {#if day.shift || day.off}<button class="fact" onclick={() => goPage({ title: '', href: '/schedule' })}><Icon inline name="calendar" /><span>{day.off ? wt('ac_day_off') : wt('ac_day_s', { t: day.shift ?? '' })}</span></button>{/if}
        <button class="fact" onclick={() => goPage({ title: '', href: '/inbox' })}><Icon inline name="tasks" /><span>{day.left ? wt('ac_day_t', { n: day.left }) : wt('ac_day_t0')}{#each day.tasks as t}<small class:bad={t.late}>{t.title}{t.late ? ` · ${wt('ac_late')}` : ''}</small>{/each}</span></button>
        {#if day.asks}<button class="fact" onclick={() => goPage({ title: '', href: '/inbox' })}><Icon inline name="inbox" /><span>{wt('ac_day_a', { n: day.asks })}</span></button>{/if}
        <button class="fact" onclick={() => goPage({ title: '', href: '/chat' })}><Icon inline name="chat" /><span>{day.chats ? wt('ac_day_c', { n: day.chats }) : wt('ac_day_c0')}</span></button>
      </div>
    {:else if err}<p class="bad" role="alert">{err}</p>{:else}<p class="mut" role="status">{wt('ac_day_l')}</p>{/if}

  {:else if act.kind === 'say'}
    {#if act.ai}<span class="mut">{wt('ac_general')}</span>{/if}
    <p class="say">{act.text}</p>{@render pages()}

  {:else if act.kind === 'open'}
    {#if act.state === 'done'}{@render ok(wt('ac_open_h'), act.pages?.[0]?.title ?? '')}{@render pages()}
    {:else if act.pages?.length}<p>{wt(act.pages.length > 1 ? 'ac_open_s' : 'ac_open_1')}</p>{@render pages()}
    {:else}<p>{wt('ac_open_no')}</p><div class="row">{@render asq()}</div>{/if}

  {:else}
    <div><p class="head">{wt(act.why === 'lead' ? 'ac_lead_h' : 'ac_deny')}</p><p class="mut">{wt(act.why === 'lead' ? 'ac_lead_p' : 'ac_deny_p')}</p></div>
    {#if act.pages?.length}<p class="mut">{wt('ac_deny_pages')}</p>{@render pages()}{/if}
    <div class="row">{@render asq()}</div>
  {/if}
</div>

<style>
  .act { display: flex; flex-direction: column; gap: 12px; word-break: break-word; } .act p { margin: 0; }
  .act .mut, small { color: var(--muted); font-size: 14px; } small { display: block; } .act .bad { color: var(--danger, var(--warn)); font-size: 14px; }
  .act .head { margin-bottom: 6px; font-size: 17px; font-weight: 700; line-height: 1.4; }
  .box { display: flex; flex-direction: column; gap: 14px; padding: 16px; border: 1px solid var(--border); border-radius: 16px; }
  .who, .ok, .line { display: flex; align-items: center; gap: 12px; } .who b, .ok b, .line b { display: block; }
  .line { width: 100%; min-height: 60px; padding: 8px 12px; border: 1px solid var(--border); border-radius: 12px; background: none; color: var(--text); font: inherit; font-size: 15px; text-align: left; cursor: pointer; }
  .line:hover { background: var(--card-2); } .line span { flex: 1; min-width: 0; } .line > :global(svg:last-child) { width: 18px; height: 18px; color: var(--muted); }
  .ok i { flex: none; width: 44px; height: 44px; display: grid; place-items: center; border-radius: 50%; background: var(--good); color: var(--card); }
  .said { padding: 12px 14px; border-radius: 12px; background: var(--card-2); white-space: pre-line; }
  label { display: flex; flex-direction: column; gap: 6px; font-size: 14px; color: var(--muted); }
  textarea { width: 100%; box-sizing: border-box; padding: 12px; border: 1px solid var(--border); border-radius: 12px; background: var(--card-2); color: var(--text); font: inherit; font-size: 15px; line-height: 1.5; resize: vertical; }
  .row { display: flex; flex-wrap: wrap; gap: 8px; }
  .yes, .pill, .kinds button { min-height: 44px; border-radius: 12px; font: inherit; font-size: 14px; font-weight: 600; cursor: pointer; }
  .yes { flex: 1; min-width: 140px; display: inline-flex; align-items: center; justify-content: center; gap: 8px; border: 0; background: var(--grad); color: var(--grad-ink); font-size: 15px; }
  .pill { padding: 0 14px; border: 1px solid var(--border); background: none; color: var(--text); } .pill:hover:not(:disabled) { background: var(--card-2); }
  .yes:disabled, .pill:disabled, .kinds button:disabled { opacity: .45; cursor: default; } .pill.wait { opacity: 1; animation: wait 1.2s ease-in-out infinite; }
  @keyframes wait { 50% { background: var(--nav-on); } }
  .kinds { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  .kinds button { display: flex; align-items: center; gap: 8px; padding: 0 12px; border: 1px solid var(--border); background: none; color: var(--text); text-align: left; } .kinds button:last-child:nth-child(odd) { grid-column: 1 / -1; }
  .kinds button[aria-pressed='true'] { background: var(--nav-on); border-color: var(--accent); }
  .kinds :global(svg) { fill: none; stroke: var(--accent-ink); stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
  .gi { flex: none !important; width: 44px; height: 44px; display: grid; place-items: center; border-radius: 12px; background: var(--nav-on); color: var(--accent-ink); }
  .seg { display: flex; gap: 6px; } .seg button { flex: 1; min-height: 44px; padding: 0 6px; border: 1px solid var(--border); border-radius: 12px; background: none; color: var(--text); font: inherit; font-size: 14px; font-weight: 600; cursor: pointer; }
  .seg button[aria-pressed='true'] { background: var(--nav-on); border-color: var(--accent); }
  .say { white-space: pre-line; }
  .two { display: flex; gap: 8px; } .two label { flex: 1; min-width: 0; }
  input[type='date'] { width: 100%; min-height: 44px; box-sizing: border-box; padding: 0 12px; border: 1px solid var(--border); border-radius: 12px; background: var(--card-2); color: var(--text); font: inherit; font-size: 15px; }
  .chk { flex-direction: row; align-items: center; gap: 10px; min-height: 44px; color: var(--text); cursor: pointer; } .chk input { width: 20px; height: 20px; accent-color: var(--accent); }
  .still { cursor: default; box-sizing: border-box; } .still:hover { background: none; } .still .off { opacity: .55; text-decoration: line-through; }
  .warn b { color: var(--warn); }
  .fact { display: flex; gap: 12px; min-height: 44px; padding: 4px 0; align-items: center; border: 0; background: none; color: var(--text); font: inherit; font-size: 15px; text-align: left; cursor: pointer; } .fact :global(svg) { color: var(--accent-ink); } .fact span { flex: 1; min-width: 0; } .fact:hover span { text-decoration: underline; }
  @media (max-width: 760px) { textarea, input[type='date'] { font-size: 16px; } }
  @media (prefers-reduced-motion: reduce) { .pill.wait { animation: none; } }
</style>
