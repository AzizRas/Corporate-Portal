<script lang="ts">
  // Комментарии к посту канала (как в Telegram): пост сверху, обсуждение под ним, поле ответа. Обновляется по событиям потока чата.
  import { api } from '../lib/api';
  import { app } from '../lib/state.svelte';
  import { wt } from '../lib/w18n';
  import { fmtTime, fmtDate } from '../lib/format';
  import Avatar from '../components/Avatar.svelte';
  import Icon from '../components/Icon.svelte';
  import { personName } from '../lib/deleted';
  import { parseRich, plainText, type RichNode } from './rich';
  import SendMedia from './SendMedia.svelte';
  import { FILE_ACCEPT, REFUSED, takeFiles, MAX_FILES, dropPending, mediaForms, pastedFiles, patchPending, toPending, type Pending, type SendOpts } from './send-media';
  import { hid, picSrc, reveal } from './spoil.svelte';
  import { sand, sandText } from './spoiler-fx';
  import Quote from './Quote.svelte';
  import ReplyBar from './ReplyBar.svelte';
  import EmojiPanel from './EmojiPanel.svelte';
  import { fitMenu } from '../lib/fit';
  import { portal } from '../lib/portal';
  import { menuLock } from '../lib/menu-lock';
  import VoicePlayer from './VoicePlayer.svelte';
  import MusicPlayer from './MusicPlayer.svelte';
  import { trackOf } from './music';
  import type { VoiceItem } from './voice.svelte';
  import { canRecord, startRecording, uploadWithProgress, type Recording } from './recorder';
  let { channel, postId, bump, focus = 0, onclose, onerror, onuser, onphotos }: { channel: string; postId: number; bump: number; focus?: number; onclose: () => void; onerror: (e: unknown) => string; onuser?: (id: number) => void; onphotos: (items: { url: string; name: string }[], index: number) => void } = $props();
  let post: any = $state(null), comments: any[] = $state([]), canMod = $state(false), text = $state(''), busy = $state(false), err = $state(''), replyTo: any = $state(null);
  let box: HTMLElement | undefined = $state(), ta: HTMLTextAreaElement | undefined = $state(), hit = $state(0), focused = 0;
  async function load(scroll = false) {
    try {
      const r = await api.get(`/api/chat/message/${postId}/comments`);
      post = r.post; comments = r.comments; canMod = r.can_moderate; err = '';
      if (scroll) queueMicrotask(() => { if (box) box.scrollTop = box.scrollHeight; });
      // пришли из «Ответов» или уведомления — показать нужный комментарий и подсветить его
      if (focus && focused !== focus && comments.some((x) => x.id === focus)) {
        focused = focus;
        setTimeout(() => { box?.querySelector(`[data-id="${focus}"]`)?.scrollIntoView({ block: 'center' }); hit = focus; setTimeout(() => (hit = 0), 2300); }, 0);
      }
    } catch { err = wt('ch_err'); }
  }
  function goto(id: number) {
    const el = box?.querySelector(`[data-id="${id}"]`);
    if (!el) return;
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    hit = 0; setTimeout(() => { hit = id; setTimeout(() => (hit = 0), 2300); }, 0);
  }
  $effect(() => { postId; focus; void load(true); });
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
  /* поле как в Telegram: скрепка, свой аватар, текст, смайлик и микрофон (при тексте — «Отправить») */
  let fileIn: HTMLInputElement | undefined = $state(), emojiOpen = $state(false), uploadPct = $state(-1);
  let rec: Recording | null = $state(null), recMs = $state(0), recTimer: ReturnType<typeof setInterval> | null = null;
  async function upload(fd: FormData) {
    fd.append('thread_id', String(postId));
    uploadPct = 0; err = '';
    try { await uploadWithProgress(`/api/chat/${encodeURIComponent(channel)}/upload`, fd, (p) => (uploadPct = p)); replyTo = null; await load(true); }
    catch (e: any) { err = wt(e?.status === 413 ? 'ch_too_big' : e?.code === 'network' ? 'ch_up_net' : 'ch_file_err'); } finally { uploadPct = -1; }
  }
  // то же окно отправки, что и в чате: подпись, правка фото, спойлер
  let pending: Pending[] = $state.raw([]);
  function addFiles(list: File[]) {
    const r = takeFiles(list, pending);
    err = r.why ? wt(REFUSED[r.why], { n: r.why === 'count' ? MAX_FILES : r.name }) : '';
    if (r.ok.length) pending = [...pending, ...r.ok.map(toPending)];
  }
  function clearPending() { dropPending(pending); pending = []; }
  function pickFiles() {
    const list = [...(fileIn?.files ?? [])];
    if (fileIn) fileIn.value = '';
    addFiles(list);
  }
  function onPaste(e: ClipboardEvent) { const files = pastedFiles(e); if (files.length) { e.preventDefault(); addFiles(files); } }
  async function sendMedia(o: SendOpts) {
    if (uploadPct >= 0 || !pending.length) return;
    const one = !o.group && pending.length > 1;
    for (const fd of mediaForms(pending, o, replyTo?.id)) {
      await upload(fd); if (err) return;
      if (one) { dropPending(pending.slice(0, 1)); pending = pending.slice(1); text = ''; }   // ушедшее повтор не отправит второй раз
    }
    clearPending(); text = ''; ta?.focus();
  }
  $effect(() => () => clearPending());
  async function startVoice() {
    if (rec) return;
    err = '';
    try { rec = await startRecording(); } catch { err = wt('ch_mic_denied'); return; }
    recMs = 0; recTimer = setInterval(() => { if (rec) recMs = rec.elapsed(); }, 100);
  }
  function stopTimer() { if (recTimer) clearInterval(recTimer); recTimer = null; }
  function cancelVoice() { rec?.cancel(); rec = null; stopTimer(); }
  async function sendVoice() {
    const r = rec; if (!r) return;
    rec = null; stopTimer();
    const res = await r.stop(); if (!res) return;
    const fd = new FormData();
    fd.append('voice', '1'); fd.append('duration_ms', String(res.duration_ms)); fd.append('waveform', res.waveform);
    if (replyTo) fd.append('reply_to', String(replyTo.id));
    fd.append('file', res.blob, `voice.${res.ext}`);
    await upload(fd);
  }
  $effect(() => () => { rec?.cancel(); stopTimer(); });
  function addEmoji(e: string) {
    const a = ta?.selectionStart ?? text.length, b = ta?.selectionEnd ?? text.length;
    text = text.slice(0, a) + e + text.slice(b);
    queueMicrotask(() => { ta?.focus(); ta?.setSelectionRange(a + e.length, a + e.length); });
  }
  function grow() { if (ta) { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 140) + 'px'; } }
  $effect(() => { text; queueMicrotask(grow); });
  const filesOf = (m: any): any[] => m.files ?? (m.file ? [m.file] : []);
  const isImg = (f: any) => /^image\//.test(f.mime ?? '') && !f.as_doc;
  // фото поста и комментариев листаются в том же окне, что и фото чата
  function openImage(id: number, files: any[]) {
    if (files.some((f) => f.id === id && hid(f))) { reveal(files); return; }
    const all = [post, ...comments].filter(Boolean).flatMap((m) => filesOf(m).filter((f) => isImg(f) && !hid(f)));
    onphotos(all.map((f) => ({ url: `/api/chat/file/${f.id}`, name: f.name })), Math.max(0, all.findIndex((f) => f.id === id)));
  }
  const voiceItem = (m: any): VoiceItem => ({ id: m.file.id, msgId: m.id, channel, author: personName(m.author), at: m.created_at, duration_ms: m.file.duration_ms, waveform: m.file.waveform });
  const voiceQueue = () => comments.filter((x) => x.file?.voice).map(voiceItem);
  const isSong = (f: any) => /^audio\//.test(f.mime ?? '') && !f.voice;
  const songItem = (m: any, f: any): VoiceItem => ({ id: f.id, msgId: m.id, channel, author: personName(m.author), at: m.created_at, duration_ms: f.duration_ms, music: trackOf(f.name) });
  const songQueue = () => [post, ...comments].filter(Boolean).flatMap((m) => filesOf(m).filter(isSong).map((f) => songItem(m, f)));
  const sizeL = (n: number) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} МБ` : `${Math.max(1, Math.round(n / 1024))} КБ`);
  const mmss = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
  const views = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M` : n >= 1e4 ? `${(n / 1e3).toFixed(1).replace(/\.0$/, '')}K` : String(n));
  async function del(m: any) {
    try { await api.post('/api/chat/messages/delete', { ids: [m.id], scope: 'all' }); comments = comments.filter((x) => x.id !== m.id); }
    catch (e) { err = onerror(e); }
  }
  const mine = (m: any) => m.user_id === app.user?.id;
  const firstWord = (n: string) => n.split(/\s+/)[0];
  // как в Telegram: поле ввода сразу в фокусе, свои — справа без аватара, имя у первого в серии, аватар у последнего;
  // у своих — галочка: одна, пока никто не открыл обсуждение после комментария, две — когда прочитали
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

{#snippet media(m: any)}
  {#if m.file?.voice}<VoicePlayer file={m.file} item={voiceItem(m)} queue={voiceQueue} />
  {:else}{#each filesOf(m) as f (f.id)}
    {#if isImg(f)}<button type="button" class="tp-img" class:spoil={hid(f)} use:sand={hid(f)} aria-label={hid(f) ? wt('ch_spoil_open') : f.name} onclick={() => openImage(f.id, filesOf(m))}><img src={picSrc(f, 'm')} alt={f.name} loading="lazy" /></button>
    {:else if hid(f)}<button type="button" class="ch-vid-spoil spoil" use:sand={true} aria-label={wt('ch_spoil_open')} onclick={() => reveal(filesOf(m))}><Icon name="video" /></button>
    {:else if /^video\//.test(f.mime ?? '') && !f.as_doc}<video class="tp-video" src="/api/chat/file/{f.id}" controls preload="metadata"><track kind="captions" /></video>
    {:else if isSong(f)}<MusicPlayer file={f} item={songItem(m, f)} queue={songQueue} size={sizeL(f.size)} />
    {:else}<a class="tp-doc" href="/api/chat/file/{f.id}" download={f.name}><span class="tp-doc-ic"><Icon name="file" inline /></span><span>{f.name}</span></a>{/if}
  {/each}{/if}
{/snippet}

{#snippet txt(nodes: RichNode[])}{#each nodes as n}{#if n.t === 'url'}<a href={n.href} target="_blank" rel="noopener noreferrer">{n.s}</a>{:else if n.t === 'text' || n.t === 'mn' || n.t === 'code' || n.t === 'pre'}{n.s}{:else if n.t === 'spoiler'}<span class="ch-spoiler" role="button" tabindex="0" title={wt('ch_fmt_spoiler')} use:sandText>{@render txt(n.c)}</span>{:else}{@render txt('c' in n ? n.c : [])}{/if}{/each}{/snippet}

<svelte:window onkeydown={(e) => { if (e.key === 'Escape' && menu) { menu = null; e.stopPropagation(); } }} />
<div class="tp" role="dialog" aria-label={wt('ch_comments')}>
  <div class="tp-head">
    <button type="button" class="ch-ib" aria-label={wt('ch_back')} onclick={onclose}><Icon name="back" /></button>
    <span class="tp-ttl"><b>{wt('ch_discussion')}</b><small>{comments.length ? wt('ch_comments_n', { n: comments.length }) : wt('ch_comments')}</small></span>
  </div>
  <div class="tp-list" bind:this={box}>
    {#if post}
      <div class="tp-start"><span>{fmtDate(post.created_at)}</span></div>
      <div class="tp-post">
        <div class="tp-who"><b>{personName(post.author)}</b></div>
        {@render media(post)}
        <div class="tp-body">{#if post.poll}{post.poll.question}{:else}{@render txt(parseRich(String(post.body ?? '')))}{/if}</div>
        <span class="tp-meta">{#if post.views}<span class="tp-views"><Icon name="eye" inline />{views(post.views)}</span>{/if}{#if post.edited_at}<span>{wt('ch_edited')}</span>{/if}<time>{fmtTime(post.created_at)}</time></span>
      </div>
      <div class="tp-start"><span>{comments.length ? wt('ch_comments_start') : wt('ch_comments_none')}</span></div>
    {/if}
    {#each comments as m, i (m.id)}
      {@const first = !same(comments[i - 1], m)}
      {@const last = !same(m, comments[i + 1])}
      <div class="tp-c" class:me={mine(m)} class:first class:last class:hit={hit === m.id} data-id={m.id} role="article" oncontextmenu={(e) => openMenu(e, m)} ondblclick={(e) => { if (!(e.target as HTMLElement).closest('a,button,input,textarea')) reply(m); }}>
        {#if !mine(m)}{#if last}<button type="button" class="tp-av" aria-label={personName(m.author)} disabled={m.user_id == null} onclick={() => onuser?.(m.user_id)}><Avatar u={{ id: m.user_id, name: m.author, avatar_v: m.avatar_v }} size={34} /></button>{:else}<span class="tp-sp"></span>{/if}{/if}
        <div class="tp-bub">
          {#if first && !mine(m)}<div class="tp-who"><button type="button" class="tp-name" disabled={m.user_id == null} onclick={() => onuser?.(m.user_id)}>{personName(m.author)}</button></div>{/if}
          {#if m.reply_to && m.reply_author}<Quote {m} onclick={() => goto(m.reply_to)} />{/if}
          {@render media(m)}
          <div class="tp-body">{@render txt(parseRich(String(m.body ?? '')))}<span class="tp-t"><time>{fmtTime(m.created_at)}</time>{#if mine(m)}<span class="tp-tick" class:seen={m.seen} aria-label={m.seen ? wt('ch_read') : wt('ch_sent')}><Icon name={m.seen ? 'checks' : 'check'} inline /></span>{/if}</span></div>
          <button type="button" class="tp-rbtn" title={wt('ch_reply_short')} aria-label={wt('ch_reply_short')} onclick={() => reply(m)}>↩</button>
        </div>
      </div>
    {/each}
  </div>
  {#if err}<div class="tp-err" role="alert">{err}</div>{/if}
  {#if replyTo}<ReplyBar msg={replyTo} onjump={() => void goto(replyTo.id)} onclose={() => (replyTo = null)} />{/if}
  <!-- панель живёт в своём слое под шапкой портала, поэтому окно выносим в body -->
  {#if pending.length}<div use:portal><SendMedia items={pending} caption={text} busy={uploadPct >= 0} pct={Math.max(0, uploadPct)} error={err} onremove={(i) => { dropPending(pending.slice(i, i + 1)); pending = pending.filter((_, k) => k !== i); }} onpatch={(i, p) => (pending = patchPending(pending, i, p))} onpaste={onPaste} onadd={() => fileIn?.click()} oncancel={clearPending} onsend={sendMedia} /></div>{/if}
  {#if uploadPct >= 0}<div class="tp-prog"><i style:width="{uploadPct}%"></i></div>{/if}
  <div class="tp-in">
    {#if rec}
      <span class="tp-rec"><i></i>{mmss(recMs)}</span>
      <button type="button" class="tp-ib tp-cancel" onclick={cancelVoice}>{wt('ch_cancel_rec')}</button>
      <button type="button" class="tp-send" aria-label={wt('ch_send')} onclick={sendVoice}><Icon name="send" inline /></button>
    {:else}
      <button type="button" class="tp-ib" title={wt('ch_attach')} aria-label={wt('ch_attach')} disabled={uploadPct >= 0} onclick={() => fileIn?.click()}><Icon name="clip" inline /></button>
      <input bind:this={fileIn} type="file" multiple hidden accept={FILE_ACCEPT} onchange={pickFiles} />
      <textarea bind:this={ta} bind:value={text} rows="1" maxlength="4096" placeholder={wt('ch_comment_ph')} onpaste={onPaste} onkeydown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(); } if (e.key === 'Escape' && replyTo) { replyTo = null; e.stopPropagation(); } }}></textarea>
      <span class="tp-emo">
        <button type="button" class="tp-ib" class:on={emojiOpen} title={wt('ch_emoji')} aria-label={wt('ch_emoji')} onclick={() => (emojiOpen = !emojiOpen)}><Icon name="smile" inline /></button>
        {#if emojiOpen}<EmojiPanel onemoji={addEmoji} onclose={() => (emojiOpen = false)} />{/if}
      </span>
      {#if text.trim() || !canRecord()}<button type="button" class="tp-send" disabled={busy || !text.trim()} aria-label={wt('ch_send')} onclick={send}><Icon name="send" inline /></button>
      {:else}<button type="button" class="tp-ib" title={wt('ch_voice')} aria-label={wt('ch_voice')} onclick={startVoice}><Icon name="mic" inline /></button>{/if}
    {/if}
  </div>
</div>
{#if menu}
  {@const m = menu.m}
  <div class="tp-back" role="presentation" onclick={() => (menu = null)} oncontextmenu={(e) => { e.preventDefault(); menu = null; }}></div>
  <div class="tp-menu" role="menu" style:left="{menu.x}px" style:top="{menu.y}px" use:fitMenu use:menuLock>
    <button type="button" role="menuitem" onclick={() => reply(m)}>↩ <span>{wt('ch_reply_short')}</span></button>
    <button type="button" role="menuitem" onclick={() => copy(m)}>▢ <span>{wt('ch_copy_text')}</span></button>
    {#if mine(m) || canMod}<button type="button" role="menuitem" class="danger" onclick={() => { menu = null; void del(m); }}>▤ <span>{wt('ch_delete')}</span></button>{/if}
  </div>
{/if}

<style>
  .tp { position: absolute; inset: 0; z-index: 26; display: flex; flex-direction: column; background: var(--card); }
  .tp-head { display: flex; align-items: center; gap: 10px; padding: 8px 14px; border-bottom: 1px solid var(--border); }
  .tp-ttl { display: flex; flex-direction: column; line-height: 1.25; }
  .tp-ttl b { font-size: 15px; } .tp-ttl small { font-size: 12.5px; color: var(--muted); }
  .tp-list { flex: 1; overflow-y: auto; padding: 14px 18px; display: flex; flex-direction: column; gap: 2px; background: color-mix(in srgb, var(--card-2) 40%, var(--card)); }
  .tp-list::before { content: ''; flex: 1 1 auto; }
  .tp-post { align-self: center; min-width: 220px; max-width: min(560px, 90%); border: 1px solid var(--border); background: var(--card); border-radius: 14px; padding: 8px 14px 6px; display: flex; flex-direction: column; }
  .tp-start { display: flex; justify-content: center; margin: 12px 0 8px; }
  .tp-start span { font-size: 12px; color: var(--muted); background: var(--card); border: 1px solid var(--border); padding: 3px 12px; border-radius: 99px; }
  .tp-c { display: flex; gap: 8px; align-items: flex-end; max-width: min(560px, 86%); }
  .tp-c.first { margin-top: 6px; }
  .tp-c.me { align-self: flex-end; }
  .tp-sp { width: 34px; flex: none; }
  .tp-bub { position: relative; min-width: 0; background: var(--card); border: 1px solid var(--border); border-radius: 14px; padding: 6px 12px 5px; }
  .tp-c.last:not(.me) .tp-bub { border-bottom-left-radius: 4px; }
  .tp-c.me .tp-bub { --text: var(--chat-mine-ink); --muted: var(--chat-mine-muted); background: var(--chat-mine); color: var(--chat-mine-ink); border-color: transparent; }
  .tp-c.me.last .tp-bub { border-bottom-right-radius: 4px; }
  .tp-who { font-size: 13px; }
  .tp-who b { color: var(--accent-ink, var(--accent)); }
  .tp-body { font-size: 14px; white-space: pre-wrap; overflow-wrap: anywhere; }
  .tp-t { float: right; display: inline-flex; align-items: center; gap: 3px; margin: 6px 0 -4px 10px; font-size: 11px; color: var(--muted); }
  .tp-tick { display: inline-grid; font-size: 18px; margin-left: 3px; vertical-align: -5px; }
  .tp-tick.seen { color: #7cc5ff; }
  :global([data-theme='light']) .tp-tick.seen { color: var(--chat-seen); }
  .tp-av { border: 0; padding: 0; background: none; border-radius: 50%; cursor: pointer; flex: none; display: grid; }
  .tp-name { border: 0; padding: 0; background: none; font: inherit; font-weight: 700; color: var(--accent-ink, var(--accent)); cursor: pointer; }
  .tp-name:hover { text-decoration: underline; }
  .tp-c.hit .tp-bub { box-shadow: 0 0 0 2px var(--accent); transition: box-shadow .3s; }
  .tp-meta { align-self: flex-end; display: flex; align-items: center; gap: 8px; margin-top: 2px; font-size: 11.5px; color: var(--muted); }
  .tp-views { display: inline-flex; align-items: center; gap: 3px; }
  .tp-img { display: block; max-width: 100%; margin: 4px 0; padding: 0; border: 0; background: none; cursor: zoom-in; } .tp-img img { display: block; max-width: 100%; max-height: 320px; border-radius: 10px; }
  .tp-video { display: block; max-width: 100%; max-height: 320px; border-radius: 10px; margin: 4px 0; }
  .tp-doc { display: flex; align-items: center; gap: 10px; margin: 4px 0; color: inherit; text-decoration: none; font-size: 13.5px; }
  .tp-doc-ic { width: 40px; height: 40px; border-radius: 50%; background: var(--accent); color: var(--grad-ink); display: grid; place-items: center; font-size: 18px; flex: none; }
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
  /* как в Telegram: плоская полоса без рамки у поля — скрепка, аватар, текст, смайлик, микрофон */
  .tp-in { display: flex; gap: 6px; padding: 6px 10px; border-top: 1px solid var(--border); align-items: flex-end; background: var(--card); min-height: 54px; box-sizing: border-box; }
  .tp-in textarea { flex: 1; min-height: 42px; max-height: 140px; padding: 11px 4px; resize: none; background: none; border: 0; outline: none; box-shadow: none; font-size: 14.5px; color: var(--text); }
  .tp-in textarea::placeholder { color: var(--muted); }
  .tp-ib { width: 42px; height: 42px; flex: none; border: 0; border-radius: 50%; background: none; color: var(--muted); display: grid; place-items: center; cursor: pointer; font-size: 21px; }
  .tp-ib:hover, .tp-ib.on { color: var(--accent); }
  .tp-ib:disabled { opacity: .5; cursor: default; }
  .tp-emo { position: relative; display: flex; }
  .tp-emo :global(.ep) { right: 0; left: auto; bottom: 48px; }
  .tp-cancel { width: auto; padding: 0 12px; border-radius: 10px; font-size: 14px; color: var(--accent); margin-left: auto; }
  .tp-rec { display: flex; align-items: center; gap: 8px; height: 42px; padding-left: 8px; font-variant-numeric: tabular-nums; }
  .tp-rec i { width: 10px; height: 10px; border-radius: 50%; background: var(--bad); animation: tp-blink 1s infinite; }
  @keyframes tp-blink { 50% { opacity: .3; } }
  .tp-prog { height: 3px; background: var(--card-2); } .tp-prog i { display: block; height: 100%; background: var(--accent); transition: width .2s; }
  .tp-send { width: 42px; height: 42px; border: 0; border-radius: 50%; background: none; color: var(--accent); display: grid; place-items: center; cursor: pointer; font-size: 20px; }
  .tp-send:disabled { color: var(--muted); cursor: default; }
  .tp-back { position: fixed; inset: 0; z-index: 60; }
  .tp-menu { position: fixed; z-index: 61; min-width: 180px; padding: 6px; border-radius: 12px; background: var(--card); border: 1px solid var(--border); box-shadow: 0 12px 30px rgba(0,0,0,.35); display: flex; flex-direction: column; }
  .tp-menu button { display: flex; gap: 12px; align-items: center; padding: 8px 12px; border: 0; background: none; color: inherit; font: inherit; font-size: 14px; border-radius: 8px; cursor: pointer; text-align: left; }
  .tp-menu button:hover { background: var(--card-2); }
  .tp-menu .danger { color: var(--bad); }
</style>
