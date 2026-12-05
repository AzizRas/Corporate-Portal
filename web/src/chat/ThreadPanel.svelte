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
</script>

{#snippet txt(nodes: RichNode[])}{#each nodes as n}{#if n.t === 'url'}<a href={n.href} target="_blank" rel="noopener noreferrer">{n.s}</a>{:else if n.t === 'text' || n.t === 'mn' || n.t === 'code' || n.t === 'pre'}{n.s}{:else}{@render txt('c' in n ? n.c : [])}{/if}{/each}{/snippet}

<div class="tp" role="dialog" aria-label={wt('ch_comments')}>
  <div class="tp-head">
    <button type="button" class="ch-ib" aria-label={wt('ch_back')} onclick={onclose}><Icon name="back" /></button>
    <b>{wt('ch_comments_n', { n: comments.length })}</b>
  </div>
  <div class="tp-list" bind:this={box}>
    {#if post}
      <div class="tp-post">
        <div class="tp-who"><b>{post.author}</b><time>{fmtDate(post.created_at)} {fmtTime(post.created_at)}</time></div>
        <div class="tp-body">{#if post.poll}{post.poll.question}{:else}{@render txt(parseRich(String(post.body ?? '')))}{/if}{#if post.file}<small class="tp-file">{post.file.name}</small>{/if}</div>
      </div>
      <div class="tp-start">{comments.length ? wt('ch_comments_start') : wt('ch_comments_none')}</div>
    {/if}
    {#each comments as m (m.id)}
      <div class="tp-c" class:me={mine(m)}>
        <Avatar u={{ id: m.user_id, name: m.author, avatar_v: m.avatar_v }} size={32} />
        <div class="tp-bub">
          <div class="tp-who"><b>{m.author}</b><time>{fmtTime(m.created_at)}</time></div>
          {#if m.reply_to && m.reply_author}<div class="tp-quote"><b>{m.reply_author}</b> {plainText(m.reply_body ?? '')}</div>{/if}
          <div class="tp-body">{@render txt(parseRich(String(m.body ?? '')))}</div>
          <div class="tp-acts">
            <button type="button" onclick={() => { replyTo = m; ta?.focus(); }}>{wt('ch_reply_short')}</button>
            {#if mine(m) || canMod}<button type="button" onclick={() => del(m)}>{wt('ch_delete')}</button>{/if}
          </div>
        </div>
      </div>
    {/each}
  </div>
  {#if err}<div class="tp-err" role="alert">{err}</div>{/if}
  {#if replyTo}<div class="tp-rep"><span>{wt('ch_reply_to', { n: firstWord(replyTo.author) })}: {plainText(replyTo.body ?? '')}</span><button type="button" class="ch-ib" aria-label={wt('ch_close')} onclick={() => (replyTo = null)}><Icon name="close" /></button></div>{/if}
  <div class="tp-in">
    <textarea bind:this={ta} bind:value={text} rows="1" maxlength="4096" placeholder={wt('ch_comment_ph')} onkeydown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(); } }}></textarea>
    <button type="button" class="btn grad" disabled={busy || !text.trim()} aria-label={wt('ch_send')} onclick={send}><Icon name="send" /></button>
  </div>
</div>

<style>
  .tp { position: absolute; inset: 0; z-index: 26; display: flex; flex-direction: column; background: var(--card); }
  .tp-head { display: flex; align-items: center; gap: 10px; padding: 10px 14px; border-bottom: 1px solid var(--border); font-size: 16px; }
  .tp-list { flex: 1; overflow-y: auto; padding: 12px 16px; display: flex; flex-direction: column; gap: 10px; }
  .tp-post { border: 1px solid var(--border); background: var(--card-2); border-radius: 14px; padding: 10px 14px; }
  .tp-start { text-align: center; font-size: 12.5px; color: var(--muted); margin: 4px 0; }
  .tp-c { display: flex; gap: 8px; align-items: flex-start; }
  .tp-bub { min-width: 0; max-width: min(520px, 86%); background: var(--card-2); border-radius: 14px; padding: 7px 12px; }
  .tp-c.me .tp-bub { background: color-mix(in srgb, var(--accent) 16%, var(--card-2)); }
  .tp-who { display: flex; gap: 8px; align-items: baseline; font-size: 13px; }
  .tp-who b { color: var(--accent-ink, var(--accent)); }
  .tp-who time { color: var(--muted); font-size: 11.5px; margin-left: auto; }
  .tp-body { font-size: 14px; white-space: pre-wrap; overflow-wrap: anywhere; display: flex; flex-direction: column; gap: 4px; }
  .tp-file { color: var(--muted); }
  .tp-quote { font-size: 12.5px; border-left: 2px solid var(--accent); padding-left: 8px; margin: 3px 0; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .tp-acts { display: flex; gap: 12px; margin-top: 2px; }
  .tp-acts button { border: 0; background: none; padding: 0; color: var(--muted); font: inherit; font-size: 12px; cursor: pointer; }
  .tp-acts button:hover { color: var(--text); }
  .tp-err { color: #e5484d; font-size: 13px; padding: 4px 16px; }
  .tp-rep { display: flex; align-items: center; gap: 6px; padding: 4px 12px 0 16px; font-size: 12.5px; color: var(--muted); }
  .tp-rep span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .tp-in { display: flex; gap: 8px; padding: 10px 14px; border-top: 1px solid var(--border); align-items: center; }
  .tp-in textarea { flex: 1; min-height: 42px; max-height: 120px; padding: 10px 14px; border-radius: 21px; resize: none; background: var(--card-2); border: 1px solid var(--border); font-size: 14px; }
  .tp-in .btn { width: 42px; height: 42px; padding: 0; border-radius: 50%; display: grid; place-items: center; }
  .tp-in .btn :global(svg) { width: 18px; height: 18px; }
</style>
