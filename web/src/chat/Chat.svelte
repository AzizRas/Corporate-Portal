<script lang="ts">
  import { deferDelete } from '../lib/dialog.svelte';
  import { onMount, tick, untrack } from 'svelte';
  import { ApiError, api } from '../lib/api';
  import { app, go } from '../lib/state.svelte';
  import { st } from '../lib/s18n';
  import { wt } from '../lib/w18n';
  import { notif, refreshNotify } from '../lib/notify.svelte';
  import { fmtTime, fmtDate } from '../lib/format';
  import { presenceText } from '../lib/presence';
  import Avatar from '../components/Avatar.svelte';
  import Icon from '../components/Icon.svelte';
  import NewChat from './NewChat.svelte';
  import ChatList from './ChatList.svelte';
  import ChatInfo from './ChatInfo.svelte';
  import { stickerSvg, REACTIONS, QUICK_REACTIONS } from './stickers';
  import { parseRich, plainText, toggleMark, type RichNode } from './rich';
  import ForwardDialog from './ForwardDialog.svelte';
  import VoicePlayer from './VoicePlayer.svelte';
  import LinkPreview from './LinkPreview.svelte';
  import ChatMedia from './ChatMedia.svelte';
  import { canRecord, startRecording, uploadWithProgress, type Recording } from './recorder';
  import './chat.css';

  let { channel }: { channel: string | null } = $props();
  let channels: any[] = $state([]), msgs: any[] = $state([]), people: any[] = $state([]), members: any[] = $state([]);
  let text = $state(''), box: HTMLElement | undefined = $state(), ta: HTMLTextAreaElement | undefined = $state(), fileIn: HTMLInputElement | undefined = $state();
  let err = $state(''), replyTo: any = $state(null), picked: { id: number; name: string }[] = $state([]);
  let readInfoId = $state<number | null>(null);
  let contextMessageId = $state<number | null>(null), contextX = $state(0), contextY = $state(0);
  let messageReaders: any[] = $state([]), readersLoading = $state(false);
  // выбор нескольких сообщений, пересылка, удаление «у меня / у всех», полный набор реакций, закреплённые по кругу
  let sel: number[] = $state([]), fwdIds: number[] | null = $state(null), delAsk: { ids: number[]; all: boolean } | null = $state(null);
  let moreReacts = $state(false), pinIdx = $state(0), hasSel = $state(false);
  const selecting = $derived(sel.length > 0);
  let editingMsg: any = $state(null);
  let mentionQ: string | null = $state(null), mIdx = $state(0), hit = $state(0);
  let readers: { user_id: number; last_id: number }[] = $state([]), hasMore = $state(false), canMod = $state(false), pins: any[] = $state([]);
  let panel = $state<'none' | 'search' | 'pins'>('none'), sq = $state(''), results: any[] = $state([]);
  let showNew = $state(false), showInfo = $state(false), uploading = $state(false), loaded = $state(false);
  // просмотр фото: все картинки чата (или раздела «Медиа») по кругу, стрелками
  let gallery: { items: { url: string; name: string; message_id?: number }[]; i: number } | null = $state(null), imageDialog: HTMLDialogElement | undefined = $state();
  // вложения перед отправкой (скрепка, Ctrl+V, перетаскивание): до 10, уходят одним сообщением — альбомом
  let pending: { file: File; url: string | null }[] = $state([]), uploadPct = $state(0), dragDepth = $state(0);
  // голосовое
  let recording: Recording | null = $state(null), recMs = $state(0), recLevel = $state(0), recTimer: ReturnType<typeof setInterval> | null = null;
  let mediaTab: string | null = $state(null);
  const MAX_FILES = 10;
  let eventSource: EventSource | null = null;
  let listEventSource: EventSource | null = null;
  let last = 0, since = 0;
  // «печатает…»: кто и когда последний раз прислал сигнал; черта «Непрочитанные»; кнопка «вниз» со счётчиком
  let typers: Record<number, { name: string; at: number }> = $state({}), lastTypingSent = 0;
  let unreadFrom = $state(0), atBottom = $state(true), newBelow = $state(0), loadingOlder = $state(false);
  // черновики по чатам, как в Telegram: переживают переход между чатами и перезагрузку страницы
  const draftKey = `chat-drafts-${app.user?.id ?? 0}`;
  let drafts: Record<string, string> = $state((() => { try { return JSON.parse(localStorage.getItem(draftKey) ?? '{}') ?? {}; } catch { return {}; } })());
  const narrowMq = typeof matchMedia === 'function' ? matchMedia('(max-width: 880px)') : null;
  let narrow = $state(!!narrowMq?.matches);
  let showStickers = $state(false), stickerPacks: any[] = $state([]), currentPackIdx = $state(0), tgUrl = $state(''), tgImporting = $state(false);

  async function loadStickerPacks() {
    try {
      const r = await api.get('/api/chat/stickers/packs');
      stickerPacks = r.packs || [];
    } catch {}
  }
  function toggleStickers() {
    showStickers = !showStickers;
    if (showStickers && !stickerPacks.length) loadStickerPacks();
  }
  async function sendSticker(s: any) {
    showStickers = false;
    try {
      await api.post(`/api/chat/${encodeURIComponent(channel)}`, {
        sticker: { pack_id: s.pack_id, sticker_id: s.id, emoji: s.emoji, file_path: s.file_path }
      });
      await poll(false);
      await scroll(true);
    } catch (error) { err = sendError(error); }
  }
  async function importTgPack() {
    if (!tgUrl.trim() || tgImporting) return;
    tgImporting = true;
    try {
      await api.post('/api/chat/stickers/import-tg', { url: tgUrl.trim() });
      tgUrl = '';
      await loadStickerPacks();
    } catch {}
    finally { tgImporting = false; }
  }

  const loadChannels = () => api.get('/api/chat/channels').then((r) => { channels = r.channels; loaded = true; });
  loadChannels();
  api.get('/api/people').then((r) => (people = r.people)).catch(() => {});
  const label = (c: any) => (app.lang === 'uz' ? c.name_uz : c.name_ru);
  const cur = $derived(channels.find((c) => c.id === channel));
  const byId = $derived(new Map(people.map((p) => [p.id, p])));
  const archived = $derived(!!cur?.archived);
  const peerGone = $derived(cur?.kind === 'dm' && cur.peer && !cur.peer.active);
  const dmPeer = $derived(members.find((m) => m.id !== app.user?.id));
  const onlineMembers = $derived(members.filter((m) => m.online).length);
  const presenceLabel = (m: any) => m?.online ? wt('ch_online') : presenceText(m?.last_active_at, !!m?.recently, app.lang);
  const common = $derived(channels.filter((c) => ['company', 'dept', 'ext'].includes(c.kind)));
  const groups = $derived(channels.filter((c) => c.kind === 'group' && !c.archived));
  const dms = $derived(channels.filter((c) => c.kind === 'dm'));
  const arch = $derived(channels.filter((c) => c.kind === 'group' && c.archived));
  const mentionPool = $derived(cur && (cur.kind === 'group' || cur.kind === 'dm') ? members.map((m) => byId.get(m.id) ?? m) : people);

  let retried = '';
  // без номера открываем чат с непрочитанным, иначе самый свежий
  const firstChat = () => {
    const live = channels.filter((c) => !c.archived), at = (c: any) => (c.last_at ? new Date(c.last_at).getTime() : 0);
    return live.find((c) => (notif.chat[c.id]?.n ?? 0) > 0) ?? [...live].sort((a, b) => at(b) - at(a))[0] ?? channels[0];
  };
  $effect(() => {
    if (!loaded || !channels.length || cur) return;
    if (!channel) { if (!narrow) go(`/chat/${encodeURIComponent(firstChat().id)}`); return; }
    if (retried !== channel) { retried = channel; loadChannels(); return; }
    go(narrow ? '/chat' : `/chat/${encodeURIComponent(firstChat().id)}`);
  });

  const scroll = async (smooth = false) => { await tick(); box?.scrollTo({ top: box.scrollHeight, behavior: smooth ? 'smooth' : 'auto' }); };
  const isImg = (f: any) => /^image\//.test(f?.mime ?? '');
  const filesOf = (m: any): any[] => m.files ?? (m.file ? [m.file] : []);
  async function openGallery(items: { url: string; name: string; message_id?: number }[], i: number) {
    gallery = { items, i };
    await tick();
    if (imageDialog && !imageDialog.open) imageDialog.showModal();
  }
  // все фото загруженной части чата по порядку — листать как в Telegram
  function openImage(fileId: number) {
    const items = msgs.flatMap((m) => filesOf(m).filter(isImg).map((f) => ({ url: `/api/chat/file/${f.id}`, name: f.name, message_id: m.id, id: f.id })));
    void openGallery(items, Math.max(0, items.findIndex((x) => x.id === fileId)));
  }
  const galleryStep = (d: number) => { if (gallery && gallery.items.length > 1) gallery = { ...gallery, i: (gallery.i + d + gallery.items.length) % gallery.items.length }; };
  
  async function poll(reset = false) {
    if (!channel) return;
    try {
      const requestedChannel = channel;
      const r = await api.get(`/api/chat/${encodeURIComponent(channel)}?after=${reset ? 0 : last}&since=${reset ? 0 : since}`);
      if (requestedChannel !== channel) return;
      since = Math.max(since, r.now);
      err = '';
      const nearEnd = !box || box.scrollHeight - box.scrollTop - box.clientHeight < 140;
      if (reset) {
        msgs = r.messages; hasMore = r.has_more;
        const lr = r.last_read;
        unreadFrom = lr != null ? (r.messages.find((m: any) => m.id > lr && m.user_id !== app.user!.id && !m.system)?.id ?? 0) : 0;
      }
      else {
        const updated = new Map<number, any>(r.updated.map((m: any) => [m.id, m]));
        const fresh = r.messages.filter((m: any) => m.id > last);
        msgs = [...msgs.map((m) => updated.get(m.id) ?? m), ...fresh];
        if (!nearEnd) newBelow += fresh.filter((m: any) => m.user_id !== app.user!.id).length;
        // кто прислал сообщение — уже не печатает
        if (fresh.length) { const t = { ...typers }; for (const m of fresh) delete t[m.user_id]; typers = t; }
      }
      readers = r.readers; canMod = r.can_moderate;
      if (r.messages.length) {
        last = Math.max(last, r.messages[r.messages.length - 1].id);
        if (reset && unreadFrom) await toUnread();
        else if (reset || nearEnd || r.messages.some((m: any) => m.user_id === app.user!.id)) await scroll(!reset);
        refreshNotify();
      }
    } catch { err = st('c_err'); }
  }

  async function toUnread() {
    await tick();
    const el = box?.querySelector('.ch-unread') as HTMLElement | null;
    if (box && el) box.scrollTop = Math.max(0, el.offsetTop - 60);
    onListScroll();
  }
  function onListScroll() {
    if (!box) return;
    atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 140;
    if (atBottom) newBelow = 0;
    // бесконечная прокрутка: у верхнего края подгружаем более ранние сообщения
    if (box.scrollTop < 300 && hasMore && !loadingOlder) void older();
  }
  async function toBottom() { newBelow = 0; await scroll(true); }

  function setupSSE() {
    if (eventSource) { eventSource.close(); eventSource = null; }
    if (!channel) return;
    try {
      eventSource = new EventSource(`/api/chat/${encodeURIComponent(channel)}/stream`);
      eventSource.onmessage = async (e) => {
        try {
          const ev = JSON.parse(e.data);
          if (ev.type === 'typing') {
            if (ev.userId !== app.user?.id) typers = { ...typers, [ev.userId]: { name: ev.name ?? '', at: Date.now() } };
            return;
          }
          if (ev.type === 'new_msg' || ev.type === 'reaction' || ev.type === 'edit_msg' || ev.type === 'del_msg' || ev.type === 'read') {
            await poll(false);
          }
        } catch { /* ping or comment */ }
      };
    } catch { /* sse fallback to timer */ }
  }

  async function loadMembers() { members = cur && (cur.kind === 'group' || cur.kind === 'dm') ? (await api.get(`/api/chat/${encodeURIComponent(channel)}/members`).catch(() => ({ members: [] }))).members : []; }
  const loadPins = async () => (pins = !channel ? [] : (await api.get(`/api/chat/${encodeURIComponent(channel)}/pins`).catch(() => ({ messages: [] }))).messages);

  $effect(() => {
    channel; last = 0; since = 0; replyTo = null; editingMsg = null; picked = []; panel = 'none'; sq = ''; results = []; msgs = []; readers = [];
    typers = {}; unreadFrom = 0; newBelow = 0; atBottom = true; hasMore = false; sel = []; pinIdx = 0; delAsk = null; fwdIds = null; untrack(() => { clearPending(); cancelVoice(); }); mediaTab = null;
    text = channel ? untrack(() => drafts[channel!] ?? '') : '';
    void tick().then(() => { if (ta) { ta.style.height = '44px'; if (text) ta.style.height = Math.min(ta.scrollHeight, 140) + 'px'; } });
    poll(true); loadPins(); setupSSE();
  });
  $effect(() => { cur?.id; if (cur) loadMembers(); });
  // черновик сохраняется на каждое изменение поля (но не текст правки старого сообщения)
  $effect(() => {
    const t = text, ch = untrack(() => channel);
    if (!ch || untrack(() => editingMsg)) return;
    untrack(() => {
      if ((drafts[ch] ?? '') === t) return;
      const next = { ...drafts };
      if (t.trim()) next[ch] = t; else delete next[ch];
      drafts = next;
      try { localStorage.setItem(draftKey, JSON.stringify(next)); } catch { /* приватный режим */ }
    });
  });
  const typingNow = $derived(Object.entries(typers).filter(([, v]) => Date.now() - v.at < 6000).map(([, v]) => v.name));
  const typingText = $derived(!typingNow.length ? '' : cur?.kind === 'dm' ? wt('ch_typing')
    : typingNow.length === 1 ? wt('ch_typing_one', { n: typingNow[0].split(/\s+/)[0] }) : wt('ch_typing_many', { n: typingNow.length }));
  $effect(() => {
    const target = Number(new URLSearchParams(app.route.split('?')[1] ?? '').get('message'));
    if (target && msgs.some((m) => m.id === target)) void jump(target);
  });

  onMount(() => {
    const onDoubleClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target || target.closest('a,button,input,textarea,select,[contenteditable="true"]')) return;
      const bubble = target.closest('.ch-bub');
      let row = bubble?.closest<HTMLElement>('.ch-m[data-id]') ?? null;
      if (!row && target.closest('.ch-list') && box) {
        const rows = [...box.querySelectorAll<HTMLElement>('.ch-m[data-id]')];
        let nearestDistance = Number.POSITIVE_INFINITY;
        for (const candidate of rows) {
          const rect = candidate.getBoundingClientRect();
          const distance = e.clientY < rect.top ? rect.top - e.clientY : e.clientY > rect.bottom ? e.clientY - rect.bottom : 0;
          if (distance < nearestDistance) { nearestDistance = distance; row = candidate; }
        }
        if (nearestDistance > 28) row = null;
      }
      const message = row ? msgs.find((m) => m.id === Number(row.dataset.id)) : null;
      if (message) onMessageDoubleClick(e, message);
    };
    const onContextMenu = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      const row = target?.closest<HTMLElement>('.ch-m[data-id]');
      const message = row ? msgs.find((m) => m.id === Number(row.dataset.id)) : null;
      if (message) openMessageMenu(e, message);
    };
    const onDocumentClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest('.ch-context-menu')) { contextMessageId = null; moreReacts = false; }
      // в режиме выбора щелчок по сообщению отмечает его
      if (sel.length && !target?.closest('.ch-selbar,.ch-context-menu,.ch-dlg')) {
        const row = target?.closest<HTMLElement>('.ch-m[data-id]');
        const m = row ? msgs.find((x) => x.id === Number(row.dataset.id)) : null;
        if (m) { e.preventDefault(); toggleSel(m); }
      }
    };
    // выделение в поле ввода — показываем панель форматирования
    const onSelChange = () => { hasSel = !!ta && document.activeElement === ta && ta.selectionStart !== ta.selectionEnd; };
    document.addEventListener('selectionchange', onSelChange);
    document.addEventListener('dblclick', onDoubleClick);
    document.addEventListener('contextmenu', onContextMenu);
    document.addEventListener('click', onDocumentClick);
    try {
      listEventSource = new EventSource('/api/chat/stream');
      listEventSource.onmessage = (e) => {
        try { if (JSON.parse(e.data).channel) { void loadChannels().catch(() => {}); void refreshNotify(); } } catch { /* ping or comment */ }
      };
    } catch { /* channel list still refreshes when the chat page opens */ }
    const t = setInterval(() => { if (!document.hidden && (!eventSource || eventSource.readyState === EventSource.CLOSED)) poll(); }, 3500);
    const ty = setInterval(() => { const now = Date.now(); if (Object.values(typers).some((v) => now - v.at >= 6000)) typers = Object.fromEntries(Object.entries(typers).filter(([, v]) => now - v.at < 6000)); }, 1500);
    const onMq = () => (narrow = !!narrowMq?.matches);
    narrowMq?.addEventListener('change', onMq);
    const c = setInterval(() => { if (!document.hidden) { loadChannels(); loadMembers(); } }, 20000);
    return () => { clearInterval(t); clearInterval(c); clearInterval(ty); narrowMq?.removeEventListener('change', onMq); document.removeEventListener('dblclick', onDoubleClick); document.removeEventListener('contextmenu', onContextMenu); document.removeEventListener('click', onDocumentClick); document.removeEventListener('selectionchange', onSelChange); if (eventSource) eventSource.close(); if (listEventSource) listEventSource.close(); };
  });

  async function older() {
    if (!msgs.length || loadingOlder || !channel) return;
    loadingOlder = true;
    const ch = channel;
    try {
      const r = await api.get(`/api/chat/${encodeURIComponent(ch)}?before=${msgs[0].id}`);
      if (ch !== channel) return;
      const h = box?.scrollHeight ?? 0, top = box?.scrollTop ?? 0;
      msgs = [...r.messages, ...msgs]; hasMore = r.has_more;
      await tick(); if (box) box.scrollTop = box.scrollHeight - h + top;
    } catch { /* следующая прокрутка попробует снова */ }
    finally { loadingOlder = false; }
  }

  /* ---- Упоминания ---- */
  const candidates = $derived(mentionQ === null ? [] : mentionPool.filter((p) => p.id !== app.user!.id && p.name.toLowerCase().includes(mentionQ!.toLowerCase())).slice(0, 7));
  function onInput() {
    if (ta) { ta.style.height = '44px'; ta.style.height = Math.min(ta.scrollHeight, 140) + 'px'; }
    const pos = ta?.selectionStart ?? text.length;
    if (channel && text.trim() && Date.now() - lastTypingSent > 3000) {
      lastTypingSent = Date.now();
      void api.post(`/api/chat/${encodeURIComponent(channel)}/typing`).catch(() => {});
    }
    const m = /(^|\s)@([^\s@]{0,20})$/.exec(text.slice(0, pos));
    mentionQ = m ? m[2] : null; mIdx = 0;
  }
  function pickMention(p: any) {
    const pos = ta?.selectionStart ?? text.length;
    const before = text.slice(0, pos).replace(/@([^\s@]{0,20})$/, '');
    text = `${before}@${p.name.replace(/\s+/g, ' ')} ${text.slice(pos)}`;
    if (!picked.some((x) => x.id === p.id)) picked.push({ id: p.id, name: p.name });
    mentionQ = null; ta?.focus();
  }
  function addMention(p: any) { text = `${text}${text && !text.endsWith(' ') ? ' ' : ''}@${p.name.replace(/\s+/g, ' ')} `; if (!picked.some((x) => x.id === p.id)) picked.push({ id: p.id, name: p.name }); ta?.focus(); }
  
  function onKey(e: KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && ta && ta.selectionStart !== ta.selectionEnd) {
      const k = e.key.toLowerCase(), code = e.code;
      const m = !e.shiftKey && (k === 'b' || code === 'KeyB') ? '**' : !e.shiftKey && (k === 'i' || code === 'KeyI') ? '__'
        : e.shiftKey && code === 'KeyX' ? '~~' : e.shiftKey && code === 'KeyM' ? '`' : e.shiftKey && code === 'KeyP' ? '||' : '';
      if (m) { e.preventDefault(); void mark(m); return; }
    }
    if (mentionQ !== null && candidates.length) {
      if (e.key === 'ArrowDown') { e.preventDefault(); mIdx = (mIdx + 1) % candidates.length; return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); mIdx = (mIdx + candidates.length - 1) % candidates.length; return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pickMention(candidates[mIdx]); return; }
      if (e.key === 'Escape') { mentionQ = null; return; }
    }
    // Быстрое редактирование по стрелке вверх при пустом инпуте
    if (e.key === 'ArrowUp' && !text && !editingMsg) {
      const myLast = [...msgs].reverse().find((m) => m.user_id === app.user!.id && !m.system && !m.file);
      if (myLast) { e.preventDefault(); startEdit(myLast); return; }
    }
    if (e.key === 'Escape' && editingMsg) { cancelEdit(); return; }
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
  }

  /* Вложения: Ctrl+V (скриншоты), скрепка (можно несколько), перетаскивание в окно чата */
  function addFiles(list: Iterable<File>) {
    const room = MAX_FILES - pending.length;
    const add = [...list].slice(0, Math.max(0, room)).map((file) => ({ file, url: /^image\//.test(file.type) ? URL.createObjectURL(file) : null }));
    if ([...list].length > room) err = wt('ch_max_files', { n: MAX_FILES });
    if (add.length) { pending = [...pending, ...add]; ta?.focus(); }
  }
  function removePending(i: number) { const x = pending[i]; if (x?.url) URL.revokeObjectURL(x.url); pending = pending.filter((_, k) => k !== i); }
  function clearPending() { for (const x of pending) if (x.url) URL.revokeObjectURL(x.url); pending = []; }
  function onPaste(e: ClipboardEvent) {
    const files = [...(e.clipboardData?.items ?? [])].filter((it) => it.kind === 'file').map((it) => it.getAsFile()).filter((f): f is File => !!f);
    if (files.length) { e.preventDefault(); addFiles(files); }
  }
  const canDrop = () => !!channel && !archived && !peerGone && !editingMsg;
  const hasFiles = (e: DragEvent) => [...(e.dataTransfer?.types ?? [])].includes('Files');
  function onDragEnter(e: DragEvent) { if (!hasFiles(e) || !canDrop()) return; e.preventDefault(); dragDepth++; }
  function onDragOver(e: DragEvent) { if (!hasFiles(e) || !canDrop()) return; e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'; }
  function onDragLeave(e: DragEvent) { if (!hasFiles(e)) return; dragDepth = Math.max(0, dragDepth - 1); }
  function onDrop(e: DragEvent) { if (!hasFiles(e) || !canDrop()) return; e.preventDefault(); dragDepth = 0; addFiles(e.dataTransfer?.files ?? []); }

  /* Голосовое: нажали микрофон — пишем; «Отправить» — загружаем, крестик или Esc — отмена */
  async function startVoice() {
    if (recording || !channel) return;
    err = '';
    try { recording = await startRecording(); }
    catch { err = wt('ch_mic_denied'); return; }
    recMs = 0;
    recTimer = setInterval(() => { if (recording) { recMs = recording.elapsed(); recLevel = recording.level(); } }, 100);
  }
  function stopTimer() { if (recTimer) clearInterval(recTimer); recTimer = null; recLevel = 0; }
  function cancelVoice() { recording?.cancel(); recording = null; stopTimer(); }
  async function sendVoice() {
    const r = recording; if (!r || !channel) return;
    recording = null; stopTimer();
    const res = await r.stop();
    if (!res) return;
    const fd = new FormData();
    fd.append('voice', '1'); fd.append('duration_ms', String(res.duration_ms)); fd.append('waveform', res.waveform);
    if (replyTo) fd.append('reply_to', String(replyTo.id));
    fd.append('file', res.blob, `voice.${res.ext}`);
    await doUpload(fd, false);
  }
  async function doUpload(fd: FormData, withCaption: boolean) {
    const ch = channel!;
    uploading = true; uploadPct = 0; err = '';
    try {
      await uploadWithProgress(`/api/chat/${encodeURIComponent(ch)}/upload`, fd, (p) => (uploadPct = p));
      if (ch !== channel) return true;
      if (withCaption) { text = ''; if (ta) ta.style.height = '44px'; }
      replyTo = null; unreadFrom = 0;
      await poll();
      return true;
    } catch (error: any) {
      err = error?.status === 413 ? wt('ch_too_big') : sendError(new ApiError(error?.status ?? 0, error?.code ?? 'error', error?.body), wt('ch_file_err'));
      return false;
    } finally { uploading = false; uploadPct = 0; }
  }

  let draftBeforeEdit = '';
  function startEdit(m: any) { if (!editingMsg) draftBeforeEdit = text; editingMsg = m; text = m.body; replyTo = null; if (ta) { ta.focus(); ta.style.height = '44px'; } }
  function cancelEdit() { editingMsg = null; text = draftBeforeEdit; draftBeforeEdit = ''; if (ta) { ta.style.height = '44px'; if (text) ta.style.height = Math.min(ta.scrollHeight, 140) + 'px'; } }

  let sending = $state(false);
  async function send() {
    if (sending || uploading) return;
    sending = true; err = '';
    try {
      await submitMessage();
    } finally { sending = false; }
  }

  async function submitMessage() {
    if (pending.length && !editingMsg) {
      const fd = new FormData(); fd.append('body', text.trim()); if (replyTo) fd.append('reply_to', String(replyTo.id));
      for (const x of pending) fd.append('file', x.file, x.file.name);
      if (await doUpload(fd, true)) clearPending();
      return;
    }

    if (editingMsg) {
      const b = text.trim(); if (!b) return;
      const mId = editingMsg.id;
      try { await api.patch(`/api/chat/message/${mId}`, { body: b }); cancelEdit(); await poll(); }
      catch (error) { err = sendError(error); }
      return;
    }

    const draft = text, ch = channel;
    const b = draft.trim(); if (!b) return;
    const ids = picked.filter((p) => b.includes('@' + p.name.replace(/\s+/g, ' '))).map((p) => p.id);
    const rt = replyTo?.id;
    const channelUrl = `/api/chat/${encodeURIComponent(ch)}`;
    const payload = { body: b, reply_to: rt, mentions: ids };
    try {
      await api.post(channelUrl, payload);
      unreadFrom = 0; lastTypingSent = 0;
      if (ch !== channel) return;
      if (text === draft) { text = ''; replyTo = null; picked = []; mentionQ = null; if (ta) ta.style.height = '44px'; }
      await poll();
    } catch (error) { if (ch === channel) err = sendError(error); }
  }

  function sendError(error: unknown, fallback = st('c_err')) {
    if (!(error instanceof ApiError)) return fallback;
    const uz = app.lang === 'uz';
    if (error.code === 'moderation_unavailable') return uz ? 'Xabarni tekshirib bo‘lmadi. Matn saqlandi.' : 'Проверка сообщения не завершилась. Текст сохранён.';
    if (error.code === 'moderation_attachment') return uz ? 'Bu fayl yoki stikerni tekshirib bo‘lmaydi.' : 'Этот файл или стикер нельзя проверить.';
    if (error.code !== 'moderation') return fallback;
    const reasons: Record<string, string> = uz
      ? { abuse: 'haqorat yoki ta’qib', threat: 'tahdid', prohibited: 'taqiqlangan material', confidential: 'maxfiy ma’lumot', campaigning: 'siyosiy tashviqot', unverified_link: 'tekshirilmagan havola' }
      : { abuse: 'оскорбление или травля', threat: 'угроза', prohibited: 'запрещённый материал', confidential: 'конфиденциальные данные', campaigning: 'политическая агитация', unverified_link: 'непроверенная ссылка' };
    const labels = (error.body?.reasons ?? []).map((reason: string) => reasons[reason]).filter(Boolean);
    return [uz ? 'Xabar yuborilmadi' : 'Сообщение не отправлено', ...labels].join(' · ');
  }

  function attach(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const files = [...(input.files ?? [])]; input.value = '';
    if (files.length) addFiles(files);
  }

  async function react(m: any, emoji: string) {
    try { await api.post(`/api/chat/message/${m.id}/react`, { emoji }); await poll(); }
    catch { /* silent */ }
  }

  function toggleSel(m: any) { if (m.system) return; sel = sel.includes(m.id) ? sel.filter((x) => x !== m.id) : [...sel, m.id]; }
  // удаление как в Telegram: спросить «у меня» или «у всех» (второе — если есть право на каждое сообщение)
  function del(m: any) { askDelete([m.id]); }
  function askDelete(ids: number[]) {
    const list = msgs.filter((x) => ids.includes(x.id));
    if (!list.length) return;
    delAsk = { ids: list.map((x) => x.id), all: list.every((x) => !x.system && canDel(x)) };
    contextMessageId = null;
  }
  // выбранный вариант применяется с плашкой «Удалено · Отменить»: сообщения скрыты сразу, на сервер — по истечении срока
  function doDelete(scope: 'me' | 'all') {
    if (!delAsk) return;
    const ids = delAsk.ids, gone = msgs.filter((x) => ids.includes(x.id));
    delAsk = null; sel = [];
    deferDelete(ids.length > 1 ? wt('ch_msgs_n', { n: ids.length }) : st('c_msg_short'), {
      hide: () => { msgs = msgs.filter((x) => !ids.includes(x.id)); if (replyTo && ids.includes(replyTo.id)) replyTo = null; },
      restore: () => { msgs = [...msgs, ...gone.filter((g) => !msgs.some((x) => x.id === g.id))].sort((a, b) => a.id - b.id); },
      commit: async () => { await api.post('/api/chat/messages/delete', { ids, scope }); void loadPins(); void loadChannels(); }
    });
  }
  const forwardable = (m: any) => !m.system;
  function forwardDone(to: string) {
    fwdIds = null; sel = [];
    if (to !== channel) go(`/chat/${encodeURIComponent(to)}`); else void poll();
  }
  async function copySelected() {
    const list = msgs.filter((m) => sel.includes(m.id) && !m.system);
    const text = list.length === 1 ? (list[0].body || list[0].file?.name || '')
      : list.map((m) => `${m.author}, [${readDateTime(m.created_at)}]\n${m.body || m.file?.name || ''}`).join('\n\n');
    try { await navigator.clipboard.writeText(text); } catch { /* нет доступа к буферу */ }
    sel = [];
  }
  /* форматирование: панель над полем при выделении и сочетания клавиш */
  async function mark(m: string) {
    if (!ta) return;
    const r = toggleMark(text, ta.selectionStart, ta.selectionEnd, m);
    text = r.value;
    await tick();
    ta.focus(); ta.setSelectionRange(r.start, r.end);
  }
  async function pin(m: any) { const r = await api.post(`/api/chat/message/${m.id}/pin`); m.pinned = r.pinned; await loadPins(); }
  async function mute() { await api.put(`/api/chat/${encodeURIComponent(channel)}/mute`, { muted: !cur.muted }); await loadChannels(); await refreshNotify(); }
  async function search() {
    const t = sq.trim();
    results = t.length < 2 ? [] : (await api.get(`/api/chat/${encodeURIComponent(channel)}/search?q=${encodeURIComponent(t)}`)).messages;
  }
  async function jump(id: number) {
    // сообщение раньше загруженного — догружаем историю, пока не найдём
    for (let i = 0; i < 15 && !msgs.some((m) => m.id === id) && hasMore && msgs.length && msgs[0].id > id; i++) await older();
    await tick();
    const el = box?.querySelector(`[data-id="${id}"]`) as HTMLElement | null;
    if (el) { panel = 'none'; await tick(); (box?.querySelector(`[data-id="${id}"]`) as HTMLElement)?.scrollIntoView({ block: 'center', behavior: 'smooth' }); hit = id; setTimeout(() => (hit = 0), 1600); }
  }
  const mine = (m: any) => m.user_id === app.user!.id;
  const canDel = (m: any) => mine(m) || (cur?.kind === 'group' ? canMod : app.user!.roles.some((r) => r === 'admin' || r === 'hr') && cur?.kind !== 'dm');
  const canPin = (m: any) => !m.system && (cur?.kind === 'dm' || canMod);
  const dayKey = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tashkent' }).format(new Date(iso));
  const todayKey = () => dayKey(new Date().toISOString());
  // текст сообщения: разметка, ссылки, упоминания (подсвечиваются только реально отмеченные люди)
  // превью — по первой ссылке сообщения, не из скрытого текста и не из кода
  function firstUrl(nodes: RichNode[]): string | null {
    for (const n of nodes) {
      if (n.t === 'url') return n.href ?? n.s;
      if ((n.t === 'b' || n.t === 'i' || n.t === 's') && 'c' in n) { const u = firstUrl(n.c); if (u) return u; }
    }
    return null;
  }
  const rich = (m: any): RichNode[] => parseRich(String(m.body ?? ''), (m.mentions ?? []).map((id: number) => byId.get(id)?.name).filter(Boolean).map((n: string) => '@' + n.replace(/\s+/g, ' ')));
  const unread = (id: string) => notif.chat[id]?.n ?? 0;
  const sysText = (s: any) => wt(`ch_sys_${s.type}`, { a: s.actor ?? '', n: s.name ?? '', names: (s.names ?? []).join(', ') });
  const sizeL = (n: number) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} МБ` : `${Math.max(1, Math.round(n / 1024))} КБ`);
  const readN = (m: any) => readers.filter((r) => r.last_id >= m.id).length;
  const readBy = (m: any) => members.filter((member) => member.id !== app.user?.id && readers.some((r) => r.user_id === member.id && r.last_id >= m.id));
  function replyToMessage(m: any) { if (archived || peerGone) return; replyTo = m; readInfoId = null; ta?.focus(); }
  function onMessageDoubleClick(e: MouseEvent, m: any) {
    if (!['dm', 'group'].includes(cur?.kind)) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('a,button,input,textarea,select,[contenteditable="true"]')) return;
    replyToMessage(m);
  }
  function openMessageMenu(e: MouseEvent, m: any) {
    if (m.system || sel.length) { if (sel.length) e.preventDefault(); return; }
    e.preventDefault();
    moreReacts = false;
    contextMessageId = m.id;
    contextX = Math.max(8, Math.min(e.clientX, window.innerWidth - 290));
    contextY = Math.max(8, Math.min(e.clientY, window.innerHeight - 330));
    messageReaders = []; readersLoading = cur?.kind === 'group' && mine(m);
    if (readersLoading) void api.get(`/api/chat/message/${m.id}/readers`).then((r) => { if (contextMessageId === m.id) messageReaders = r.readers ?? []; }).catch(() => {}).finally(() => { readersLoading = false; });
  }
  async function copyMessageText(m: any) {
    const value = m.body || m.file?.name || m.sticker?.emoji || (typeof m.sticker === 'string' ? m.sticker : '');
    if (value) await navigator.clipboard.writeText(value);
    contextMessageId = null;
  }
  async function copyMessageLink(m: any) {
    const route = location.hash.slice(1).replace(/^\//, '');
    await navigator.clipboard.writeText(`${location.origin}/#/${route}?message=${m.id}`);
    contextMessageId = null;
  }
  const contextMessage = $derived(msgs.find((m) => m.id === contextMessageId));
  const readDateTime = (iso: string) => new Intl.DateTimeFormat(app.lang === 'uz' ? 'uz-UZ' : 'ru-RU', { timeZone: 'Asia/Tashkent', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
  // закреплённых может быть несколько: полоса показывает одно, щелчок ведёт к нему и переключает на следующее (старее)
  const pinned = $derived(pins.length ? pins[Math.min(pinIdx, pins.length - 1)] : null);
  async function pinClick() {
    if (!pinned) return;
    const i = Math.min(pinIdx, pins.length - 1);
    await jump(pinned.id);
    pinIdx = (i + 1) % pins.length;
  }
  const EMOJIS = QUICK_REACTIONS;
</script>

<div class="ch" class:has-chat={!!channel}>
  <ChatList {channels} {channel} {people} {drafts} onnew={() => (showNew = true)} />
  <section class="ch-main" class:selecting class:drag={dragDepth > 0} ondragenter={onDragEnter} ondragover={onDragOver} ondragleave={onDragLeave} ondrop={onDrop} aria-label={cur ? label(cur) : ''}>
    {#if dragDepth > 0}<div class="ch-drop"><span><Icon name="file" />{wt('ch_drop')}</span></div>{/if}
    {#if selecting}
      <div class="ch-head ch-selbar">
        <button class="ch-ib" type="button" title={wt('ch_close')} aria-label={wt('ch_close')} onclick={() => (sel = [])}><Icon name="close" /></button>
        <b class="ch-selcount">{wt('ch_selected_n', { n: sel.length })}</b>
        <span class="sp"></span>
        <button class="btn sm" type="button" onclick={copySelected}>{wt('ch_copy')}</button>
        <button class="btn sm" type="button" onclick={() => (fwdIds = [...sel].sort((a, b) => a - b))}>{wt('ch_forward')}</button>
        <button class="btn sm ch-danger" type="button" onclick={() => askDelete(sel)}>{wt('ch_delete')}</button>
      </div>
    {:else}
    <div class="ch-head">
      <button class="ch-ib ch-back" type="button" title={wt('ch_back')} aria-label={wt('ch_back')} onclick={() => go('/chat')}><Icon name="back" /></button>
      <div style="flex: 1; min-width: 0;">
        <h3 class="ch-title">
          {#if cur?.kind === 'dm'}
            <button type="button" class="ch-title-button row" onclick={() => (showInfo = true)} aria-label={label(cur)}>
              <Avatar u={{ id: cur.peer?.id, name: cur.peer?.name ?? label(cur), avatar_v: cur.peer?.avatar_v, bday: false }} size={32} />
              {label(cur)}
            </button>
          {:else if cur?.kind === 'group'}<button type="button" class="ch-title-button" onclick={() => (showInfo = true)}>{cur ? label(cur) : ''}</button>
          {:else}{cur ? label(cur) : ''}{/if}
        </h3>
        {#if typingText}<div class="ch-subtitle ch-typing" class:ch-sub-dm={cur?.kind === 'dm'}>{typingText}<span class="ch-dots"><i></i><i></i><i></i></span></div>
        {:else if cur?.kind === 'group'}<div class="ch-subtitle">{wt('ch_members_n', { n: members.length })} · {wt('ch_online_n', { n: onlineMembers })}</div>
        {:else if cur?.kind === 'dm' && dmPeer}<div class="ch-subtitle" class:ch-online={dmPeer.online}>{presenceLabel(dmPeer)}</div>{/if}
      </div>
      <button class="ch-ib" title={wt('ch_search')} aria-label={wt('ch_search')} onclick={() => (panel = panel === 'search' ? 'none' : 'search')}><Icon name="search" /></button>
      <button class="ch-ib" title={wt('ch_pins')} aria-label={wt('ch_pins')} onclick={() => (panel = panel === 'pins' ? 'none' : 'pins')}>📌</button>
      <button class="ch-ib" title={cur?.muted ? wt('ch_unmute') : wt('ch_mute')} aria-label={wt('ch_mute')} onclick={mute}>{cur?.muted ? '🔕' : '🔔'}</button>
      <button class="ch-ib" title={wt('ch_members')} aria-label={wt('ch_members')} onclick={() => (showInfo = true)}>👥</button>
    </div>
    {/if}

    {#if panel === 'search'}
      <div class="ch-panel"><input placeholder={wt('ch_search_ph')} bind:value={sq} oninput={search} />
        <div class="ch-res">{#each results as m (m.id)}<button onclick={() => jump(m.id)}><b>{m.author}</b> <span class="muted xs">{fmtDate(m.created_at)} {fmtTime(m.created_at)}</span><br />{plainText(m.body) || `📎 ${m.file?.name ?? ''}`}</button>{:else}{#if sq.trim().length >= 2}<p class="muted small">{wt('ch_none_found')}</p>{/if}{/each}</div></div>
    {:else if panel === 'pins'}
      <div class="ch-panel"><div class="ch-res">{#each pins as m (m.id)}<button onclick={() => jump(m.id)}><b>{m.author}</b> <span class="muted xs">{fmtDate(m.created_at)}</span><br />{plainText(m.body) || `📎 ${m.file?.name ?? ''}`}</button>{/each}</div></div>
    {:else if pinned}
      <button class="ch-pinbar" onclick={pinClick}>
        {#if pins.length > 1}<span class="ch-pinsegs" aria-hidden="true">{#each pins.slice(0, 4) as _, i}<i class:on={i === Math.min(pinIdx, 3)}></i>{/each}</span>{/if}
        <span class="ch-pintext"><b>{wt('ch_pinned_msg')}{pins.length > 1 ? ` #${Math.min(pinIdx, pins.length - 1) + 1}` : ''}</b><span>{plainText(pinned.body) || `📎 ${pinned.file?.name ?? ''}`}</span></span>
      </button>
    {/if}

    <div class="ch-listwrap">
    <div class="ch-list" bind:this={box} onscroll={onListScroll}>
      {#if loadingOlder}<div class="ch-loading">{wt('ch_loading')}</div>{/if}
      {#each msgs as m, i (m.id)}
        {@const prev = msgs[i - 1]}
        {#if unreadFrom === m.id}<div class="ch-unread">{wt('ch_unread_line')}</div>{/if}
        {#if !prev || dayKey(prev.created_at) !== dayKey(m.created_at)}<div class="ch-day">{dayKey(m.created_at) === todayKey() ? st('c_today') : fmtDate(m.created_at)}</div>{/if}
        {#if m.system}
          <div class="ch-sys">{sysText(m.system)}</div>
        {:else}
          {@const cont = prev && !prev.system && prev.user_id === m.user_id && dayKey(prev.created_at) === dayKey(m.created_at) && !m.reply_to}
          <div class="ch-m" class:me={mine(m)} class:cont class:hit={hit === m.id} class:ctx-selected={sel.includes(m.id)} data-id={m.id} role="group" aria-label={wt('ch_message')}>
            {#if selecting}<span class="ch-check" class:on={sel.includes(m.id)} aria-hidden="true">{#if sel.includes(m.id)}<Icon name="check" />{/if}</span>{/if}
            {#if cont}<span class="sp-av"></span>{:else if !m.former}<a href="#/people/{m.user_id}?tab=profile" aria-label={m.author}><Avatar u={{ id: m.user_id, name: m.author, avatar_v: m.avatar_v, bday: m.bday }} size={36} /></a>{:else}<Avatar u={{ id: m.user_id, name: m.author, avatar_v: m.avatar_v, bday: false }} size={36} />{/if}
            <div class="ch-bub" class:sticker-bubble={!!m.sticker}>
              {#if !cont && !mine(m)}<div class="ch-who">{#if m.former}{m.author}{:else}<a href="#/people/{m.user_id}?tab=profile">{m.author}</a>{/if}{#if m.former}<small class="former">{wt('ch_former')}</small>{:else if m.bday}<small>🎂 {st('c_birthday')}</small>{:else if m.status}<small>{m.status}</small>{/if}</div>{/if}
              {#if m.fwd_from}<div class="ch-fwd">{wt('ch_fwd_from', { n: m.fwd_from })}</div>{/if}
              {#if m.reply_to && m.reply_author}
                <button class="ch-quote" onclick={() => jump(m.reply_to)}><b>{m.reply_author}</b><span>{plainText(m.reply_body)}</span></button>
              {/if}
              {#if typeof m.sticker === 'string'}
                {#if /^p:\d+$/.test(m.sticker)}
                  <img class="ch-sticker-img" src={`/api/stickers/${m.sticker.slice(2)}/file`} alt={wt('ch_pv_sticker')} />
                {:else}
                  <div class="ch-sticker-img">{@html stickerSvg(m.sticker)}</div>
                {/if}
              {:else if m.sticker}
                <img class="ch-sticker-img" src={m.sticker.file_path} alt={m.sticker.emoji || wt('ch_pv_sticker')} />
              {/if}
              {#if m.file?.voice}
                <VoicePlayer file={m.file} />
              {:else if m.file}
                {@const fs = filesOf(m)}
                {@const imgs = fs.filter(isImg)}
                {#if imgs.length === 1}<button type="button" class="ch-img-open" aria-label={imgs[0].name} onclick={() => openImage(imgs[0].id)}><img class="ch-img" src="/api/chat/file/{imgs[0].id}" alt={imgs[0].name} loading="lazy" /></button>
                {:else if imgs.length > 1}
                  <div class="ch-album" class:n2={imgs.length === 2} class:n3={imgs.length === 3}>
                    {#each imgs as f (f.id)}<button type="button" aria-label={f.name} onclick={() => openImage(f.id)}><img src="/api/chat/file/{f.id}" alt={f.name} loading="lazy" /></button>{/each}
                  </div>
                {/if}
                {#each fs.filter((f) => !isImg(f)) as f (f.id)}
                  {#if /^video\//.test(f.mime)}<video class="ch-video" src="/api/chat/file/{f.id}" controls preload="metadata"><track kind="captions" /></video>
                  {:else if /^audio\//.test(f.mime)}<div class="ch-audio"><small>{f.name}</small><audio src="/api/chat/file/{f.id}" controls preload="none"></audio></div>
                  {:else}<a class="ch-file" href="/api/chat/file/{f.id}" download={f.name}>📎 <span><b>{f.name}</b><small>{sizeL(f.size)}</small></span></a>{/if}
                {/each}
              {/if}
              {#if m.body && !m.sticker}
                {@const nodes = rich(m)}
                <div class="ch-body">{@render richText(nodes)}</div>
                {#if !m.file}{@const link = firstUrl(nodes)}{#if link}<LinkPreview url={link} />{/if}{/if}
              {/if}
              
              <!-- Время, пометка edit и галочки внутри пузыря в стиле Telegram -->
              <div class="ch-meta">
                {#if m.pinned}<span>📌</span>{/if}
                {#if m.edited_at}<span class="ch-edited">{wt('ch_edited')}</span>{/if}
                <span>{fmtTime(m.created_at)}</span>
                {#if mine(m) && (cur?.kind === 'group' || readers.length)}
                  {#if cur?.kind === 'dm'}<span class="tick" class:seen={readN(m) > 0}>{readN(m) ? '✓✓' : '✓'}</span>
                  {:else if cur?.kind === 'group'}
                    <span class="ch-read-wrap">
                      <button type="button" class="tick ch-read-trigger" class:seen={readN(m) > 0} aria-label={app.lang === 'uz' ? `Xabarni ${readN(m)} kishi ko‘rgan` : `Просмотрели: ${readN(m)}`} aria-expanded={readInfoId === m.id} onclick={(e) => { e.stopPropagation(); readInfoId = readInfoId === m.id ? null : m.id; }}>{readN(m) ? `✓✓ ${readN(m)}` : '✓'}</button>
                      {#if readInfoId === m.id}
                        {@const seen = readBy(m)}
                        <div class="ch-read-pop" role="dialog" aria-label={app.lang === 'uz' ? 'Xabarni ko‘rganlar' : 'Кто прочитал сообщение'}>
                          <div class="ch-read-title">{app.lang === 'uz' ? `Ko‘rganlar · ${seen.length}` : `Просмотрели · ${seen.length}`}<button type="button" aria-label={app.lang === 'uz' ? 'Yopish' : 'Закрыть'} onclick={(e) => { e.stopPropagation(); readInfoId = null; }}>×</button></div>
                          {#if seen.length}
                            {#each seen as member (member.id)}<div class="ch-read-person"><Avatar u={{ id: member.id, name: member.name, avatar_v: member.avatar_v }} size={28} /><span>{member.name}</span><small>{app.lang === 'uz' ? 'ko‘rdi' : 'прочитал(а)'}</small></div>{/each}
                          {:else}<p>{app.lang === 'uz' ? 'Hozircha hech kim ko‘rmadi' : 'Пока никто не просмотрел'}</p>{/if}
                        </div>
                      {/if}
                    </span>
                  {/if}
                {/if}
              </div>

              <!-- Реакции эмодзи -->
              {#if m.reactions && m.reactions.length}
                <div class="ch-reactions">
                  {#each m.reactions as r}
                    <button class="ch-reaction-btn" class:mine={r.has_mine} title={r.names.join(', ')} onclick={() => react(m, r.emoji)}>
                      <span>{r.emoji}</span><span>{r.count}</span>
                    </button>
                  {/each}
                </div>
              {/if}
            </div>

            <!-- Действия по наведению: реакции, цитата, правка, удаление -->
            <div class="ch-acts">
              <div class="ch-quick-react">
                {#each EMOJIS as em}<button onclick={() => react(m, em)}>{em}</button>{/each}
              </div>
              {#if !archived && !peerGone}<button onclick={() => replyToMessage(m)} title={st('c_reply')}>↩</button>{/if}
              {#if mine(m) && !m.system && !m.file}<button onclick={() => startEdit(m)} title={wt('ch_edit')}>✏️</button>{/if}
              {#if canPin(m)}<button onclick={() => pin(m)} title={m.pinned ? wt('ch_unpin') : wt('ch_pin')}>📌</button>{/if}
              {#if !mine(m) && cur?.kind !== 'dm' && byId.get(m.user_id)}<button onclick={() => addMention(byId.get(m.user_id))} title={st('c_mention')}>＠</button>{/if}
              <button onclick={() => del(m)} title={st('c_del')}>✕</button>
            </div>
          </div>
        {/if}
      {:else}{#if loaded && !hasMore}<p class="muted" style="text-align: center; margin: 40px 0;">{st('c_empty')}</p>{/if}{/each}
    </div>

    {#if !atBottom}
      <button type="button" class="ch-down" aria-label={wt('ch_to_bottom')} title={wt('ch_to_bottom')} onclick={toBottom}>
        <Icon name="chev" />{#if newBelow}<em>{newBelow > 99 ? '99+' : newBelow}</em>{/if}
      </button>
    {/if}
    </div>
    {#if contextMessage}
      <div class="ch-context-menu" role="menu" style={`left:${contextX}px;top:${contextY}px`}>
        <div class="ch-context-reactions">
          {#each EMOJIS as em}<button type="button" title={em} onclick={() => { react(contextMessage, em); contextMessageId = null; }}>{em}</button>{/each}
          <button type="button" class="ch-react-more" class:on={moreReacts} title={wt('ch_more_reacts')} aria-label={wt('ch_more_reacts')} aria-expanded={moreReacts} onclick={() => (moreReacts = !moreReacts)}><Icon name="chev" /></button>
        </div>
        {#if moreReacts}
          <div class="ch-react-grid">{#each REACTIONS as em}<button type="button" title={em} onclick={() => { react(contextMessage, em); contextMessageId = null; moreReacts = false; }}>{em}</button>{/each}</div>
        {:else}
        {#if !archived && !peerGone}<button type="button" role="menuitem" onclick={() => { replyToMessage(contextMessage); contextMessageId = null; }}>↩ <span>{st('c_reply')}</span></button>{/if}
        {#if mine(contextMessage) && !contextMessage.file && !contextMessage.sticker && !archived}<button type="button" role="menuitem" onclick={() => { startEdit(contextMessage); contextMessageId = null; }}>✎ <span>{wt('ch_edit')}</span></button>{/if}
        {#if canPin(contextMessage)}<button type="button" role="menuitem" onclick={() => { pin(contextMessage); contextMessageId = null; }}>⚲ <span>{contextMessage.pinned ? wt('ch_unpin') : wt('ch_pin')}</span></button>{/if}
        <button type="button" role="menuitem" onclick={() => copyMessageText(contextMessage)}>▢ <span>{wt('ch_copy_text')}</span></button>
        <button type="button" role="menuitem" onclick={() => copyMessageLink(contextMessage)}>↗ <span>{wt('ch_copy_link')}</span></button>
        {#if forwardable(contextMessage)}<button type="button" role="menuitem" onclick={() => { fwdIds = [contextMessage.id]; contextMessageId = null; }}>➦ <span>{wt('ch_forward')}</span></button>{/if}
        {#if cur?.kind === 'group' && mine(contextMessage)}
          <div class="ch-context-readers">
            <b>{app.lang === 'uz' ? 'Kim ko‘rdi' : 'Кто просмотрел'}</b>
            {#if readersLoading}<small>{app.lang === 'uz' ? 'Yuklanmoqda…' : 'Загрузка…'}</small>
            {:else if messageReaders.length}
              {#each messageReaders as reader (reader.user_id)}<div><span>{reader.name}</span><time>{readDateTime(reader.read_at)}</time></div>{/each}
            {:else}<small>{app.lang === 'uz' ? 'Hozircha hech kim ko‘rmadi' : 'Пока никто не просмотрел'}</small>{/if}
          </div>
        {/if}
        <button type="button" role="menuitem" onclick={() => { sel = [contextMessage.id]; contextMessageId = null; }}>☑ <span>{wt('ch_select')}</span></button>
        <button type="button" role="menuitem" class="danger" onclick={() => del(contextMessage)}>▤ <span>{wt('ch_delete')}</span></button>
        {/if}
      </div>
    {/if}

    <div class="ch-form">
      {#if err}<div class="alert">{err}</div>{/if}
      {#if archived}<p class="muted small">{wt('ch_archived_note')}</p>
      {:else if peerGone}<p class="muted small">{wt('ch_gone_note')}</p>
      {:else}
        {#if editingMsg}
          <div class="rep" style="border-left: 3px solid var(--accent); background: color-mix(in srgb, var(--accent) 15%, transparent);">
            <span>✏️ <b>{wt('ch_editing')}</b>: {editingMsg.body}</span>
            <button class="g-act" aria-label={app.lang === "uz" ? "Tahrirlashni bekor qilish" : "Отменить редактирование"} onclick={cancelEdit}>✕</button>
          </div>
        {/if}
        {#if replyTo}
          <div class="rep">
            <span>↩ {st('c_replying')} <b>{replyTo.author}</b>: {replyTo.body || `📎 ${replyTo.file?.name ?? ''}`}</span>
            <button class="g-act" onclick={() => (replyTo = null)}>✕</button>
          </div>
        {/if}
        {#if pending.length}
          <div class="ch-pending">
            {#each pending as x, i (x)}
              <div class="ch-pend-item" class:img={!!x.url} title={x.file.name}>
                {#if x.url}<img src={x.url} alt={x.file.name} />{:else}<span class="ch-pend-file"><Icon name="file" /><small>{x.file.name}</small><small>{sizeL(x.file.size)}</small></span>{/if}
                <button type="button" class="ch-pend-x" aria-label={wt('ch_remove_file')} disabled={uploading} onclick={() => removePending(i)}><Icon name="close" /></button>
              </div>
            {/each}
            <span class="ch-pend-note">{wt('ch_pending_n', { n: pending.length })}{pending.length > 1 ? ` · ${wt('ch_caption_hint')}` : ''}</span>
          </div>
        {/if}
        {#if uploading}<div class="ch-progress" role="progressbar" aria-valuenow={uploadPct} aria-valuemin={0} aria-valuemax={100}><i style:width="{uploadPct}%"></i><span>{wt('ch_uploading')} {uploadPct}%</span></div>{/if}
        {#if mentionQ !== null && candidates.length}
          <div class="ch-pop">
            {#each candidates as p, i}
              <button class:on={i === mIdx} onmousedown={(e) => { e.preventDefault(); pickMention(p); }}>
                <Avatar u={{ id: p.id, name: p.name, avatar_v: p.avatar_v, bday: p.bday }} size={28} /><span><b>{p.name}</b> <span class="ch-st">{p.status || p.position}</span></span>
              </button>
            {/each}
          </div>
        {/if}
        {#if showStickers}
          <div class="ch-stickers-pop">
            <div class="ch-stickers-tabs">
              {#each stickerPacks as p, idx}
                <button class="ch-stickers-tab" class:on={currentPackIdx === idx} onclick={() => (currentPackIdx = idx)}>
                  {p.title}
                </button>
              {/each}
            </div>
            {#if stickerPacks[currentPackIdx]}
              <div class="ch-stickers-grid">
                {#each stickerPacks[currentPackIdx].stickers as s}
                  <button class="ch-sticker-btn" title={s.emoji} onclick={() => sendSticker(s)}>
                    <img src={s.file_path} alt={s.emoji} />
                  </button>
                {/each}
              </div>
            {/if}
            <div class="ch-stickers-import">
              <input bind:value={tgUrl} placeholder="t.me/addstickers/название" onkeydown={(e) => { if (e.key === 'Enter') importTgPack(); }} />
              <button class="btn sm" disabled={tgImporting || !tgUrl.trim()} onclick={importTgPack}>
                {tgImporting ? '...' : '+ TG Пак'}
              </button>
            </div>
          </div>
        {/if}
        <p class="muted xs">{app.lang === 'uz' ? 'Xabarlar yuborilishidan oldin chat qoidalariga muvofiq tekshiriladi.' : 'Перед отправкой сообщения проверяются по правилам чата.'}</p>
        {#if hasSel && !editingMsg?.sticker}
          <div class="ch-fmt" role="toolbar" aria-label={wt('ch_format')}>
            <button type="button" title="Ctrl+B" onmousedown={(e) => { e.preventDefault(); mark('**'); }}><b>B</b></button>
            <button type="button" title="Ctrl+I" onmousedown={(e) => { e.preventDefault(); mark('__'); }}><i>I</i></button>
            <button type="button" title="Ctrl+Shift+X" onmousedown={(e) => { e.preventDefault(); mark('~~'); }}><s>S</s></button>
            <button type="button" title="Ctrl+Shift+M" onmousedown={(e) => { e.preventDefault(); mark('`'); }}><code>&lt;/&gt;</code></button>
            <button type="button" title="Ctrl+Shift+P" onmousedown={(e) => { e.preventDefault(); mark('||'); }}>{wt('ch_fmt_spoiler')}</button>
          </div>
        {/if}
        {#if recording}
        <div class="ch-in ch-rec">
          <button class="ch-ib" type="button" title={st('c_cancel')} aria-label={st('c_cancel')} onclick={cancelVoice}><Icon name="close" /></button>
          <span class="ch-rec-dot" style:transform="scale({1 + Math.min(1, recLevel * 6) * 0.6})"></span>
          <span class="ch-rec-time">{Math.floor(recMs / 60000)}:{String(Math.floor((recMs / 1000) % 60)).padStart(2, '0')}</span>
          <span class="ch-rec-hint">{wt('ch_rec_hint')}</span>
          <button class="btn grad ch-send" type="button" onclick={sendVoice} aria-label={st('c_send')}><span class="ch-send-t">{st('c_send')}</span><span class="ch-send-i"><Icon name="send" /></span></button>
        </div>
        {:else}
        <div class="ch-in">
          <input type="file" class="sr" multiple bind:this={fileIn} onchange={attach} accept=".jpg,.jpeg,.png,.gif,.webp,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip,.mp3,.ogg,.wav,.mp4,.webm,.m4a" />
          <button class="ch-ib" type="button" title={wt('ch_attach')} aria-label={wt('ch_attach')} disabled={uploading} onclick={() => fileIn?.click()}>{uploading ? '…' : '📎'}</button>
          <button class="ch-ib" class:on={showStickers} type="button" title={wt('ch_stickers_t')} aria-label={wt('ch_stickers_t')} onclick={toggleStickers}>🎨</button>
          <textarea bind:this={ta} bind:value={text} placeholder={st('c_ph')} maxlength="4096" rows="1" oninput={onInput} onkeydown={onKey} onpaste={onPaste}></textarea>
          {#if !editingMsg && !text.trim() && !pending.length && canRecord()}
            <button class="ch-mic" type="button" title={wt('ch_voice')} aria-label={wt('ch_voice')} disabled={uploading} onclick={startVoice}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>
            </button>
          {:else}
          <button class="btn grad ch-send" onclick={send} disabled={sending || uploading || (!text.trim() && !pending.length)} aria-label={st('c_send')}>
            {#if editingMsg}✓{:else}<span class="ch-send-t">{st('c_send')}</span><span class="ch-send-i"><Icon name="send" /></span>{/if}
          </button>
          {/if}
        </div>
        {/if}
      {/if}
    </div>
  </section>
</div>

{#if showNew}<NewChat {people} onclose={() => (showNew = false)} ondone={loadChannels} />{/if}
{#if showInfo && cur}<ChatInfo chan={cur} {people} onmedia={(t) => (mediaTab = t)} onclose={() => (showInfo = false)} onchange={async (leave) => { await loadChannels(); await loadMembers(); if (leave) { showInfo = false; go('/chat'); } }} />{/if}
<dialog class="ch-image-dialog" bind:this={imageDialog} aria-label={gallery?.items[gallery.i]?.name ?? ''} onclose={() => (gallery = null)}
  onclick={(e) => { if (e.target === e.currentTarget) imageDialog?.close(); }}
  onkeydown={(e) => { if (e.key === 'ArrowLeft') galleryStep(-1); else if (e.key === 'ArrowRight') galleryStep(1); }}>
  <button class="ch-image-close" type="button" aria-label={wt('ch_close')} onclick={() => imageDialog?.close()}>×</button>
  {#if gallery}
    {@const g = gallery.items[gallery.i]}
    {#if g}<img src={g.url} alt={g.name} />{/if}
    {#if gallery.items.length > 1}
      <button class="ch-gal-nav prev" type="button" aria-label={wt('ch_prev')} onclick={() => galleryStep(-1)}><Icon name="back" /></button>
      <button class="ch-gal-nav next" type="button" aria-label={wt('ch_next')} onclick={() => galleryStep(1)}><Icon name="chev" /></button>
    {/if}
    <div class="ch-gal-bar">
      <span>{gallery.i + 1} / {gallery.items.length}</span>
      {#if g?.message_id}<button type="button" onclick={() => { const id = g.message_id!; imageDialog?.close(); void jump(id); }}>{wt('ch_to_msg')}</button>{/if}
      {#if g}<a href={g.url} download={g.name}>{wt('ch_download')}</a>{/if}
    </div>
  {/if}
</dialog>
{#if mediaTab && channel}<ChatMedia channel={channel} start={mediaTab} onclose={() => (mediaTab = null)} onjump={(id) => { mediaTab = null; showInfo = false; void jump(id); }} onphotos={(items, i) => openGallery(items, i)} />{/if}

{#snippet richText(nodes: RichNode[])}{#each nodes as n}{#if n.t === 'text'}{n.s}{:else if n.t === 'url'}<a class="ch-link" href={n.href} target="_blank" rel="noopener noreferrer">{n.s}</a>{:else if n.t === 'mn'}<span class="mn">{n.s}</span>{:else if n.t === 'code'}<code class="ch-code">{n.s}</code>{:else if n.t === 'pre'}<pre class="ch-pre">{n.s}</pre>{:else if n.t === 'b'}<b>{@render richText(n.c)}</b>{:else if n.t === 'i'}<i>{@render richText(n.c)}</i>{:else if n.t === 's'}<s>{@render richText(n.c)}</s>{:else if n.t === 'spoiler'}<span class="ch-spoiler" role="button" tabindex="0" title={wt('ch_fmt_spoiler')} onclick={(e) => e.currentTarget.classList.add('open')} onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') e.currentTarget.classList.add('open'); }}>{@render richText(n.c)}</span>{/if}{/each}{/snippet}

<svelte:window onkeydown={(e) => { if (e.key !== 'Escape') return; if (recording) cancelVoice(); else if (sel.length && !fwdIds && !delAsk) sel = []; }} />
{#if fwdIds}<ForwardDialog {channels} ids={fwdIds} onclose={() => (fwdIds = null)} ondone={forwardDone} />{/if}
{#if delAsk}
  <div class="ch-dlgwrap" role="presentation" onclick={(e) => { if (e.target === e.currentTarget) delAsk = null; }}>
    <div class="ch-dlg" role="dialog" aria-modal="true" aria-label={wt('ch_del_title', { n: delAsk.ids.length })}>
      <b>{delAsk.ids.length > 1 ? wt('ch_del_title', { n: delAsk.ids.length }) : wt('ch_del_one')}</b>
      <p>{delAsk.all ? (cur?.kind === 'dm' ? wt('ch_del_hint_dm', { n: label(cur) }) : wt('ch_del_hint_all')) : wt('ch_del_hint_me')}</p>
      <div class="ch-dlg-acts">
        {#if delAsk.all}<button class="btn ch-danger" type="button" onclick={() => doDelete('all')}>{wt('ch_del_all')}</button>{/if}
        <button class="btn" type="button" onclick={() => doDelete('me')}>{wt('ch_del_me')}</button>
        <button class="btn" type="button" onclick={() => (delAsk = null)}>{st('c_cancel')}</button>
      </div>
    </div>
  </div>
{/if}
