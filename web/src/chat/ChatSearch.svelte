<script lang="ts">
  // Поиск по открытому чату, как в Telegram Desktop: занимает место списка чатов, а переписка остаётся на экране.
  // Esc обрабатывает Chat.svelte: первое нажатие очищает строку, второе возвращает список чатов.
  import { untrack } from 'svelte';
  import { api } from '../lib/api';
  import { app } from '../lib/state.svelte';
  import { wt } from '../lib/w18n';
  import { dtf } from '../lib/dtf';
  import { fmtDate, fmtTime } from '../lib/format';
  import { personName } from '../lib/deleted';
  import { isBroken as etaBroken, t as at } from '../ariza/core.svelte';
  import Avatar from '../components/Avatar.svelte';
  import Icon from '../components/Icon.svelte';
  import ChatAva from './ChatAva.svelte';
  import { hitParts } from './hit';
  import { plainText } from './rich';

  let { chan, q = $bindable(''), cards = [], card = null, requests = false, onmsg, oncard, ondate, onall, onclose }: {
    chan: any; q?: string; /** карточки заявок чата региона */ cards?: any[]; /** куда вести по Enter, если набран номер заявки */ card?: any; requests?: boolean;
    onmsg: (id: number) => void; oncard: (r: any) => void; ondate: (d: string) => void; onall: () => void; onclose: () => void;
  } = $props();

  let msgs: any[] = $state([]), total = $state(0), more = $state(false), busy = $state(false), done = $state('');
  let sel = $state(''), menu = $state(false), input: HTMLInputElement | undefined = $state(), dateIn: HTMLInputElement | undefined = $state(), list: HTMLElement | undefined = $state();
  const text = $derived(q.trim());
  const shown = $derived(cards.slice(0, 30));
  const rows = $derived([...shown.map((r) => ({ key: `r${r.id}`, open: () => oncard(r) })), ...msgs.map((m) => ({ key: `m${m.id}`, open: () => onmsg(m.id) }))]);
  const found = $derived(cards.length + total);

  // ответы приходят не по порядку: показываем только для того, что набрано сейчас
  let seq = 0;
  async function run(next = false) {
    const t = text, my = ++seq;
    if (t.length < 2) { msgs = []; total = 0; more = false; done = ''; busy = false; return; }
    busy = true;
    try {
      const r = await api.get(`/api/chat/${encodeURIComponent(chan.id)}/search?q=${encodeURIComponent(t)}${next && msgs.length ? `&before=${msgs[msgs.length - 1].id}` : ''}`);
      if (my !== seq) return;
      msgs = next ? [...msgs, ...r.messages] : r.messages; more = r.more; done = t;
      if (!next) total = r.total;
    } catch { if (my === seq && !next) { msgs = []; total = 0; more = false; done = t; } }
    finally { if (my === seq) busy = false; }
  }
  $effect(() => { void text; sel = ''; const t = setTimeout(() => untrack(() => void run()), 180); return () => { clearTimeout(t); seq++; }; });

  function open(r: { key: string; open: () => void }) { sel = r.key; r.open(); }
  async function enter() {
    const r = rows.find((x) => x.key === sel);
    if (r) { open(r); return; }
    if (card) { sel = `r${card.id}`; oncard(card); return; }
    const t = text;
    if (!shown.length && done !== t) await run();   // Enter раньше ответа: дожидаемся его
    if (t === text && rows.length) open(rows[0]);
  }
  function onKey(e: KeyboardEvent) {
    if (e.isComposing) return;
    if (e.key === 'Enter') { e.preventDefault(); void enter(); return; }
    if ((e.key !== 'ArrowDown' && e.key !== 'ArrowUp') || !rows.length) return;
    e.preventDefault();
    const i = rows.findIndex((x) => x.key === sel), to = i < 0 ? 0 : Math.min(rows.length - 1, Math.max(0, i + (e.key === 'ArrowDown' ? 1 : -1)));
    sel = rows[to].key;
    list?.querySelector(`[data-key="${sel}"]`)?.scrollIntoView({ block: 'nearest' });
  }
  function onScroll() { if (list && more && !busy && list.scrollHeight - list.scrollTop - list.clientHeight < 300) void run(true); }
  const focusNow = (el: HTMLInputElement) => { el.focus(); el.select(); };
  const dayKey = (d: Date) => dtf('en-CA', { timeZone: 'Asia/Tashkent' }).format(d);
  const when = (iso: string) => (dayKey(new Date(iso)) === dayKey(new Date()) ? fmtTime(iso) : fmtDate(iso));
  const body = (m: any) => { const s = plainText(m.body ?? ''); return s && (!m.file || s.toLowerCase().includes(text.toLowerCase())) ? s : m.file?.name ?? s; };
  const cardState = (r: any) => (etaBroken(r) ? at('обещание нарушено', 'va’da buzilgan') : r.status === 'answered' ? `${at('срок', 'muddat')} ${String(r.promisedDate).split('-').reverse().slice(0, 2).join('.')}` : at('ждёт ответа', 'javob kutmoqda'));
</script>

<svelte:window onkeydown={(e) => { if (menu && e.key === 'Escape') { menu = false; e.stopPropagation(); } }} onclick={() => (menu = false)} />

{#snippet marked(s: string)}{@const p = hitParts(s, text)}{p[0]}{#if p[1]}<mark>{p[1]}</mark>{/if}{p[2]}{/snippet}

<div class="cs" role="search" aria-label={wt('ch_search')}>
  <div class="cs-top">
    <label class="cs-in">
      <Icon name="search" inline />
      <input bind:this={input} bind:value={q} use:focusNow onkeydown={onKey} enterkeyhint="search" autocomplete="off" aria-label={wt('ch_search')}
        placeholder={requests ? at('Номер заявки, товар или текст', 'Ariza raqami, mahsulot yoki matn') : wt('ch_search_ph')} />
      {#if q}<button type="button" title={wt('ch_cs_clear')} aria-label={wt('ch_cs_clear')} onclick={() => { q = ''; input?.focus(); }}><Icon name="close" inline /></button>
      {:else}<button type="button" title={wt('ch_jump_date')} aria-label={wt('ch_jump_date')} onclick={() => { try { dateIn?.showPicker(); } catch { dateIn?.focus(); } }}><Icon name="calendar" inline /></button>{/if}
    </label>
    <input type="date" class="cs-date" tabindex="-1" bind:this={dateIn} max={dayKey(new Date())} onchange={(e) => { if (e.currentTarget.value) ondate(e.currentTarget.value); }} aria-label={wt('ch_jump_date')} />
  </div>
  <div class="cs-h">{wt('ch_cs_in')}</div>
  <div class="cs-scope">
    <button type="button" class="cs-sc" aria-haspopup="menu" aria-expanded={menu} onclick={(e) => { e.stopPropagation(); menu = !menu; }}>
      <ChatAva {chan} size={32} /><b>{wt('ch_cs_this')}</b><span class="cs-chev" class:up={menu}><Icon name="chev" inline /></span>
    </button>
    <button type="button" class="cs-x" title={wt('ch_close')} aria-label={wt('ch_close')} onclick={onclose}><Icon name="close" inline /></button>
    {#if menu}<div class="cs-menu" role="menu">
      <button type="button" role="menuitem" onclick={() => { menu = false; input?.focus(); }}><Icon name="check" inline />{wt('ch_cs_this')}</button>
      <button type="button" role="menuitem" onclick={onall}><Icon name="chat" inline />{wt('ch_all_chats')}</button>
    </div>{/if}
  </div>

  {#if text.length < 2}
    <div class="cs-empty">
      <svg class="cs-lens" viewBox="0 0 120 120" aria-hidden="true">
        <g class="cs-glass">
          <path class="cs-grip" d="M75 75l25 25" /><path class="cs-neck" d="M69 69l9 9" />
          <circle class="cs-ring" cx="48" cy="48" r="29" />
          <path class="cs-shine" d="M31 47a17 17 0 0 1 15-16" />
        </g>
      </svg>
      <p>{wt('ch_cs_hint')}</p>
    </div>
  {:else}
    {#if rows.length || done === text}<div class="cs-h" role="status">{found ? wt('ch_cs_found', { n: found }) : wt('ch_none_found')}</div>{/if}
    <div class="cs-list" bind:this={list} onscroll={onScroll}>
      {#each shown as r (r.id)}
        <button type="button" class="cs-row" class:on={sel === `r${r.id}`} data-key="r{r.id}" onclick={() => open({ key: `r${r.id}`, open: () => oncard(r) })}>
          <span class="cs-req"><Icon name="request" inline /></span>
          <span class="cs-col"><span class="cs-r1"><b>{at('Заявка', 'Ariza')} {@render marked(r.request)}</b><em class:bad={etaBroken(r)} class:ok={r.status === 'answered' && !etaBroken(r)}>{cardState(r)}</em></span>
            <span class="cs-tx">{@render marked([r.brand, r.product].filter(Boolean).join(' · '))}</span></span>
        </button>
      {/each}
      {#each msgs as m (m.id)}
        <button type="button" class="cs-row" class:on={sel === `m${m.id}`} data-key="m{m.id}" onclick={() => open({ key: `m${m.id}`, open: () => onmsg(m.id) })}>
          {#if chan.kind === 'channel'}<ChatAva {chan} size={46} />{:else}<Avatar u={{ id: m.user_id, name: m.author, avatar_v: m.avatar_v }} size={46} />{/if}
          <span class="cs-col"><span class="cs-r1"><b>{m.user_id === app.user?.id ? wt('ch_you_short') : personName(m.author)}</b><time>{when(m.created_at)}</time></span>
            <span class="cs-tx">{@render marked(body(m))}</span></span>
        </button>
      {/each}
    </div>
  {/if}
</div>

<style>
  .cs { position: absolute; left: 0; top: 0; bottom: 0; width: var(--cl-w, 340px); box-sizing: border-box; z-index: 4; display: flex; flex-direction: column; background: var(--card); border-right: 1px solid var(--border); overflow: hidden; animation: cs-in var(--dur-3) var(--ease-out); }
  .cs-top { position: relative; padding: 10px; }
  .cs-in { display: flex; align-items: center; gap: 8px; height: 40px; padding: 0 6px 0 12px; border-radius: 99px; background: var(--card); color: var(--muted); border: 1px solid var(--accent); box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 18%, transparent); font-size: 16px; }
  .cs-in > :global(svg) { flex: none; color: var(--accent); }
  .cs-in input { flex: 1; min-width: 0; height: 100%; padding: 0; border: 0; background: none; color: var(--text); font: inherit; font-size: 14px; outline: none; box-shadow: none; }
  .cs-in button, .cs-x { flex: none; display: grid; place-items: center; width: 30px; height: 30px; padding: 0; border: 0; border-radius: 50%; background: none; color: var(--muted); font-size: 16px; cursor: pointer; }
  .cs-in button:hover, .cs-x:hover { background: var(--card-2); color: var(--text); }
  .cs-date { position: absolute; right: 14px; bottom: 10px; width: 1px; height: 1px; padding: 0; border: 0; opacity: 0; pointer-events: none; }
  .cs-h { padding: 6px 16px; background: var(--card-2); color: var(--muted); font-size: 13px; font-weight: 600; }
  .cs-scope { position: relative; display: flex; align-items: center; padding: 6px 10px; }
  .cs-sc { display: flex; align-items: center; gap: 10px; padding: 4px 10px 4px 4px; border: 0; border-radius: 12px; background: none; color: var(--text); font: inherit; font-size: 14px; cursor: pointer; }
  .cs-sc:hover { background: var(--card-2); }
  .cs-chev { display: grid; rotate: 90deg; transition: rotate var(--dur-2) var(--ease-out); } .cs-chev.up { rotate: -90deg; }
  .cs-x { margin-left: auto; }
  .cs-menu { position: absolute; left: 10px; top: calc(100% - 2px); z-index: 3; min-width: 190px; padding: 6px; border: 1px solid var(--border); border-radius: 14px; background: var(--card); box-shadow: 0 12px 32px rgba(0, 0, 0, .28); }
  .cs-menu button { display: flex; align-items: center; gap: 10px; width: 100%; padding: 9px 10px; border: 0; border-radius: 9px; background: none; color: var(--text); font: inherit; font-size: 14px; text-align: left; cursor: pointer; }
  .cs-menu button:hover { background: var(--card-2); }
  .cs-list { flex: 1; min-height: 0; overflow-y: auto; padding: 4px 6px; }
  .cs-row { display: flex; align-items: center; gap: 12px; width: 100%; padding: 7px 10px; border: 0; border-radius: 12px; background: none; color: var(--text); font: inherit; text-align: left; cursor: pointer; }
  .cs-row:hover { background: var(--card-2); }
  .cs-req { flex: none; display: grid; place-items: center; width: 46px; height: 46px; border-radius: 50%; background: color-mix(in srgb, var(--accent) 16%, transparent); color: var(--accent); font-size: 20px; }
  .cs-col { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
  .cs-r1 { display: flex; align-items: baseline; gap: 8px; font-size: 14px; }
  .cs-r1 b { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .cs-r1 time, .cs-r1 em { flex: none; color: var(--muted); font-size: 12px; font-style: normal; }
  .cs-r1 em { color: var(--warning); font-weight: 700; } .cs-r1 em.bad { color: var(--danger); } .cs-r1 em.ok { color: var(--success); }
  .cs-tx { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); font-size: 13px; }
  .cs mark { background: none; color: var(--accent-ink, var(--accent)); }
  .cs-row.on { background: var(--accent); color: var(--grad-ink); }
  .cs-row.on :is(.cs-tx, time, em, mark, .cs-req) { color: inherit; }
  .cs-empty { flex: 1; display: flex; flex-direction: column; align-items: center; padding: 72px 20px 20px; color: var(--muted); font-size: 14px; text-align: center; }
  .cs-empty p { margin: 14px 0 0; }
  /* лупа «осматривает» место: плавно ходит по кругу и покачивается, по стеклу пробегает блик */
  .cs-lens { width: 120px; height: 120px; overflow: visible; fill: none; stroke-linecap: round; }
  .cs-glass { transform-box: view-box; transform-origin: 60px 60px; animation: cs-look 3.6s ease-in-out infinite; }
  .cs-ring { fill: color-mix(in srgb, var(--accent) 14%, transparent); stroke: color-mix(in srgb, var(--muted) 80%, var(--text)); stroke-width: 6; }
  .cs-neck { stroke: var(--muted); stroke-width: 6; } .cs-grip { stroke: var(--accent); stroke-width: 13; }
  .cs-shine { stroke: #fff; stroke-width: 4; opacity: .75; stroke-dasharray: 26; animation: cs-shine 3.6s ease-in-out infinite; }
  @keyframes cs-look { 0%, 100% { transform: translate(0, 0) rotate(0); } 20% { transform: translate(-11px, -5px) rotate(-10deg); } 45% { transform: translate(4px, -12px) rotate(5deg); } 70% { transform: translate(12px, 3px) rotate(11deg); } 86% { transform: translate(3px, 7px) rotate(2deg); } }
  @keyframes cs-shine { 0%, 100% { stroke-dashoffset: 0; opacity: .75; } 45% { stroke-dashoffset: 16; opacity: .35; } 70% { stroke-dashoffset: -8; opacity: .95; } }
  @keyframes cs-in { from { opacity: 0; transform: translateX(-14px); } }
  @media (max-width: 880px) { .cs { width: 100%; z-index: 20; border-right: 0; } .cs-in input { font-size: 16px; } }
  @media (prefers-reduced-motion: reduce) { .cs, .cs-glass, .cs-shine { animation: none; } }
</style>
