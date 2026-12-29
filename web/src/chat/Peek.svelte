<script lang="ts">
  // Быстрый просмотр чата из списка (Alt + щелчок), как в Telegram: последние сообщения без открытия чата. Прочитанным чат не становится (peek=1 на сервере).
  // Только чтение: нажатие на сообщение открывает чат, на шапку — карточку человека или группы, чат остаётся непрочитанным. Фото, цитаты и реакции — inert: щелчок по ним попадает в само сообщение.
  import { onMount, tick, untrack } from 'svelte';
  import { api } from '../lib/api';
  import { app, go } from '../lib/state.svelte';
  import { wt } from '../lib/w18n';
  import { st } from '../lib/s18n';
  import { dtf } from '../lib/dtf';
  import { fmtTime } from '../lib/format';
  import { dayTitle } from '../lib/cal';
  import { personName } from '../lib/deleted';
  import { useLive } from '../lib/live.svelte';
  import { menuLock } from '../lib/menu-lock';
  import Avatar from '../components/Avatar.svelte';
  import ErrorState from '../components/ErrorState.svelte';
  import Icon from '../components/Icon.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import ChatAva from './ChatAva.svelte';
  import Quote from './Quote.svelte';
  import { albumRows } from './album';
  import { brief, isVisual, miniBg, nameColor, photoBox } from './media-kind';
  import { parseRich, type RichNode } from './rich';
  import { picSrc } from './spoil.svelte';
  import { sand, sandText } from './spoiler-fx';
  import { stickerSvg } from './stickers';
  import { sysText } from './sys';

  let { c, name, sub = '', note = '', x, y, unread, people, onclose, onopen, oninfo, onread, onunread }: {
    c: any; name: string; /** «в сети», число участников */ sub?: string; /** последнее событие по заявке в чате региона: его нет среди сообщений */ note?: string;
    x: number; y: number; /** сколько непрочитанных; помеченный вручную — 1 */ unread: number; people: any[];
    onclose: () => void; /** чат открыли из окна */ onopen: () => void; /** карточка человека или сведения о группе */ oninfo: () => void; onread: () => void; onunread: () => void;
  } = $props();
  const id = untrack(() => c.id as string), url = `/api/chat/${encodeURIComponent(id)}`;
  // непрочитанные видны целиком, если их не слишком много
  const first = Math.min(200, untrack(() => unread) + 30);
  let msgs: any[] = $state([]), readers: any[] = $state([]), more = $state(false), ready = $state(false), failed: unknown = $state(null), lastRead = $state(0);
  let dlg: HTMLDialogElement | undefined = $state(), box: HTMLDivElement | undefined = $state(), inner: HTMLDivElement | undefined = $state();
  let vw = $state(window.innerWidth), vh = $state(window.innerHeight);
  let gone = false, busy = false, seq = 0, stick = true, soon: ReturnType<typeof setTimeout> | undefined;

  const GAP = 12;
  const w = $derived(Math.min(440, vw - 2 * GAP)), h = $derived(Math.min(580, vh - 2 * GAP));
  const left = $derived(Math.max(GAP, Math.min(x, vw - w - GAP))), top = $derived(Math.max(GAP, Math.min(y - 40, vh - h - GAP)));

  /** Последние сообщения: при открытии и после каждого события чата. Подгруженную выше историю не трогаем. */
  async function load() {
    const my = ++seq;
    try {
      const r = await api.get(`${url}?peek=1&limit=${first}`);
      if (gone || my !== seq) return;
      const from = r.messages[0]?.id;
      const older = ready && r.has_more && from ? msgs.filter((m) => m.id < from) : [];
      if (!older.length) more = !!r.has_more;
      msgs = [...older, ...r.messages]; readers = r.readers ?? []; failed = null;
      if (ready) return;
      lastRead = Number(r.last_read ?? 0); ready = true;
      await tick();
      const line = box?.querySelector<HTMLElement>('.ch-unread');
      if (line && box) { box.scrollTop = line.offsetTop - box.offsetTop - 40; onScroll(); } else down();
    } catch (e: any) {
      if (gone || my !== seq) return;
      if (e?.status === 403 || e?.code === 'forbidden') onclose();   // из чата исключили, пока окно открыто
      else if (!ready) failed = e;
    }
  }
  async function loadOlder() {
    if (busy || !more || !box || !msgs.length) return;
    busy = true;
    try {
      const r = await api.get(`${url}?peek=1&before=${msgs[0].id}&limit=50`);
      if (gone || !box) return;
      const was = box.scrollHeight - box.scrollTop;
      msgs = [...r.messages.filter((m: any) => m.id < msgs[0].id), ...msgs]; more = !!r.has_more;
      await tick();
      if (box) box.scrollTop = box.scrollHeight - was;   // то, что читали, остаётся на месте
    } catch { /* нет связи: повторится при следующей прокрутке */ }
    finally { busy = false; }
  }
  const down = () => { if (box) box.scrollTop = box.scrollHeight; };
  function onScroll() {
    if (!box || !ready) return;
    stick = box.scrollHeight - box.scrollTop - box.clientHeight < 60;
    if (box.scrollTop < 200) void loadOlder();
  }
  // догрузились фото или пришло сообщение: если были внизу — остаёмся внизу
  $effect(() => {
    if (!inner) return;
    const ro = new ResizeObserver(() => { if (stick && ready) down(); });
    ro.observe(inner);
    return () => ro.disconnect();
  });
  useLive('chat', (ev) => {
    if (ev.type !== 'resync' && (ev.channel !== id || ev.thread_id || ev.type === 'typing' || ev.type === 'list')) return;
    clearTimeout(soon); soon = setTimeout(() => void load(), 200);
  });

  onMount(() => {
    const back = document.activeElement as HTMLElement | null;
    dlg!.showModal(); box?.focus({ preventScroll: true });
    void load();
    return () => { gone = true; clearTimeout(soon); if (back?.isConnected) back.focus({ preventScroll: true }); };
  });

  // Esc закрывает только это окно: дальше по странице нажатие не идёт, иначе закрылся бы и поиск или сам чат
  function onKey(e: KeyboardEvent) { if (e.key !== 'Escape' || e.isComposing) return; e.preventDefault(); e.stopPropagation(); onclose(); }
  // мимо окна — если там и нажали, и отпустили: выделение текста, законченное снаружи, окно не закрывает
  let pressedOut = false;
  const out = (e: Event) => e.target === dlg;

  function open(msg: number) { onopen(); go(`/chat/${encodeURIComponent(id)}?message=${msg}`); }
  function onMsg(e: MouseEvent, m: any) {
    if ((e.target as Element).closest('a, .ch-spoiler') || !getSelection()?.isCollapsed) return;
    open(m.id);
  }

  const byId = $derived(new Map(people.map((p) => [p.id, p])));
  const isChan = $derived(c.kind === 'channel'), noWho = $derived(c.kind === 'dm' || c.kind === 'saved');
  const mine = (m: any) => m.user_id === app.user?.id;
  /** Пересланное в «Избранное» стоит слева от имени автора, как в самом чате. */
  const sf = (m: any) => c.kind === 'saved' && !!m.fwd_from;
  const right = (m: any) => mine(m) && !isChan && !sf(m);
  const dayKey = (iso: string) => dtf('en-CA', { timeZone: 'Asia/Tashkent' }).format(new Date(iso));
  const dayName = (iso: string) => { const d = dayKey(iso), t = dayKey(new Date().toISOString()); return d === t ? st('c_today') : dayTitle(d, t, app.lang === 'uz'); };
  const files = (m: any): any[] => m.files ?? (m.file ? [m.file] : []);
  const isImg = (f: any) => /^image\//.test(f?.mime ?? '') && !f?.as_doc;
  const visual = (m: any) => !m.sticker && !m.poll && !m.ariza && isVisual(files(m));
  const rich = (m: any) => parseRich(String(m.body ?? ''), (m.mentions ?? []).map((n: number) => byId.get(n)?.name).filter(Boolean).map((n: string) => '@' + n.replace(/\s+/g, ' ')));
  const seen = (m: any) => readers.some((r) => r.last_id >= m.id);
  const joined = (a: any, b: any) => !!a && !!b && !a.system && !b.system && a.user_id === b.user_id && !sf(a) && !sf(b) && !b.reply_to && dayKey(a.created_at) === dayKey(b.created_at);
  const unreadFrom = $derived(unread && ready ? msgs.find((m) => m.id > lastRead && !m.system && !mine(m))?.id ?? 0 : 0);
</script>

<svelte:window bind:innerWidth={vw} bind:innerHeight={vh} onkeydowncapture={onKey} onhashchange={onclose} />

{#snippet text(nodes: RichNode[])}{#each nodes as n}{#if n.t === 'text'}{n.s}{:else if n.t === 'url'}<a class="ch-link" href={n.href} target={n.href?.startsWith(location.origin) ? undefined : '_blank'} rel="noopener noreferrer">{n.s}</a>{:else if n.t === 'mn'}<span class="mn">{n.s}</span>{:else if n.t === 'code'}<code class="ch-code">{n.s}</code>{:else if n.t === 'pre'}<pre class="ch-pre">{n.s}</pre>{:else if n.t === 'b'}<b>{@render text(n.c)}</b>{:else if n.t === 'i'}<i>{@render text(n.c)}</i>{:else if n.t === 's'}<s>{@render text(n.c)}</s>{:else if n.t === 'spoiler'}<span class="ch-spoiler" role="button" tabindex="0" title={wt('ch_fmt_spoiler')} use:sandText>{@render text(n.c)}</span>{/if}{/each}{/snippet}

{#snippet meta(m: any, over = false)}
  <div class="ch-meta" class:over>
    {#if m.edited_at}<span class="ch-edited">{wt('ch_edited')}</span>{/if}<span>{fmtTime(m.created_at)}</span>
    {#if right(m) && c.kind !== 'saved'}<span class="tick" class:seen={seen(m)}><Icon name={seen(m) ? 'checks' : 'check'} inline /></span>{/if}
  </div>
{/snippet}

{#snippet media(m: any)}
  {@const fs = files(m)}
  {@const imgs = fs.filter(isImg)}
  {#if m.sticker}
    {#if typeof m.sticker !== 'string'}<img class="ch-sticker-img" src={m.sticker.file_path} alt={m.sticker.emoji || wt('ch_pv_sticker')} />
    {:else if /^p:\d+$/.test(m.sticker)}<img class="ch-sticker-img" src={`/api/stickers/${m.sticker.slice(2)}/file`} alt={wt('ch_pv_sticker')} />
    {:else}<div class="ch-sticker-img">{@html stickerSvg(m.sticker)}</div>{/if}
  {:else if visual(m)}
    <div class="ch-media">
      {#if imgs.length === 1}<button type="button" class="ch-img-open" class:spoil={imgs[0].spoiler} use:sand={!!imgs[0].spoiler} class:sized={!!imgs[0].w} style={[photoBox(imgs[0], !!m.body), miniBg(imgs[0])].filter(Boolean).join(';')}><img class="ch-img" src={picSrc(imgs[0], 'm', !!imgs[0].spoiler)} alt={imgs[0].name} /></button>
      {:else if imgs.length}<div class="ch-album">{#each albumRows(imgs) as row (row.from)}<div class="ch-arow" style={`aspect-ratio:${row.ratio}`}>{#each imgs.slice(row.from, row.from + row.ratios.length) as f, k (f.id)}<button type="button" class:spoil={f.spoiler} use:sand={!!f.spoiler} style={`flex:${row.ratios[k]} 1 0;${miniBg(f)}`}><img src={picSrc(f, 'm', !!f.spoiler)} alt={f.name} /></button>{/each}</div>{/each}</div>{/if}
      {#each fs.filter((f) => !isImg(f)) as f (f.id)}<span class="pk-kind"><Icon name="video" inline /><b>{wt('ch_pv_video')}</b></span>{/each}
      {#if !m.body}{@render meta(m, true)}{/if}
    </div>
  {:else if fs.length}{#each fs as f (f.id)}{@const b = brief({ file: f })}<span class="pk-kind"><Icon name={b.icon || 'clip'} inline /><b>{f.voice ? b.label : f.name}</b></span>{/each}
  {:else if m.poll}<span class="pk-kind"><Icon name="chart" inline /><b>{wt('ch_pv_poll')}: {m.poll.question ?? ''}</b></span>{/if}
{/snippet}

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<dialog bind:this={dlg} class="pk" aria-label={name} style:left="{left}px" style:top="{top}px" style:width="{w}px" style:height="{h}px" use:menuLock
  oncancel={(e) => { e.preventDefault(); onclose(); }} onpointerdown={(e) => (pressedOut = out(e))} onclick={(e) => { if (out(e) && pressedOut) onclose(); }} oncontextmenu={(e) => { if (out(e)) { e.preventDefault(); onclose(); } }}>
  <button type="button" class="pk-head" onclick={oninfo}>
    <ChatAva chan={c} size={42} /><span><b>{name}</b>{#if sub}<small class:on={c.kind === 'dm' && c.peer?.online}>{sub}</small>{/if}</span>
  </button>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div class="ch-list pk-list" bind:this={box} onscroll={onScroll} tabindex="0" role="log" aria-label={name}>
    <div class="pk-in" bind:this={inner}>
      {#if failed}<div class="pk-none"><ErrorState error={failed} retry={() => { failed = null; void load(); }} /></div>
      {:else if !ready}<Skeleton bubbles={6} />
      {:else}
        {#each msgs as m, i (m.id)}
          {@const prev = msgs[i - 1]}
          {@const cont = joined(prev, m)}
          {@const tail = !joined(m, msgs[i + 1])}
          {#if unreadFrom === m.id}<div class="ch-unread">{wt('ch_unread_line')}</div>{/if}
          {#if !prev || dayKey(prev.created_at) !== dayKey(m.created_at)}<span class="ch-day pk-day">{dayName(m.created_at)}</span>{/if}
          {#if m.system}<div class="ch-sys">{sysText(m.system, c.kind)}</div>
          {:else}
            <!-- svelte-ignore a11y_no_static_element_interactions -->
            <div class="ch-m" class:me={right(m)} class:post={isChan} class:cont class:tail onclick={(e) => onMsg(e, m)}>
              {#if !right(m) && !isChan && !noWho}{#if tail}<span class="ch-av"><Avatar u={{ id: m.user_id, name: m.author, avatar_v: m.avatar_v }} size={36} /></span>{:else}<span class="sp-av"></span>{/if}{/if}
              <div class="ch-bw">
                <div class="ch-bub" class:sticker-bubble={!!m.sticker} class:media={visual(m)} class:headless={!(m.reply_to && m.reply_author) && !m.fwd_from && (cont || mine(m) || isChan || noWho)} class:bare={visual(m) && !m.body}>
                  {#if !cont && !mine(m) && !isChan && !noWho}<div class="ch-who {nameColor(m.user_id)}"><span>{personName(m.author)}</span></div>{/if}
                  {#if sf(m)}<div class="ch-who"><span>{personName(m.fwd_from)}</span></div>{:else if m.fwd_from}<div class="ch-fwd">{wt('ch_fwd_from', { n: personName(m.fwd_from) })}</div>{/if}
                  {#if m.reply_to && m.reply_author}<div inert><Quote {m} onclick={() => {}} /></div>{/if}
                  <div inert>{@render media(m)}</div>
                  {#if m.body && !m.sticker && !m.poll}<div class="ch-body">{@render text(rich(m))}{@render meta(m)}</div>{:else if !visual(m)}{@render meta(m)}{/if}
                  {#if m.reactions?.length}<div class="ch-reactions" inert>{#each m.reactions as r (r.emoji)}<span class="ch-reaction-btn" class:mine={r.has_mine}><span>{r.emoji}</span><span>{r.count}</span></span>{/each}</div>{/if}
                </div>
              </div>
            </div>
          {/if}
        {:else}{#if !note}<p class="pk-none">{st('c_empty')}</p>{/if}{/each}
        {#if note}<div class="ch-sys">{note}</div>{/if}
      {/if}
    </div>
  </div>
  <button type="button" class="pk-foot" onclick={() => (unread ? onread() : onunread())}>{wt(unread ? 'ch_mark_read' : 'ch_mark_unread')}</button>
</dialog>

<style>
  .pk { position: fixed; margin: 0; padding: 0; max-width: none; max-height: none; border: 1px solid var(--border); border-radius: 14px; background: var(--card); color: var(--text); box-shadow: 0 18px 50px rgb(0 0 0 / .45); overflow: hidden; }
  .pk[open] { display: flex; flex-direction: column; } .pk::backdrop { background: none; }
  .pk-head { flex: none; display: flex; align-items: center; gap: 12px; padding: 9px 14px; border: 0; border-bottom: 1px solid var(--border); background: var(--card); color: inherit; font: inherit; text-align: left; cursor: pointer; } .pk-head:hover, .pk-foot:hover { background: var(--card-2); }
  .pk-head span { min-width: 0; } .pk-head b, .pk-head small { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .pk-head small { color: var(--muted); font-size: 13px; } .pk-head small.on { color: var(--online); }
  .pk-list { min-height: 0; padding: 10px 14px; outline: none; overscroll-behavior: contain; } .pk-list:focus-visible { box-shadow: inset 0 0 0 2px var(--accent); }
  .pk-in { display: flex; flex-direction: column; flex: none; } .pk-in > .ch-m { max-width: 90%; cursor: pointer; } .pk-day { cursor: default; }
  .pk-kind { display: flex; align-items: center; gap: 8px; padding: 4px 0; min-width: 0; } .pk-kind b { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 14.5px; } .pk-kind :global(svg) { flex: none; color: var(--accent-ink, var(--accent)); }
  .pk-none { margin: 40px 0; text-align: center; color: var(--muted); }
  .pk-foot { flex: none; min-height: 46px; padding: 0 14px; border: 0; border-top: 1px solid var(--border); background: var(--card); color: var(--accent-ink, var(--accent)); font: inherit; font-weight: 700; cursor: pointer; }
  .pk-head:focus-visible, .pk-foot:focus-visible { outline: 2px solid var(--accent); outline-offset: -3px; }
</style>
