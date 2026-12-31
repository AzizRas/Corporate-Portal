<script lang="ts">
  // Список чатов в духе Telegram: один ряд на чат (аватар, имя, время, превью последнего сообщения или черновик,
  // счётчики непрочитанного и упоминаний), сортировка по последней активности, поиск по чатам и людям.
  import { userKey } from '../lib/user-key';
  import { dtf } from '../lib/dtf';
  import { api } from '../lib/api';
  import { app, go } from '../lib/state.svelte';
  import { st } from '../lib/s18n';
  import { untrack } from 'svelte';
  import { wt } from '../lib/w18n';
  import { notif } from '../lib/notify.svelte';
  import Avatar from '../components/Avatar.svelte';
  import Icon from '../components/Icon.svelte';
  import { DELETED_NAME, firstName, personName } from '../lib/deleted';
  import { typingLabel } from './typing';
  import { plainText } from './rich';
  import ChatAva from './ChatAva.svelte';
  import { sysText } from './sys';
  import { confirmBox, alertBox } from '../lib/dialog.svelte';
  import { fitMenu } from '../lib/fit';
  import { menuLock } from '../lib/menu-lock';
  import { hscroll } from '../lib/hscroll';
  import { flip } from 'svelte/animate';
  import { bump } from '../lib/motion';
  import { replay, tabInk } from '../lib/motion-ui';
  import Skeleton from '../components/Skeleton.svelte';
  import MediaThumb from './MediaThumb.svelte';
  import Peek from './Peek.svelte';
  import { picSrc } from './spoil.svelte';
  import { sand } from './spoiler-fx';
  import { t as az } from '../ariza/core.svelte';
  import { presenceText } from '../lib/presence';
  import { fmtDate, fmtWeekday, fmtDay } from '../lib/format';

  let { channels, channel, people, drafts, draftAt = {}, typing = {}, folders, leftChats = [], compact = false, loading = false, replies = null, ariza = null, onnew, onchanged, oneditfolders, onremove, onreturn, oninfo }: {
    channels: any[]; channel: string | null; people: any[]; drafts: Record<string, string>; draftAt?: Record<string, number>; typing?: Record<string, string[]>; folders: any[]; leftChats?: any[]; compact?: boolean; loading?: boolean; replies?: { last: any; unread: number; muted?: boolean } | null;
    /** мои запросы срока; null — человек их не отправляет, ряда «Заявки» нет */ ariza?: { pending: number; reply: number; fresh: number; last: any } | null;
    onnew: () => void; onchanged: () => void; oneditfolders: (f?: any) => void; onremove?: (c: any) => void; onreturn?: (id: string) => void; /** карточка чата поверх страницы, сам чат не открывается */ oninfo?: (id: string) => void;
  } = $props();
  // стандартные папки подписываются на языке интерфейса, пока их не переименовали
  const fname = (f: any) => (f.preset ? wt(`ch_fp_${f.preset}`) : f.name);
  const marked = (id: string) => !!notif.chat[id]?.marked;
  let showLeft = $state(false), folderSub = $state(false);
  $effect(() => { if (!menu && !sMenu) folderSub = false; });
  // папки сверху (как в Telegram): «Все чаты» и свои; выбранная помнится
  let folderId = $state(Number(localStorage.getItem('chat-folder') ?? 0) || 0);
  $effect(() => { try { localStorage.setItem('chat-folder', String(folderId)); } catch { /* приватный режим */ } });
  const folder = $derived(folders.find((f) => f.id === folderId) ?? null);
  // чат региона — группа: в нём пишут все участники, поэтому его место в «Группах», а не в «Каналах»
  const kindOf = (c: any) => (c.kind === 'dept' || c.kind === 'ext' ? 'company' : c.kind === 'region' ? 'group' : c.kind === 'saved' ? 'dm' : c.kind);
  const inFolder = (f: any, c: any) => {
    if (!f) return true;
    if (f.exclude_muted && c.muted) return false;
    if (f.exclude_read && !(notif.chat[c.id]?.n ?? 0) && !marked(c.id)) return false;
    return f.channels.includes(c.id) || f.kinds.includes(kindOf(c));
  };
  // личный архив (как в Telegram) и чаты, архивированные администратором, живут в разделе «Архив»
  const isArch = (c: any) => !!(c.archived || c.in_archive);
  // счётчик на вкладке папки: сколько непрочитанных сообщений; серый, если все они из заглушённых чатов
  const tabUnread = (f: any) => {
    let n = 0, active = false;
    for (const c of channels) {
      if (isArch(c) || !inFolder(f, c)) continue;
      const k = (notif.chat[c.id]?.n ?? 0) || (marked(c.id) ? 1 : 0);
      if (k) { n += k; if (!c.muted) active = true; }
    }
    return { n, active };
  };
  const allU = $derived(tabUnread(null));
  const big = (n: number) => (n > 999 ? `${Math.floor(n / 1000)}K` : String(n));
  // меню ряда: правая кнопка мыши или долгое нажатие
  let menu: { c: any; x: number; y: number } | null = $state(null);
  let press: ReturnType<typeof setTimeout> | null = null, pressed = false;
  function openMenu(e: MouseEvent | Touch, c: any) {
    menu = { c, x: Math.min(e.clientX, window.innerWidth - 240), y: Math.min(e.clientY, window.innerHeight - 260) };
  }
  function touchStart(e: TouchEvent, c: any) { pressed = false; const t = e.touches[0]; press = setTimeout(() => { pressed = true; openMenu(t, c); }, 500); }
  function touchEnd(e: TouchEvent) { if (press) clearTimeout(press); press = null; if (pressed) { e.preventDefault(); pressed = false; } }
  // Alt + щелчок по чату — быстрый просмотр, как в Telegram. preventDefault обязателен: иначе браузер скачает ссылку
  let peek: { c: any; x: number; y: number } | null = $state(null);
  const peekChat = $derived(peek && (channels.find((c) => c.id === peek!.c.id) ?? peek.c));
  function peekAt(e: MouseEvent, c: any): boolean {
    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return false;
    e.preventDefault(); menu = null;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect(), key = !e.detail;   // Alt + Enter: координат мыши нет
    peek = { c, x: key ? r.left + r.width / 2 : e.clientX, y: key ? r.top : e.clientY };
    return true;
  }
  let err = $state('');
  async function act(fn: () => Promise<unknown>) {
    menu = null; sMenu = null; err = '';
    try { await fn(); onchanged(); }
    catch (e: any) { err = e?.code === 'pin_limit' ? wt('ch_pin_limit') : wt('ch_err'); setTimeout(() => (err = ''), 3000); }
  }
  const pinChat = (c: any, on: boolean) => act(() => api.put(`/api/chat/${encodeURIComponent(c.id)}/pin-chat`, { pinned: on }));
  const muteChat = (c: any, on: boolean) => act(() => api.put(`/api/chat/${encodeURIComponent(c.id)}/mute`, { muted: on }));
  const markRead = (c: any) => act(() => api.post(`/api/chat/${encodeURIComponent(c.id)}/read`, { last_id: 2147483647 }));
  const markUnread = (c: any) => act(() => api.post(`/api/chat/${encodeURIComponent(c.id)}/unread`, { unread: true }));
  async function clearChat(c: any) {
    menu = null;
    if (!(await confirmBox(wt('ch_clear_q'), { ok: wt('ch_clear'), danger: true }))) return;
    await act(() => api.post(`/api/chat/${encodeURIComponent(c.id)}/clear`));
  }
  const archChat = (c: any, on: boolean) => act(() => api.post(`/api/chat/${encodeURIComponent(c.id)}/archive-me`, { archived: on }));
  const toFolder = (c: any, f: any) => act(() => api.put(`/api/chat/folders/${f.id}`, { ...f, channels: f.channels.includes(c.id) ? f.channels.filter((x: string) => x !== c.id) : [...f.channels, c.id] }));

  let q = $state(''), showArch = $state(false), opening = $state(0);
  // ряд «Архив», как в Telegram: развёрнут, свёрнут в тонкую строку или убран в кнопку рядом с папками
  const ARCH_KEY = 'chat-arch-mode';
  let archMode: 'full' | 'collapsed' | 'menu' = $state((() => { try { const v = localStorage.getItem(ARCH_KEY); return v === 'collapsed' || v === 'menu' ? v : 'full'; } catch { return 'full'; } })());
  let archMenu: { x: number; y: number } | null = $state(null);
  function setArchMode(v: typeof archMode) { archMode = v; archMenu = null; try { localStorage.setItem(ARCH_KEY, v); } catch { /* приватный режим */ } }
  const openArchMenu = (e: MouseEvent) => { e.preventDefault(); archMenu = { x: Math.min(e.clientX, window.innerWidth - 260), y: Math.min(e.clientY, window.innerHeight - 200) }; };
  async function archHelp() { archMenu = null; await alertBox(wt('ch_arch_help'), { title: wt('ch_archive') }); }
  const me = $derived(app.user?.id);
  const label = (c: any) => (app.lang === 'uz' ? c.name_uz : c.name_ru) || c.name_ru;
  const byId = $derived(new Map(people.map((p) => [p.id, p])));
  const ts = (c: any) => (c.last_at ? new Date(c.last_at).getTime() : 0);
  // по последней активности; чаты без сообщений — в конце, в прежнем порядке
  // закреплённые — сверху в своём порядке, остальные по последней активности
  // личный чат без единого сообщения показываем, только пока он открыт или в нём есть черновик (как в Telegram)
  const hasDraft = (c: any) => !!drafts[c.id]?.trim();
  // чужие регионы (старший, супервайзер, оператор видят все 14) — тоже с первого сообщения; пустой открывается через поиск
  const listed = (c: any) => (c.kind !== 'dm' && (c.kind !== 'region' || c.own)) || !!c.last_at || c.id === channel || hasDraft(c) || c.pinned_pos != null;
  // недописанное поднимает чат, как новое сообщение; у старых черновиков времени нет — они стоят по последнему сообщению
  const ts2 = (c: any) => Math.max(ts(c), draftAt[c.id] ?? 0) || (hasDraft(c) ? Date.now() : 0);
  // «Ответы», как в Telegram: ряд появляется с первым ответом на ваш комментарий и стоит среди чатов по времени
  const repliesChat = $derived(replies?.last ? { id: 'replies', kind: 'replies', last_at: replies.last.created_at } : null);
  // закреплённые можно перетаскивать мышью (как в Telegram Desktop): пока порядок не сохранился, держим его у себя
  let localOrder: string[] | null = $state(null);
  const pinPos = (c: any) => (c.pinned_pos == null ? 1e9 : localOrder ? (localOrder.indexOf(c.id) + 1 || 1e8) : c.pinned_pos);
  const sorted = $derived([...channels, ...(repliesChat && !folder ? [repliesChat] : [])].filter((c) => !isArch(c) && inFolder(folder, c) && listed(c)).sort((a, b) =>
    pinPos(a) - pinPos(b) || ts2(b) - ts2(a)));
  // разметка идёт по номерам чатов: пока порядок прежний, список не сверяется и не измеряется целиком — меняется только сам ряд
  const orderKey = $derived(sorted.map((c) => c.id).join('\n'));
  const order = $derived(orderKey ? orderKey.split('\n') : []);
  const rowOf = $derived(new Map<string, any>(sorted.map((c) => [c.id, c])));
  // ряды за пределами экрана переставляются без анимации
  const glide = (node: Element, r: { from: DOMRect; to: DOMRect }) => {
    const seen = (b: DOMRect) => b.bottom > 0 && b.top < window.innerHeight;
    return seen(r.from) || seen(r.to) ? flip(node, r, { duration: 160 }) : { duration: 0 };
  };
  const pinnedIds = () => channels.filter((c) => c.pinned_pos != null).sort((a, b) => a.pinned_pos - b.pinned_pos).map((c) => c.id as string);
  // список с сервера пришёл уже в новом порядке — свой порядок больше не нужен
  $effect(() => { const ids = pinnedIds().join(); if (untrack(() => localOrder?.join() === ids)) localOrder = null; });
  let drag: { id: string; y: number; moved: boolean } | null = $state(null), dragSwallow = false;
  function pinDown(e: PointerEvent, c: any) {
    if (e.pointerType !== 'mouse' || e.button !== 0 || e.altKey || c.pinned_pos == null || needle) return;
    drag = { id: c.id, y: e.clientY, moved: false };
    const start = localOrder ?? pinnedIds();
    const move = (ev: PointerEvent) => {
      if (!drag) return;
      if (!drag.moved && Math.abs(ev.clientY - drag.y) < 6) return;
      drag.moved = true; ev.preventDefault();
      // место — по середине рядов закреплённых, видимых в списке
      const rows = [...document.querySelectorAll<HTMLElement>('.cl-scroll [data-pin]')];
      const over = rows.find((r) => { const b = r.getBoundingClientRect(); return ev.clientY < b.top + b.height / 2; });
      const visible = rows.map((r) => r.dataset.pin!);
      const cur = (localOrder ?? start).filter((id) => id !== drag!.id);
      const before = over ? over.dataset.pin! : null;
      let at: number;
      if (before && before !== drag.id) at = cur.indexOf(before);
      else if (before === drag.id) return;
      else { const rest = visible.filter((id) => id !== drag!.id), lastVis = rest[rest.length - 1]; at = lastVis ? cur.indexOf(lastVis) + 1 : cur.length; }
      const next = [...cur.slice(0, at), drag.id, ...cur.slice(at)];
      if (next.join() !== (localOrder ?? start).join()) localOrder = next;
    };
    const up = async () => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up);
      const d = drag; drag = null;
      if (!d?.moved) return;
      dragSwallow = true; setTimeout(() => (dragSwallow = false), 0);
      if (!localOrder || localOrder.join() === start.join()) { localOrder = null; return; }
      try { await api.put('/api/chat/pinned-order', { channels: localOrder }); onchanged(); }
      catch { localOrder = null; err = wt('ch_err'); setTimeout(() => (err = ''), 3000); }
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  }
  const arch = $derived(channels.filter(isArch).sort((a, b) => (a.pinned_pos ?? 1e9) - (b.pinned_pos ?? 1e9) || ts2(b) - ts2(a)));
  const archN = $derived(arch.reduce((s, c) => s + ((notif.chat[c.id]?.n ?? 0) || (marked(c.id) ? 1 : 0)), 0));
  // открытый чат ушёл из архива (пришло сообщение) — раздел закрывается сам, когда пустеет
  $effect(() => { if (showArch && !arch.length) showArch = false; });
  const needle = $derived(q.trim().toLowerCase());
  const found = $derived(needle ? channels.filter((c) => label(c).toLowerCase().includes(needle)) : []);
  // люди, с которыми ещё нет личного чата, — можно начать переписку прямо из поиска
  const dmPeers = $derived(new Set(channels.filter((c) => c.kind === 'dm').map((c) => c.peer?.id)));
  const foundPeople = $derived(needle.length < 2 ? [] : people.filter((p) => p.id !== me && !dmPeers.has(p.id) && p.name.toLowerCase().includes(needle)).slice(0, 12));

  // вкладки папок: колесо мыши и перетаскивание листают их по горизонтали (lib/hscroll.ts), стрелки — когда что-то спрятано за краем
  let fBox: HTMLDivElement | undefined = $state(), fCanL = $state(false), fCanR = $state(false);
  function fUpd() { if (!fBox) return; fCanL = fBox.scrollLeft > 2; fCanR = fBox.scrollLeft + fBox.clientWidth < fBox.scrollWidth - 2; }
  function fScrollBy(dir: number) { fBox?.scrollBy({ left: dir * Math.max(120, (fBox?.clientWidth ?? 200) * 0.7), behavior: 'smooth' }); }
  $effect(() => {
    void folders.length; void folderId;
    if (!fBox) return;
    const ro = new ResizeObserver(fUpd); ro.observe(fBox);
    queueMicrotask(() => { fBox?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); fUpd(); });
    return () => ro.disconnect();
  });
  // сообщения во всех чатах: запрос с задержкой, устаревшие ответы отбрасываются; можно сузить по датам
  let hits: any[] = $state([]), hitsMore = $state(false), hitsBusy = $state(false), dFrom = $state(''), dTo = $state(''), showDates = $state(false);
  let seq = 0;
  async function findMsgs(more = false) {
    const t = needle, my = ++seq;
    if (t.length < 2) { hits = []; hitsMore = false; return; }
    hitsBusy = true;
    try {
      const qs = new URLSearchParams({ q: t });
      if (dFrom) qs.set('from', dFrom); if (dTo) qs.set('to', dTo);
      if (more && hits.length) qs.set('before', String(hits[hits.length - 1].id));
      const r = await api.get(`/api/chat/search?${qs}`);
      if (my !== seq) return;
      hits = more ? [...hits, ...r.messages] : r.messages; hitsMore = r.more;
    } catch { if (my === seq) hits = more ? hits : []; }
    finally { if (my === seq) hitsBusy = false; }
  }
  $effect(() => { void needle; void dFrom; void dTo; const t = setTimeout(() => findMsgs(), 280); return () => clearTimeout(t); });
  function hitText(m: any) {
    const body = plainText(m.body ?? '');
    if (!body) return m.file?.name ?? (m.poll ? wt('ch_pv_poll') : '');
    const i = body.toLowerCase().indexOf(needle);
    return i > 40 ? '…' + body.slice(i - 30) : body;
  }
  const dayKey = (d: Date) => dtf('en-CA', { timeZone: 'Asia/Tashkent' }).format(d);
  // ряды без изменений не перерисовываются, поэтому смену суток отмечаем сами: вчерашнее «10:02» станет днём недели
  let today = $state(dayKey(new Date()));
  $effect(() => { const t = setInterval(() => { today = dayKey(new Date()); }, 60_000); return () => clearInterval(t); });
  function when(iso: string | null) {
    if (!iso) return '';
    const d = new Date(iso), now = new Date(), loc = app.lang === 'uz' ? 'uz' : 'ru';
    const opts = (o: Intl.DateTimeFormatOptions) => dtf(loc, { timeZone: 'Asia/Tashkent', ...o }).format(d);
    if (dayKey(d) === today) return opts({ hour: '2-digit', minute: '2-digit' });
    const days = (now.getTime() - d.getTime()) / 86_400_000;
    if (days < 6) return fmtWeekday(iso);
    if (d.getFullYear() === now.getFullYear()) return fmtDay(iso);
    return opts({ day: '2-digit', month: '2-digit', year: '2-digit' });
  }
  /** Последнее по запросам срока: «Заявка 123: ждём ответа» или «…: срок 28.12». */
  const etaText = (x: any) => `${az('Заявка', 'Ariza')} ${x.request}: ${x.status === 'unhappy' ? az('клиент недоволен', 'mijoz norozi') : x.status === 'pending' ? az('запрошен срок', 'muddat so‘raldi') : `${az('срок', 'muddat')} ${x.date.slice(8, 10)}.${x.date.slice(5, 7)}`}`;
  function who(c: any) {
    if (c.eta_last) return '';
    if (!c.last_kind || c.last_kind === 'system') return '';
    if (c.last_user_id === me) return `${st('c_you')}: `;
    if (c.kind === 'dm') return '';
    if (!c.last_user_id) return c.kind === 'channel' || c.kind === 'saved' || c.kind === 'replies' ? '' : `${personName(DELETED_NAME)}: `;
    const n = byId.get(c.last_user_id)?.name;
    return n ? `${n.split(/\s+/)[0]}: ` : '';
  }
  function preview(c: any) {
    if (c.eta_last) return etaText(c.eta.last);
    const body = plainText(c.last_body ?? '').replace(/\s+/g, ' ').trim();
    switch (c.last_kind) {
      case 'photo': return body ? `${wt('ch_pv_photo')}, ${body}` : wt('ch_pv_photo');
      case 'file': return body || c.last_file || wt('ch_pv_file');
      case 'sticker': return wt('ch_pv_sticker');
      case 'voice': return wt('ch_pv_voice');
      case 'album': return body ? `${wt('ch_pv_album', { n: c.last_files })}, ${body}` : wt('ch_pv_album', { n: c.last_files });
      case 'video': return body ? `${wt('ch_pv_video')}, ${body}` : wt('ch_pv_video');
      case 'audio': return body || c.last_file || wt('ch_pv_audio');
      case 'system': return c.last_system ? sysText(c.last_system, c.kind) : body || wt('ch_pv_event');
      case 'poll': return `${wt('ch_pv_poll')}: ${body}`;
      case 'text': return body;
      default: return wt('ch_pv_empty');
    }
  }
  const unread = (id: string) => notif.chat[id]?.n ?? 0;
  const mentions = (id: string) => notif.chat[id]?.mentions ?? 0;
  const hearts = (id: string) => notif.chat[id]?.rx ?? 0;
  const href = (c: any) => `#/chat/${encodeURIComponent(c.id)}`;

  async function startDm(p: any) {
    if (opening) return;
    opening = p.id;
    try { const r = await api.post('/api/chat/dm', { user_id: p.id }); if (sOpen) picked(r.channel); q = ''; go(`/chat/${encodeURIComponent(r.channel)}`); }
    catch { /* человек недоступен — ряд просто не откроется */ }
    finally { opening = 0; }
  }
  /* Поиск, как в Telegram: по щелчку — вкладки (чаты, каналы, фото, видео, ссылки, файлы, голосовые),
     «Собеседники» — с кем чаще всего переписывались лично — и «Недавние» — что открывали из поиска */
  type STab = 'chats' | 'channels' | 'photo' | 'video' | 'link' | 'file' | 'voice';
  const STABS: STab[] = ['chats', 'channels', 'photo', 'video', 'link', 'file', 'voice'];
  const stabName = (t: STab) => (t === 'chats' ? wt('ch_st_chats') : t === 'channels' ? wt('ch_st_channels') : wt(`ch_mt_${t}`));
  let sOpen = $state(false), sTab = $state<STab>('chats'), partners: string[] = $state([]), partnersMore = $state(false), sInput: HTMLInputElement | undefined = $state();
  const RECENT_KEY = userKey('chat-search-recent');
  let recent: string[] = $state((() => { try { return JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]'); } catch { return []; } })());
  const saveRecent = (v: string[]) => { recent = v; try { localStorage.setItem(RECENT_KEY, JSON.stringify(v)); } catch { /* приватный режим */ } };
  const remember = (id: string) => saveRecent([id, ...recent.filter((x) => x !== id)].slice(0, 20));
  const byChan = $derived(new Map(channels.map((c) => [c.id, c])));
  const recentChats = $derived(recent.map((id) => byChan.get(id)).filter(Boolean) as any[]);
  const chanList = $derived(channels.filter((c) => c.kind === 'channel' && (!needle || label(c).toLowerCase().includes(needle))));
  let partnersLoaded = false;
  function openSearch() {
    sOpen = true;
    if (!partnersLoaded) { partnersLoaded = true; void api.get('/api/chat/frequent').then((r) => (partners = r.channels)).catch(() => {}); }
  }
  // правая кнопка по собеседнику или недавнему, как в Telegram: открыть, в папку, профиль, убрать из списка
  let sMenu: { c: any; x: number; y: number; from: 'partner' | 'recent' } | null = $state(null);
  const PARTNERS_KEY = userKey('chat-partners-hidden'), PARTNERS_OFF = userKey('chat-partners-off');
  let partnersHidden: string[] = $state((() => { try { return JSON.parse(localStorage.getItem(PARTNERS_KEY) ?? '[]'); } catch { return []; } })());
  let partnersOff = $state((() => { try { return localStorage.getItem(PARTNERS_OFF) === '1'; } catch { return false; } })());
  const partnerChats = $derived(partnersOff ? [] : partners.filter((id) => !partnersHidden.includes(id)).map((id) => byChan.get(id)).filter(Boolean) as any[]);
  const keep = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* приватный режим */ } };
  function openSMenu(e: MouseEvent, c: any, from: 'partner' | 'recent') { e.preventDefault(); sMenu = { c, x: e.clientX, y: e.clientY, from }; }
  function sGo(c: any, info = false) { sMenu = null; picked(c.id); go(`/chat/${encodeURIComponent(c.id)}${info ? '?info=1' : ''}`); }
  function sNewWindow(c: any) { sMenu = null; window.open(`${location.pathname}${location.search}#/chat/${encodeURIComponent(c.id)}`, '_blank', 'noopener'); }
  function sRemove(m: { c: any; from: string }) {
    sMenu = null;
    if (m.from === 'recent') saveRecent(recent.filter((x) => x !== m.c.id));
    else { partnersHidden = [...partnersHidden, m.c.id]; keep(PARTNERS_KEY, JSON.stringify(partnersHidden)); }
  }
  async function sRemoveAll(from: 'partner' | 'recent') {
    sMenu = null;
    if (from === 'recent') { await clearRecent(); return; }
    if (!(await confirmBox(wt('ch_partners_off_q'), { ok: wt('ch_partners_off'), danger: true }))) return;
    partnersOff = true; keep(PARTNERS_OFF, '1');
  }
  async function clearRecent() {
    if (await confirmBox(wt('ch_clear_recent_q'), { ok: 'OK' })) saveRecent([]);
  }
  const openLabel = (c: any) => (c.kind === 'dm' ? wt('ch_write') : c.kind === 'channel' ? wt('ch_open_channel') : wt('ch_open_group'));
  const infoLabel = (c: any) => (c.kind === 'dm' ? wt('ch_view_profile') : c.kind === 'channel' ? wt('ch_channel_info') : wt('ch_chat_info'));
  // «Показать ещё» — когда собеседники не помещаются в одну строку
  let pBox: HTMLElement | undefined = $state(), pOver = $state(false);
  $effect(() => {
    if (!pBox) return;
    const el = pBox, upd = () => { pOver = el.scrollWidth > el.clientWidth + 2; };
    const ro = new ResizeObserver(upd); ro.observe(el); upd();
    return () => ro.disconnect();
  });
  function closeSearch() { sOpen = false; q = ''; sTab = 'chats'; partnersMore = false; sInput?.blur(); }
  /** «Все чаты» в поиске по чату: тот же текст ищем по всем чатам. */
  export function searchAll(text: string) { q = text; sTab = 'chats'; openSearch(); sInput?.focus(); }
  function picked(id: string) { remember(id); closeSearch(); }
  function onKey(e: KeyboardEvent) { if (e.key === 'Escape') { e.stopPropagation(); if (q) q = ''; else closeSearch(); } }
  // подпись в поиске: «в сети» / «был(а) недавно» у человека, число подписчиков или участников у канала и группы
  function subOf(c: any) {
    if (c.kind === 'dm') return c.peer?.id == null ? '' : c.peer.online ? wt('ch_online') : presenceText(c.peer?.last_active_at, !!c.peer?.recently, app.lang).toLowerCase();
    if (c.kind === 'channel') return c.members_n != null ? wt('ch_subscribers_n', { n: c.members_n }) : wt('ch_k_channel');
    if (c.kind === 'group') return c.members_n != null ? wt('ch_members_n', { n: c.members_n }) : wt('ch_k_group');
    return '';
  }
  // вкладки с медиа: поиск по всем чатам, текст необязателен
  let mHits: any[] = $state([]), mBusy = $state(false), mMore = $state(false), mSeq = 0;
  async function findMedia(more = false) {
    if (sTab === 'chats' || sTab === 'channels') return;
    const my = ++mSeq, t = sTab;
    mBusy = true;
    try {
      const qs = new URLSearchParams({ type: t, q: needle });
      if (more && mHits.length) qs.set('before', String(mHits[mHits.length - 1].id));
      const r = await api.get(`/api/chat/search?${qs}`);
      if (my !== mSeq) return;
      mHits = more ? [...mHits, ...r.messages] : r.messages; mMore = r.more;
    } catch { if (my === mSeq && !more) mHits = []; }
    finally { if (my === mSeq) mBusy = false; }
  }
  $effect(() => { void sTab; void needle; if (!sOpen) return; mHits = []; const t = setTimeout(() => findMedia(), 200); return () => clearTimeout(t); });
  const mFiles = (m: any): any[] => m.files ?? (m.file ? [m.file] : []);
  const mUrl = (b: string) => (b?.match(/(https?:\/\/|www\.)[^\s<>"']+/i)?.[0] ?? '');
  const mHost = (u: string) => { try { return new URL(u.startsWith('www.') ? `https://${u}` : u).hostname.replace(/^www\./, ''); } catch { return u; } };
  const openHit = (m: any) => { remember(m.chat.id); closeSearch(); go(`/chat/${encodeURIComponent(m.chat.id)}?message=${m.id}`); };
  // как в Telegram: в личке — «печатает», в группе — кто именно
  function typingText(c: any) {
    return typingLabel(typing[c.id] ?? [], c.kind === 'dm');
  }
</script>

<!-- узкий список: на углу аватара — один, самый важный значок -->
{#snippet corner(c: any)}
  {#if unread(c.id)}<em class="cl-cn" class:quiet={c.muted}>{unread(c.id) > 99 ? '99+' : unread(c.id)}</em>
  {:else if c.eta?.wait}<em class="cl-cn wait" title={az('Ждут ответа по заявкам', 'Arizalar bo‘yicha javob kutilmoqda')}>{c.eta.wait > 99 ? '99+' : c.eta.wait}</em>
  {:else if mentions(c.id)}<em class="cl-cn" title={wt('ch_mentions')}>@</em>
  {:else if hearts(c.id)}<em class="cl-cn cl-rx" role="img" aria-label={wt('ch_rx_new')} title={wt('ch_rx_new')}><Icon name="heart" inline /></em>
  {:else if marked(c.id)}<em class="cl-cn dot" class:quiet={c.muted} aria-label={wt('ch_marked_unread')}></em>{/if}
{/snippet}
{#snippet row(c: any)}
  {@const draft = c.id !== channel ? drafts[c.id]?.trim() : ''}
  <a class="cl-row" class:on={c.id === channel} class:dragging={drag?.moved && drag.id === c.id} href={href(c)} draggable="false" data-pin={c.pinned_pos != null && !needle ? c.id : undefined}
    onpointerdown={(e) => pinDown(e, c)} onclick={(e) => { if (dragSwallow) { e.preventDefault(); return; } if (peekAt(e, c)) return; if (sOpen) picked(c.id); q = ''; }}
    oncontextmenu={(e) => { e.preventDefault(); openMenu(e, c); }} ontouchstart={(e) => touchStart(e, c)} ontouchend={touchEnd} ontouchmove={() => press && clearTimeout(press)}>
    <span class="cl-ava" title={compact ? label(c) : undefined}><ChatAva chan={c} />{#if c.kind === 'dm' && c.peer?.online}<i class="cl-online" aria-label="online"></i>{/if}{#if compact}{@render corner(c)}{/if}</span>
    <span class="cl-col">
      <span class="cl-r1">
        {#if c.kind === 'group'}<Icon name="users" inline />{:else if c.kind === 'channel'}<Icon name="megaphone" inline />{/if}
        <span class="cl-nm">{label(c)}</span>
        {#if c.muted}<span class="cl-mute" title={wt('ch_unmute')}><Icon name="mute" inline /></span>{/if}
        {#if !draft && !c.eta_last && c.last_user_id === me && c.last_kind && c.last_kind !== 'system' && c.kind !== 'channel' && c.kind !== 'saved' && c.kind !== 'replies'}<span class="cl-tick" class:seen={c.last_seen} title={c.last_seen ? wt('ch_seen') : wt('ch_sent')}><Icon name={c.last_seen ? 'checks' : 'check'} inline /></span>{/if}
        <time>{when(draft && (draftAt[c.id] ?? 0) > ts(c) ? new Date(draftAt[c.id]).toISOString() : c.last_at)}</time>
      </span>
      <span class="cl-r2">
        {#if typing[c.id]?.length}<span class="cl-pv cl-typing">{typingText(c)}<i class="cl-tdots"><i></i><i></i><i></i></i></span>
        {:else if draft}<span class="cl-pv"><span class="cl-draft">{wt('ch_draft')}:</span> {draft}</span>
        {:else}<span class="cl-pv"><span class="cl-who">{who(c)}</span>{#if !c.eta_last && c.last_thumbs?.length}<span class="cl-ths">{#each c.last_thumbs as f (f.id)}<MediaThumb file={f} />{/each}</span>{/if}{preview(c)}</span>{/if}
        {#if c.eta?.wait}<em class="cl-n cl-eta" title={az('Ждут ответа по заявкам', 'Arizalar bo‘yicha javob kutilmoqda')}>{c.eta.wait}</em>{/if}
        {#if mentions(c.id)}<em class="cl-at" title={wt('ch_mentions')}>@</em>{/if}
        {#if hearts(c.id)}<em class="cl-at cl-rx" role="img" aria-label={wt('ch_rx_new')} title={wt('ch_rx_new')}><Icon name="heart" inline /></em>{/if}
        {#if unread(c.id)}<em class="cl-n" class:quiet={c.muted} use:bump={{ k: `cl${c.id}`, v: unread(c.id) }}>{unread(c.id) > 999 ? '999+' : unread(c.id)}</em>{:else if marked(c.id)}<em class="cl-n cl-dot" aria-label={wt('ch_marked_unread')}></em>
        {:else if c.pinned_pos != null}<span class="cl-pin" title={wt('ch_pinned_chat')}><Icon name="pin" inline /></span>{/if}
      </span>
    </span>
  </a>
{/snippet}

{#snippet folderItem(c: any)}
  <!-- «Добавить в папку», как в Telegram: список папок раскрывается сбоку при наведении -->
  {#if folders.length}
    <div class="cl-subwrap" role="none" onmouseenter={() => (folderSub = true)} onmouseleave={() => (folderSub = false)}>
      <button type="button" role="menuitem" aria-haspopup="menu" aria-expanded={folderSub} onclick={() => (folderSub = !folderSub)}><Icon name="archive" inline />{wt('ch_add_to_folder')}<span class="cl-sub-arr"><Icon name="chev" inline /></span></button>
      {#if folderSub}
        <div class="cl-menu cl-sub" role="menu" use:fitMenu>
          {#each folders as f (f.id)}<button type="button" role="menuitemcheckbox" aria-checked={f.channels.includes(c.id)} onclick={() => toFolder(c, f)}><span class="cl-ck">{#if f.channels.includes(c.id)}<Icon name="check" inline />{/if}</span>{fname(f)}</button>{/each}
        </div>
      {/if}
    </div>
  {/if}
{/snippet}

<!-- ряд поиска: «в сети» написано словами, поэтому точки на аватаре нет, как в Telegram -->
{#snippet srow(c: any, isRecent = false)}
  <a class="cl-row" class:on={c.id === channel} href={href(c)} onclick={(e) => { if (!peekAt(e, c)) picked(c.id); }} oncontextmenu={(e) => isRecent && openSMenu(e, c, 'recent')}>
    <span class="cl-ava"><ChatAva chan={c} /></span>
    <span class="cl-col"><span class="cl-r1"><span class="cl-nm">{label(c)}</span></span><span class="cl-r2"><span class="cl-pv" class:cl-on={c.kind === 'dm' && c.peer?.online}>{subOf(c)}</span></span></span>
  </a>
{/snippet}

{#snippet arizaRow(a: NonNullable<typeof ariza>)}
  {@const n = Math.max(a.reply, a.fresh)}
  <a class="cl-row" class:on={channel === 'ariza'} href="#/chat/ariza" onclick={() => (q = '')}>
    <span class="cl-ava" title={compact ? az('Заявки', 'Arizalar') : undefined}><span class="cl-ph chan cl-ask"><Icon name="request" /></span>{#if compact && n}<em class="cl-cn">{n > 99 ? '99+' : n}</em>{/if}</span>
    <span class="cl-col">
      <span class="cl-r1"><span class="cl-nm">{az('Заявки', 'Arizalar')}</span>{#if a.last}<time>{when(a.last.at)}</time>{/if}</span>
      <span class="cl-r2"><span class="cl-pv">{a.last ? etaText(a.last) : az('Найти заявку клиента', 'Mijoz arizasini topish')}</span>{#if n}<em class="cl-n" use:bump={{ k: 'clariza', v: n }}>{n > 999 ? '999+' : n}</em>{:else}<span class="cl-pin"><Icon name="pin" inline /></span>{/if}</span>
    </span>
  </a>
{/snippet}
{#snippet repliesRow()}
  {@const m = replies!.last}
  <a class="cl-row" class:on={channel === 'replies'} href="#/chat/replies" onclick={() => (q = '')}>
    <span class="cl-ava" title={compact ? wt('ch_replies') : undefined}><span class="cl-ph cl-rep"><Icon name="reply" /></span>{#if compact && replies!.unread}<em class="cl-cn" class:quiet={replies!.muted}>{replies!.unread > 99 ? '99+' : replies!.unread}</em>{/if}</span>
    <span class="cl-col">
      <span class="cl-r1"><span class="cl-nm">{wt('ch_replies')}</span>{#if replies!.muted}<span class="cl-mute"><Icon name="mute" inline /></span>{/if}<time>{when(m.created_at)}</time></span>
      <span class="cl-r2"><span class="cl-pv"><span class="cl-who">{firstName(m.author)}: </span>{plainText(m.body ?? '').replace(/\s+/g, ' ').trim() || (m.file?.voice ? wt('ch_pv_voice') : m.file ? wt('ch_pv_file') : '')}</span>
        {#if replies!.unread}<em class="cl-n" class:quiet={replies!.muted} use:bump={{ k: 'clreplies', v: replies!.unread }}>{replies!.unread > 999 ? '999+' : replies!.unread}</em>{/if}</span>
    </span>
  </a>
{/snippet}

{#if peek && peekChat}
  <!-- c пустеет вместе с peek, поэтому в обработчиках окно закрываем последним -->
  {@const c = peekChat}
  {#key c.id}<Peek {c} name={label(c)} sub={subOf(c)} note={c.eta_last ? etaText(c.eta.last) : ''} x={peek.x} y={peek.y} unread={unread(c.id) || (marked(c.id) ? 1 : 0)} {people} onclose={() => (peek = null)} onopen={() => { if (sOpen) picked(c.id); q = ''; peek = null; }}
    oninfo={() => { oninfo?.(c.id); peek = null; }} onread={() => { void markRead(c); peek = null; }} onunread={() => { void markUnread(c); peek = null; }} />{/key}
{/if}
<aside class="cl" class:compact>
  <div class="cl-top" class:s-on={sOpen}>
    <label class="cl-search">
      <Icon name="search" inline />
      <input bind:this={sInput} bind:value={q} placeholder={wt('ch_list_search')} onkeydown={onKey} onfocus={openSearch} aria-label={wt('ch_list_search')} />
      {#if q || sOpen}<button type="button" class="cl-clear" aria-label={wt('ch_close')} onclick={closeSearch}><Icon name="close" inline /></button>{/if}
    </label>
    <button type="button" class="cl-new" title={wt('ch_new')} aria-label={wt('ch_new')} onclick={onnew}>+</button>
  </div>
  {#if sOpen}
    <div class="cl-stabs" role="tablist" use:hscroll use:tabInk={sTab}>
      {#each STABS as t (t)}<button type="button" role="tab" aria-selected={sTab === t} class:on={sTab === t} onclick={(e) => { sTab = t; e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' }); }}>{stabName(t)}</button>{/each}
    </div>
  {:else if showArch && !needle}
    <div class="cl-archhead"><button type="button" class="cl-farr-b" aria-label={wt('ch_back')} onclick={() => (showArch = false)}><Icon name="back" inline /></button><b>{wt('ch_archive')}</b></div>
  {:else if folders.length && !needle}
    <div class="cl-fbar">
    {#if fCanL}<button type="button" class="cl-farr l" tabindex="-1" aria-label="&lt;" onclick={() => fScrollBy(-1)}><Icon name="back" inline /></button>{/if}
    <div class="cl-folders" role="tablist" tabindex="-1" use:tabInk={folderId} bind:this={fBox} onscroll={fUpd} use:hscroll>
      <button type="button" role="tab" aria-selected={!folder} class:on={!folder} onclick={() => (folderId = 0)}>{wt('ch_all_chats')}{#if allU.n}<em class="fb" class:quiet={!allU.active}>{big(allU.n)}</em>{/if}</button>
      {#each folders as f (f.id)}
        {@const u = tabUnread(f)}
        <button type="button" role="tab" aria-selected={folder?.id === f.id} class:on={folder?.id === f.id} onclick={() => (folderId = f.id)} oncontextmenu={(e) => { e.preventDefault(); oneditfolders(f); }}>{fname(f)}{#if u.n}<em class="fb" class:quiet={!u.active}>{big(u.n)}</em>{/if}</button>
      {/each}
    </div>
    {#if fCanR}<button type="button" class="cl-farr r" tabindex="-1" aria-label="&gt;" onclick={() => fScrollBy(1)}><Icon name="chev" inline /></button>{/if}
    {#if archMode === 'menu' && arch.length}<button type="button" class="cl-fedit" title={wt('ch_archive')} aria-label={wt('ch_archive')} onclick={() => (showArch = true)} oncontextmenu={openArchMenu}><Icon name="archive" inline />{#if archN}<i class="cl-adot"></i>{/if}</button>{/if}
    <button type="button" class="cl-fedit" title={wt('ch_folders')} aria-label={wt('ch_folders')} onclick={() => oneditfolders()}><Icon name="gear" inline /></button>
    </div>
  {/if}
  {#if err}<div class="cl-err" role="alert">{err}</div>{/if}
  <div class="cl-scroll" use:replay={{ v: `${sOpen}|${sTab}|${folderId}|${showArch}`, cls: showArch ? 'cl-swap-in' : 'cl-swap' }}>
    {#if sOpen && sTab === 'channels'}
      {#each chanList as c (c.id)}{@render srow(c)}{:else}<p class="cl-empty">{wt('ch_none_found')}</p>{/each}
    {:else if sOpen && sTab !== 'chats'}
      {#if sTab === 'photo' || sTab === 'video'}
        <div class="cl-mgrid">
          {#each mHits as m (m.id)}{#each mFiles(m).slice(0, 1) as f (f.id)}
            <button type="button" class:spoil={f.spoiler} use:sand={!!f.spoiler} title={`${label(m.chat)} · ${fmtDate(m.created_at)}`} onclick={() => openHit(m)}>
              {#if sTab === 'photo'}<img src={picSrc(f, 's', !!f.spoiler)} alt={f.name} loading="lazy" />{:else}{#if !f.spoiler}<video src="/api/chat/file/{f.id}#t=0.1" preload="metadata" muted></video>{/if}<i class="cl-play"><Icon name="video" inline /></i>{/if}
            </button>
          {/each}{/each}
        </div>
      {:else}
        {#each mHits as m (m.id)}
          {@const f = mFiles(m)[0]}
          <button type="button" class="cl-row" onclick={() => openHit(m)}>
            <span class="cl-ava"><span class="cl-mic"><Icon name={sTab === 'link' ? 'link' : sTab === 'voice' ? 'mic' : 'file'} /></span></span>
            <span class="cl-col">
              <span class="cl-r1"><span class="cl-nm">{sTab === 'link' ? mHost(mUrl(m.body)) : sTab === 'voice' ? personName(m.author) : f?.name}</span><time>{when(m.created_at)}</time></span>
              <span class="cl-r2"><span class="cl-pv">{sTab === 'link' ? mUrl(m.body) : `${personName(m.author)} · ${label(m.chat)}`}</span></span>
            </span>
          </button>
        {/each}
      {/if}
      {#if mMore}<button type="button" class="cl-more" disabled={mBusy} onclick={() => findMedia(true)}>{wt('ch_show_more')}</button>{/if}
      {#if !mHits.length && !mBusy}<p class="cl-empty">{wt('ch_none_found')}</p>{/if}
    {:else if sOpen && !needle}
      {#if partnerChats.length}
        <div class="cl-shead"><span>{wt('ch_partners')}</span>{#if pOver || partnersMore}<button type="button" onclick={() => (partnersMore = !partnersMore)}>{partnersMore ? wt('ch_show_less') : wt('ch_show_more')}</button>{/if}</div>
        <div class="cl-partners" class:wrap={partnersMore} use:hscroll bind:this={pBox}>
          {#each partnerChats as c (c.id)}
            <a class="cl-pt" href={href(c)} onclick={() => picked(c.id)} oncontextmenu={(e) => openSMenu(e, c, 'partner')} title={label(c)}>
              <span class="cl-ava"><ChatAva chan={c} />{#if c.peer?.online}<i class="cl-online"></i>{/if}</span>
              <span class="cl-ptn">{label(c).split(/\s+/)[0]}</span>
            </a>
          {/each}
        </div>
      {/if}
      {#if recentChats.length}
        <div class="cl-shead"><span>{wt('ch_recent')}</span><button type="button" onclick={clearRecent}>{wt('ch_clear_recent')}</button></div>
        {#each recentChats as c (c.id)}{@render srow(c, true)}{/each}
      {:else if !partnerChats.length}<p class="cl-empty">{wt('ch_search_hint')}</p>{/if}
    {:else if needle}
      {#if found.length}<h4>{wt('ch_found_chats')}</h4>{#each found as c (c.id)}{@render row(c)}{/each}{/if}
      {#if foundPeople.length}
        <h4>{wt('ch_found_people')}</h4>
        {#each foundPeople as p (p.id)}
          <button type="button" class="cl-row" disabled={opening === p.id} onclick={() => startDm(p)}>
            <span class="cl-ava"><Avatar u={{ id: p.id, name: p.name, avatar_v: p.avatar_v }} size={46} /></span>
            <span class="cl-col"><span class="cl-r1"><span class="cl-nm">{p.name}</span></span><span class="cl-r2"><span class="cl-pv">{p.position || p.status || ''}</span></span></span>
          </button>
        {/each}
      {/if}
      {#if needle.length >= 2}
        <div class="cl-mhead"><h4>{wt('ch_found_msgs')}</h4>
          <button type="button" class="cl-dbtn" class:on={showDates || dFrom || dTo} title={wt('ch_by_date')} aria-label={wt('ch_by_date')} onclick={() => (showDates = !showDates)}><Icon name="calendar" inline /></button></div>
        {#if showDates}
          <div class="cl-dates"><label>{wt('ch_date_from')}<input type="date" data-range="from" data-past bind:value={dFrom} max={dTo || undefined} /></label><label>{wt('ch_date_to')}<input type="date" data-range="to" data-past bind:value={dTo} min={dFrom || undefined} /></label>
            {#if dFrom || dTo}<button type="button" class="cl-dclear" onclick={() => { dFrom = ''; dTo = ''; }}>{wt('ch_reset')}</button>{/if}</div>
        {/if}
        {#each hits as m (m.id)}
          <button type="button" class="cl-row" class:on={m.chat.id === channel} onclick={() => openHit(m)}>
            <span class="cl-ava"><ChatAva chan={m.chat} /></span>
            <span class="cl-col"><span class="cl-r1"><span class="cl-nm">{label(m.chat)}</span><span class="cl-at">{when(m.created_at)}</span></span>
              <span class="cl-r2"><span class="cl-pv">{#if m.chat.kind !== 'dm' || m.user_id === me}<b class="cl-who">{m.user_id === me ? wt('ch_you_short') : personName(m.author)}:</b>&nbsp;{/if}{hitText(m)}</span></span></span>
          </button>
        {/each}
        {#if hitsMore}<button type="button" class="cl-more" disabled={hitsBusy} onclick={() => findMsgs(true)}>{wt('ch_show_more')}</button>{/if}
        {#if !hits.length && !hitsBusy}<p class="cl-empty small">{wt('ch_no_msgs_found')}</p>{/if}
      {/if}
      {#if !found.length && !foundPeople.length && needle.length < 2}<p class="cl-empty">{wt('ch_none_found')}</p>{/if}
    {:else if showArch}
      {#each arch as c (c.id)}{@render row(c)}{/each}
    {:else}
      {#if arch.length && !folder && archMode === 'collapsed'}
        <button type="button" class="cl-archmini" onclick={() => (showArch = true)} oncontextmenu={openArchMenu}><Icon name="archive" inline /><span>{wt('ch_archive')}</span>{#if archN}<em class="cl-n quiet">{archN > 999 ? '999+' : archN}</em>{/if}</button>
      {:else if arch.length && !folder && archMode === 'full'}
        <!-- архив сверху, как в Telegram: имена чатов в превью, серый счётчик -->
        <button type="button" class="cl-row cl-archrow" title={compact ? wt('ch_archive') : undefined} onclick={() => (showArch = true)} oncontextmenu={openArchMenu}>
          <span class="cl-ava"><span class="cl-ph arch"><Icon name="archive" /></span>{#if compact && archN}<em class="cl-cn quiet">{archN > 99 ? '99+' : archN}</em>{/if}</span>
          <span class="cl-col">
            <span class="cl-r1"><span class="cl-nm">{wt('ch_archive')}</span></span>
            <span class="cl-r2"><span class="cl-pv">{arch.slice(0, 6).map(label).join(', ')}</span>{#if archN}<em class="cl-n quiet">{archN > 999 ? '999+' : archN}</em>{/if}</span>
          </span>
        </button>
      {/if}
      {#if ariza && !folder}{@render arizaRow(ariza)}{/if}
      {#each order as id (id)}{@const c = rowOf.get(id)}<div class="cl-it" animate:glide>{#if c?.kind === 'replies'}{@render repliesRow()}{:else if c}{@render row(c)}{/if}</div>{:else}{#if loading}<Skeleton chats={8} />{:else}<p class="cl-empty">{folder ? wt('ch_folder_empty') : wt('ch_no_chats')}</p>{/if}{/each}
      {#if leftChats.length && !folder}
        <!-- свои группы и каналы, из которых вышли: создатель может вернуться с правами владельца -->
        <button type="button" class="cl-arch" aria-expanded={showLeft} onclick={() => (showLeft = !showLeft)}>
          <span class="cl-ph chan"><Icon name="logout" inline /></span><span>{wt('ch_left_chats')}</span><small>{leftChats.length}</small>
        </button>
        {#if showLeft}
          {#each leftChats as c (c.id)}
            <div class="cl-row cl-leftrow">
              <span class="cl-ava"><ChatAva chan={{ ...c, name_ru: c.name }} /></span>
              <span class="cl-col"><span class="cl-r1"><span class="cl-nm">{c.name}</span></span><span class="cl-r2"><span class="cl-pv">{c.kind === 'channel' ? wt('ch_k_channel') : wt('ch_k_group')} · {wt('ch_you_left_short')}</span></span></span>
              <button type="button" class="btn sm" onclick={() => onreturn?.(c.id)}>{wt('ch_return')}</button>
            </div>
          {/each}
        {/if}
      {/if}
    {/if}
  </div>
</aside>
{#if archMenu}
  <div class="cl-menu-back" role="presentation" onclick={() => (archMenu = null)} oncontextmenu={(e) => { e.preventDefault(); archMenu = null; }}></div>
  <div class="cl-menu" role="menu" style:left="{archMenu.x}px" style:top="{archMenu.y}px" use:fitMenu use:menuLock>
    {#if archMode === 'collapsed'}<button type="button" role="menuitem" onclick={() => setArchMode('full')}><Icon name="chev" inline />{wt('ch_arch_expand')}</button>
    {:else if archMode === 'full'}<button type="button" role="menuitem" onclick={() => setArchMode('collapsed')}><Icon name="arrow-down" inline />{wt('ch_arch_collapse')}</button>{/if}
    {#if archMode === 'menu'}<button type="button" role="menuitem" onclick={() => setArchMode('full')}><Icon name="back" inline />{wt('ch_arch_to_list')}</button>
    {:else}<button type="button" role="menuitem" onclick={() => setArchMode('menu')}><Icon name="archive" inline />{wt('ch_arch_to_menu')}</button>{/if}
    <button type="button" role="menuitem" onclick={archHelp}><Icon name="help" inline />{wt('ch_arch_how')}</button>
  </div>
{/if}
<svelte:window onkeydown={(e) => { if (e.key !== 'Escape') return; if (sMenu) { sMenu = null; e.stopPropagation(); } else if (sOpen && !menu && !archMenu && !document.querySelector('[aria-modal="true"], dialog[open]')) { closeSearch(); e.stopPropagation(); } else if (archMenu) { archMenu = null; e.stopPropagation(); } else if (menu) { menu = null; e.stopPropagation(); } else if (showArch && !document.querySelector('[aria-modal="true"], dialog[open]')) { showArch = false; e.stopPropagation(); } }} />
{#if sMenu}
  {@const c = sMenu.c}
  {@const m = sMenu}
  <div class="cl-menu-back" role="presentation" onclick={() => (sMenu = null)} oncontextmenu={(e) => { e.preventDefault(); sMenu = null; }}></div>
  <div class="cl-menu" role="menu" style:left="{sMenu.x}px" style:top="{sMenu.y}px" use:fitMenu use:menuLock>
    <button type="button" role="menuitem" onclick={() => sNewWindow(c)}><Icon name="link" inline />{wt('ch_open_new_window')}</button>
    <div class="cl-sep"></div>
    <button type="button" role="menuitem" onclick={() => sGo(c)}><Icon name="chat" inline />{openLabel(c)}</button>
    {@render folderItem(c)}
    <button type="button" role="menuitem" onclick={() => sGo(c, true)}><Icon name={c.kind === 'dm' ? 'user' : 'info'} inline />{infoLabel(c)}</button>
    <div class="cl-sep"></div>
    <button type="button" role="menuitem" class="danger" onclick={() => sRemove(m)}><Icon name="close" inline />{m.from === 'recent' ? wt('ch_remove_recent') : wt('ch_remove_partner')}</button>
    <button type="button" role="menuitem" class="danger" onclick={() => sRemoveAll(m.from)}><Icon name="close" inline />{m.from === 'recent' ? wt('ch_clear_all') : wt('ch_partners_off')}</button>
  </div>
{/if}
{#if menu}
  {@const c = menu.c}
  <div class="cl-menu-back" role="presentation" onclick={() => (menu = null)} oncontextmenu={(e) => { e.preventDefault(); menu = null; }}></div>
  <div class="cl-menu" role="menu" style:left="{menu.x}px" style:top="{menu.y}px" use:fitMenu use:menuLock>
    <button type="button" role="menuitem" onclick={() => pinChat(c, c.pinned_pos == null)}><Icon name="pin" inline />{c.pinned_pos == null ? wt('ch_pin_chat') : wt('ch_unpin_chat')}</button>
    {#if c.kind !== 'saved'}<button type="button" role="menuitem" onclick={() => muteChat(c, !c.muted)}><Icon name={c.muted ? 'bell' : 'mute'} inline />{c.muted ? wt('ch_unmute') : wt('ch_mute')}</button>{/if}
    {#if unread(c.id) || marked(c.id)}<button type="button" role="menuitem" onclick={() => markRead(c)}><Icon name="check" inline />{wt('ch_mark_read')}</button>
    {:else}<button type="button" role="menuitem" onclick={() => markUnread(c)}><Icon name="chat" inline />{wt('ch_mark_unread')}</button>{/if}
    {@render folderItem(c)}
    <button type="button" role="menuitem" onclick={() => { menu = null; oneditfolders(); }}><Icon name="gear" inline />{wt('ch_folders')}</button>
    {#if !c.archived}<button type="button" role="menuitem" onclick={() => archChat(c, !c.in_archive)}><Icon name="archive" inline />{c.in_archive ? wt('ch_unarchive_chat') : wt('ch_archive_chat')}</button>{/if}
    {#if c.kind !== 'saved'}<button type="button" role="menuitem" onclick={() => clearChat(c)}><Icon name="archive" inline />{wt('ch_clear')}</button>{/if}
    {#if c.kind === 'dm' || c.kind === 'saved'}<button type="button" role="menuitem" class="danger" onclick={() => { onremove?.(c); menu = null; }}><Icon name="close" inline />{c.kind === 'saved' ? wt('ch_clear') : wt('ch_delete_chat')}</button>
    {:else if c.kind === 'group' || c.kind === 'channel'}<button type="button" role="menuitem" class="danger" onclick={() => { onremove?.(c); menu = null; }}><Icon name="logout" inline />{c.role === 'owner' ? (c.kind === 'channel' ? wt('ch_leave_or_delete_channel') : wt('ch_leave_or_delete_group')) : c.kind === 'channel' ? wt('ch_leave_channel') : wt('ch_leave')}</button>{/if}
  </div>
{/if}

<style>
  .cl { display: flex; flex-direction: column; min-height: 0; background: var(--card); border-radius: 18px; border: 1px solid var(--border); overflow: hidden; }
  .cl-top { display: flex; gap: 8px; align-items: center; padding: 10px 10px 8px; }
  .cl-search { flex: 1; display: flex; align-items: center; gap: 8px; padding: 0 12px; height: 40px; border-radius: 99px; background: var(--card-2); color: var(--muted); border: 1px solid transparent; }
  .cl-search:focus-within { border-color: var(--accent); background: var(--card); }
  .cl-search input { flex: 1; min-width: 0; border: 0; background: none; padding: 0; height: 100%; color: var(--text); font: inherit; font-size: 14px; outline: none; box-shadow: none; }
  .cl-clear { border: 0; background: none; color: var(--muted); cursor: pointer; display: grid; place-items: center; padding: 2px; }
  .cl-new { flex: none; width: 40px; height: 40px; border-radius: 50%; border: 0; background: var(--accent); color: var(--grad-ink); font-size: 22px; line-height: 1; cursor: pointer; }
  /* открыли поиск, как в Telegram: поле плавно растягивается на всю ширину, кнопка «+» сжимается и уходит,
     под полем выезжают вкладки поиска, список сменяется результатами (motion.css: cl-swap) */
  .cl-search { transition: border-color var(--dur-2) var(--ease-out), background-color var(--dur-2) var(--ease-out), box-shadow var(--dur-2) var(--ease-out); }
  .cl-search:focus-within { box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 18%, transparent); }
  .cl-search > :global(svg) { transition: color var(--dur-2), scale var(--dur-2) var(--ease-spring); }
  .cl-search:focus-within > :global(svg) { color: var(--accent); scale: 1.08; }
  .cl-new { transition: scale var(--dur-2) var(--ease-out), opacity var(--dur-2) var(--ease-out), width var(--dur-3) var(--ease-out), margin var(--dur-3) var(--ease-out), rotate var(--dur-3) var(--ease-out); }
  .cl-top.s-on .cl-new { width: 0; margin-left: -8px; scale: 0; opacity: 0; rotate: 90deg; pointer-events: none; }
  .cl-clear { animation: cl-pop var(--dur-2) var(--ease-spring); }
  .cl-stabs, .cl-fbar, .cl-archhead { animation: cl-drop var(--dur-3) var(--ease-out); }
  @keyframes cl-pop { from { scale: .4; opacity: 0; } }
  @keyframes cl-drop { from { opacity: 0; translate: 0 -6px; } }
  /* непрозрачный фон — браузер прокручивает готовый слой, а не рисует ряды заново на каждом кадре */
  .cl-scroll { flex: 1; background: var(--card); overflow-y: auto; padding: 0 6px 8px; display: flex; flex-direction: column; gap: 1px; }
  h4 { margin: 10px 10px 4px; font-size: 12px; font-weight: 600; color: var(--muted); }
  .cl-row { display: flex; align-items: center; gap: 12px; padding: 7px 10px; border-radius: 12px; color: var(--text); text-decoration: none; border: 0; background: none; font: inherit; text-align: left; width: 100%; cursor: pointer; }
  .cl-row:hover { background: var(--card-2); text-decoration: none; }
  .cl-row.on { background: var(--accent); color: var(--grad-ink); }
  .cl-row.on .cl-pv, .cl-row.on time, .cl-row.on .cl-who, .cl-row.on .cl-mute, .cl-row.on .cl-draft { color: inherit; opacity: .9; }
  .cl-row.on .cl-n, .cl-row.on .cl-at { background: var(--grad-ink); color: var(--accent); }
  .cl-mhead { display: flex; align-items: center; justify-content: space-between; padding-right: 8px; }
  .cl-dbtn { border: 0; background: none; color: var(--muted); font-size: 17px; cursor: pointer; padding: 4px 6px; border-radius: 8px; }
  .cl-dbtn.on, .cl-dbtn:hover { color: var(--accent); background: var(--card-2); }
  .cl-dates { display: flex; flex-wrap: wrap; gap: 8px; padding: 4px 12px 8px; align-items: flex-end; }
  .cl-dates label { display: flex; flex-direction: column; gap: 2px; font-size: 12px; color: var(--muted); flex: 1; min-width: 120px; }
  .cl-dates input { font-size: 13px; padding: 5px 8px; }
  .cl-dclear, .cl-more { border: 0; background: none; color: var(--accent-ink, var(--accent)); font: inherit; font-size: 13px; cursor: pointer; padding: 6px 12px; }
  .cl-more { width: 100%; }
  .cl-sub-arr { margin-left: auto; opacity: .6; }
  .cl-subwrap { position: relative; display: flex; flex-direction: column; }
  .cl-menu.cl-sub { position: absolute; left: 100%; top: -6px; min-width: 200px; max-height: 320px; overflow-y: auto; }
  .cl-sep { height: 1px; background: var(--border); margin: 4px 6px; }
  .cl-ck { width: 16px; display: inline-grid; color: var(--accent); }
  /* узкий список, как в Telegram: только аватары с числом непрочитанных */
  .cl.compact .cl-search, .cl.compact .cl-fbar, .cl.compact .cl-col, .cl.compact h4, .cl.compact .cl-arch > span:not(.cl-ph), .cl.compact .cl-arch small, .cl.compact .cl-empty, .cl.compact .cl-leftrow .btn { display: none; }
  .cl.compact .cl-top { justify-content: center; padding: 10px 4px 8px; }
  .cl.compact .cl-row { justify-content: center; padding-left: 0; padding-right: 0; }
  .cl.compact .cl-ava { position: relative; }
  /* узкий список: только аватары — подпись «Архив» и горизонтальная прокрутка не нужны */
  .cl.compact .cl-scroll { overflow-x: hidden; padding: 0 4px 8px; scrollbar-width: none; }
  .cl.compact .cl-scroll::-webkit-scrollbar { display: none; }   /* полоса сдвигала аватары влево от «+» */
  .cl.compact .cl-archmini { justify-content: center; padding: 8px 0; }
  .cl.compact .cl-archmini > span, .cl.compact .cl-archmini > em { display: none; }
  .cl-cn { position: absolute; right: -4px; bottom: -2px; min-width: 18px; height: 18px; padding: 0 5px; border-radius: 9px; background: var(--accent); color: var(--grad-ink); font-size: 11px; font-style: normal; font-weight: 700; display: grid; place-items: center; border: 2px solid var(--card); }
  .cl-cn.quiet { background: var(--muted); }
  .cl-cn.wait { background: var(--warning); color: var(--card); }
  .cl-cn.dot { min-width: 14px; width: 14px; height: 14px; padding: 0; }
  .cl-row.on .cl-cn { background: var(--grad-ink); color: var(--accent); border-color: var(--accent); }
  .cl-dot { min-width: 12px !important; width: 12px; height: 12px; padding: 0 !important; }
  .cl-leftrow { cursor: default; }
  .cl-menu button.danger { color: var(--bad); }
  .cl-ava { flex: none; width: 46px; height: 46px; display: grid; place-items: center; }
  .cl-ph { width: 46px; height: 46px; border-radius: 50%; display: grid; place-items: center; color: #fff; font-weight: 700; font-size: 16px; background: linear-gradient(160deg, hsl(var(--h, 210) 70% 62%), hsl(var(--h, 210) 60% 48%)); }
  .cl-ph.chan { background: var(--grad); font-size: 20px; }
  .cl-r1 { font-size: 14px; }
  .cl-search { font-size: 16px; }
  .cl-mute { font-size: 13px; }
  .cl-col { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
  .cl-r1, .cl-r2 { display: flex; align-items: center; gap: 5px; min-width: 0; }
  .cl-nm { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; font-size: 14.5px; }
  .cl-mute { color: var(--muted); display: inline-grid; }
  .cl-tick { display: inline-grid; flex: none; margin-left: 4px; font-size: 18px; color: var(--muted); }
  .cl-tick.seen { color: var(--chat-seen); }
  .cl-row.on .cl-tick, .cl-row.on .cl-tick.seen { color: inherit; }
  time { flex: none; font-size: 12px; color: var(--muted); }
  .cl-pv { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13.5px; color: var(--muted); }
  .cl-who { color: var(--text); }
  .cl-ths { display: inline-flex; gap: 2px; margin-right: 5px; vertical-align: -4px; }
  .cl-ths :global(.ch-th) { width: 18px; height: 18px; border-radius: 3px; }
  .cl-draft { color: var(--bad); }
  .cl-ava { position: relative; }
  .cl-online { position: absolute; right: 1px; bottom: 1px; width: 13px; height: 13px; border-radius: 50%; background: var(--online); border: 2.5px solid var(--card); box-sizing: border-box; }
  .cl-row.on .cl-online { background: #fff; border-color: var(--accent); }
  .cl-typing { color: var(--accent); }
  .cl-row.on .cl-typing { color: inherit; }
  .cl-tdots { display: inline-flex; gap: 2px; margin-left: 3px; vertical-align: middle; }
  .cl-tdots i { width: 4px; height: 4px; border-radius: 50%; background: currentColor; animation: cl-td 1.2s infinite ease-in-out; }
  .cl-tdots i:nth-child(2) { animation-delay: .2s; } .cl-tdots i:nth-child(3) { animation-delay: .4s; }
  @keyframes cl-td { 0%, 80%, 100% { opacity: .25; } 40% { opacity: 1; } }
  em { flex: none; font-style: normal; min-width: 22px; height: 22px; padding: 0 7px; border-radius: 11px; display: grid; place-items: center; font-size: 12px; font-weight: 700; background: var(--accent); color: var(--grad-ink); }
  em.quiet { background: color-mix(in srgb, var(--muted) 70%, transparent); }
  .cl-at { padding: 0; width: 22px; }
  .cl-rx :global(svg) { width: 13px; height: 13px; fill: currentColor; }
  .cl-arch { display: flex; align-items: center; gap: 12px; padding: 7px 10px; border: 0; background: none; color: var(--muted); font: inherit; font-weight: 600; cursor: pointer; border-radius: 12px; margin-top: 6px; }
  .cl-arch:hover { background: var(--card-2); }
  .cl-arch small { margin-left: auto; }
  .cl-fbar { position: relative; display: flex; align-items: center; border-bottom: 1px solid var(--border); flex: none; padding: 0 4px 6px 8px; }
  .cl-folders { flex: 1; min-width: 0; display: flex; gap: 2px; overflow-x: auto; scrollbar-width: none; scroll-behavior: auto; user-select: none; }
  .cl-folders::-webkit-scrollbar { display: none; }
  .cl-farr { position: absolute; top: 0; bottom: 6px; z-index: 1; width: 28px; border: 0; padding: 0; color: var(--text); cursor: pointer; display: grid; place-items: center; font-size: 15px; }
  .cl-farr.l { left: 4px; background: linear-gradient(90deg, var(--card) 55%, transparent); justify-items: start; }
  .cl-farr.r { right: 34px; background: linear-gradient(270deg, var(--card) 55%, transparent); justify-items: end; }
  .cl-folders button { flex: none; display: inline-flex; align-items: center; gap: 6px; border: 0; background: none; color: var(--muted); font: inherit; font-weight: 600; font-size: 13.5px; padding: 7px 10px; border-radius: 10px; cursor: pointer; white-space: nowrap; border-bottom: 2px solid transparent; }
  .cl-folders button.on { color: var(--accent-ink, var(--accent)); border-radius: 10px 10px 0 0; }
  .cl-folders button:hover { background: var(--card-2); }
  .cl-folders em { min-width: 18px; height: 18px; font-size: 11px; padding: 0 5px; }
  .cl-folders em.fb { display: inline-grid; place-items: center; border-radius: 9px; background: var(--accent); color: var(--grad-ink); font-style: normal; font-weight: 700; }
  .cl-folders em.fb.quiet { background: color-mix(in srgb, var(--muted) 70%, var(--card)); }
  .cl-archhead { display: flex; align-items: center; gap: 8px; padding: 2px 10px 8px; border-bottom: 1px solid var(--border); font-size: 15px; }
  .cl-farr-b { border: 0; background: none; color: var(--text); cursor: pointer; padding: 6px; border-radius: 8px; display: grid; place-items: center; font-size: 16px; }
  .cl-farr-b:hover { background: var(--card-2); }
  .cl-ph.arch { width: 46px; height: 46px; border-radius: 50%; display: grid; place-items: center; background: color-mix(in srgb, var(--muted) 45%, var(--card-2)); color: #fff; font-size: 20px; }
  .cl-archrow .cl-nm { font-weight: 600; }
  .cl-archmini { display: flex; align-items: center; gap: 10px; width: 100%; padding: 6px 14px; border: 0; background: none; color: var(--muted); font: inherit; font-size: 13.5px; font-weight: 600; cursor: pointer; border-radius: 10px; }
  .cl-archmini:hover { background: var(--card-2); }
  .cl-archmini em { margin-left: auto; }
  .cl-fedit { position: relative; }
  .cl-adot { position: absolute; top: 4px; right: 4px; width: 7px; height: 7px; border-radius: 50%; background: var(--muted); }
  .cl-fedit { flex: none; border: 0; background: none; color: var(--muted); cursor: pointer; padding: 6px 8px; border-radius: 8px; }
  .cl-fedit:hover { background: var(--card-2); color: var(--text); }
  .cl-pin { color: var(--muted); display: inline-grid; transform: rotate(45deg); }
  .cl-row.on .cl-pin { color: inherit; }
  .cl-err { margin: 0 10px 6px; font-size: 12.5px; color: var(--bad); }
  .cl-menu-back { position: fixed; inset: 0; z-index: 70; }
  .cl-menu { position: fixed; z-index: 71; min-width: 220px; padding: 6px; background: var(--card); border: 1px solid var(--border); border-radius: 12px; box-shadow: 0 14px 40px rgba(0,0,0,.35); display: flex; flex-direction: column; }
  .cl-menu button { display: flex; align-items: center; gap: 12px; padding: 9px 12px; border: 0; border-radius: 8px; background: none; color: var(--text); font: inherit; font-size: 14px; text-align: left; cursor: pointer; }
  .cl-menu button:hover { background: var(--card-2); }
  .cl-ph.cl-ask :global(svg) { stroke: var(--grad-ink); fill: none; }
  .cl-n.cl-eta { background: var(--warning); color: var(--card); }
  .cl-ph.cl-rep { background: linear-gradient(160deg, #5aa9f0, #3a7fd5); font-size: 20px; }
  .cl-ph.cl-rep :global(svg) { stroke: #fff; fill: none; }
  .cl-row.dragging { background: var(--card-2); box-shadow: 0 6px 18px rgba(0,0,0,.3); cursor: grabbing; position: relative; z-index: 2; }
  .cl-row[data-pin] { -webkit-user-drag: none; user-select: none; }
  .cl-stabs { user-select: none; display: flex; gap: 2px; padding: 0 8px; border-bottom: 1px solid var(--border); overflow-x: auto; scrollbar-width: none; flex: none; }
  .cl-stabs::-webkit-scrollbar { display: none; }
  .cl-stabs button { flex: none; border: 0; background: none; color: var(--muted); font: inherit; font-weight: 600; font-size: 13.5px; padding: 8px 10px; border-bottom: 2px solid transparent; cursor: pointer; white-space: nowrap; }
  .cl-stabs button.on { color: var(--accent-ink, var(--accent)); }
  .cl-stabs, .cl-folders { position: relative; }
  .cl-stabs button, .cl-folders button { transition: color var(--dur-2) var(--ease-out), background-color var(--dur-2); }
  /* полоска активной вкладки (lib/motion.ts tabInk) — переезжает между вкладками */
  :global(.tab-ink) { position: absolute; left: 0; bottom: 0; height: 2px; border-radius: 2px 2px 0 0; background: var(--accent); pointer-events: none;
    transition: translate var(--dur-3) var(--ease-out), width var(--dur-3) var(--ease-out), opacity var(--dur-2); }
  .cl-stabs button:hover { color: var(--text); }
  .cl-shead { display: flex; align-items: center; justify-content: space-between; margin: 6px -6px 2px; padding: 5px 16px; background: var(--card-2); font-size: 13px; font-weight: 600; color: var(--muted); }
  .cl-shead button { border: 0; background: none; color: var(--muted); font: inherit; cursor: pointer; padding: 0; }
  .cl-shead button:hover { color: var(--accent-ink, var(--accent)); }
  .cl-partners { user-select: none; display: flex; gap: 4px; overflow-x: auto; padding: 6px 2px; scrollbar-width: none; overscroll-behavior-x: contain; }
  .cl-partners::-webkit-scrollbar { display: none; }
  .cl-partners.wrap { flex-wrap: wrap; overflow: visible; }
  .cl-pt { flex: none; width: 70px; display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 6px 2px; border-radius: 12px; color: var(--text); text-decoration: none; }
  .cl-pt:hover { background: var(--card-2); text-decoration: none; }
  .cl-ptn { max-width: 66px; font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .cl-pv.cl-on { color: var(--online); }
  .cl-mgrid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 3px; padding-top: 6px; }
  .cl-mgrid button { position: relative; padding: 0; border: 0; background: var(--card-2); aspect-ratio: 1; cursor: pointer; overflow: hidden; }
  .cl-mgrid img, .cl-mgrid video { width: 100%; height: 100%; object-fit: cover; display: block; }
  .cl-play { position: absolute; left: 6px; bottom: 6px; color: #fff; font-size: 14px; filter: drop-shadow(0 1px 2px rgba(0,0,0,.6)); }
  .cl-mic { width: 46px; height: 46px; border-radius: 12px; background: var(--accent); color: var(--grad-ink); display: grid; place-items: center; font-size: 20px; }
  .cl-empty { color: var(--muted); text-align: center; margin: 24px 8px; font-size: 13px; }
</style>
