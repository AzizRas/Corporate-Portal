<script lang="ts">
  // Комментарии к посту канала (как в Telegram): пост сверху, обсуждение под ним, поле ответа. Обновляется по событиям потока чата.
  import { api } from '../lib/api';
  import { app } from '../lib/state.svelte';
  import { wt } from '../lib/w18n';
  import { fmtTime, fmtDate } from '../lib/format';
  import Avatar from '../components/Avatar.svelte';
  import Icon from '../components/Icon.svelte';
  import { parseRich, plainText, type RichNode } from './rich';
  let { channel, postId, bump, onclose, onerror }: { channel: string; postId: number; bump: number; onclose: () => void; onerror: (e: unknown) => string } = $props();
  let post: any = $state(null), comments: any[] = $state([]), canMod = $state(false), text = $state(''), busy = $state(false), err = $state(''), replyTo: any = $state(null);
  let box: HTMLElement | undefined = $state(), ta: HTMLTextAreaElement | undefined = $state();
  async function load(scroll = false) {
    try {
      const r = await api.get(`/api/chat/message/${postId}/comments`);
      post = r.post; comments = r.comments; canMod = r.can_moderate; err = '';
      if (scroll) queueMicrotask(() => { if (box) box.scrollTop = box.scrollHeight; });
    } catch { err = wt('ch_err'); }
  }
  $effect(() => { postId; void load(true); });
  $effect(() => { if (bump) void load(box ? box.scrollHeight - box.scrollTop - box.clientHeight < 80 : false); });
  async function send() {
    const b = text.trim();
    if (!b || busy || !post) return;
    busy = true; err = '';
    try {
      await api.post(`/api/chat/${encodeURIComponent(channel)}`, { body: b, thread_id: postId, reply_to: replyTo?.id });
      text = ''; replyTo = null; await load(true);
    } catch (e) { err = onerror(e); } finally { busy = false; ta?.focus(); }
  }
  async function del(m: any) {
    try { await api.post('/api/chat/messages/delete', { ids: [m.id], scope: 'all' }); comments = comments.filter((x) => x.id !== m.id); }
    catch (e) { err = onerror(e); }
  }
  const mine = (m: any) => m.user_id === app.user?.id;
  const firstWord = (n: string) => n.split(/\s+/)[0];
  // как в Telegram: поле ввода сразу в фокусе, свои — справа без аватара, имя у первого в серии, аватар у последнего
  $effect(() => { if (ta) queueMicrotask(() => ta?.focus()); });
  const same = (a: any, b: any) => a && b && a.user_id === b.user_id && Math.abs(new Date(b.created_at).getTime() - new Date(a.created_at).getTime()) < 5 * 60_000;
  let menu: { m: any; x: number; y: number } | null = $state(null);
  function openMenu(e: MouseEvent, m: any) {
    e.preventDefault();
    menu = { m, x: Math.min(e.clientX, window.innerWidth - 200), y: Math.min(e.clientY, window.innerHeight - 150) };
  }
  async function copy(m: any) { menu = null; try { await navigator.clipboard.writeText(plainText(m.body ?? '')); } catch { /* нет доступа */ } }
  function reply(m: any) { menu = null; replyTo = m; ta?.focus(); }
</script>

{#snippet txt(nodes: RichNode[])}{#each nodes as n}{#if n.t === 'url'}<a href={n.href} target="_blank" rel="noopener noreferrer">{n.s}</a>{:else if n.t === 'text' || n.t === 'mn' || n.t === 'code' || n.t === 'pre'}{n.s}{:else}{@render txt('c' in n ? n.c : [])}{/if}{/each}{/snippet}

<svelte:window onkeydown={(e) => { if (e.key === 'Escape' && menu) { menu = null; e.stopPropagation(); } }} />
<div class="tp" role="dialog" aria-label={wt('ch_comments')}>
  <div class="tp-head">
    <button type="button" class="ch-ib" aria-label={wt('ch_back')} onclick={onclose}><Icon name="back" /></button>
    <b>{wt('ch_comments_n', { n: comments.length })}</b>
  </div>
  <div class="tp-list" bind:this={box}>
    {#if post}
      <div class="tp-post">
        <div class="tp-who"><b>{post.author}</b></div>
        <div class="tp-body">{#if post.poll}{post.poll.question}{:else}{@render txt(parseRich(String(post.body ?? '')))}{/if}{#if post.file}<small class="tp-file">{post.file.name}</small>{/if}</div>
        <time class="tp-t">{fmtDate(post.created_at)} {fmtTime(post.created_at)}</time>
      </div>
      <div class="tp-start"><span>{comments.length ? wt('ch_comments_start') : wt('ch_comments_none')}</span></div>
    {/if}
    {#each comments as m, i (m.id)}
      {@const first = !same(comments[i - 1], m)}
      {@const last = !same(m, comments[i + 1])}
      <div class="tp-c" class:me={mine(m)} class:first class:last role="article" oncontextmenu={(e) => openMenu(e, m)}>
        {#if !mine(m)}{#if last}<Avatar u={{ id: m.user_id, name: m.author, avatar_v: m.avatar_v }} size={34} />{:else}<span class="tp-sp"></span>{/if}{/if}
        <div class="tp-bub">
          {#if first && !mine(m)}<div class="tp-who"><b>{m.author}</b></div>{/if}
          {#if m.reply_to && m.reply_author}<div class="tp-quote"><b>{m.reply_author}</b><span>{plainText(m.reply_body ?? '')}</span></div>{/if}
          <div class="tp-body">{@render txt(parseRich(String(m.body ?? '')))}<time class="tp-t">{fmtTime(m.created_at)}</time></div>
          <button type="button" class="tp-rbtn" title={wt('ch_reply_short')} aria-label={wt('ch_reply_short')} onclick={() => reply(m)}>↩</button>
        </div>
      </div>
    {/each}
  </div>
  {#if err}<div class="tp-err" role="alert">{err}</div>{/if}
  {#if replyTo}<div class="tp-rep"><span class="tp-rep-ic">↩</span><span class="tp-rep-t"><b>{wt('ch_reply_to', { n: firstWord(replyTo.author) })}</b><small>{plainText(replyTo.body ?? '')}</small></span><button type="button" class="ch-ib" aria-label={wt('ch_close')} onclick={() => (replyTo = null)}><Icon name="close" /></button></div>{/if}
  <div class="tp-in">
    <textarea bind:this={ta} bind:value={text} rows="1" maxlength="4096" placeholder={wt('ch_comment_ph')} onkeydown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(); } if (e.key === 'Escape' && replyTo) { replyTo = null; e.stopPropagation(); } }}></textarea>
    <button type="button" class="tp-send" disabled={busy || !text.trim()} aria-label={wt('ch_send')} onclick={send}><Icon name="send" /></button>
  </div>
</div>
{#if menu}
  {@const m = menu.m}
  <div class="tp-back" role="presentation" onclick={() => (menu = null)} oncontextmenu={(e) => { e.preventDefault(); menu = null; }}></div>
  <div class="tp-menu" role="menu" style:left="{menu.x}px" style:top="{menu.y}px">
    <button type="button" role="menuitem" onclick={() => reply(m)}>↩ <span>{wt('ch_reply_short')}</span></button>
    <button type="button" role="menuitem" onclick={() => copy(m)}>▢ <span>{wt('ch_copy_text')}</span></button>
    {#if mine(m) || canMod}<button type="button" role="menuitem" class="danger" onclick={() => { menu = null; void del(m); }}>▤ <span>{wt('ch_delete')}</span></button>{/if}
  </div>
{/if}

<style>
  .tp { position: absolute; inset: 0; z-index: 26; display: flex; flex-direction: column; background: var(--card); }
  .tp-head { display: flex; align-items: center; gap: 10px; padding: 10px 14px; border-bottom: 1px solid var(--border); font-size: 16px; }
  .tp-list { flex: 1; overflow-y: auto; padding: 14px 18px; display: flex; flex-direction: column; gap: 2px; background: color-mix(in srgb, var(--card-2) 40%, var(--card)); }
  .tp-list::before { content: ''; flex: 1 1 auto; }
  .tp-post { align-self: flex-start; max-width: min(560px, 90%); border: 1px solid var(--border); background: var(--card); border-radius: 14px; padding: 8px 14px 6px; display: flex; flex-direction: column; }
  .tp-start { display: flex; justify-content: center; margin: 12px 0 8px; }
  .tp-start span { font-size: 12px; color: var(--muted); background: var(--card); border: 1px solid var(--border); padding: 3px 12px; border-radius: 99px; }
  .tp-c { display: flex; gap: 8px; align-items: flex-end; max-width: min(560px, 86%); }
  .tp-c.first { margin-top: 6px; }
  .tp-c.me { align-self: flex-end; }
  .tp-sp { width: 34px; flex: none; }
  .tp-bub { position: relative; min-width: 0; background: var(--card); border: 1px solid var(--border); border-radius: 14px; padding: 6px 12px 5px; }
  .tp-c.last:not(.me) .tp-bub { border-bottom-left-radius: 4px; }
  .tp-c.me .tp-bub { background: linear-gradient(165deg, color-mix(in srgb, var(--accent) 34%, var(--card)), color-mix(in srgb, #7c5cff 34%, var(--card))) fixed; border-color: transparent; }
  .tp-c.me.last .tp-bub { border-bottom-right-radius: 4px; }
  .tp-who { font-size: 13px; }
  .tp-who b { color: var(--accent-ink, var(--accent)); }
  .tp-body { font-size: 14px; white-space: pre-wrap; overflow-wrap: anywhere; }
  .tp-t { float: right; margin: 6px 0 -4px 10px; font-size: 11px; color: var(--muted); }
  .tp-post .tp-t { align-self: flex-end; float: none; margin: 2px 0 0; }
  .tp-file { color: var(--muted); display: block; }
  .tp-quote { display: flex; flex-direction: column; font-size: 12.5px; border-left: 3px solid var(--accent); background: color-mix(in srgb, var(--accent) 10%, transparent); border-radius: 4px; padding: 2px 8px; margin: 2px 0 4px; max-width: 320px; }
  .tp-quote b { color: var(--accent-ink, var(--accent)); }
  .tp-quote span { color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  /* «Ответить» — кружок в верхнем углу пузыря при наведении, как в Telegram */
  .tp-rbtn { position: absolute; top: -10px; right: -12px; width: 26px; height: 26px; border-radius: 50%; border: 1px solid var(--border); background: var(--card); color: var(--muted); font-size: 13px; cursor: pointer; display: none; place-items: center; box-shadow: 0 2px 6px rgba(0,0,0,.25); }
  .tp-c.me .tp-rbtn { right: auto; left: -12px; }
  .tp-c:hover .tp-rbtn { display: grid; }
  .tp-rbtn:hover { color: var(--accent); }
  .tp-err { color: #e5484d; font-size: 13px; padding: 4px 16px; }
  .tp-rep { display: flex; align-items: center; gap: 10px; padding: 6px 12px 0 18px; font-size: 13px; }
  .tp-rep-ic { color: var(--accent); font-size: 18px; }
  .tp-rep-t { flex: 1; min-width: 0; display: flex; flex-direction: column; border-left: 2px solid var(--accent); padding-left: 8px; }
  .tp-rep-t b { color: var(--accent-ink, var(--accent)); font-size: 12.5px; }
  .tp-rep-t small { color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .tp-in { display: flex; gap: 8px; padding: 10px 14px; border-top: 1px solid var(--border); align-items: center; }
  .tp-in textarea { flex: 1; min-height: 42px; max-height: 120px; padding: 10px 14px; border-radius: 21px; resize: none; background: var(--card-2); border: 1px solid var(--border); font-size: 14px; }
  .tp-send { width: 42px; height: 42px; border: 0; border-radius: 50%; background: none; color: var(--accent); display: grid; place-items: center; cursor: pointer; font-size: 20px; }
  .tp-send:disabled { color: var(--muted); cursor: default; }
  .tp-back { position: fixed; inset: 0; z-index: 60; }
  .tp-menu { position: fixed; z-index: 61; min-width: 180px; padding: 6px; border-radius: 12px; background: var(--card); border: 1px solid var(--border); box-shadow: 0 12px 30px rgba(0,0,0,.35); display: flex; flex-direction: column; }
  .tp-menu button { display: flex; gap: 12px; align-items: center; padding: 8px 12px; border: 0; background: none; color: inherit; font: inherit; font-size: 14px; border-radius: 8px; cursor: pointer; text-align: left; }
  .tp-menu button:hover { background: var(--card-2); }
  .tp-menu .danger { color: #ef4444; }
</style>
