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
  import { stickerSvg } from './stickers';
  import './chat.css';

  let { channel }: { channel: string | null } = $props();
  let channels: any[] = $state([]), msgs: any[] = $state([]), people: any[] = $state([]), members: any[] = $state([]);
  let text = $state(''), box: HTMLElement | undefined = $state(), ta: HTMLTextAreaElement | undefined = $state(), fileIn: HTMLInputElement | undefined = $state();
  let err = $state(''), replyTo: any = $state(null), picked: { id: number; name: string }[] = $state([]);
  let readInfoId = $state<number | null>(null);
  let contextMessageId = $state<number | null>(null), contextX = $state(0), contextY = $state(0);
  let messageReaders: any[] = $state([]), readersLoading = $state(false);
  let forwardMessageId = $state<number | null>(null), forwardTo = $state('');
  let selectedMessageId = $state<number | null>(null);
  let editingMsg: any = $state(null);
  let mentionQ: string | null = $state(null), mIdx = $state(0), hit = $state(0);
  let readers: { user_id: number; last_id: number }[] = $state([]), hasMore = $state(false), canMod = $state(false), pins: any[] = $state([]);
  let panel = $state<'none' | 'search' | 'pins'>('none'), sq = $state(''), results: any[] = $state([]);
  let showNew = $state(false), showInfo = $state(false), uploading = $state(false), loaded = $state(false);
  let previewImage: { url: string; name: string } | null = $state(null), imageDialog: HTMLDialogElement | undefined = $state();
  let pasteFile: File | null = $state(null), pasteUrl: string = $state('');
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
  async function openImage(url: string, name: string) {
    previewImage = { url, name };
    await tick();
    if (imageDialog && !imageDialog.open) imageDialog.showModal();
  }
  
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
    typers = {}; unreadFrom = 0; newBelow = 0; atBottom = true; hasMore = false;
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
      if (!(e.target as HTMLElement | null)?.closest('.ch-context-menu')) { contextMessageId = null; forwardMessageId = null; }
    };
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
    return () => { clearInterval(t); clearInterval(c); clearInterval(ty); narrowMq?.removeEventListener('change', onMq); document.removeEventListener('dblclick', onDoubleClick); document.removeEventListener('contextmenu', onContextMenu); document.removeEventListener('click', onDocumentClick); if (eventSource) eventSource.close(); if (listEventSource) listEventSource.close(); };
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

  /* Вставка из буфера обмена Ctrl+V (скриншоты) */
  function onPaste(e: ClipboardEvent) {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          pasteFile = file;
          pasteUrl = URL.createObjectURL(file);
          break;
        }
      }
    }
  }
  function cancelPaste() { pasteFile = null; if (pasteUrl) URL.revokeObjectURL(pasteUrl); pasteUrl = ''; }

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
    if (pasteFile) {
      uploading = true; err = '';
      const fd = new FormData(); fd.append('body', text.trim()); if (replyTo) fd.append('reply_to', String(replyTo.id)); fd.append('file', pasteFile);
      const fToCancel = pasteFile; cancelPaste();
      try { await api.upload(`/api/chat/${encodeURIComponent(channel)}/upload`, fd); text = ''; replyTo = null; if (ta) ta.style.height = '44px'; await poll(); }
      catch (error) { err = sendError(error, wt('ch_file_err')); pasteFile = fToCancel; } finally { uploading = false; }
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

  async function attach(e: Event) {
    const f = (e.currentTarget as HTMLInputElement).files?.[0]; (e.currentTarget as HTMLInputElement).value = '';
    if (!f) return;
    uploading = true; err = '';
    const fd = new FormData(); fd.append('body', text.trim()); if (replyTo) fd.append('reply_to', String(replyTo.id)); fd.append('file', f);
    try { await api.upload(`/api/chat/${encodeURIComponent(channel)}/upload`, fd); text = ''; replyTo = null; if (ta) ta.style.height = '44px'; await poll(); }
    catch (error) { err = sendError(error, wt('ch_file_err')); } finally { uploading = false; }
  }

  async function react(m: any, emoji: string) {
    try { await api.post(`/api/chat/message/${m.id}/react`, { emoji }); await poll(); }
    catch { /* silent */ }
  }

  function del(m: any) { deferDelete(st('c_msg_short'), { hide: () => (msgs = msgs.filter((x) => x.id !== m.id)), restore: () => (msgs = [...msgs, m].sort((a, b) => a.id - b.id)), commit: async () => { await api.del(`/api/chat/message/${m.id}`); loadPins(); } }); }
  async function pin(m: any) { const r = await api.post(`/api/chat/message/${m.id}/pin`); m.pinned = r.pinned; await loadPins(); }
  async function mute() { await api.put(`/api/chat/${encodeURIComponent(channel)}/mute`, { muted: !cur.muted }); await loadChannels(); await refreshNotify(); }
  async function search() {
    const t = sq.trim();
    results = t.length < 2 ? [] : (await api.get(`/api/chat/${encodeURIComponent(channel)}/search?q=${encodeURIComponent(t)}`)).messages;
  }
  async function jump(id: number) {
    const el = box?.querySelector(`[data-id="${id}"]`) as HTMLElement | null;
    if (el) { panel = 'none'; await tick(); (box?.querySelector(`[data-id="${id}"]`) as HTMLElement)?.scrollIntoView({ block: 'center', behavior: 'smooth' }); hit = id; setTimeout(() => (hit = 0), 1600); }
  }
  const mine = (m: any) => m.user_id === app.user!.id;
  const canDel = (m: any) => mine(m) || (cur?.kind === 'group' ? canMod : app.user!.roles.some((r) => r === 'admin' || r === 'hr') && cur?.kind !== 'dm');
  const canPin = (m: any) => !m.system && (cur?.kind === 'dm' || canMod);
  const dayKey = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tashkent' }).format(new Date(iso));
  const todayKey = () => dayKey(new Date().toISOString());
  // текст сообщения: ссылки кликабельны, упоминания подсвечиваются только по реально отмеченным людям
  const URL_RE = /((?:https?:\/\/|www\.)[^\s<>"]*[^\s<>".,;:!?)\]'»])/i;
  const esc = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  function parts(m: any): { s: string; t: 'text' | 'url' | 'mn'; href?: string }[] {
    const names = (m.mentions ?? []).map((id: number) => byId.get(id)?.name).filter(Boolean).map((n: string) => '@' + n.replace(/\s+/g, ' ')).sort((a: string, b: string) => b.length - a.length);
    const mnRe = names.length ? new RegExp(`(${names.map(esc).join('|')})`) : null;
    const out: { s: string; t: 'text' | 'url' | 'mn'; href?: string }[] = [];
    String(m.body ?? '').split(URL_RE).forEach((chunk, i) => {
      if (!chunk) return;
      if (i % 2 === 1) { out.push({ s: chunk, t: 'url', href: /^www\./i.test(chunk) ? `https://${chunk}` : chunk }); return; }
      if (!mnRe) { out.push({ s: chunk, t: 'text' }); return; }
      chunk.split(mnRe).forEach((piece, j) => { if (piece) out.push({ s: piece, t: j % 2 === 1 ? 'mn' : 'text' }); });
    });
    return out;
  }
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
    if (!['dm', 'group'].includes(cur?.kind)) return;
    e.preventDefault();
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
  async function forwardMessage() {
    if (!forwardMessageId || !forwardTo) return;
    try { await api.post(`/api/chat/message/${forwardMessageId}/forward`, { to: forwardTo }); forwardMessageId = null; contextMessageId = null; forwardTo = ''; }
    catch (error) { err = sendError(error); }
  }
  const contextMessage = $derived(msgs.find((m) => m.id === contextMessageId));
  const readDateTime = (iso: string) => new Intl.DateTimeFormat(app.lang === 'uz' ? 'uz-UZ' : 'ru-RU', { timeZone: 'Asia/Tashkent', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
  const pinned = $derived(pins[0]);
  const EMOJIS = ['👍', '❤️', '🔥', '😂', '👏', '🫡'];
</script>

<div class="ch" class:has-chat={!!channel}>
  <ChatList {channels} {channel} {people} {drafts} onnew={() => (showNew = true)} />
  <section class="ch-main">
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

    {#if panel === 'search'}
      <div class="ch-panel"><input placeholder={wt('ch_search_ph')} bind:value={sq} oninput={search} />
        <div class="ch-res">{#each results as m (m.id)}<button onclick={() => jump(m.id)}><b>{m.author}</b> <span class="muted xs">{fmtDate(m.created_at)} {fmtTime(m.created_at)}</span><br />{m.body || `📎 ${m.file?.name ?? ''}`}</button>{:else}{#if sq.trim().length >= 2}<p class="muted small">{wt('ch_none_found')}</p>{/if}{/each}</div></div>
    {:else if panel === 'pins'}
      <div class="ch-panel"><div class="ch-res">{#each pins as m (m.id)}<button onclick={() => jump(m.id)}><b>{m.author}</b> <span class="muted xs">{fmtDate(m.created_at)}</span><br />{m.body || `📎 ${m.file?.name ?? ''}`}</button>{/each}</div></div>
    {:else if pinned}
      <button class="ch-pinbar" onclick={() => jump(pinned.id)}>📌 <b>{pinned.author}:</b> {pinned.body || `📎 ${pinned.file?.name ?? ''}`}</button>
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
          <div class="ch-m" class:me={mine(m)} class:cont class:hit={hit === m.id} class:ctx-selected={selectedMessageId === m.id} data-id={m.id} role="group" aria-label={wt('ch_message')}>
            {#if cont}<span class="sp-av"></span>{:else if !m.former}<a href="#/people/{m.user_id}?tab=profile" aria-label={m.author}><Avatar u={{ id: m.user_id, name: m.author, avatar_v: m.avatar_v, bday: m.bday }} size={36} /></a>{:else}<Avatar u={{ id: m.user_id, name: m.author, avatar_v: m.avatar_v, bday: false }} size={36} />{/if}
            <div class="ch-bub" class:sticker-bubble={!!m.sticker}>
              {#if !cont && !mine(m)}<div class="ch-who">{#if m.former}{m.author}{:else}<a href="#/people/{m.user_id}?tab=profile">{m.author}</a>{/if}{#if m.former}<small class="former">{wt('ch_former')}</small>{:else if m.bday}<small>🎂 {st('c_birthday')}</small>{:else if m.status}<small>{m.status}</small>{/if}</div>{/if}
              {#if m.reply_to && m.reply_author}
                <button class="ch-quote" onclick={() => jump(m.reply_to)}><b>{m.reply_author}</b><span>{m.reply_body}</span></button>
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
              {#if m.file}
                {#if /^image\//.test(m.file.mime)}<button type="button" class="ch-img-open" aria-label={m.file.name} onclick={() => openImage(`/api/chat/file/${m.file.id}`, m.file.name)}><img class="ch-img" src="/api/chat/file/{m.file.id}" alt={m.file.name} loading="lazy" /></button>
                {:else}<a class="ch-file" href="/api/chat/file/{m.file.id}" download={m.file.name}>📎 <span><b>{m.file.name}</b><small>{sizeL(m.file.size)}</small></span></a>{/if}
              {/if}
              {#if m.body && !m.sticker}<div class="ch-body">{#each parts(m) as p}{#if p.t === 'mn'}<span class="mn">{p.s}</span>{:else if p.t === 'url'}<a class="ch-link" href={p.href} target="_blank" rel="noopener noreferrer">{p.s}</a>{:else}{p.s}{/if}{/each}</div>{/if}
              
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
              {#if canDel(m)}<button onclick={() => del(m)} title={st('c_del')}>✕</button>{/if}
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
        <div class="ch-context-reactions">{#each EMOJIS as em}<button type="button" title={em} onclick={() => { react(contextMessage, em); contextMessageId = null; }}>{em}</button>{/each}</div>
        {#if !archived && !peerGone}<button type="button" role="menuitem" onclick={() => { replyToMessage(contextMessage); contextMessageId = null; }}>↩ <span>{app.lang === 'uz' ? 'Javob berish' : 'Ответить'}</span></button>{/if}
        <button type="button" role="menuitem" onclick={() => copyMessageText(contextMessage)}>▢ <span>{app.lang === 'uz' ? 'Matnni nusxalash' : 'Копировать текст'}</span></button>
        <button type="button" role="menuitem" onclick={() => copyMessageLink(contextMessage)}>↗ <span>{app.lang === 'uz' ? 'Xabar havolasini nusxalash' : 'Копировать ссылку'}</span></button>
        {#if contextMessage.body || contextMessage.sticker}
          <button type="button" role="menuitem" onclick={() => (forwardMessageId = contextMessage.id)}>➦ <span>{app.lang === 'uz' ? 'Uzatish' : 'Переслать'}</span></button>
        {/if}
        {#if cur?.kind === 'group' && mine(contextMessage)}
          <div class="ch-context-readers">
            <b>{app.lang === 'uz' ? 'Kim ko‘rdi' : 'Кто просмотрел'}</b>
            {#if readersLoading}<small>{app.lang === 'uz' ? 'Yuklanmoqda…' : 'Загрузка…'}</small>
            {:else if messageReaders.length}
              {#each messageReaders as reader (reader.user_id)}<div><span>{reader.name}</span><time>{readDateTime(reader.read_at)}</time></div>{/each}
            {:else}<small>{app.lang === 'uz' ? 'Hozircha hech kim ko‘rmadi' : 'Пока никто не просмотрел'}</small>{/if}
          </div>
        {/if}
        <button type="button" role="menuitem" onclick={() => { selectedMessageId = selectedMessageId === contextMessage.id ? null : contextMessage.id; contextMessageId = null; }}>☑ <span>{app.lang === 'uz' ? 'Tanlash' : 'Выбрать'}</span></button>
        {#if canDel(contextMessage)}<button type="button" role="menuitem" class="danger" onclick={() => { del(contextMessage); contextMessageId = null; }}>▤ <span>{app.lang === 'uz' ? 'O‘chirish' : 'Удалить'}</span></button>{/if}
        {#if forwardMessageId === contextMessage.id}
          <div class="ch-forward-pick"><select bind:value={forwardTo}><option value="">{app.lang === 'uz' ? 'Chatni tanlang' : 'Выберите чат'}</option>{#each channels.filter((c) => c.id !== channel && !c.archived) as c}<option value={c.id}>{label(c)}</option>{/each}</select><button type="button" disabled={!forwardTo} onclick={forwardMessage}>{app.lang === 'uz' ? 'Yuborish' : 'Отправить'}</button></div>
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
        {#if pasteFile}
          <div class="ch-paste-preview">
            <img src={pasteUrl} alt={wt('ch_paste')} />
            <div style="flex: 1;"><b>{wt('ch_paste')}</b><br /><small class="muted">{pasteFile.name} ({sizeL(pasteFile.size)})</small></div>
            <button class="g-act" aria-label={app.lang === "uz" ? "Rasmni olib tashlash" : "Удалить изображение"} onclick={cancelPaste}>✕</button>
          </div>
        {/if}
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
        <div class="ch-in">
          <input type="file" class="sr" bind:this={fileIn} onchange={attach} accept=".jpg,.jpeg,.png,.gif,.webp,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip,.mp3,.ogg,.wav,.mp4" />
          <button class="ch-ib" type="button" title={wt('ch_attach')} aria-label={wt('ch_attach')} disabled={uploading} onclick={() => fileIn?.click()}>{uploading ? '…' : '📎'}</button>
          <button class="ch-ib" class:on={showStickers} type="button" title={wt('ch_stickers_t')} aria-label={wt('ch_stickers_t')} onclick={toggleStickers}>🎨</button>
          <textarea bind:this={ta} bind:value={text} placeholder={st('c_ph')} maxlength="1000" rows="1" oninput={onInput} onkeydown={onKey} onpaste={onPaste}></textarea>
          <button class="btn grad ch-send" onclick={send} disabled={sending || uploading || (!text.trim() && !pasteFile)} aria-label={st('c_send')}>
            {#if editingMsg}✓{:else}<span class="ch-send-t">{st('c_send')}</span><span class="ch-send-i"><Icon name="send" /></span>{/if}
          </button>
        </div>
      {/if}
    </div>
  </section>
</div>

{#if showNew}<NewChat {people} onclose={() => (showNew = false)} ondone={loadChannels} />{/if}
{#if showInfo && cur}<ChatInfo chan={cur} {people} onclose={() => (showInfo = false)} onchange={async (leave) => { await loadChannels(); await loadMembers(); if (leave) { showInfo = false; go('/chat'); } }} />{/if}
<dialog class="ch-image-dialog" bind:this={imageDialog} aria-label={previewImage?.name ?? ''} onclose={() => (previewImage = null)} onclick={(e) => { if (e.target === e.currentTarget) imageDialog?.close(); }}>
  <button class="ch-image-close" type="button" aria-label={app.lang === 'uz' ? 'Yopish' : 'Закрыть'} onclick={() => imageDialog?.close()}>×</button>
  {#if previewImage}<img src={previewImage.url} alt={previewImage.name} />{/if}
</dialog>
