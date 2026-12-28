<script lang="ts">
  // «Ответы», как в Telegram: чужие ответы на ваши комментарии к постам каналов. В каждом — цитата вашего комментария
  // с названием канала, сам ответ и «Открыть в обсуждении», который ведёт в комментарии к посту, к этому ответу.
  import { api } from '../lib/api';
  import { app } from '../lib/state.svelte';
  import { wt } from '../lib/w18n';
  import { fmtTime, fmtDate } from '../lib/format';
  import Avatar from '../components/Avatar.svelte';
  import { hid, picSrc, reveal } from './spoil.svelte';
  import { sand } from './spoiler-fx';
  import Icon from '../components/Icon.svelte';
  import { personName } from '../lib/deleted';
  import { parseRich, plainText, type RichNode } from './rich';
  import RepliesMedia from './RepliesMedia.svelte';
  let { bump = 0, onback, onopen, onuser, onread }: {
    bump?: number; onback: () => void; onopen: (ch: string, thread: number, comment: number) => void; onuser?: (id: number, ch: string) => void; onread?: () => void;
  } = $props();
  let showMedia = $state(false), muted = $state(false), muteBusy = $state(false);
  let items: any[] = $state([]), more = $state(false), busy = $state(false), err = $state(''), box: HTMLElement | undefined = $state(), loaded = $state(false);
  const label = (c: any) => (c ? (app.lang === 'uz' ? c.name_uz : c.name_ru) || c.name_ru : '');
  async function load(older = false) {
    if (busy) return;
    busy = true; err = '';
    try {
      const qs = older && items.length ? `?before=${items[0].id}` : '';
      const top = box ? box.scrollHeight - box.scrollTop : 0;
      const r = await api.get(`/api/chat/replies${qs}`);
      items = older ? [...r.messages, ...items] : r.messages; more = r.has_more; loaded = true; muted = !!r.muted;
      queueMicrotask(() => { if (!box) return; box.scrollTop = older ? box.scrollHeight - top : box.scrollHeight; });
      // открыли «Ответы» — всё прочитано
      const last = items.length ? items[items.length - 1].id : 0;
      if (!older && last > (r.last_read ?? 0)) { await api.post('/api/chat/replies/read', { last_id: last }).catch(() => {}); onread?.(); }
    } catch { err = wt('ch_err'); } finally { busy = false; }
  }
  $effect(() => { bump; void load(); });
  // кнопка внизу, как в Telegram: заглушить или включить уведомления об ответах
  async function toggleMute() {
    muteBusy = true;
    try { muted = (await api.put('/api/chat/replies/mute', { muted: !muted })).muted; } catch { err = wt('ch_err'); } finally { muteBusy = false; }
  }
  const filesOf = (m: any): any[] => m.files ?? (m.file ? [m.file] : []);
  const isImg = (f: any) => /^image\//.test(f.mime ?? '') && !f.as_doc;
  const dayKey = (iso: string) => new Date(iso).toDateString();
</script>

{#snippet txt(nodes: RichNode[])}{#each nodes as n}{#if n.t === 'url'}<a href={n.href} target="_blank" rel="noopener noreferrer">{n.s}</a>{:else if n.t === 'text' || n.t === 'mn' || n.t === 'code' || n.t === 'pre'}{n.s}{:else}{@render txt('c' in n ? n.c : [])}{/if}{/each}{/snippet}

<div class="rv">
  <div class="ch-head rv-head">
    <button class="ch-ib ch-back" type="button" title={wt('ch_back')} aria-label={wt('ch_back')} onclick={onback}><Icon name="back" /></button>
    <button type="button" class="rv-who-btn" title={wt('ch_shared_media')} onclick={() => (showMedia = true)}>
      <span class="rv-ava"><Icon name="reply" /></span>
      <span class="rv-ttl"><b>{wt('ch_replies')}</b><small>{wt('ch_replies_sub')}</small></span>
    </button>
    {#if muted}<span class="rv-mic" title={wt('ch_muted_forever')}><Icon name="mute" /></span>{/if}
  </div>
  <div class="rv-list" bind:this={box}>
    {#if more}<button type="button" class="rv-more" disabled={busy} onclick={() => load(true)}>{wt('ch_older')}</button>{/if}
    {#if err}<p class="rv-err" role="alert">{err}</p>{/if}
    {#each items as m, i (m.id)}
      {#if i === 0 || dayKey(items[i - 1].created_at) !== dayKey(m.created_at)}<div class="rv-day"><span>{fmtDate(m.created_at)}</span></div>{/if}
      <div class="rv-row">
        <button type="button" class="rv-av" aria-label={personName(m.author)} disabled={m.user_id == null} onclick={() => onuser?.(m.user_id, m.channel)}><Avatar u={{ id: m.user_id, name: m.author, avatar_v: m.avatar_v }} size={36} /></button>
        <div class="rv-bub">
          <button type="button" class="rv-who" disabled={m.user_id == null} onclick={() => onuser?.(m.user_id, m.channel)}>{personName(m.author)}</button>
          <button type="button" class="rv-quote" onclick={() => onopen(m.channel, m.thread_id, m.reply_to)}>
            <b><span>{personName(m.reply_author)}</span><Icon name="megaphone" inline /><span>{label(m.chat)}</span></b>
            <span>{plainText(m.reply_quote || m.reply_body || '') || wt('ch_pv_file')}</span>
          </button>
          {#if m.file?.voice}<div class="rv-body"><Icon name="mic" inline /> {wt('ch_pv_voice')}</div>
          {:else}{#each filesOf(m) as f (f.id)}
            {#if isImg(f)}{#if hid(f)}<button type="button" class="ch-img-open spoil" use:sand={true} aria-label={wt('ch_spoil_open')} onclick={() => reveal(filesOf(m))}><img class="rv-img" src={picSrc(f, 'm')} alt="" loading="lazy" /></button>{:else}<img class="rv-img" src="/api/chat/file/{f.id}?s=m" alt={f.name} loading="lazy" />{/if}
            {:else}<div class="rv-body"><Icon name="file" inline /> {f.name}</div>{/if}
          {/each}{/if}
          {#if m.body}<div class="rv-body">{@render txt(parseRich(String(m.body)))}<time>{fmtTime(m.created_at)}</time></div>
          {:else}<div class="rv-body rv-tonly"><time>{fmtTime(m.created_at)}</time></div>{/if}
          <button type="button" class="rv-go" onclick={() => onopen(m.channel, m.thread_id, m.id)}><Icon name="chat" inline /><span>{wt('ch_view_in_chat')}</span><Icon name="chev" inline /></button>
        </div>
      </div>
    {:else}
      {#if loaded && !err}<div class="rv-empty"><span class="rv-ava big"><Icon name="reply" /></span><p>{wt('ch_replies_empty')}</p></div>{/if}
    {/each}
  </div>
  <button type="button" class="rv-mute" disabled={muteBusy || !loaded} onclick={toggleMute}>{muted ? wt('ch_unmute') : wt('ch_mute')}</button>
</div>
{#if showMedia}<RepliesMedia onclose={() => (showMedia = false)} {onopen} />{/if}

<style>
  .rv { flex: 1; display: flex; flex-direction: column; min-height: 0; }
  .rv-head { gap: 10px; }
  .rv-ava { width: 40px; height: 40px; flex: none; border-radius: 50%; display: grid; place-items: center; color: #fff; font-size: 19px; background: linear-gradient(160deg, #5aa9f0, #3a7fd5); }
  .rv-ava :global(svg) { stroke: #fff; fill: none; }
  .rv-who-btn { flex: 1; min-width: 0; display: flex; align-items: center; gap: 10px; border: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; padding: 2px 6px; border-radius: 10px; }
  .rv-who-btn:hover { background: var(--card-2); }
  .rv-mic { color: var(--muted); display: grid; place-items: center; padding: 0 8px; }
  .rv-mute { flex: none; height: 52px; border: 0; border-top: 1px solid var(--border); background: var(--card); color: var(--accent-ink, var(--accent)); font: inherit; font-weight: 600; font-size: 14px; letter-spacing: .3px; text-transform: uppercase; cursor: pointer; }
  .rv-mute:hover { background: var(--card-2); }
  .rv-mute:disabled { opacity: .6; cursor: default; }
  .rv-ava.big { width: 72px; height: 72px; font-size: 32px; }
  .rv-ttl { display: flex; flex-direction: column; line-height: 1.25; min-width: 0; }
  .rv-ttl b { font-size: 15px; } .rv-ttl small { font-size: 12.5px; color: var(--muted); }
  .rv-list { flex: 1; min-height: 0; overflow-y: auto; padding: 14px 18px; display: flex; flex-direction: column; gap: 8px; }
  .rv-list::before { content: ''; flex: 1 1 auto; }
  .rv-day { display: flex; justify-content: center; margin: 6px 0; }
  .rv-day span { font-size: 12px; color: var(--muted); background: var(--card); border: 1px solid var(--border); padding: 3px 12px; border-radius: 99px; }
  .rv-row { display: flex; gap: 8px; align-items: flex-end; max-width: min(520px, 92%); }
  .rv-av { border: 0; padding: 0; background: none; border-radius: 50%; cursor: pointer; flex: none; display: grid; }
  .rv-bub { min-width: 0; flex: 1; background: var(--card); border: 1px solid var(--border); border-radius: 14px 14px 14px 4px; padding: 6px 12px 0; display: flex; flex-direction: column; overflow: hidden; }
  .rv-who { align-self: flex-start; border: 0; padding: 0; background: none; font: inherit; font-size: 13px; font-weight: 700; color: var(--accent-ink, var(--accent)); cursor: pointer; }
  .rv-quote { display: flex; flex-direction: column; gap: 1px; text-align: left; border: 0; border-left: 3px solid var(--accent); background: color-mix(in srgb, var(--accent) 10%, transparent); border-radius: 4px; padding: 3px 8px; margin: 4px 0; font: inherit; font-size: 12.5px; color: inherit; cursor: pointer; min-width: 0; }
  .rv-quote b { display: flex; align-items: center; gap: 5px; color: var(--accent-ink, var(--accent)); min-width: 0; }
  .rv-quote b span:last-child, .rv-quote > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
  .rv-quote > span { color: var(--muted); }
  .rv-body { font-size: 14px; white-space: pre-wrap; overflow-wrap: anywhere; padding-bottom: 6px; }
  .rv-body time { float: right; margin: 6px 0 -4px 10px; font-size: 11px; color: var(--muted); }
  .rv-tonly { display: flex; justify-content: flex-end; }
  .rv-img { display: block; max-width: 100%; max-height: 260px; border-radius: 10px; margin: 4px 0; }
  .rv-go { display: flex; align-items: center; gap: 10px; margin: 0 -12px; padding: 9px 12px; border: 0; border-top: 1px solid var(--border); background: none; color: var(--accent-ink, var(--accent)); font: inherit; font-size: 13.5px; cursor: pointer; text-align: left; }
  .rv-go span { flex: 1; }
  .rv-go:hover { background: var(--card-2); }
  .rv-more { align-self: center; border: 0; background: none; color: var(--accent-ink, var(--accent)); font: inherit; font-size: 13px; cursor: pointer; padding: 6px 12px; }
  .rv-err { color: #e5484d; font-size: 13px; text-align: center; }
  .rv-empty { margin: auto; display: flex; flex-direction: column; align-items: center; gap: 12px; text-align: center; color: var(--muted); max-width: 300px; font-size: 13.5px; }
</style>
