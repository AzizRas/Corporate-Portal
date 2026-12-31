<script lang="ts">
  import { dtf } from '../lib/dtf';
  import './c18n';
  import { confirmBox, deferDelete } from '../lib/dialog.svelte';
  import { onMount, tick, untrack } from 'svelte';
  import { ApiError, api } from '../lib/api';
  import { app, go } from '../lib/state.svelte';
  import { st } from '../lib/s18n';
  import { wt } from '../lib/w18n';
  import { notif, refreshNotify } from '../lib/notify.svelte';
  import { fmtTime, fmtDate, fmtDay } from '../lib/format';
  import { keepRows, same } from '../lib/keep-rows';
  import { presenceText } from '../lib/presence';
  import Avatar from '../components/Avatar.svelte';
  import Icon from '../components/Icon.svelte';
  import { personName } from '../lib/deleted';
  import NewChat from './NewChat.svelte';
  import ChatList from './ChatList.svelte';
  import ChatSearch from './ChatSearch.svelte';
  import Calendar from '../components/Calendar.svelte';
  import { dayTitle } from '../lib/cal';
  import ChatInfo from './ChatInfo.svelte';
  import ChatAva from './ChatAva.svelte';
  import JoinDialog from './JoinDialog.svelte';
  import RemoveChat from './RemoveChat.svelte';
  import { chatSound } from '../lib/sound';
  import { sysText as sysTextOf } from './sys';
  import { stickerSvg, REACTIONS, QUICK_REACTIONS } from './stickers';
  import { parseRich, plainText, toggleMark, type RichNode } from './rich';
  import ForwardDialog from './ForwardDialog.svelte';
  import FwdOptions from './FwdOptions.svelte';
  import SendMedia from './SendMedia.svelte';
  import { FILE_ACCEPT, REFUSED, takeFiles, MAX_FILES, dropPending, mediaForms, pastedFiles, patchPending, toPending, type Pending, type SendOpts as MediaOpts } from './send-media';
  import { hid, hideAll, picSrc, reveal } from './spoil.svelte';
  import { sand, sandText } from './spoiler-fx';
  import VoicePlayer from './VoicePlayer.svelte';
  import MusicPlayer from './MusicPlayer.svelte';
  import { trackOf } from './music';
  import LinkPreview from './LinkPreview.svelte';
  import ChatMedia from './ChatMedia.svelte';
  import VoiceBar from './VoiceBar.svelte';
  import ChatMenu from './ChatMenu.svelte';
  import PinsPanel from './PinsPanel.svelte';
  import Quote from './Quote.svelte';
  import MediaThumb from './MediaThumb.svelte';
  import { brief, isVisual, miniBg, nameColor, photoBox } from './media-kind';
  import { markQuote, pickedText } from './quote-mark';
  import { albumRows } from './album';
  import SelectText from './SelectText.svelte';
  import { longPress } from './long-press';
  import ReplyBar from './ReplyBar.svelte';
  import { MI } from './media-icons';
  import EmojiPanel from './EmojiPanel.svelte';
  import FolderEditor from './FolderEditor.svelte';
  import PollView from './PollView.svelte';
  import PollCreate from './PollCreate.svelte';
  import ThreadPanel from './ThreadPanel.svelte';
  import RepliesView from './RepliesView.svelte';
  import Lazy from '../components/Lazy.svelte';
  import EtaBubble from '../ariza/EtaBubble.svelte';
  import BulkAnswer from '../ariza/BulkAnswer.svelte';
  import OpinionCard from '../ariza/OpinionCard.svelte';
  import ArizaMsg from '../ariza/ArizaMsg.svelte';
  import { chatEtas, etaByNo, filterEtas, findEtas, placeEtas, promisedEtas, waitingEtas, type EtaFilter, type EtaLists, type Placed } from '../ariza/eta-line';
  import { canAsk as arizaCanAsk, catName, errText as arizaErr, reminded as etaReminded, toast as arizaToast, viewOnly as arizaViewOnly, isBroken as etaBroken, isManager as arizaManager, loadState as loadArizaState, st as arizaSt, stale as arizaStale, t as at } from '../ariza/core.svelte';
  import { fitMenu } from '../lib/fit';
  import { afterMenus, menuLock } from '../lib/menu-lock';
  import { bump, reacts } from '../lib/motion';
  import { replay } from '../lib/motion-ui';
  import { grown } from './follow';
  import { typingLabel } from './typing';
  import Reactors from './Reactors.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import { live, startLive, useLive, type LiveEvent } from '../lib/live.svelte';
  import Scheduled from './Scheduled.svelte';
  import { close as closePlayer, vp, type VoiceItem } from './voice.svelte';
  import { canRecord, uploadWithProgress, type VoiceResult } from './recorder';
  import VoiceRec from './VoiceRec.svelte';
  import './chat.css';

  let { channel: routeCh, join = null }: { channel: string | null; join?: string | null } = $props();
  // «Ответы» (#/chat/replies) — не настоящий чат: своя лента ответов на ваши комментарии в каналах
  const isReplies = $derived(routeCh === 'replies');
  // «Заявки» (#/chat/ariza) — окно оператора: поиск заявки и свои запросы срока
  const isAriza = $derived(routeCh === 'ariza');
  const channel = $derived(isReplies || isAriza ? null : routeCh);
  let replies: { last: any; unread: number; muted?: boolean } = $state({ last: null, unread: 0 }), repliesBump = $state(0), threadFocus = $state(0);
  async function loadReplies() {
    try { const r = await api.get('/api/chat/replies?limit=1'); replies = { last: r.messages[r.messages.length - 1] ?? null, unread: Number(r.unread ?? 0), muted: !!r.muted }; } catch { /* нет доступа к каналам — ряда не будет */ }
  }
  const openThread = (ch: string, thread: number, comment: number) => go(`/chat/${encodeURIComponent(ch)}?message=${thread}&thread=${thread}&comment=${comment}`);
  let channels: any[] = $state([]), msgs: any[] = $state([]), people: any[] = $state([]), members: any[] = $state([]);
  let text = $state(''), box: HTMLElement | undefined = $state(), ta: HTMLTextAreaElement | undefined = $state(), fileIn: HTMLInputElement | undefined = $state();
  let err = $state(''), replyTo: any = $state(null), picked: { id: number; name: string }[] = $state([]);
  let readInfoId = $state<number | null>(null);
  let contextMessageId = $state<number | null>(null), contextX = $state(0), contextY = $state(0);
  let messageReaders: any[] = $state([]), readersLoading = $state(false);
  // выбор нескольких сообщений, пересылка, удаление «у меня / у всех», полный набор реакций, закреплённые по кругу
  let sel: number[] = $state([]), fwdIds: number[] | null = $state(null), delAsk: { ids: number[]; all: boolean } | null = $state(null), delBoth = $state(false);
  let moreReacts = $state(false), pinIdx = $state(0), hasSel = $state(false);
  let selMode = $state(false);
  const selecting = $derived(sel.length > 0 || selMode);
  // Карточки запросов выбираются вместе с сообщениями. Они не сообщения, поэтому их ключ дробный: с номером сообщения не совпадёт.
  const etaKey = (id: number) => id + 0.5, isEtaKey = (k: number) => k > 0 && !Number.isInteger(k);
  const etaOf = (k: number) => [...allEtas, ...promised].find((r: any) => etaKey(r.id) === k) as any;
  /** Менеджер региона может дать срок: заявка ждёт ответа или обещание нарушено. */
  const canAnswer = (r: any) => !!r && arizaManager() && r.canComment && r.open && (r.status === 'pending' || etaBroken(r));
  let bulk: any[] | null = $state(null);
  /** Напомнить менеджеру можно о заявке, которая ещё ждёт срока и о которой не напоминали последние 3 часа. */
  const canWait = (r: any) => !!r && arizaCanAsk() && r.open && r.status === 'pending';
  const toRemind = $derived(sel.filter(isEtaKey).map(etaOf).filter(canWait)), fresh = $derived(toRemind.filter((r) => !etaReminded(r.remindedAt)));
  let reminding = $state(false);
  async function remindMany() {
    if (reminding || !fresh.length || arizaViewOnly()) return;
    reminding = true;
    const rows = fresh, no = (id: number) => rows.find((r) => r.id === id)?.request;
    try {
      const r = await api.post('/api/ariza/eta/reminders', { ids: rows.map((x) => x.id) });
      arizaToast([r.done.length ? at(`Напоминание отправлено, заявок: ${r.done.length}`, `Eslatma yuborildi, arizalar: ${r.done.length}`) : '', ...r.failed.map((f: any) => `${no(f.id)}: ${f.message}`)].filter(Boolean).join('. '));
      sel = []; selMode = false; etaChanged();
    } catch (e) { err = arizaErr(e); } finally { reminding = false; }
  }
  const toAnswer = $derived(sel.filter(isEtaKey).map(etaOf).filter(canAnswer));
  let etaMenu: { r: any; x: number; y: number } | null = $state(null);
  let editingMsg: any = $state(null);
  let mentionQ: string | null = $state(null), mIdx = $state(0), hit = $state(0);
  let readers: { user_id: number; last_id: number }[] = $state([]), hasMore = $state(false), canMod = $state(false), pins: any[] = $state([]);
  let panel = $state<'none' | 'search'>('none'), sq = $state('');
  let infoUser: number | null = $state(null);
  let showNew = $state(false), showInfo = $state(false), uploading = $state(false), loaded = $state(false);
  let msgsReady = $state(false);   // переписка открытого чата загружена: до этого — заглушка-пузыри
  // просмотр фото: все картинки чата (или раздела «Медиа») по кругу, стрелками
  let gallery: { items: { url: string; name: string; message_id?: number }[]; i: number } | null = $state(null), imageDialog: HTMLDialogElement | undefined = $state();
  // вложения перед отправкой (скрепка, Ctrl+V, перетаскивание): до 10, уходят одним сообщением — альбомом
  let pending: Pending[] = $state.raw([]), uploadPct = $state(0), dragDepth = $state(0);
  // голосовое
  let recording = $state(false), voiceRec: ReturnType<typeof VoiceRec> | undefined = $state();
  let mediaTab: string | null = $state(null);
  // карточка из быстрого просмотра: чат в ней не открыт и остаётся непрочитанным
  let cardId: string | null = $state(null), cardMedia: string | null = $state(null);
  // кто печатает в чатах списка (канал → пользователь → имя и время): превью «печатает…» видно и в закрытых чатах
  let listTypers: Record<string, Record<number, { name: string; at: number }>> = $state({});
  const listTyping = $derived(Object.fromEntries(Object.entries(listTypers).map(([ch, v]) => [ch, Object.values(v).map((x) => x.name)]).filter(([, v]) => v.length)) as Record<string, string[]>);
  let last = 0, since = 0;
  // «печатает…»: кто и когда последний раз прислал сигнал; черта «Непрочитанные»; кнопка «вниз» со счётчиком
  let typers: Record<number, { name: string; at: number }> = $state({}), lastTypingSent = 0;
  let unreadFrom = $state(0), atBottom = $state(true), newBelow = $state(0), loadingOlder = $state(false);
  // черновики по чатам, как в Telegram: переживают переход между чатами и перезагрузку страницы
  const draftKey = `chat-drafts-${app.user?.id ?? 0}`;
  let drafts: Record<string, string> = $state((() => { try { return JSON.parse(localStorage.getItem(draftKey) ?? '{}') ?? {}; } catch { return {}; } })());
  /* Когда черновик меняли: по этому времени чат поднимается в списке, как в Telegram. Пишется сразу (draftNew),
     а в список (draftAt) попадает при выходе из чата — пока печатают, ряд под рукой не прыгает. */
  const draftAtKey = `chat-draft-at-${app.user?.id ?? 0}`;
  let draftNew: Record<string, number> = (() => { try { return JSON.parse(localStorage.getItem(draftAtKey) ?? '{}') ?? {}; } catch { return {}; } })();
  let draftAt: Record<string, number> = $state.raw({ ...draftNew });
  let root: HTMLElement | undefined = $state();
  const narrowMq = typeof matchMedia === 'function' ? matchMedia('(max-width: 880px)') : null;
  let narrow = $state(!!narrowMq?.matches);
  let emojiOpen = $state(false), pinsOpen = $state(false), pinAsk: any = $state(null), canPinAll = $state(false);
  // уже открытые чаты держим в памяти: возврат в чат мгновенный, догружается только новое
  const cache = new Map<string, { msgs: any[]; last: number; since: number; hasMore: boolean; readers: any[]; canMod: boolean }>();
  let shownCh: string | null = null;
  async function sendSticker(s: any) {
    emojiOpen = false;
    try {
      await api.post(`/api/chat/${encodeURIComponent(channel!)}`, { sticker: { pack_id: s.pack_id, sticker_id: s.id, emoji: s.emoji, file_path: s.file_path } });
      chatSound('sent');
      await scroll(true);
    } catch (error) { err = sendError(error); }
  }
  /* Смайлики открываются наведением мыши, как в Telegram, и закрываются, когда мышь ушла и с кнопки, и с панели.
     Щелчок по кнопке закрепляет панель: тогда её закрывает второй щелчок, щелчок мимо или Esc. На сенсорном экране — только касанием. */
  let emojiT: ReturnType<typeof setTimeout> | undefined, emojiPinned = false;
  function emojiHover(on: boolean, e: PointerEvent) {
    if (e.pointerType !== 'mouse') return;
    clearTimeout(emojiT);
    if (on) { if (!emojiOpen && !e.buttons && !recording) emojiT = setTimeout(() => { emojiPinned = false; emojiOpen = true; }, 120); return; }
    emojiT = setTimeout(() => {
      if (!emojiPinned && !document.activeElement?.closest('.ep input')) emojiOpen = false;   // вставляют ссылку на набор стикеров — не закрываем
    }, 350);
  }
  function emojiClick() {
    clearTimeout(emojiT);
    if (emojiOpen && !emojiPinned) { emojiPinned = true; return; }
    emojiOpen = !emojiOpen; emojiPinned = emojiOpen;
  }
  $effect(() => () => clearTimeout(emojiT));
  function insertEmoji(e: string) {
    if (!ta) { text += e; return; }
    const a = ta.selectionStart ?? text.length, b = ta.selectionEnd ?? a;
    text = text.slice(0, a) + e + text.slice(b);
    void tick().then(() => { ta?.focus(); ta?.setSelectionRange(a + e.length, a + e.length); });
  }


  const loadChannels = () => api.get('/api/chat/channels').then((r) => { channels = keepRows(channels, r.channels, (c: any) => c.id); loaded = true; });
  // папки, опрос, комментарии, отложенные, меню отправки и скрепки
  let folders: any[] = $state([]), folderEdit: any = $state(undefined), pollNew = $state(false), threadFor: number | null = $state(null), threadBump = $state(0);
  let schedMode: 'pick' | 'list' | null = $state(null), scheduled: any[] = $state([]), sendMenu: { x: number; y: number } | null = $state(null), clipMenu = $state(false), toast = $state('');
  /* Запросы срока по заявкам: сводка для списка чатов и карточки открытого чата региона. Данные — в разделе «Заявки», здесь только показ. */
  const detailsLoader = () => import('../ariza/Details.svelte');
  let arizaOpen = $state('');   // окно «Подробнее» о заявке
  /** Карточка заявки без комментария: в тексте только служебный номер. */
  const bareAriza = (m: any) => m.ariza && m.body === `Заявка ${m.ariza}`;
  const askLoader = () => import('../ariza/AskView.svelte');
  const inAriza = () => !!app.user?.arizalar_role && !['brand', 'akt'].includes(app.user.arizalar_role);
  let etaSum: { regions: any[]; mine: any } = $state({ regions: [], mine: null }), etaData: EtaLists | null = $state(null), unhappy: any[] = $state([]), etaKeep = $state(new Set<number>()), etaCur = $state(0), etaIdx = $state(0), etaHit = $state(0), etaUnfold = $state(false), etaList = $state(false);
  const etaDay = $derived(arizaSt.cur?.today ?? ''), allEtas = $derived(etaData ? chatEtas(etaData, etaDay, etaKeep) : []), promised = $derived(etaData ? promisedEtas(etaData, etaDay) : []);
  const loadEtaSum = async () => { if (inAriza()) try { const r = await api.get('/api/ariza/eta/chats'); if (!same(etaSum, r)) etaSum = { ...r, regions: keepRows(etaSum.regions, r.regions, (x: any) => x.id) }; } catch { /* временно нет связи */ } };
  async function loadEtas() {
    const ch = channel;
    if (!ch?.startsWith('reg:') || !inAriza()) return;
    try {
      if (arizaStale()) await loadArizaState();
      const [r, op] = await Promise.all([api.get(`/api/ariza/eta?region=${ch.slice(4)}`), app.user?.arizalar_role === 'operator' ? { rows: [] } : api.get(`/api/ariza/opinions?region=${ch.slice(4)}`)]);
      if (ch !== channel) return;
      if (!same(unhappy, op.rows)) unhappy = op.rows;
      // ответили — карточка ещё 6 секунд показывает срок и уходит из ленты
      const was = new Set(waitingAll.map((x) => x.id)), done = promisedEtas(r as EtaLists, etaDay).filter((x) => was.has(x.id)).map((x) => x.id);
      if (done.length) { etaKeep = new Set([...etaKeep, ...done]); setTimeout(() => { etaKeep = new Set([...etaKeep].filter((id) => !done.includes(id))); }, 6000); }
      if (!same(etaData, r)) etaData = r;   // событие было о другом регионе — карточки не перерисовываем
    } catch { /* переписка работает и без карточек */ }
  }
  let etaTimer: ReturnType<typeof setTimeout> | null = null;
  const etaChanged = () => { if (etaTimer) clearTimeout(etaTimer); etaTimer = setTimeout(() => { etaTimer = null; void loadEtaSum(); void loadEtas(); }, 200); };
  $effect(() => { channel; untrack(() => { etaData = null; unhappy = []; etaKeep = new Set(); etaCur = etaIdx = etaHit = 0; etaList = false; etaWant = 'all'; void loadEtas(); }); });
  $effect(() => () => { if (etaTimer) clearTimeout(etaTimer); });
  useLive('ariza', (ev) => { if (ev.type !== 'akt' && ev.type !== 'calls') etaChanged(); });
  const waitingAll = $derived(waitingEtas(allEtas, etaDay));
  /* отбор карточек: кнопка есть, только если она что-то отсеивает; закончились подходящие — снова видны все */
  let etaWant: EtaFilter = $state('all');
  const etaChips = $derived((arizaManager() ? ['urgent', 'broken'] as const : ['urgent', 'broken', 'mine'] as const).map((f) => ({ f, n: filterEtas(waitingAll, f, etaDay, app.user!.id).length })).filter((x) => x.n > 0 && (x.n < waitingAll.length || x.f === etaWant)));
  $effect(() => { if (etaWant !== 'all' && etaData && !etaChips.some((x) => x.f === etaWant)) etaWant = 'all'; });
  const etas = $derived(filterEtas(allEtas, etaWant, etaDay, app.user!.id, etaKeep));
  const waiting = $derived(waitingEtas(etas, etaDay));
  const chipName = (f: EtaFilter) => (f === 'urgent' ? at('Срочные', 'Shoshilinch') : f === 'broken' ? at('Обещание нарушено', 'Va’da buzilgan') : f === 'mine' ? at('Мои', 'Meniki') : at('Все', 'Hammasi'));
  async function pickEtas(f: EtaFilter) {
    etaWant = f; etaCur = etaIdx = 0;
    // скрытая карточка не должна остаться выбранной: её переслали бы или ответили на неё не глядя
    const shown = new Set(filterEtas(allEtas, f, etaDay, app.user!.id).map((r) => etaKey(r.id)));
    if (sel.some(isEtaKey)) sel = sel.filter((k) => !isEtaKey(k) || shown.has(k));
    await tick();
    if (f !== 'all' && waiting.length && !selecting) void nextEta();
  }
  /** Полоса «Ждут ответа»: по кругу от срочных к остальным. */
  let hitTimer: ReturnType<typeof setTimeout> | null = null;
  function nextEta() {
    const i = waiting.findIndex((r) => r.id === etaCur);
    etaIdx = (i < 0 ? etaIdx : i + 1) % waiting.length;
    return showEta(waiting[etaIdx].id);
  }
  /** Найденная карточка: ждущая — в ленте, обещанная — в списке «Обещано». */
  const cardHits = $derived(panel === 'search' ? findEtas([...waitingAll, ...promised], sq) : []);
  // набран номер заявки — Enter ведёт сразу к карточке с этим номером
  const byNo = $derived(panel === 'search' ? etaByNo([...waitingAll, ...promised], sq) : null);
  async function openHit(r: any) {
    if (narrow) panel = 'none';   // на телефоне поиск закрывает переписку
    if (allEtas.some((x) => x.id === r.id)) { etaWant = 'all'; await tick(); await showEta(r.id, true); return; }
    etaList = true; etaHit = r.id;
    if (hitTimer) clearTimeout(hitTimer);
    hitTimer = setTimeout(() => (etaHit = 0), 1800);
    await tick();
    document.querySelector(`.ch-etalist [data-eta="${r.id}"]`)?.scrollIntoView({ block: 'nearest' });
  }
  /** Как в Telegram: видимая карточка отмечается на месте, лента едет только к той, что не видна целиком. unfold — раскрыть найденную поиском. */
  async function showEta(id: number, unfold = false) {
    etaHit = 0; etaUnfold = unfold; await tick();   // повторное нажатие — отметка вспыхивает заново
    etaCur = etaHit = id; etaList = false;
    if (hitTimer) clearTimeout(hitTimer);
    hitTimer = setTimeout(() => (etaHit = 0), 2300);
    hold = null;
    await tick();
    const el = box?.querySelector<HTMLElement>(`[data-eta="${id}"]`);
    if (!box || !el) return;
    const b = box.getBoundingClientRect(), c = el.getBoundingClientRect();
    if (c.top >= b.top && c.bottom <= b.bottom) return;
    // не помещается целиком — показываем её начало, иначе ставим посередине
    const gap = c.height + 24 > b.height ? 12 : (b.height - c.height) / 2;
    box.scrollTo({ top: Math.max(0, box.scrollTop + c.top - b.top - gap), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }
  // чат региона поднимается в списке и с новым запросом, а не только с сообщением
  // ряд региона собран из чата и сводки; те же чат и сводка — тот же объект, ряд не перерисовывается
  const regRows = new Map<string, { c: any; s: any; row: any }>();
  const listChannels = $derived(!etaSum.regions.length ? channels : channels.map((c) => {
    const s = c.kind === 'region' ? etaSum.regions.find((x) => `reg:${x.id}` === c.id) : null;
    if (!s?.last) return c;
    const was = regRows.get(c.id);
    if (was && was.c === c && was.s === s) return was.row;
    const newer = !c.last_at || new Date(s.last.at) > new Date(c.last_at);
    const row = { ...c, eta: s, eta_last: newer, last_at: newer ? s.last.at : c.last_at };
    regRows.set(c.id, { c, s, row });
    return row;
  }));
  const loadFolders = () => api.get('/api/chat/folders').then((r) => (folders = r.folders)).catch(() => {});
  async function loadScheduled() {
    const ch = channel;
    if (!ch) { scheduled = []; return; }
    const r = await api.get(`/api/chat/${encodeURIComponent(ch)}/scheduled`).catch(() => ({ items: [] }));
    if (ch === channel) scheduled = r.items;
  }
  // ширина списка чатов тянется мышью (как в Telegram); совсем узко — остаются только аватары; двойной щелчок — как было
  // ширина списка: либо узкий (только аватары, 80 px), либо 260…560 px — промежуточных значений нет (и сохранённые ранее приводим к ним)
  const fitW = (w: number) => (w < 190 ? 80 : Math.min(560, Math.max(260, w)));
  let listW = $state(fitW(Number(localStorage.getItem('chat-list-w')) || 340)), resizing = $state(false);
  function startResize(e: PointerEvent) {
    if (narrow || e.button !== 0) return;
    e.preventDefault();
    const x0 = e.clientX, w0 = listW;
    resizing = true;
    const move = (ev: PointerEvent) => { const w = w0 + ev.clientX - x0; listW = fitW(w); };
    const up = () => { resizing = false; window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); try { localStorage.setItem('chat-list-w', String(listW)); } catch { /* приватный режим */ } };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  }
  function resetResize() { listW = 340; try { localStorage.setItem('chat-list-w', '340'); } catch { /* приватный режим */ } }
  // удалить чат / покинуть группу: диалог, «Покинутые» (создатель может вернуться) и кнопка «Вернуть» сразу после выхода
  let removeAsk: any = $state(null), leftChats: any[] = $state([]), undoLeft: { id: string; name: string } | null = $state(null);
  const loadLeft = () => api.get('/api/chat/left').then((r) => (leftChats = r.chats)).catch(() => {});
  void loadLeft();
  async function removeDone(c: any, r: { left?: boolean; deleted?: boolean; canReturn?: boolean }) {
    removeAsk = null; showInfo = false;
    await loadChannels(); void refreshNotify();
    if (channel === c.id) go('/chat');
    if (r.left && r.canReturn) {
      const u = { id: c.id, name: label(c) }; undoLeft = u; void loadLeft();
      setTimeout(() => { if (undoLeft === u) undoLeft = null; }, 8000);
    }
  }
  async function returnTo(id: string) {
    undoLeft = null;
    try { await api.post(`/api/chat/${encodeURIComponent(id)}/return`); await loadChannels(); void loadLeft(); go(`/chat/${encodeURIComponent(id)}`); }
    catch { flash(wt('ch_err')); }
  }
  function flash(t: string) { toast = t; setTimeout(() => { if (toast === t) toast = ''; }, 2600); }
  // список чатов обновляется по событиям — не чаще раза в 0,8 с, иначе при оживлённой переписке он перезапрашивается на каждое сообщение
  let lcTimer: ReturnType<typeof setTimeout> | null = null, lcAgain = false;
  function loadChannelsSoon() {
    if (lcTimer) { lcAgain = true; return; }
    void loadChannels().catch(() => {});
    lcTimer = setTimeout(() => { lcTimer = null; if (lcAgain) { lcAgain = false; loadChannelsSoon(); } }, 800);
  }
  loadChannels();
  api.get('/api/people').then((r) => (people = r.people)).catch(() => {});
  const label = (c: any) => (app.lang === 'uz' ? c.name_uz : c.name_ru);
  const cur = $derived(channels.find((c) => c.id === channel));
  /** Личная переписка: собеседник назван в шапке, имя и аватар у каждого сообщения только отнимают место — как в Telegram. */
  const noWho = $derived(cur?.kind === 'dm');
  const searching = $derived(panel === 'search' && !!cur);
  const byId = $derived(new Map(people.map((p) => [p.id, p])));
  // «@Имя Фамилия» в тексте → человек: щелчок открывает его профиль, как в Telegram
  const byMention = $derived(new Map(people.map((p) => ['@' + String(p.name ?? '').replace(/\s+/g, ' '), p.id as number])));
  const mnId = (s: string) => byMention.get(s.replace(/\s+/g, ' ')) ?? 0;
  const archived = $derived(!!cur?.archived);
  // в канале пишут владелец и админы, подписчики — только комментарии
  // канал как в Telegram: посты слева, без аватаров и имён (подпись автора — если включена в настройках)
  // меню целиком в окне: если снизу не помещается — поднимаем (как в Telegram, пункты не обрезаются)
  const isChan = $derived(cur?.kind === 'channel');
  // «Просмотрели» со списком читателей — в группах и общих чатах (Общий, отделы, внешние подразделения)
  const multiRead = $derived(cur?.kind === 'group' || cur?.kind === 'company' || cur?.kind === 'dept' || cur?.kind === 'ext' || cur?.kind === 'region');
  // «Избранное» как в Telegram: пересланное лежит слева, от имени и с аватаром исходного автора
  const sf = (m: any) => cur?.kind === 'saved' && !!m.fwd_from;
  // фильтр «Избранного» по источнику (из сведений): только свои заметки или сохранённое от одного человека
  let savedSrc: { key: string; label: string } | null = $state(null);
  let nextSrc: typeof savedSrc = null;   // источник выбрали в карточке «Избранного», пока сам чат закрыт
  const card = $derived(cardId ? channels.find((c) => c.id === cardId) ?? null : null);
  $effect(() => { channel; savedSrc = nextSrc; nextSrc = null; cardId = cardMedia = null; });
  // источник, как в Telegram: канал для его постов, человек для остального; старые пересылки — по имени
  const fkey = (m: any) => (m.fwd_chat?.kind === 'channel' ? `c:${m.fwd_channel}` : m.fwd_user_id ? `u:${m.fwd_user_id}` : m.fwd_from ? `n:${m.fwd_from}` : '');
  const shownMsgs = $derived(savedSrc == null || cur?.kind !== 'saved' ? msgs : msgs.filter((m) => !m.system && fkey(m) === savedSrc!.key));
  // карточки запросов срока между сообщениями; null — обычная лента
  // недовольные клиенты стоят в той же ленте; номера отрицательные — не совпадут с номерами запросов срока
  const feed = $derived(unhappy.length && etaWant === 'all' ? [...etas, ...unhappy.map((o) => ({ ...o, id: -o.id, requestedAt: o.at, opinion: o }))].sort((a, b) => Date.parse(a.at ?? a.requestedAt) - Date.parse(b.at ?? b.requestedAt)) : etas);
  const line = $derived(feed.length && msgsReady ? placeEtas(shownMsgs, feed, (iso) => dayKey(iso)) : null);
  // оригинал пересланного доступен — открыть его (кнопка «→» в «Избранном», щелчок по «Переслано от»)
  const origin = (m: any) => (m.fwd_msg_id && m.fwd_channel && channels.some((c) => c.id === m.fwd_channel) ? `/chat/${encodeURIComponent(m.fwd_channel)}?message=${m.fwd_msg_id}` : null);
  const isAdminHere = $derived(cur?.role === 'owner' || cur?.role === 'admin');
  // канал: пишут только админы; группа: участникам — если администраторы не запретили (права группы)
  const canPostHere = $derived(cur?.kind === 'channel' ? isAdminHere : cur?.kind === 'group' ? isAdminHere || cur?.perms?.send_messages !== false : true);
  const mayHere = (p: string) => cur?.kind !== 'group' || isAdminHere || cur?.perms?.[p] !== false;
  const peerGone = $derived(cur?.kind === 'dm' && cur.peer && !cur.peer.active);
  const dmPeer = $derived(members.find((m) => m.id !== app.user?.id));
  const onlineMembers = $derived(members.filter((m) => m.online).length);
  const presenceLabel = (m: any) => m?.online ? wt('ch_online') : presenceText(m?.last_active_at, !!m?.recently, app.lang);
  const common = $derived(channels.filter((c) => ['company', 'dept', 'ext', 'region'].includes(c.kind)));
  const groups = $derived(channels.filter((c) => c.kind === 'group' && !c.archived));
  const dms = $derived(channels.filter((c) => c.kind === 'dm'));
  const arch = $derived(channels.filter((c) => c.kind === 'group' && c.archived));
  const mentionPool = $derived(cur && (cur.kind === 'group' || cur.kind === 'dm' || cur.kind === 'region') ? members.map((m) => byId.get(m.id) ?? m) : people);

  let retried = '';
  // неизвестный номер чата — один раз перечитываем список, затем возвращаем к списку чатов
  $effect(() => {
    if (isAriza && !['admin', 'senior', 'supervisor', 'operator'].includes(app.user?.arizalar_role ?? '')) { go('/chat'); return; }
    if (!loaded || !channels.length || cur || isReplies || !channel) return;
    if (retried !== channel) { retried = channel; loadChannels(); return; }
    go('/chat');
  });

  /* Что держим на экране, пока лента растёт (догружаются фото, карточки ссылок, закреплённое): конец чата, черту «Непрочитанные» или день, выбранный в календаре. Прокрутил сам — не держим ничего. */
  let hold: 'end' | 'unread' | 'day' | null = 'end', holdDay = '', heldTop = 0, glideTo = 0;
  const gap = () => (box ? box.scrollHeight - box.scrollTop - box.clientHeight : 0);
  function keep() {
    if (!box || !hold || Date.now() < glideTo) return;
    const line = hold === 'end' ? null : box.querySelector<HTMLElement>(hold === 'day' ? `.ch-day[data-day="${holdDay}"]` : '.ch-unread');
    if (hold !== 'end' && !line) return;
    box.scrollTop = line ? Math.max(0, line.offsetTop - (hold === 'day' ? 8 : 60)) : box.scrollHeight;
    heldTop = box.scrollTop;
  }
  // под открытым меню лента не двигается — досматриваем, когда его закроют
  const keepCalm = () => afterMenus(keep);
  const scroll = async (smooth = false) => {
    await tick();
    if (!box) return;
    hold = 'end';
    if (!smooth) { glideTo = 0; keep(); return; }
    // плавную прокрутку не перебиваем, а по окончании досматриваем до конца
    heldTop = box.scrollTop; glideTo = Date.now() + 500; setTimeout(keepCalm, 520);
    box.scrollTo({ top: box.scrollHeight, behavior: 'smooth' });
  };
  const isImg = (f: any) => /^image\//.test(f?.mime ?? '') && !f?.as_doc;
  const filesOf = (m: any): any[] => m.files ?? (m.file ? [m.file] : []);
  async function openGallery(items: { url: string; name: string; message_id?: number }[], i: number) {
    gallery = { items, i };
    await tick();
    if (imageDialog && !imageDialog.open) imageDialog.showModal();
  }
  // все фото загруженной части чата по порядку — листать как в Telegram
  function openImage(fileId: number, files: any[] = []) {
    if (files.some((f) => f.id === fileId && hid(f))) { reveal(files); return; }   // первое нажатие снимает спойлер
    const items = msgs.flatMap((m) => filesOf(m).filter((f) => isImg(f) && !hid(f)).map((f) => ({ url: `/api/chat/file/${f.id}`, name: f.name, message_id: m.id, id: f.id })));
    void openGallery(items, Math.max(0, items.findIndex((x) => x.id === fileId)));
  }
  const galleryStep = (d: number) => { if (gallery && gallery.items.length > 1) gallery = { ...gallery, i: (gallery.i + d + gallery.items.length) % gallery.items.length }; };
  
  async function poll(reset = false, markNew = false) {
    if (!channel) return;
    try {
      const requestedChannel = channel;
      const r = await api.get(`/api/chat/${encodeURIComponent(channel)}?after=${reset ? 0 : last}&since=${reset ? 0 : since}`);
      if (requestedChannel !== channel) return;
      since = Math.max(since, r.now);
      err = '';
      const nearEnd = !box || box.scrollHeight - box.scrollTop - box.clientHeight < 140;
      if (reset) {
        msgs = r.messages; hasMore = r.has_more; msgsReady = true;
        const lr = r.last_read;
        unreadFrom = lr != null ? (r.messages.find((m: any) => m.id > lr && m.user_id !== app.user!.id && !m.system)?.id ?? 0) : 0;
      }
      else {
        const updated = new Map<number, any>(r.updated.map((m: any) => [m.id, m]));
        const fresh = r.messages.filter((m: any) => m.id > last);
        msgs = [...msgs.map((m) => updated.get(m.id) ?? m), ...fresh.filter((f: any) => !msgs.some((m) => m.id === f.id))];
        if (markNew && !unreadFrom) unreadFrom = fresh.find((m: any) => m.user_id !== app.user!.id && !m.system)?.id ?? 0;
        if (!nearEnd) newBelow += fresh.filter((m: any) => m.user_id !== app.user!.id).length;
        // кто прислал сообщение — уже не печатает
        if (fresh.length) { const t = { ...typers }; for (const m of fresh) delete t[m.user_id]; typers = t; }
      }
      readers = r.readers; canMod = r.can_moderate;
      if (r.messages.length) {
        last = Math.max(last, r.messages[r.messages.length - 1].id);
        if ((reset || markNew) && unreadFrom) await toUnread();
        else if (reset || nearEnd || r.messages.some((m: any) => m.user_id === app.user!.id)) { if (reset) await scroll(); else follow(); }
        refreshNotify();
      }
      if (requestedChannel === channel && r.mention_ids?.length) { addMentions(r.mention_ids); await tick(); seeMentions(); }
      if (requestedChannel === channel && r.reaction_ids) { rxIds = r.reaction_ids; await tick(); seeReactions(); }
    } catch { err = st('c_err'); }
  }

  // к новому сообщению — но не под открытым меню: переписка стоит на месте, пока его не закроют
  const glide = () => void scroll(true);
  const follow = () => afterMenus(glide);
  async function toUnread() {
    await tick();
    hold = 'unread'; glideTo = 0; keep();
    onListScroll();
  }
  /* Плывущая дата, как в Telegram: пока листают, сверху виден день сообщений под ней; остановились — гаснет. */
  let floatDay = $state(''), floatOn = $state(false), floatCut = $state(false), floatT: ReturnType<typeof setTimeout> | undefined, floatRaf = 0;
  function floatDate() {
    floatRaf = 0;
    if (!box || hold) return;   // лента сама держится у края — человек не листает
    const top = box.getBoundingClientRect().top;
    let day = '', clash = false;
    for (const el of box.querySelectorAll<HTMLElement>('.ch-day')) {
      const r = el.getBoundingClientRect(), y = r.top - top;
      if (y > 44) break;
      if (y > 8 - r.height) clash = true;   // настоящая дата проходит на этом же месте
      day = el.dataset.day ?? '';
    }
    floatOn = !!day && !clash; floatCut = clash;
    if (day) floatDay = day;
    floatRest();
  }
  const floatRest = () => { clearTimeout(floatT); floatT = setTimeout(() => (floatOn = false), 1500); };
  function onListScroll() {
    if (!box) return;
    floatRaf ||= requestAnimationFrame(floatDate);
    // лента могла вырасти сама — это не прокрутка: отпускаем, только если сдвинулись с места, где держали
    const moved = box.scrollTop - heldTop;
    if (hold === 'unread' || hold === 'day' ? Math.abs(moved) > 2 : moved < -2 || !hold) hold = gap() < 40 ? 'end' : null;
    if (hold === 'end') heldTop = Math.max(heldTop, box.scrollTop);
    atBottom = gap() < 140;
    if (atBottom) newBelow = 0;
    seeMentions(); seeReactions();
    // бесконечная прокрутка: у верхнего края подгружаем более ранние сообщения
    if (box.scrollTop < 300 && hasMore && !loadingOlder) void older();
  }
  /* Кнопка «@»: непрочитанные упоминания и ответы мне; попавшее на экран из списка уходит */
  let mnIds: number[] = $state([]);
  const mnSeen = new Set<number>();
  const forMe = (m: any) => m.user_id !== meId() && !m.system && ((m.mentions ?? []).includes(meId()) || (m.reply_user_id === meId() && !m.channel?.startsWith('dm:')));
  function addMentions(ids: number[]) {
    const add = ids.filter((id) => !mnSeen.has(id) && !mnIds.includes(id));
    if (add.length) mnIds = [...mnIds, ...add].sort((a, b) => a - b);
  }
  function dropMentions(ids: number[]) {
    if (!ids.length) return;
    ids.forEach((id) => mnSeen.add(id));
    mnIds = mnIds.filter((id) => !ids.includes(id));
  }
  const onScreen = (ids: number[]) => {
    const b = box!.getBoundingClientRect();
    return ids.filter((id) => {
      const r = box!.querySelector(`[data-id="${id}"]`)?.getBoundingClientRect();
      return !!r && r.top < b.bottom - 20 && r.bottom > b.top + 20;
    });
  };
  function seeMentions() {
    if (!box || !mnIds.length || document.hidden) return;
    dropMentions(onScreen(mnIds));
  }
  /* Кнопка «♥»: реакции на мои сообщения, которых я ещё не видел; сообщение на экране — увидено (и в других вкладках) */
  let rxIds: number[] = $state([]);
  function dropReactions(ids: number[]) {
    if (!ids.length || !channel) return;
    rxIds = rxIds.filter((id) => !ids.includes(id));
    void api.post(`/api/chat/${encodeURIComponent(channel)}/reactions-seen`, { ids }).catch(() => {});
  }
  function seeReactions() {
    if (!box || !rxIds.length || document.hidden || !document.hasFocus()) return;
    dropReactions(onScreen(rxIds));
  }
  async function nextReaction() {
    const id = rxIds[0];
    if (!id) return;
    dropReactions([id]);
    await jump(id);
  }
  async function nextMention() {
    const id = mnIds[0];
    if (!id) return;
    dropMentions([id]);
    await jump(id);
  }
  async function toBottom() {
    const from = backFromQuote();
    if (from) { await jump(from); return; }
    newBelow = 0; await scroll(true); }

  /* События потока несут само сообщение — применяем на месте, без перезапроса истории */
  const meId = () => app.user!.id;
  const localShape = (m: any) => ({ ...m, reactions: (m.reactions ?? []).map(({ users, ...r }: any) => ({ ...r, has_mine: r.has_mine ?? (users ?? []).includes(meId()) })) });
  let readTimer: ReturnType<typeof setTimeout> | null = null, readPending = 0;
  function scheduleRead(id: number) {
    readPending = Math.max(readPending, id);
    if (readTimer || document.hidden) return;
    readTimer = setTimeout(() => {
      readTimer = null;
      const ch = channel, upTo = readPending;
      if (!ch || !upTo) return;
      void api.post(`/api/chat/${encodeURIComponent(ch)}/read`, { last_id: upTo }).then(() => refreshNotify()).catch(() => {});
    }, 300);
  }
  async function refetch(id: number, type: string) {
    const r = await api.get(`/api/chat/message/${id}`).catch(() => null);
    if (r?.message) upsert(r.message, type);
  }
  function applyEvent(ev: any) {
    if (ev.channel && ev.channel !== channel) return;
    // комментарии канала живут в своей панели, в ленте меняется только счётчик у поста
    if (ev.thread_id) { if (threadFor === ev.thread_id) threadBump++; return; }
    if (ev.type === 'settings') { void loadChannels(); return; }
    if (ev.type === 'rx') {
      rxIds = ev.n ? [...new Set([...rxIds, ev.messageId as number])].sort((a, b) => a - b) : rxIds.filter((id) => id !== ev.messageId);
      if (ev.n) void tick().then(seeReactions);
      return;
    }
    if (ev.type === 'requests') return;
    if (ev.type === 'del_msg') { mnIds = mnIds.filter((id) => id !== ev.messageId); rxIds = rxIds.filter((id) => id !== ev.messageId); msgs = msgs.filter((m) => m.id !== ev.messageId); if (threadFor) threadBump++; return; }
    if (ev.refetch) { void refetch(ev.messageId, ev.type); return; }
    if (ev.type === 'read') {
      if (ev.userId === app.user?.id) return;
      readers = readers.some((r) => r.user_id === ev.userId)
        ? readers.map((r) => (r.user_id === ev.userId ? { ...r, last_id: Math.max(r.last_id, ev.lastId) } : r))
        : [...readers, { user_id: ev.userId, last_id: ev.lastId }];   // в общих чатах состав не фиксирован — читатель появляется в первый раз
      return;
    }
    if (ev.type === 'pins') { void loadPins(); void poll(false); return; }
    if (!ev.message) { if (['new_msg', 'reaction', 'edit_msg', 'pin'].includes(ev.type)) void poll(false); return; }
    upsert(localShape(ev.message), ev.type, ev.client_id);
  }
  function upsert(m: any, type: string, clientId?: string) {
    const i = msgs.findIndex((x) => x.id === m.id || (clientId && x.client_id === clientId));
    if (i >= 0) {
      const old = msgs[i];
      msgs[i] = { ...m, pinned: m.pinned || !!old.pinned_me, pinned_me: old.pinned_me };
      if (type === 'pin') void loadPins();
      return;
    }
    if (type !== 'new_msg') return;
    const nearEnd = !box || box.scrollHeight - box.scrollTop - box.clientHeight < 140;
    msgs = [...msgs, { ...m, fresh: true }];   // пришло в открытый чат — пузырь всплывает (motion.css)
    last = Math.max(last, m.id);
    if (typers[m.user_id]) { const t = { ...typers }; delete t[m.user_id]; typers = t; }
    if (m.user_id === meId() || nearEnd) follow(); else { newBelow++; if (forMe(m)) addMentions([m.id]); }
    if (m.user_id !== meId()) scheduleRead(m.id);
  }

  /* События — из единого потока вкладки (/api/live): открытый чат, список, «печатает», «Ответы». Отдельных соединений нет. */
  function onLiveChat(ev: LiveEvent) {
    if (ev.type === 'resync') { void poll(false); void loadChannels(); void loadReplies(); void loadMembers(); void loadPins(); return; }
    if (ev.type === 'replies') { void loadReplies(); if (untrack(() => isReplies)) repliesBump++; return; }
    if (ev.type === 'typing') {
      if (ev.userId === app.user?.id || !ev.channel) return;
      listTypers = { ...listTypers, [ev.channel]: { ...(listTypers[ev.channel] ?? {}), [ev.userId]: { name: ev.name ?? '', at: Date.now() } } };
      if (ev.channel === channel) typers = { ...typers, [ev.userId]: { name: ev.name ?? '', at: Date.now() } };
      return;
    }
    if (ev.type === 'list') {
      loadChannelsSoon();
      // пришло сообщение — набор в этом чате закончен
      if (ev.channel && listTypers[ev.channel]) { const t = { ...listTypers }; delete t[ev.channel]; listTypers = t; }
      return;
    }
    if (ev.type === 'new_msg' && ev.channel && !ev.thread_id) patchList(ev.channel, ev.message);
    // собеседник прочитал мою последнюю реплику — в списке ✓ становится ✓✓
    if (ev.type === 'read' && ev.channel && !ev.thread_id && ev.userId !== app.user?.id) {
      const i = channels.findIndex((c) => c.id === ev.channel), c = channels[i];
      if (c && c.last_user_id === app.user?.id && !c.last_seen && c.last_id != null && ev.lastId >= c.last_id) channels[i] = { ...c, last_seen: true };
    }
    if (ev.channel === channel) applyEvent(ev);
  }
  useLive('chat', onLiveChat);
  // новое сообщение обновляет ряд в списке прямо из события, как в Telegram, — без перезапроса всего списка
  function patchList(ch: string, m: any) {
    const i = channels.findIndex((c) => c.id === ch);
    if (i < 0 || !m) { loadChannelsSoon(); return; }
    const f = m.files?.[0] ?? m.file, n = m.files?.length ?? (m.file ? 1 : 0), mime = f?.mime ?? '';
    const kind = m.sticker ? 'sticker' : m.system ? 'system' : m.poll ? 'poll' : f?.voice ? 'voice' : n > 1 ? 'album'
      : f ? (/^image\//.test(mime) ? 'photo' : /^video\//.test(mime) ? 'video' : /^audio\//.test(mime) ? 'audio' : 'file') : 'text';
    const c = channels[i];
    channels[i] = { ...c, last_at: m.created_at, last_body: m.sticker ? '🖼 Стикер' : m.body ?? null, last_user_id: m.user_id, last_id: m.id ?? null, last_seen: false, last_kind: kind,
      last_system: m.system ?? null, last_file: f?.name ?? null, last_files: n,
      last_thumbs: (m.files ?? (m.file ? [m.file] : [])).filter(isImg).slice(0, 3).map((x: any) => ({ id: x.id, spoiler: x.spoiler })),
      // личный архив: новое сообщение от другого возвращает незаглушённый чат в список (как на сервере)
      in_archive: c.in_archive && (c.muted || m.user_id === app.user?.id) };
    if (listTypers[ch]?.[m.user_id]) { const t = { ...listTypers, [ch]: { ...listTypers[ch] } }; delete t[ch][m.user_id]; listTypers = t; }
  }

  // число участников берём у сервера: подписчики канала получают только список админов, у общих каналов списка нет вовсе
  let memberCount = $state(0), memberOnline = $state(0);
  async function loadMembers() {
    if (!cur || cur.kind === 'saved' || !channel) { members = []; memberCount = memberOnline = 0; return; }
    const ch = channel;
    const r = await api.get(`/api/chat/${encodeURIComponent(ch)}/members`).catch(() => ({ members: [], count: 0 }));
    if (ch !== channel) return;
    members = r.members ?? []; memberCount = Number(r.count ?? members.length); memberOnline = Number(r.online ?? 0);
  }
  async function loadPins() {
    if (!channel) { pins = []; return; }
    const ch = channel;
    const r = await api.get(`/api/chat/${encodeURIComponent(ch)}/pins`).catch(() => ({ messages: [], can_pin_all: false }));
    if (ch !== channel) return;
    pins = r.messages; canPinAll = !!r.can_pin_all;
    if (pinIdx >= pins.length) pinIdx = 0;
  }

  // сменили чат, вернулись к списку или ушли в другой раздел — спойлеры снова закрыты
  $effect(() => { routeCh; return hideAll; });
  $effect(() => {
    channel;
    untrack(() => {
      if (shownCh && shownCh !== channel && msgs.length) {
        cache.set(shownCh, { msgs, last, since, hasMore, readers, canMod });
        if (cache.size > 15) cache.delete(cache.keys().next().value!);
      }
      shownCh = channel;
    });
    last = 0; since = 0; replyTo = null; editingMsg = null; picked = []; panel = 'none'; sq = calAt = floatDay = ''; floatOn = false; msgs = []; readers = []; msgsReady = false;
    showInfo = false; infoUser = null; arizaOpen = ''; rxFor = null; typers = untrack(() => ({ ...(channel ? listTypers[channel] : {}) })); unreadFrom = 0; newBelow = 0; mnIds = []; mnSeen.clear(); rxIds = []; atBottom = true; hasMore = false; sel = []; selMode = false; pinIdx = 0; delAsk = null; fwdIds = null; untrack(() => { clearPending(); cancelVoice(); }); mediaTab = null;
    pinsOpen = false; pinAsk = null; clearTimeout(emojiT); emojiOpen = false; pins = []; threadFor = null; scheduled = []; sendMenu = null; clipMenu = false;
    void loadScheduled();
    text = channel ? untrack(() => drafts[channel!] ?? '') : '';
    void tick().then(() => { if (ta) { ta.style.height = '44px'; if (text) ta.style.height = Math.min(ta.scrollHeight, 140) + 'px'; } });
    const hit = channel ? cache.get(channel) : undefined;
    if (hit) {
      msgsReady = true; msgs = hit.msgs; last = hit.last; since = hit.since; hasMore = hit.hasMore; readers = hit.readers; canMod = hit.canMod;
      void scroll().then(onListScroll);
      void poll(false, true);
    } else void poll(true);
    void loadPins();
  });
  $effect(() => { cur?.id; if (cur) loadMembers(); });
  // как в Telegram Desktop: открыл чат — можно сразу печатать, без щелчка по полю (на телефоне не трогаем — вылезла бы клавиатура)
  $effect(() => {
    channel; const el = ta;
    if (!el || touch?.matches) return;
    void tick().then(() => {
      if (el !== ta || shown('dialog[open], [aria-modal="true"]')) return;
      const a = document.activeElement as HTMLElement | null;
      if (a && a !== document.body && a.closest('input, textarea, select, [contenteditable="true"]')) return;
      el.focus({ preventScroll: true }); el.setSelectionRange(el.value.length, el.value.length);
    });
  });
  /* Поле ввода ждёт текста всегда, как в Telegram Desktop: щелчок мимо и закрытое окно или меню возвращают курсор.
     Не отбираем его у других полей, выделенного текста и открытых окон; на сенсорном экране не трогаем — вылезла бы клавиатура.
     Смотрим именно на сенсорный экран, а не на ширину: узкое окно на компьютере — тоже компьютер. */
  const touch = window.matchMedia?.('(pointer: coarse)');
  // спрятанное (display: none) окно курсору не мешает
  const shown = (css: string) => [...document.querySelectorAll<HTMLElement>(css)].some((x) => x.getClientRects().length > 0);
  async function refocus() {
    await tick();
    if (!ta || touch?.matches || sel.length || window.getSelection()?.isCollapsed === false) return;
    if (shown('dialog[open], [aria-modal="true"], [role="menu"], .ep, .tr-layer')) return;
    const a = document.activeElement as HTMLElement | null;
    if (a?.closest('input, textarea, select, [contenteditable="true"]')) return;
    ta.focus({ preventScroll: true });
  }
  // черновик сохраняется на каждое изменение поля (но не текст правки старого сообщения)
  $effect(() => {
    const t = text, ch = untrack(() => channel);
    if (!ch || untrack(() => editingMsg)) return;
    untrack(() => {
      if ((drafts[ch] ?? '') === t) return;
      const next = { ...drafts };
      if (t.trim()) next[ch] = t; else delete next[ch];
      drafts = next;
      if (next[ch]) draftNew[ch] = Date.now(); else delete draftNew[ch];
      try { localStorage.setItem(draftKey, JSON.stringify(next)); localStorage.setItem(draftAtKey, JSON.stringify(draftNew)); } catch { /* приватный режим */ }
    });
  });
  $effect(() => { routeCh; untrack(() => (draftAt = { ...draftNew })); });
  const typingNow = $derived(Object.entries(typers).filter(([, v]) => Date.now() - v.at < 6000).map(([, v]) => v.name));
  const typingText = $derived(typingLabel(typingNow, cur?.kind === 'dm'));
  let jumpedFor = '';
  $effect(() => {
    const route = app.route, target = Number(new URLSearchParams(route.split('?')[1] ?? '').get('message'));
    if (!target || !msgs.length || jumpedFor === `${channel}|${route}`) return;
    jumpedFor = `${channel}|${route}`;
    untrack(() => void jump(target));
  });

  // ссылка из «Ответов» или уведомления: ?thread=<пост>&comment=<комментарий> — сразу открыть обсуждение на нём
  let threadedFor = '';
  $effect(() => {
    const route = app.route, p = new URLSearchParams(route.split('?')[1] ?? ''), t = Number(p.get('thread'));
    if (!t || !channel || threadedFor === `${channel}|${route}`) return;
    threadedFor = `${channel}|${route}`;
    untrack(() => { threadFor = t; threadFocus = Number(p.get('comment')) || 0; });
  });

  // ?info=1 — сразу открыть сведения о чате (из меню поиска: «Профиль», «Информация о группе»)
  let infoFor = '';
  $effect(() => {
    const route = app.route, on = new URLSearchParams(route.split('?')[1] ?? '').get('info') === '1';
    if (!on || !cur || infoFor === `${channel}|${route}`) return;
    infoFor = `${channel}|${route}`;
    untrack(() => { showInfo = true; });
  });

  onMount(() => {
    const onDoubleClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target || target.closest('a,button,input,textarea,select,[contenteditable="true"],.ch-etarow')) return;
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
      const card = target?.closest<HTMLElement>('.ch-etarow[data-id]');
      if (card) {
        if (target?.closest('input,a')) return;
        const r = etaOf(Number(card.dataset.id));
        e.preventDefault();
        if (r && !sel.length && !selMode) { contextMessageId = null; etaMenu = { r, x: Math.max(8, Math.min(e.clientX, window.innerWidth - 290)), y: Math.max(8, Math.min(e.clientY, window.innerHeight - 220)) }; }
        return;
      }
      etaMenu = null;
      const row = target?.closest<HTMLElement>('.ch-m[data-id]');
      const message = row ? msgs.find((m) => m.id === Number(row.dataset.id)) : null;
      const rx = target?.closest<HTMLElement>('.ch-reaction-btn');
      if (message && rx && !isChan) { e.preventDefault(); rxCancel(); openReactors(rx, message, rx.dataset.rx ?? null); return; }
      if (message) openMessageMenu(e, message);
    };
    const onDocumentClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest('.ch-context-menu,.ch-seen-pop')) { contextMessageId = null; moreReacts = false; etaMenu = null; }
      if (clipMenu && !target?.closest('.ch-clipmenu,.ch-clip')) clipMenu = false;
      // в режиме выбора щелчок по сообщению отмечает его
      if ((sel.length || selMode) && !target?.closest('.ch-selbar,.ch-context-menu,.ch-dlg')) {
        const card = target?.closest<HTMLElement>('.ch-etarow[data-id]');
        if (card) { e.preventDefault(); toggleKey(Number(card.dataset.id)); return; }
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
    startLive();
    const t = setInterval(() => { if (!document.hidden && !live.connected) poll(); }, 3500);   // только пока поток оборван
    const ty = setInterval(() => { const now = Date.now(); if (Object.values(typers).some((v) => now - v.at >= 6000)) typers = Object.fromEntries(Object.entries(typers).filter(([, v]) => now - v.at < 6000));
      if (Object.values(listTypers).some((u) => Object.values(u).some((v) => now - v.at >= 6000)))
        listTypers = Object.fromEntries(Object.entries(listTypers).map(([ch, u]) => [ch, Object.fromEntries(Object.entries(u).filter(([, v]) => now - v.at < 6000))]).filter(([, u]) => Object.keys(u).length)); }, 1500);
    const onMq = () => (narrow = !!narrowMq?.matches);
    narrowMq?.addEventListener('change', onMq);
    // iPhone не уменьшает страницу под клавиатуру: высоту переписки берём из видимой области, иначе поле ввода уезжает под неё
    const vv = window.visualViewport;
    const fitKb = () => { if (!vv || !root) return; if (narrow && vv.scale === 1) { root.style.setProperty('--vvh', `${Math.round(vv.height)}px`); if (vv.offsetTop) scrollTo(0, 0); } else root.style.removeProperty('--vvh'); };
    vv?.addEventListener('resize', fitKb); fitKb();
    // сообщения приходят потоком; таймер нужен для «в сети» у собеседников — раз в минуту, а без потока — как раньше, каждые 20 с
    let cn = 0;
    const c = setInterval(() => { if (document.hidden) return; cn++; if (!live.connected || cn % 3 === 0) { loadChannels(); loadMembers(); } }, 20000);
    void loadFolders(); void loadReplies(); void loadEtaSum();
    // на телефоне: потянуть сообщение влево — ответить на него (как в Telegram)
    let sw: { row: HTMLElement; m: any; x: number; y: number; dx: number; lock: 'h' | 'v' | null } | null = null;
    const onTouchStart = (e: TouchEvent) => {
      const t = e.target as HTMLElement | null, row = t?.closest<HTMLElement>('.ch-m[data-id]');
      if (!row || !box?.contains(row) || e.touches.length !== 1 || t?.closest('.vp,.ch-album,video,audio')) return;
      const m = msgs.find((x) => x.id === Number(row.dataset.id));
      if (!m || m.system || m.id < 0 || archived || peerGone || !canPostHere) return;
      sw = { row, m, x: e.touches[0].clientX, y: e.touches[0].clientY, dx: 0, lock: null };
    };
    const onTouchMove = (e: TouchEvent) => {
      if (!sw) return;
      const dx = e.touches[0].clientX - sw.x, dy = e.touches[0].clientY - sw.y;
      if (!sw.lock) { if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return; sw.lock = Math.abs(dx) > Math.abs(dy) && dx < 0 ? 'h' : 'v'; }
      if (sw.lock !== 'h') { sw = null; return; }
      sw.dx = Math.max(-90, Math.min(0, dx));
      sw.row.style.transform = `translateX(${sw.dx}px)`;
      sw.row.classList.toggle('swipe-ready', sw.dx <= -60);
      e.preventDefault();
    };
    const onTouchEnd = () => {
      if (!sw) return;
      const { row, m, dx } = sw; sw = null;
      row.style.transition = 'transform .18s'; row.style.transform = '';
      row.classList.remove('swipe-ready');
      setTimeout(() => (row.style.transition = ''), 200);
      if (dx <= -60) { replyToMessage(m); navigator.vibrate?.(15); }
    };
    document.addEventListener('touchstart', onTouchStart, { passive: true });
    document.addEventListener('touchmove', onTouchMove, { passive: false });
    document.addEventListener('touchend', onTouchEnd);
    document.addEventListener('touchcancel', onTouchEnd);
    const offPress = longPress('.ch-list .ch-m[data-id], .ch-list .ch-etarow[data-id]', 'input,textarea,select,video,audio,.vp,.ch-reaction-btn');
    const onVis = () => { if (!document.hidden && readPending) scheduleRead(readPending); };
    document.addEventListener('visibilitychange', onVis);
    addEventListener('focus', seeReactions);
    // выделение рамкой: зажать на сообщении и вести вверх или вниз — отмечаются все сообщения по пути, как в Telegram
    let drag: { start: number; x: number; y: number; add: boolean; base: number[]; moved: boolean; bub: HTMLElement | null } | null = null, swallow = false;
    // строка сообщения под курсором по вертикали: тянуть можно и сбоку от пузыря, и по пустому месту ленты
    const rowAtY = (y: number): number => {
      if (!box) return 0;
      let best = 0, dist = Infinity;
      for (const el of box.querySelectorAll<HTMLElement>('.ch-m[data-id],.ch-etarow[data-id]')) {
        const r = el.getBoundingClientRect(), id = Number(el.dataset.id);
        if (!(id > 0) || r.height === 0) continue;
        if (y >= r.top && y <= r.bottom) return id;
        const d = y < r.top ? r.top - y : y - r.bottom;
        if (d < dist) { dist = d; best = id; }
      }
      return dist < 24 ? best : 0;
    };
    const onDown = (e: MouseEvent) => {
      const t = e.target as HTMLElement | null;
      // фокус не уходит с поля ввода: слова в пузыре выделяются как обычно, остальное — фон, кнопки, фото — его не забирает
      if (e.button === 0 && ta && document.activeElement === ta && t?.closest('.ch-main') && !t.closest('input,textarea,select,video,audio,[contenteditable="true"],[draggable="true"],dialog,[aria-modal="true"]')
        && (t.closest('button') || !t.closest('.ch-bub,.ch-etarow,.ch-in'))) e.preventDefault();
      if (e.button !== 0 || e.detail > 1) return;
      if (!t || !box?.contains(t) || t.closest('a,button,input,textarea,select,video,audio,img,.ch-spoiler,.vp,.ch-qr,.ch-reacts,.poll')) return;
      const id = Number(t.closest<HTMLElement>('.ch-m[data-id],.ch-etarow[data-id]')?.dataset.id ?? 0) || rowAtY(e.clientY);
      if (!id || id < 0) return;
      drag = { start: id, x: e.clientX, y: e.clientY, add: !sel.includes(id), base: [...sel], moved: false, bub: t.closest<HTMLElement>('.ch-bub,.eb') };
    };
    const onMove = (e: MouseEvent) => {
      if (!drag || !(e.buttons & 1)) { drag = null; return; }
      const id = rowAtY(e.clientY);
      // внутри пузыря — обычное выделение текста; потянули мимо текста (с края ряда или вышли за пузырь) или ушли на соседнее —
      // режим выбора сообщений, как в Telegram: так выбирается и одно сообщение
      if (!drag.moved) {
        if (!id || Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 8) return;
        if (id === drag.start && drag.bub) {
          const r = drag.bub.getBoundingClientRect();
          if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) return;
        }
      }
      if (!drag.moved) { drag.moved = true; box?.classList.add('ch-dragsel'); }
      window.getSelection()?.removeAllRanges();
      e.preventDefault();
      if (box) { const r = box.getBoundingClientRect(); if (e.clientY < r.top + 40) box.scrollTop -= 14; else if (e.clientY > r.bottom - 40) box.scrollTop += 14; }
      if (!id || id < 0) return;
      // порядок — как на экране: карточки заявок стоят между сообщениями
      const ok = new Set(msgs.filter((m) => !m.system && m.id > 0).map((m) => m.id));
      const ids = [...(box?.querySelectorAll<HTMLElement>('.ch-m[data-id],.ch-etarow[data-id]') ?? [])].map((el) => Number(el.dataset.id)).filter((x) => isEtaKey(x) || ok.has(x));
      const a = ids.indexOf(drag.start), b = ids.indexOf(id);
      if (a < 0 || b < 0) return;
      const range = ids.slice(Math.min(a, b), Math.max(a, b) + 1);
      sel = drag.add ? [...new Set([...drag.base, ...range])] : drag.base.filter((x) => !range.includes(x));
    };
    // гасим только щелчок, который браузер шлёт сразу за отпусканием кнопки, а не следующий настоящий
    const onUp = () => { if (drag?.moved) { swallow = true; setTimeout(() => (swallow = false), 0); box?.classList.remove('ch-dragsel'); } drag = null; };
    const onClickCapture = (e: MouseEvent) => { if (swallow) { swallow = false; e.stopPropagation(); e.preventDefault(); } };
    /* Esc как в Telegram: сначала закрывается верхнее — меню, окно, запись, ответ, выбор, поиск, — а если ничего не открыто, закрывается сам чат.
       Слушаем на document в фазе перехвата, чтобы решить до остальных обработчиков и не закрыть два слоя одним нажатием. */
    const stopEsc = (e: KeyboardEvent) => { e.preventDefault(); e.stopPropagation(); };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return;
      if (etaMenu) { etaMenu = null; stopEsc(e); return; }
      if (contextMessageId != null) { contextMessageId = null; stopEsc(e); return; }
      if (rxFor) { rxFor = null; stopEsc(e); return; }
      if (clipMenu) { clipMenu = false; stopEsc(e); return; }
      if (sendMenu) { sendMenu = null; stopEsc(e); return; }
      if (delAsk) { delAsk = null; stopEsc(e); return; }
      if (pinAsk) { pinAsk = null; stopEsc(e); return; }
      // курсор в строке поиска — Esc относится к нему, даже если в переписке начат ответ или выбор
      if (panel !== 'none' && (e.target as HTMLElement | null)?.closest('.cs') && !document.querySelector('dialog[open], [aria-modal="true"], [role="menu"]')) { escSearch(); stopEsc(e); return; }
      // окна и меню со своим Esc (сведения, медиа, пересылка, удаление, галерея, меню чата, эмодзи, подтверждения) закрываются сами
      if (document.querySelector('dialog[open], [aria-modal="true"], [role="menu"], .ch-read-pop, .ep, .tr-layer, .cl-archhead, .cl-stabs')) return;
      if (threadFor) { threadFor = null; stopEsc(e); return; }
      if (pinsOpen) { pinsOpen = false; stopEsc(e); return; }
      if (mentionQ !== null || editingMsg) return; // их гасит поле ввода
      if (sel.length || selMode) { sel = []; selMode = false; stopEsc(e); return; }
      if (replyTo) { replyTo = null; stopEsc(e); return; }
      if (fwdHere) { fwdDraft = null; stopEsc(e); return; }
      if (savedSrc != null) { savedSrc = null; stopEsc(e); return; }
      if (panel !== 'none') { escSearch(); stopEsc(e); return; }
      const t = e.target as HTMLElement | null;
      if (t && t !== ta && t.closest('input, textarea, select, [contenteditable="true"]')) return; // поиск по списку и прочие поля
      if (!channel && !isReplies && !isAriza) return;
      stopEsc(e); ta?.blur(); go('/chat');
    };
    document.addEventListener('keydown', onEsc, true);
    // буква, нажатая мимо поля ввода (после щелчка по сообщению, списку и т.п.), уходит в поле ввода
    const onType = (e: KeyboardEvent) => {
      if (!ta || !channel || recording || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.isComposing || e.key.length !== 1) return;
      const t = e.target as HTMLElement | null;
      if (t && t.closest('input, textarea, select, button, [contenteditable="true"], [role="menu"]')) return;
      if (document.querySelector('dialog[open], [aria-modal="true"], .tr-layer') || sel.length) return;
      ta.focus({ preventScroll: true });
    };
    document.addEventListener('keydown', onType);
    // и чат, и список чатов слева; в списке — только мышь (detail > 0), чтобы не мешать ходить по нему с клавиатуры
    const onRefocus = (e: MouseEvent) => { const t = e.target as HTMLElement | null; if (t?.closest('.ch-main') || (e.detail > 0 && t?.closest('.cl'))) void refocus(); };
    document.addEventListener('click', onRefocus);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
    document.addEventListener('click', onClickCapture, true);
    return () => { vv?.removeEventListener('resize', fitKb); offPress(); document.removeEventListener('touchstart', onTouchStart); document.removeEventListener('touchmove', onTouchMove); document.removeEventListener('touchend', onTouchEnd); document.removeEventListener('touchcancel', onTouchEnd);
      removeEventListener('focus', seeReactions); document.removeEventListener('visibilitychange', onVis); document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onEsc, true); document.removeEventListener('keydown', onType); document.removeEventListener('click', onRefocus); document.removeEventListener('mousemove', onMove); document.removeEventListener('mouseup', onUp); document.removeEventListener('click', onClickCapture, true);
      clearInterval(t); clearInterval(c); clearInterval(ty); narrowMq?.removeEventListener('change', onMq); document.removeEventListener('dblclick', onDoubleClick); document.removeEventListener('contextmenu', onContextMenu); document.removeEventListener('click', onDocumentClick); document.removeEventListener('selectionchange', onSelChange); };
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
    if (e.key === 'Escape' && replyTo && !editingMsg && !e.isComposing) { e.preventDefault(); e.stopPropagation(); replyTo = null; return; }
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
    const r = takeFiles([...list], pending);
    err = r.why ? wt(REFUSED[r.why], { n: r.why === 'count' ? MAX_FILES : r.name }) : '';
    if (r.ok.length) pending = [...pending, ...r.ok.map(toPending)];
  }
  function removePending(i: number) { dropPending(pending.slice(i, i + 1)); pending = pending.filter((_, k) => k !== i); }
  function clearPending() { dropPending(pending); pending = []; }
  // окно отправки вложений (как в Telegram): одним альбомом или по одному, фото как файлы, подпись
  async function sendMedia(o: MediaOpts) {
    if (uploading || !pending.length) return;
    text = o.caption;   // подпись окна берётся отсюда: когда первое ушло и text очищен, повтор не подпишет ею остальные
    const ch = channel, reply = replyTo, forms = mediaForms(pending, o, reply?.id, reply?.quote);
    let sent = 0;
    // doUpload снимает ответ после каждого файла: пока ушли не все, возвращаем, чтобы повтор после сбоя тоже был ответом
    for (const fd of forms) { if (!(await doUpload(fd, false))) break; sent++; if (sent < forms.length && ch === channel) replyTo = reply; }
    // по одному: ушедшие убираем из окна, чтобы повтор не отправил их второй раз
    if (sent && sent < forms.length) { dropPending(pending.slice(0, sent)); pending = pending.slice(sent); text = ''; }
    if (sent === forms.length) { clearPending(); text = ''; if (ta) ta.style.height = '44px'; ta?.focus(); }
  }
  // скрепка: щелчок — выбрать любые файлы; наведение — меню «Фото или видео», «Документ», «Опрос»
  let mediaIn: HTMLInputElement | undefined = $state(), clipT: ReturnType<typeof setTimeout> | null = null;
  const clipHover = (on: boolean) => { if (clipT) clearTimeout(clipT); clipT = setTimeout(() => (clipMenu = on && !pending.length && !uploading), on ? 250 : 400); };
  // окно выбора открываем, когда меню уже ушло: menuLock гасит любые щелчки мимо открытого меню, в том числе по полю файла
  function pickFile(get: () => HTMLInputElement | undefined) { if (clipT) clearTimeout(clipT); clipMenu = false; void tick().then(() => get()?.click()); }
  function onPaste(e: ClipboardEvent) {
    const files = pastedFiles(e);
    if (files.length) { e.preventDefault(); addFiles(files); }
  }
  const canDrop = () => !!channel && !archived && !peerGone && !editingMsg;
  const hasFiles = (e: DragEvent) => [...(e.dataTransfer?.types ?? [])].includes('Files');
  function onDragEnter(e: DragEvent) { if (!hasFiles(e) || !canDrop()) return; e.preventDefault(); dragDepth++; }
  function onDragOver(e: DragEvent) { if (!hasFiles(e) || !canDrop()) return; e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'; }
  function onDragLeave(e: DragEvent) { if (!hasFiles(e)) return; dragDepth = Math.max(0, dragDepth - 1); }
  function onDrop(e: DragEvent) { if (!hasFiles(e) || !canDrop()) return; e.preventDefault(); dragDepth = 0; addFiles(e.dataTransfer?.files ?? []); }

  /* Голосовое записывает VoiceRec: здесь только отправка готовой записи */
  const cancelVoice = () => voiceRec?.cancel();
  async function sendVoice(res: VoiceResult) {
    if (!channel) return;
    const fd = new FormData();
    fd.append('voice', '1'); fd.append('duration_ms', String(res.duration_ms)); fd.append('waveform', res.waveform);
    if (replyTo) { fd.append('reply_to', String(replyTo.id)); if (replyTo.quote) fd.append('reply_quote', replyTo.quote); }
    fd.append('file', res.blob, `voice.${res.ext}`);
    await doUpload(fd, false);
  }
  async function doUpload(fd: FormData, withCaption: boolean) {
    const ch = channel!;
    uploading = true; uploadPct = 0; err = '';
    try {
      await uploadWithProgress(`/api/chat/${encodeURIComponent(ch)}/upload`, fd, (p) => (uploadPct = p));
      chatSound('sent');
      if (ch !== channel) return true;
      if (withCaption) { text = ''; if (ta) ta.style.height = '44px'; }
      replyTo = null; unreadFrom = 0;
      await poll();
      return true;
    } catch (error: any) {
      err = error?.status === 413 ? wt('ch_too_big') : error?.code === 'network' ? wt('ch_up_net') : sendError(new ApiError(error?.status ?? 0, error?.code ?? 'error', error?.body), wt('ch_file_err'));
      return false;
    } finally { uploading = false; uploadPct = 0; }
  }

  let draftBeforeEdit = '';
  function startEdit(m: any) { if (!editingMsg) draftBeforeEdit = text; editingMsg = m; text = m.body; replyTo = null; if (ta) { ta.focus(); ta.style.height = '44px'; } }
  function cancelEdit() { editingMsg = null; text = draftBeforeEdit; draftBeforeEdit = ''; if (ta) { ta.style.height = '44px'; if (text) ta.style.height = Math.min(ta.scrollHeight, 140) + 'px'; } }

  let sending = $state(false);
  type SendOpts = { silent?: boolean; send_at?: Date };
  async function send(opts: SendOpts = {}) {
    if (sending || uploading) return;
    sending = true; err = ''; sendMenu = null;
    try {
      await submitMessage(opts);
      // как в Telegram: сначала уходит набранный текст, за ним — пересылаемые сообщения
      if (fwdHere && !editingMsg && !opts.send_at) await sendForward();
    } finally { sending = false; }
  }

  async function submitMessage(opts: SendOpts = {}) {
    if (pending.length && !editingMsg) {
      const [fd] = mediaForms(pending, { caption: text.trim(), group: true, asDoc: false }, replyTo?.id, replyTo?.quote);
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
    const rt = replyTo?.id, reply_quote: string | undefined = replyTo?.quote || undefined;
    const channelUrl = `/api/chat/${encodeURIComponent(ch)}`;
    // отложенное: уходит на сервер и ждёт своего времени, в ленте не появляется
    if (opts.send_at) {
      try {
        await api.post(channelUrl, { body: b, reply_to: rt, reply_quote, mentions: ids, silent: !!opts.silent, send_at: opts.send_at.toISOString() });
        text = ''; replyTo = null; picked = []; if (ta) ta.style.height = '44px';
        flash(wt('ch_sch_done')); await loadScheduled();
      } catch (error) { err = sendError(error); }
      return;
    }
    // сразу показываем сообщение «отправляется» (часики), сервер подтверждает — меняем на настоящее
    const client_id = `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
    const payload = { body: b, reply_to: rt, reply_quote, mentions: ids, client_id, silent: !!opts.silent };
    const temp = { id: -Date.now(), client_id, sending: true, fresh: true, channel: ch, user_id: app.user!.id, author: app.user!.name, avatar_v: (app.user as any)?.avatar_v ?? 0, body: b, mentions: ids,
      reply_to: rt ?? null, reply_quote: reply_quote ?? null, reply_author: replyTo?.author ?? null, reply_body: replyTo ? String(replyTo.body ?? '').slice(0, 140) : null, reply_user_id: replyTo?.user_id ?? null,
      reply_media: replyTo ? { sticker: !!replyTo.sticker, poll: replyTo.poll?.question ?? null, n: filesOf(replyTo).length, file: filesOf(replyTo)[0] ?? null } : null, created_at: new Date().toISOString(), reactions: [] };
    text = ''; replyTo = null; picked = []; mentionQ = null; unreadFrom = 0; lastTypingSent = 0;
    if (ta) ta.style.height = '44px';
    msgs = [...msgs, temp];
    void scroll(true);
    try {
      const r = await api.post(channelUrl, payload);
      chatSound('sent');
      if (ch !== channel) return;
      const i = msgs.findIndex((m) => m.client_id === client_id);
      if (i >= 0 && msgs[i].sending) msgs[i] = { ...msgs[i], id: r.id, sending: false, fresh: false };   // новый id пересоздаёт ряд — второй раз не всплываем
      // если событие с этим же id уже пришло — убираем дубль
      msgs = msgs.filter((m, k) => !(m.id === r.id && msgs.findIndex((x) => x.id === r.id) !== k));
      last = Math.max(last, r.id);
    } catch (error) {
      if (ch !== channel) return;
      msgs = msgs.filter((m) => m.client_id !== client_id);
      if (!text) text = draft;
      err = sendError(error);
    }
  }

  function sendError(error: unknown, fallback = st('c_err')) {
    if (!(error instanceof ApiError)) return fallback;
    const uz = app.lang === 'uz';
    if (error.code === 'moderation_unavailable') return uz ? 'Xabarni tekshirib bo‘lmadi. Matn saqlandi.' : 'Проверка сообщения не завершилась. Текст сохранён.';
    if (error.code === 'slow_mode') return wt('ch_slow_wait', { n: error.body?.wait ?? '' });
    if (error.code === 'no_rights' || error.code === 'no_rights_stickers' || error.code === 'no_rights_polls') return wt('ch_no_rights');
    if (error.code === 'no_rights_media') return wt('ch_no_rights_media');
    if (error.code === 'comments_off') return wt('ch_comments_off');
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

  // реакция встаёт сразу, сервер потом присылает точное состояние; при ошибке — откат
  function toggleReaction(list: any[], emoji: string) {
    const me = app.user!.name, r = list.find((x) => x.emoji === emoji);
    const face = { id: meId(), name: me, avatar_v: (app.user as any)?.avatar_v ?? 0 };
    if (!r) return [...list, { emoji, count: 1, names: [me], people: [face], has_mine: true }];
    if (r.has_mine) return r.count <= 1 ? list.filter((x) => x !== r) : list.map((x) => (x === r ? { ...x, count: x.count - 1, has_mine: false, names: x.names?.filter((n: string) => n !== me), people: x.people?.filter((p: any) => p.id !== face.id) } : x));
    return list.map((x) => (x === r ? { ...x, count: x.count + 1, has_mine: true, names: [...(x.names ?? []), me], people: [...(x.people ?? []), face].slice(0, 3) } : x));
  }
  // кто отреагировал: окно по правой кнопке или долгому нажатию на реакцию и из меню сообщения; в канале — только число
  let rxFor: { id: number; x: number; y: number; emoji: string | null } | null = $state(null);
  const rxMsg = $derived(rxFor ? msgs.find((m) => m.id === rxFor!.id && m.reactions?.length) : null);
  let rxPress: ReturnType<typeof setTimeout> | undefined, rxHeld = false;
  function openReactors(el: HTMLElement, m: any, emoji: string | null) {
    if (isChan || m.id < 0) return;
    const r = el.getBoundingClientRect();
    closeContext(); readInfoId = null;
    rxFor = { id: m.id, x: r.left, y: r.bottom + 6, emoji };
  }
  const rxCancel = () => clearTimeout(rxPress);
  function rxDown(e: TouchEvent, m: any, emoji: string) {
    const el = e.currentTarget as HTMLElement;
    rxHeld = false; rxCancel();
    if (!isChan) rxPress = setTimeout(() => { rxHeld = true; navigator.vibrate?.(15); openReactors(el, m, emoji); }, 420);
  }
  // палец отпустили после долгого нажатия — это не щелчок: реакцию не ставим и окно не закрываем
  function rxUp(e: TouchEvent) { rxCancel(); if (rxHeld && e.cancelable) e.preventDefault(); rxHeld = false; }
  // в канале с выключенными реакциями — как в Telegram: ни панели, ни двойного щелчка
  const reactOff = $derived(cur?.kind === 'channel' && cur?.reactions === false);
  async function react(m: any, emoji: string) {
    if (!m || m.id < 0 || (reactOff && !(m.reactions ?? []).some((r: any) => r.emoji === emoji && r.has_mine))) return;
    const i = msgs.findIndex((x) => x.id === m.id);
    if (i < 0) return;
    const before = msgs[i].reactions ?? [];
    msgs[i] = { ...msgs[i], reactions: toggleReaction(before, emoji) };
    try { await api.post(`/api/chat/message/${m.id}/react`, { emoji }); }
    catch { const k = msgs.findIndex((x) => x.id === m.id); if (k >= 0) msgs[k] = { ...msgs[k], reactions: before }; }
  }

  const toggleKey = (k: number) => { sel = sel.includes(k) ? sel.filter((x) => x !== k) : [...sel, k]; };
  function toggleSel(m: any) { if (!m.system) toggleKey(m.id); }
  // удаление как в Telegram: спросить «у меня» или «у всех» (второе — если есть право на каждое сообщение)
  function del(m: any) { askDelete([m.id]); }
  function askDelete(ids: number[]) {
    const list = msgs.filter((x) => ids.includes(x.id));
    if (!list.length) return;
    delAsk = { ids: list.map((x) => x.id), all: list.every((x) => !x.system && canDel(x)) };
    // как в Telegram: в личке галочка «Удалить и у собеседника» стоит сразу, в группе — нет
    delBoth = delAsk.all && cur?.kind === 'dm';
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
  // пересылка как в Telegram: выбранный чат открывается, пересылаемое ждёт над полем ввода; нажатие на плашку — параметры
  type FwdDraft = { to: string; ids: number[]; /** заявки, карточки которых уходят вслед за сообщениями */ cards: { request: string; text: string }[]; hide: boolean; items: { author: string; text: string; thumb?: number }[] };
  let fwdDraft: FwdDraft | null = $state(null), fwdOpts = $state(false), fwdChange = $state(false);
  const fwdHere = $derived(fwdDraft && fwdDraft.to === channel ? fwdDraft : null);
  const fwdText = (m: any) => String(m.body ?? '').replace(/\s+/g, ' ').trim().slice(0, 300)
    || (m.sticker ? wt('ch_pv_sticker') : m.poll ? wt('ch_pv_poll') : m.files?.length > 1 ? wt('ch_pv_album', { n: m.files.length }) : m.file?.name || wt('ch_pv_file'));
  function forwardDone(to: string) {
    if (fwdChange && fwdDraft) fwdDraft = { ...fwdDraft, to };
    else {
      const ids = (fwdIds ?? []).filter((x) => !isEtaKey(x));
      const cards = (fwdIds ?? []).filter(isEtaKey).map(etaOf).filter(Boolean).map((r: any) => ({ request: r.request as string, text: [r.brand, r.product].filter(Boolean).join(' · ') }));
      fwdDraft = { to, ids, cards, hide: false, items: msgs.filter((m) => ids.includes(m.id)).map((m) => ({ author: personName(m.fwd_from ?? m.author), text: fwdText(m), thumb: filesOf(m).find((f) => isImg(f) && !f.spoiler)?.id })) };
    }
    fwdIds = null; sel = []; fwdChange = false; fwdOpts = false;
    if (to !== channel) go(`/chat/${encodeURIComponent(to)}`); else ta?.focus();
  }
  async function sendForward() {
    const f = fwdHere; if (!f) return;
    fwdDraft = null;
    // при ошибке в плашке остаётся только неотправленное: повтор не создаст копий
    let left: FwdDraft = f;
    try {
      if (left.ids.length) { await api.post('/api/chat/forward', { ids: left.ids, to: left.to, hide_sender: left.hide }); left = { ...left, ids: [], items: [] }; }
      while (left.cards.length) { await api.post(`/api/chat/${encodeURIComponent(left.to)}`, { ariza: left.cards[0].request }); left = { ...left, cards: left.cards.slice(1) }; }
      chatSound('sent');
      unreadFrom = 0; await poll(); void scroll(true);
    } catch (error) { err = sendError(error); fwdDraft = left; }
  }
  async function copySelected() {
    const list = msgs.filter((m) => sel.includes(m.id) && !m.system);
    const cards = sel.filter(isEtaKey).map(etaOf).filter(Boolean).map((r: any) => [`${at('Заявка', 'Ariza')} ${r.request}`, r.brand, r.product].filter(Boolean).join(' · '));
    const text = !cards.length && list.length === 1 ? (list[0].body || list[0].file?.name || '')
      : [...list.map((m) => `${personName(m.author)}, [${readDateTime(m.created_at)}]\n${m.body || m.file?.name || ''}`), ...cards].join('\n\n');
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
  async function createPoll(p: any) {
    try { await api.post(`/api/chat/${encodeURIComponent(channel!)}/poll`, p); chatSound('sent'); await scroll(true); return true; }
    catch (e) { err = sendError(e); return false; }
  }
  async function vote(m: any, options: number[]) {
    try { const r = await api.post(`/api/chat/message/${m.id}/vote`, { options }); if (r.message) upsert(r.message, 'poll'); }
    catch (e) { err = sendError(e); }
  }
  async function closePoll(m: any) {
    if (!(await confirmBox(wt('ch_poll_close_q'), { ok: wt('ch_poll_close') }))) return;
    try { const r = await api.post(`/api/chat/message/${m.id}/poll-close`); if (r.message) upsert(r.message, 'poll'); }
    catch (e) { err = sendError(e); }
  }
  function openSendMenu(e: MouseEvent | Touch) {
    if (!text.trim() || editingMsg || pending.length) return;
    sendMenu = { x: Math.min(e.clientX, window.innerWidth - 250), y: e.clientY };
  }
  let sendPress: ReturnType<typeof setTimeout> | null = null, sendPressed = false;
  // закрепить, как в Telegram: в личке спрашиваем «и у собеседника тоже?», в группе — «уведомить всех?»; без права закреплять — только для себя
  function pin(m: any) {
    contextMessageId = null;
    if (m.pinned) { void unpin(m); return; }
    pinAsk = { m, all: canPinAll, both: true, tell: true };
  }
  const canTell = $derived(!!cur && !['dm', 'saved', 'channel'].includes(cur.kind));
  async function doPin() {
    if (!pinAsk) return;
    const { m, all, both, tell } = pinAsk; pinAsk = null;
    const scope = all && both ? 'all' : 'me';
    const i = msgs.findIndex((x) => x.id === m.id);
    if (i >= 0) msgs[i] = { ...msgs[i], pinned: true, pinned_me: scope === 'me' };
    try { await api.post(`/api/chat/message/${m.id}/pin`, { pinned: true, scope, notify: scope === 'all' && canTell && tell }); } catch (e) { err = sendError(e); }
    await loadPins(); pinIdx = 0;
  }
  async function unpin(m: any) {
    if (!(await confirmBox(wt('ch_unpin_q'), { ok: wt('ch_unpin') }))) return;
    const p = pins.find((x) => x.id === m.id), scope = p?.scope ?? (m.pinned_me ? 'me' : 'all');
    pins = pins.filter((x) => x.id !== m.id);
    const i = msgs.findIndex((x) => x.id === m.id);
    if (i >= 0) msgs[i] = { ...msgs[i], pinned: false, pinned_me: false };
    try { await api.post(`/api/chat/message/${m.id}/pin`, { pinned: false, scope }); } catch (e) { err = sendError(e); }
    await loadPins();
  }
  async function unpinAll() {
    if (!(await confirmBox(wt('ch_unpin_all_q', { n: pins.length }), { ok: wt('ch_unpin'), danger: true }))) return;
    await api.post(`/api/chat/${encodeURIComponent(channel!)}/pins/clear`).catch(() => {});
    pinsOpen = false;
    msgs = msgs.map((m) => (m.pinned_me || (canPinAll && m.pinned) ? { ...m, pinned: false, pinned_me: false } : m));
    await loadPins();
  }
  async function mute(on = !cur?.muted, sec = 0) {
    await api.put(`/api/chat/${encodeURIComponent(channel!)}/mute`, { muted: on, for_sec: sec || undefined });
    await loadChannels(); await refreshNotify();
  }
  async function clearHistory() {
    if (!(await confirmBox(wt('ch_clear_q'), { ok: wt('ch_clear'), danger: true }))) return;
    await api.post(`/api/chat/${encodeURIComponent(channel!)}/clear`).catch(() => {});
    msgs = []; pins = []; cache.delete(channel!); void loadChannels();
  }
  function menuAct(a: string, sec?: number) {
    if (a === 'mute') void mute(true, sec); else if (a === 'unmute') void mute(false);
    else if (a === 'leave') removeAsk = cur; else if (a === 'info') showInfo = true; else if (a === 'media') mediaTab = 'photo';
    else if (a === 'pins') pinsOpen = true; else if (a === 'select') selMode = true;
    else if (a === 'clear') void clearHistory();
  }
  // ссылка на портал (чат, сообщение, любой раздел) открывается здесь же, без новой вкладки
  function internalRoute(href: string): string | null {
    try {
      const u = new URL(href, location.href);
      if (u.origin !== location.origin) return null;
      if (u.hash.startsWith('#/')) return u.hash.slice(1);
      return u.pathname === '/' ? '/' : null;
    } catch { return null; }
  }
  function openLink(e: MouseEvent, href: string) {
    const r = internalRoute(href);
    if (!r || e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    jumpedFor = '';
    go(r);
  }
  // голосовые чата по порядку — очередь общего плеера
  const voiceItem = (m: any): VoiceItem => ({ id: m.file.id, msgId: m.id, channel: channel!, author: personName(m.author), at: m.created_at, duration_ms: m.file.duration_ms, waveform: m.file.waveform });
  const openPlaying = (id: number, ch: string) => { if (ch === channel) void jump(id); else go(`/chat/${encodeURIComponent(ch)}?message=${id}`); };
  const voiceQueue = () => msgs.filter((m) => m.file?.voice).map(voiceItem);
  const isSong = (f: any) => /^audio\//.test(f.mime ?? '') && !f.voice;
  const songItem = (m: any, f: any): VoiceItem => ({ id: f.id, msgId: m.id, channel: channel!, author: personName(m.author), at: m.created_at, duration_ms: f.duration_ms, music: trackOf(f.name) });
  const songQueue = () => msgs.flatMap((m) => filesOf(m).filter(isSong).map((f) => songItem(m, f)));
  // вся музыка чата (до 120 последних) от старых к новым: иначе «вперемешку» и «дальше» знали бы только загруженное в ленту
  const allSongs = async (): Promise<VoiceItem[]> => {
    const ch = channel!, r = await api.get(`/api/chat/${encodeURIComponent(ch)}/media?type=audio`);
    return r.items.map((x: any): VoiceItem => ({ id: x.file.id, msgId: x.message_id, channel: ch, author: personName(x.author), at: x.created_at, duration_ms: x.file.duration_ms, music: trackOf(x.file.name) })).reverse();
  };
  // вне раздела «Чаты» полосы плеера нет — песню там было бы нечем остановить
  $effect(() => () => { if (vp.item?.music) closePlayer(); });
  // календарь чата: из поиска — на сегодня, с даты в переписке — на этот день
  let calAt = $state('');
  const dayName = (d: string) => (d === todayKey() ? st('c_today') : dayTitle(d, todayKey(), app.lang === 'uz'));
  const calLoad = (from: string, to: string) => api.get(`/api/chat/${encodeURIComponent(channel!)}/calendar?from=${from}&to=${to}`);
  /* Переход к дате — к плашке дня, а не к сообщению: день может начинаться со служебной строки или состоять из одних карточек заявок.
     Дня нет в переписке — ближайший следующий, иначе последний. */
  async function jumpDate(d: string) {
    if (!d || !channel) return;
    const ch = channel;
    try {
      const r = await api.get(`/api/chat/${encodeURIComponent(ch)}/date?d=${d}`);
      if (r.id) await reach(r.id);
    } catch { err = st('c_err'); return; }
    if (ch !== channel) return;
    if (narrow) panel = 'none';
    await tick();
    const days = [...(box?.querySelectorAll<HTMLElement>('.ch-day') ?? [])].map((el) => el.dataset.day ?? '');
    const to = days.find((x) => x >= d) ?? days[days.length - 1];
    if (!to) return;
    glideDay(to);
  }
  /* Плавно к плашке дня. Далеко — сразу подходим на экран от неё и доезжаем остаток: листать месяцы насквозь долго и рябит.
     Цель пересчитывается на каждом кадре — догрузка фото и истории не сбивает; человек тронул ленту — отпускаем. */
  let glideRun = 0;
  function glideDay(day: string) {
    const el = box, run = ++glideRun;
    if (!el) return;
    const pill = () => el.querySelector<HTMLElement>(`.ch-day[data-day="${day}"]`);
    const goal = () => { const p = pill(); return p ? Math.max(0, Math.min(p.offsetTop - 8, el.scrollHeight - el.clientHeight)) : null; };
    const land = () => { hold = 'day'; holdDay = day; glideTo = 0; keep(); };
    const g = goal();
    if (g == null) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { land(); return; }
    const max = el.clientHeight, off = Math.max(-max, Math.min(max, el.scrollTop - g)), ms = 320 + 280 * Math.abs(off) / max;
    const ends = ['wheel', 'touchstart', 'pointerdown', 'keydown'], stop = () => { if (run === glideRun) { glideRun++; glideTo = 0; } };
    const done = () => ends.forEach((n) => removeEventListener(n, stop, true));
    ends.forEach((n) => addEventListener(n, stop, { capture: true, passive: true }));
    hold = null; glideTo = Date.now() + ms + 200;   // пока едем, ленту никто не держит
    const t0 = performance.now();
    const step = (now: number) => {
      const to = goal();
      if (run !== glideRun || to == null || el !== box) { done(); return; }
      const k = Math.min(1, Math.max(0, (now - t0) / ms));
      el.scrollTop = to + off * (1 - k) ** 3;
      if (k < 1) { requestAnimationFrame(step); return; }
      done(); land();
      pill()?.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.14)' }, { transform: 'scale(1)' }], { duration: 360, easing: 'ease-out' });
    };
    step(t0);
  }
  /** Догружает историю до сообщения (сервер отдаёт не больше 1500 за раз). */
  async function reach(id: number) {
    const ch = channel;
    while (loadingOlder) await new Promise((ok) => setTimeout(ok, 50));   // иначе одни и те же сообщения придут дважды
    if (!ch || ch !== channel) return;
    loadingOlder = true;
    try {
      while (msgs.length && msgs[0].id > id && hasMore) {
        const r = await api.get(`/api/chat/${encodeURIComponent(ch)}?before=${msgs[0].id}&from=${id}`);
        if (ch !== channel || !r.messages.length) return;
        msgs = [...r.messages, ...msgs]; hasMore = r.has_more;
      }
    } finally { loadingOlder = false; }
  }
  const today = () => dtf('en-CA', { timeZone: 'Asia/Tashkent' }).format(new Date());
  /** Esc в поиске, как в Telegram: сначала очищается строка, потом возвращается список чатов. */
  function escSearch() { if (!sq) { closeSearch(); return; } sq = ''; document.querySelector<HTMLElement>('.cs input')?.focus(); }
  function closeSearch() { panel = 'none'; sq = ''; if (!touch?.matches) void tick().then(() => ta?.focus({ preventScroll: true })); }
  let chatList: ReturnType<typeof ChatList> | undefined = $state();
  async function searchAll() {
    const text = sq;
    panel = 'none'; sq = '';
    if (narrow) go('/chat'); else if (listW < 200) resetResize();   // в узкой колонке строки поиска нет
    await tick();
    chatList?.searchAll(text);
  }
  let msgHitT: ReturnType<typeof setTimeout> | undefined;
  async function jump(id: number) {
    try { await reach(id); } catch { /* остаётся как было */ }
    await tick();
    const el = box?.querySelector(`[data-id="${id}"]`) as HTMLElement | null;
    if (el) { if (narrow) panel = 'none'; hold = null; await tick(); (box?.querySelector(`[data-id="${id}"]`) as HTMLElement)?.scrollIntoView({ block: 'center', behavior: 'smooth' }); hit = 0; await tick(); hit = id; clearTimeout(msgHitT); msgHitT = setTimeout(() => (hit = 0), 2300); }
  }
  // от цитаты — к исходному сообщению, а кнопка «вниз» сначала вернёт туда, где читали, как в Telegram
  let jumpBack: number[] = [];
  function quoteJump(m: any) { jumpBack = [...jumpBack.filter((id) => id !== m.id), m.id]; void jump(m.reply_to).then(() => { if (m.reply_quote) markQuote(box?.querySelector(`.ch-m[data-id="${m.reply_to}"]`), m.reply_quote); }); }
  function backFromQuote(): number {
    while (jumpBack.length) {
      const id = jumpBack.pop()!, el = box?.querySelector<HTMLElement>(`[data-id="${id}"]`);
      if (el && box && el.getBoundingClientRect().top >= box.getBoundingClientRect().bottom) return id;
    }
    return 0;
  }
  const mine = (m: any) => m.user_id === app.user!.id;
  // 2582, 12,4K, 1,2M — как счётчик просмотров в Telegram
  const shortN = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M` : n >= 1e4 ? `${(n / 1e3).toFixed(1).replace(/\.0$/, '')}K` : String(n));
  const canDel = (m: any) => mine(m) || cur?.kind === 'dm' || (cur?.kind === 'group' ? canMod : app.user!.roles.includes('admin') && cur?.kind !== 'dm');
  // закрепить для себя может любой; «для всех» решается в вопросе
  const canPin = (m: any) => !m.system && m.id > 0;
  const dayKey = (iso: string) => dtf('en-CA', { timeZone: 'Asia/Tashkent' }).format(new Date(iso));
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
  const sysText = (s: any) => sysTextOf(s, cur?.kind);
  const sizeL = (n: number) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} МБ` : `${Math.max(1, Math.round(n / 1024))} КБ`);
  const previewOf = (m: any, nodes: RichNode[]) => { const link = m.file ? null : firstUrl(nodes); return link && !internalRoute(link) ? link : null; };
  /** Пузырь — сам снимок, без полей; bare — ещё и без подписи: время поверх него, реакции под пузырём */
  const visual = (m: any) => !m.sticker && !m.poll && !m.ariza && isVisual(filesOf(m));
  const bare = (m: any) => visual(m) && !m.body;
  /** Где в пузыре стоит время: так под текстом не остаётся пустой строки */
  function metaPlace(m: any): 'rx' | 'poll' | 'voice' | 'body' | 'over' | 'end' {
    if (bare(m)) return 'over';
    if (m.reactions?.length) return 'rx';
    if (m.poll) return 'poll';
    if (m.body && !m.sticker && !bareAriza(m)) return 'body';
    if (m.file?.voice) return 'voice';
    return 'end';
  }
  const readN = (m: any) => readers.filter((r) => r.last_id >= m.id).length;
  // окно «Просмотрели» открывается по наведению (и по нажатию на touch); список с временем подгружается с сервера
  let popReaders: any[] = $state([]), popLoading = $state(false), popTimer: ReturnType<typeof setTimeout> | null = null;
  function openReaders(m: any) {
    if (popTimer) { clearTimeout(popTimer); popTimer = null; }
    if (readInfoId === m.id) return;
    readInfoId = m.id; popReaders = []; popLoading = true;
    void api.get(`/api/chat/message/${m.id}/readers`).then((r) => { if (readInfoId === m.id) popReaders = r.readers ?? []; }).catch(() => {}).finally(() => { if (readInfoId === m.id) popLoading = false; });
  }
  const closeReadersSoon = () => { if (popTimer) clearTimeout(popTimer); popTimer = setTimeout(() => { readInfoId = null; popTimer = null; }, 250); };
  function replyToMessage(m: any, quote = '') { if (archived || peerGone) return; replyTo = quote ? { ...m, quote } : m; readInfoId = null; ta?.focus(); }
  function onMessageDoubleClick(e: MouseEvent, m: any) {
    if (!['dm', 'group', 'channel', 'company', 'dept', 'ext', 'region'].includes(cur?.kind) || !canPostHere || m.system) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('a,button,input,textarea,select,[contenteditable="true"]')) return;
    replyToMessage(m);
  }
  let partOf: any = $state(null);   // сообщение, часть текста которого выбирают в отдельном окне (телефон)
  let ctxQuote = $state('');   // выделенная часть сообщения, на котором открыли меню
  function openMessageMenu(e: MouseEvent, m: any) {
    if (m.system || sel.length) { if (sel.length) e.preventDefault(); return; }
    e.preventDefault();
    moreReacts = false; keepSeen(); seenPos = null;
    contextMessageId = m.id;
    ctxQuote = m.id > 0 ? pickedText(box?.querySelector(`.ch-m[data-id="${m.id}"]`)) : '';
    contextX = Math.max(8, Math.min(e.clientX, window.innerWidth - 290));
    contextY = Math.max(8, Math.min(e.clientY, window.innerHeight - 330));
    messageReaders = []; readersLoading = (multiRead || cur?.kind === 'dm') && mine(m);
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
  const fwdCard = (r: any) => { fwdIds = [etaKey(r.id)]; etaMenu = null; };
  const closeContext = () => { etaMenu = null; contextMessageId = null; moreReacts = false; seenPos = null; };
  // щелчок по просмотревшему — его карточка прямо в чате
  function openReader(id: number) { closeContext(); readInfoId = null; infoUser = id; showInfo = true; }
  const contextMessage = $derived(msgs.find((m) => m.id === contextMessageId));
  const readDateTime = (iso: string) => dtf('ru-RU', { timeZone: 'Asia/Tashkent', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
  // «сегодня в 14:27», «вчера в 07:51», «21 дек. в 20:57» — по Ташкенту
  const readWhen = (iso: string) => {
    const t = fmtTime(iso), d = fmtDate(iso);
    if (d === fmtDate(new Date().toISOString())) return wt('ch_today_at', { t });
    if (d === fmtDate(new Date(Date.now() - 86400000).toISOString())) return wt('ch_yesterday_at', { t });
    return wt('ch_day_at', { d: fmtDay(iso), t });
  };
  // список просмотревших рядом с меню сообщения: слева, если есть место, иначе справа; на узком экране — над строкой
  const SEEN_W = 270;
  let seenPos: { left: number; bottom: number } | null = $state(null), seenTimer: ReturnType<typeof setTimeout> | undefined;
  const keepSeen = () => clearTimeout(seenTimer);
  const closeSeenSoon = () => { clearTimeout(seenTimer); seenTimer = setTimeout(() => (seenPos = null), 250); };
  function openSeen(row: HTMLElement) {
    keepSeen();
    const r = row.getBoundingClientRect(), menu = row.closest('.ch-context-menu')!.getBoundingClientRect();
    const left = menu.left - SEEN_W - 4, right = menu.right + 4;
    if (left >= 8) seenPos = { left, bottom: window.innerHeight - menu.bottom };
    else if (right + SEEN_W <= window.innerWidth - 8) seenPos = { left: right, bottom: window.innerHeight - menu.bottom };
    else seenPos = { left: menu.left, bottom: window.innerHeight - r.top + 4 };
  }
  // закреплённых может быть несколько: полоса показывает одно, щелчок ведёт к нему и переключает на следующее (старее)
  const pinned = $derived(pins.length ? pins[Math.min(pinIdx, pins.length - 1)] : null);
  async function pinClick() {
    if (!pinned) return;
    const i = Math.min(pinIdx, pins.length - 1);
    await jump(pinned.id);
    pinIdx = (i + 1) % pins.length;
  }
  const EMOJIS = QUICK_REACTIONS;
  /* Быстрая реакция, как в Telegram Desktop: при наведении на сообщение у угла пузыря — кнопка 👍 (щелчок ставит её),
     задержали курсор на кнопке — она вытягивается в столбик со всеми реакциями (прокручивается колесом).
     Остальные действия (ответ, правка, закрепить, выделить, удалить) — в меню по правой кнопке. */
  const QR_ALL = [...QUICK_REACTIONS.slice(1), ...REACTIONS.filter((e) => !(QUICK_REACTIONS as readonly string[]).includes(e))];
  let qrFor = $state(0), qrDown = $state(false);
  let qrT: ReturnType<typeof setTimeout> | undefined;
  function qrEnter(e: MouseEvent, id: number) {
    clearTimeout(qrT);
    if (qrFor === id) return;
    const el = e.currentTarget as HTMLElement;
    qrT = setTimeout(() => {
      // сверху мало места — столбик раскрывается вниз, чтобы не обрезался краем переписки
      const top = box?.getBoundingClientRect().top ?? 0;
      qrDown = el.getBoundingClientRect().bottom - top < 250;
      qrFor = id;
    }, 160);
  }
  function qrWheel(node: HTMLElement, id: number) {
    let mid = id;
    const onWheel = (e: WheelEvent) => {
      if (!e.deltaY) return;
      e.preventDefault();
      clearTimeout(qrT);
      if (qrFor !== mid) {
        const top = box?.getBoundingClientRect().top ?? 0;
        qrDown = node.getBoundingClientRect().bottom - top < 250;
        qrFor = mid;
        return;
      }
      const list = node.querySelector<HTMLElement>('.ch-qr-list');
      if (list) list.scrollBy({ top: e.deltaY, behavior: 'smooth' });   // и над самой кнопкой, и над столбиком
    };
    node.addEventListener('wheel', onWheel, { passive: false });
    return { update(n: number) { mid = n; }, destroy() { node.removeEventListener('wheel', onWheel); } };
  }
  function qrLeave() { clearTimeout(qrT); qrT = setTimeout(() => (qrFor = 0), 220); }
  // закрыли последнее окно, меню или панель — курсор снова в поле ввода
  const overlay = $derived(contextMessageId != null || showInfo || !!card || !!gallery || !!delAsk || !!pinAsk || !!fwdIds || !!rxFor || !!threadFor || pollNew || !!calAt || !!arizaOpen
    || pending.length > 0 || mediaTab != null || showNew || !!removeAsk || !!schedMode || !!sendMenu || clipMenu || emojiOpen || pinsOpen || panel !== 'none' || !!etaMenu || !!bulk || !!partOf);
  $effect(() => { if (!overlay) untrack(() => void refocus()); });
  function qrPick(m: any, em: string) { clearTimeout(qrT); qrFor = 0; void react(m, em); }
</script>

<div class="ch" bind:this={root} class:has-chat={!!routeCh} class:resizing class:searching class:bar-top={narrow && !routeCh && !!vp.item} style:--cl-w="{searching && !narrow ? Math.max(listW, 300) : listW}px">
  {#if narrow && !routeCh}<VoiceBar onopen={openPlaying} />{/if}
  <ChatList bind:this={chatList} channels={listChannels} ariza={etaSum.mine} loading={!loaded} channel={routeCh} {replies} {people} {drafts} {draftAt} typing={listTyping} {folders} {leftChats} compact={listW < 200 && !narrow} onremove={(c) => (removeAsk = c)} oninfo={(id) => (cardId = id)} onreturn={returnTo} onnew={() => (showNew = true)} onchanged={() => { void loadChannels(); void refreshNotify(); void loadFolders(); }} oneditfolders={(f) => (folderEdit = f ?? null)} />
  {#if searching}<ChatSearch chan={cur} bind:q={sq} cards={cardHits} card={byNo ? byNo.one ?? cardHits[0] : null} requests={!!etaData} onmsg={(id) => void jump(id)} oncard={(r) => void openHit(r)} ondate={() => (calAt = today())} onall={() => void searchAll()} onclose={closeSearch} />{/if}
  {#if calAt && channel}<Calendar value={calAt} max={today()} load={calLoad} onpick={(d) => void jumpDate(d)} onclose={() => (calAt = '')} />{/if}
  <div class="ch-resize" role="separator" aria-orientation="vertical" aria-label={wt('ch_resize')} title={wt('ch_resize')} onpointerdown={startResize} ondblclick={resetResize}></div>
  <section class="ch-main" class:selecting class:drag={dragDepth > 0} ondragenter={onDragEnter} ondragover={onDragOver} ondragleave={onDragLeave} ondrop={onDrop} aria-label={cur ? label(cur) : ''}>
    {#if !narrow || routeCh}<VoiceBar onopen={openPlaying} />{/if}
    {#if isReplies}
      <RepliesView bump={repliesBump} onback={() => go('/chat')} onopen={openThread} onuser={(id) => go(`/people/${id}?tab=profile`)} onread={() => (replies = { ...replies, unread: 0 })} />
    {:else if isAriza}
      <Lazy load={askLoader} onback={() => go('/chat')} onchanged={etaChanged} onuser={(id: number) => go(`/people/${id}?tab=profile`)} known={(id: number) => byId.has(id)} />
    {:else if !channel}
      <div class="ch-pickone"><span>{wt('ch_pick_chat')}</span></div>
    {:else}
    {#if dragDepth > 0}<div class="ch-drop"><span><Icon name="file" />{wt('ch_drop')}</span></div>{/if}
    {#if selecting}
      <div class="ch-head ch-selbar">
        <span class="sr" role="status">{wt('ch_selected_n', { n: sel.length })}</span>
        <button class="ch-selb" type="button" disabled={!sel.length} onclick={() => (fwdIds = [...sel].sort((a, b) => a - b))}>{wt('ch_forward')}{#if sel.length}<i>{sel.length}</i>{/if}</button>
        {#if !sel.some(isEtaKey)}<button class="ch-selb" type="button" disabled={!sel.length} onclick={() => askDelete(sel)}>{wt('ch_delete')}{#if sel.length}<i>{sel.length}</i>{/if}</button>{/if}
        {#if toAnswer.length}<button class="ch-selb" type="button" onclick={() => (bulk = toAnswer)}>{at('Дать срок', 'Muddat berish')}<i>{toAnswer.length}</i></button>{/if}
        {#if toRemind.length}<button class="ch-selb" type="button" disabled={reminding || !fresh.length} title={fresh.length ? undefined : at('Напоминали меньше 3 часов назад', '3 soatdan kam vaqt oldin eslatilgan')} onclick={remindMany}>{at('Напомнить', 'Eslatish')}<i>{fresh.length}</i></button>{/if}
        <button class="ch-ib" type="button" title={wt('ch_copy')} aria-label={wt('ch_copy')} disabled={!sel.length} onclick={copySelected}><Icon name="copy" /></button>
        <button class="ch-selx" type="button" onclick={() => { sel = []; selMode = false; }}>{wt('ch_cancel')}</button>
      </div>
    {:else}
    <div class="ch-head">
      <button class="ch-ib ch-back" type="button" title={wt('ch_back')} aria-label={wt('ch_back')} onclick={() => go('/chat')}><Icon name="back" /></button>
      <button type="button" class="ch-who-btn" onclick={() => (showInfo = true)} aria-label={cur ? label(cur) : ''}>
        {#if cur?.kind === 'dm'}<Avatar u={{ id: cur.peer?.id, name: cur.peer?.name ?? label(cur), avatar_v: cur.peer?.avatar_v, bday: false }} size={40} />
        {:else if cur}<ChatAva chan={cur} size={40} />{/if}
        <span class="ch-who-txt">
          <h3 class="ch-title">{cur ? label(cur) : ''}</h3>
          {#if typingText}<span class="ch-subtitle ch-typing">{typingText}<span class="ch-dots"><i></i><i></i><i></i></span></span>
          {:else if cur?.kind === 'channel'}<span class="ch-subtitle">{wt('ch_subscribers_n', { n: memberCount })}</span>
          {:else if cur?.kind === 'saved'}<span class="ch-subtitle">{wt('ch_saved_sub')}</span>
          {:else if cur?.kind === 'group' || cur?.kind === 'region'}<span class="ch-subtitle">{wt('ch_members_n', { n: memberCount })} · {wt('ch_online_n', { n: onlineMembers })}</span>
          {:else if cur?.kind === 'dm' && dmPeer}<span class="ch-subtitle" class:ch-online={dmPeer.online}>{presenceLabel(dmPeer)}</span>
          {:else if cur && cur.kind !== 'dm'}<span class="ch-subtitle">{wt('ch_members_n', { n: memberCount })}{#if memberOnline}{' · '}{wt('ch_online_n', { n: memberOnline })}{/if}</span>{/if}
        </span>
      </button>
      {#if cur?.muted}<span class="ch-muted-ic" title={wt('ch_muted_forever')}><Icon name="mute" /></span>{/if}
      <button class="ch-ib" class:on={searching} title={wt('ch_search')} aria-label={wt('ch_search')} aria-pressed={searching} onclick={() => { if (searching) closeSearch(); else panel = 'search'; }}><Icon name="search" /></button>
      <ChatMenu {cur} hasPins={pins.length > 0} onact={menuAct} />
    </div>
    {/if}

    {#if pinned}
      {@const pi = Math.min(pinIdx, pins.length - 1)}
      {@const pb = brief(pinned)}
      <div class="ch-pinbar">
        <span class="ch-pinsegs" aria-hidden="true">{#each pins.length > 1 ? pins.slice(0, 4) : [0] as _, i}<i class:on={i === Math.min(pi, 3)}></i>{/each}</span>
        {#if pb.thumb}<MediaThumb file={pb.thumb} />{/if}
        <button type="button" class="ch-pintext" onclick={pinClick}>
          <b>{wt('ch_pinned_msg')}{pins.length > 1 ? ` #${pi + 1}` : ''}</b>
          <span>{pb.text || pb.label}</span>
        </button>
        {#if pins.length > 1}
          <button type="button" class="ch-ib ch-pinlist" title={wt('ch_pins_all')} aria-label={wt('ch_pins_all')} onclick={() => (pinsOpen = true)}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4l7 7-2.5.8L11 14.3l.7 3.2-1.5 1.5-3.2-3.2L3.5 19.3M7 13l4 4" /><path d="M15 16h6M15 19.5h6M17 12.5h4" /></svg>
          </button>
        {:else if pinned.scope === 'me' || canPinAll}
          <button type="button" class="ch-ib ch-pinlist" title={wt('ch_unpin')} aria-label={wt('ch_unpin')} onclick={() => unpin(pinned)}><Icon name="close" /></button>
        {/if}
      </div>
    {/if}
    {#if waitingAll.length || promised.length}
      <div class="ch-etabar">
        {#if waiting.length}<button type="button" onclick={nextEta}><Icon name="hourglass" inline /><b>{at(`Ждут ответа: ${waiting.length}`, `Javob kutmoqda: ${waiting.length}`)}</b>{#if waiting.some((r) => r.id === etaCur)}<span>{waiting.findIndex((r) => r.id === etaCur) + 1} / {waiting.length} · {at('дальше', 'keyingisi')}</span>{:else}<span>{at('Сначала', 'Avval')}: {waiting[0].request}, {catName(waiting[0].category).toLowerCase()}</span>{/if}</button>{/if}
        {#if !selecting && waiting.filter(canAnswer).length > 1}<button type="button" class="many" onclick={() => (selMode = true)}><Icon name="check" inline />{at('Ответить на несколько', 'Bir nechtasiga javob')}</button>
        {:else if !selecting && waiting.filter((r) => canWait(r) && !etaReminded(r.remindedAt)).length > 1}<button type="button" class="many" onclick={() => (selMode = true)}><Icon name="bell" inline />{at('Напомнить о нескольких', 'Bir nechtasini eslatish')}</button>{/if}
        {#if promised.length}<button type="button" class="ok" aria-expanded={etaList} onclick={() => (etaList = !etaList)}><Icon name="check" inline /><b>{at(`Обещано: ${promised.length}`, `Va’da berilgan: ${promised.length}`)}</b></button>{/if}
      </div>
      {#if waitingAll.length > 3 && etaChips.length}<div class="ch-etachips" role="group" aria-label={at('Какие запросы показать', 'Qaysi so‘rovlar ko‘rinsin')}>
        {#each [{ f: 'all' as const, n: waitingAll.length }, ...etaChips] as x (x.f)}<button type="button" class:on={etaWant === x.f} aria-pressed={etaWant === x.f} onclick={() => pickEtas(etaWant === x.f ? 'all' : x.f)}>{chipName(x.f)} <b>{x.n}</b></button>{/each}
      </div>{/if}
      {#if etaList && promised.length}<div class="ch-etalist">{#each promised as r (r.id)}{@render etaRow(r, false)}{/each}</div>{/if}
    {/if}
    {#if threadFor && channel}<ThreadPanel {channel} postId={threadFor} bump={threadBump} focus={threadFocus} onclose={() => { threadFor = null; threadFocus = 0; }} onerror={(e) => sendError(e)} onuser={(id) => { infoUser = id; showInfo = true; }} onphotos={(items, i) => openGallery(items, i)} />{/if}
    {#if pinsOpen}<PinsPanel {pins} canAll={canPinAll} onclose={() => (pinsOpen = false)} onjump={(id) => { pinsOpen = false; void jump(id); }} onunpin={(m) => unpin(m)} onclear={unpinAll} />{/if}

    <div class="ch-listwrap">
    {#if savedSrc != null && cur?.kind === 'saved'}
      <div class="ch-srcbar"><button type="button" class="ch-ib" aria-label={wt('ch_back')} onclick={() => (savedSrc = null)}><Icon name="back" /></button><b>{savedSrc.label || wt('ch_my_notes')}</b><small>{wt('ch_saved_from_n', { n: shownMsgs.length })}</small></div>
    {/if}
    {#if floatDay}<button type="button" class="ch-day ch-float" class:on={floatOn} class:cut={floatCut} tabindex="-1" aria-hidden="true" onpointerenter={() => { if (!floatCut) { clearTimeout(floatT); floatOn = true; } }} onpointerleave={floatRest} onclick={() => (calAt = floatDay)}>{dayName(floatDay)}</button>{/if}
    <div class="ch-list" bind:this={box} onscroll={onListScroll} use:grown={keepCalm} use:replay={{ v: channel, cls: 'ch-fadein' }}>
      {#if loadingOlder}<div class="ch-loading">{wt('ch_loading')}</div>{/if}
      {#each shownMsgs as m, i (m.id)}
        {@const prev = shownMsgs[i - 1]}
        {#if line}{@render etaCards(line.before.get(m.id) ?? [])}{/if}
        {#if unreadFrom === m.id}<div class="ch-unread">{wt('ch_unread_line')}</div>{/if}
        {#if line ? line.days.has(m.id) : !prev || dayKey(prev.created_at) !== dayKey(m.created_at)}{@render dayPill(m.created_at)}{/if}
        {#if m.system}
          {#if m.system.type === 'pinned'}<button type="button" class="ch-sys link" onclick={() => jump(m.system.msg)}>{sysText(m.system)}</button>
          {:else}<div class="ch-sys">{sysText(m.system)}</div>{/if}
        {:else}
          {@const cont = prev && !prev.system && prev.user_id === m.user_id && dayKey(prev.created_at) === dayKey(m.created_at) && !m.reply_to}
          {@const next = shownMsgs[i + 1]}
          {@const tail = !(next && !next.system && next.user_id === m.user_id && dayKey(next.created_at) === dayKey(m.created_at) && !next.reply_to)}
          {@const metaAt = metaPlace(m)}
          <div class="ch-m" class:me={mine(m) && !isChan && !sf(m)} class:post={isChan} class:sfwd={sf(m)} class:cont={cont && !sf(m)} class:tail={tail || sf(m)} class:hit={hit === m.id} class:ctx-selected={sel.includes(m.id)} class:sending={m.sending} class:fresh={m.fresh} data-id={m.id} role="group" aria-label={wt('ch_message')}>
            {#if selecting}<span class="ch-check" class:on={sel.includes(m.id)} aria-hidden="true">{#if sel.includes(m.id)}<Icon name="check" />{/if}</span>{/if}
            <!-- свои сообщения — без аватара; у собеседника аватар стоит у последнего сообщения серии, как в Telegram -->
            {#if sf(m)}<span class="ch-av">{#if m.fwd_chat?.kind === 'channel'}<ChatAva chan={{ id: m.fwd_channel, kind: 'channel', name_ru: m.fwd_chat.name, photo_v: m.fwd_chat.photo_v }} size={36} />{:else}<Avatar u={{ id: m.fwd_user_id ?? 0, name: m.fwd_from, avatar_v: m.fwd_avatar_v ?? 0 }} size={36} />{/if}</span>
            {:else if mine(m) || isChan || noWho}{:else if !tail}<span class="sp-av"></span>{:else if !m.former}<a class="ch-av" href="#/people/{m.user_id}?tab=profile" aria-label={personName(m.author)} onclick={(e) => { e.preventDefault(); infoUser = m.user_id; showInfo = true; }}><Avatar u={{ id: m.user_id, name: m.author, avatar_v: m.avatar_v, bday: m.bday }} size={36} /></a>{:else}<Avatar u={{ id: m.user_id, name: m.author, avatar_v: m.avatar_v, bday: false }} size={36} />{/if}
            <div class="ch-bw" use:reacts={m.reactions}>
            <div class="ch-bub" class:sticker-bubble={!!m.sticker} class:media={visual(m)} class:headless={!(m.reply_to && m.reply_author) && !m.fwd_from && (cont || mine(m) || isChan || noWho)} class:bare={bare(m)}>
              {#if !reactOff && m.id > 0 && !selecting && !m.system}
                <!-- svelte-ignore a11y_no_static_element_interactions -->
                <div class="ch-qr" use:qrWheel={m.id} class:open={qrFor === m.id} class:down={qrFor === m.id && qrDown} onmouseenter={(e) => qrEnter(e, m.id)} onmouseleave={qrLeave}>
                  {#if qrFor === m.id}
                    <div class="ch-qr-list" role="menu" aria-label={wt('ch_more_reacts')}>{#each QR_ALL as em (em)}<button type="button" role="menuitem" title={em} onclick={() => qrPick(m, em)}>{em}</button>{/each}</div>
                  {/if}
                  <button type="button" class="ch-qr-main" title={EMOJIS[0]} aria-label={`${wt('ch_react')} ${EMOJIS[0]}`} onclick={() => qrPick(m, EMOJIS[0])}>{EMOJIS[0]}</button>
                </div>
              {/if}
              {#if !cont && !mine(m) && !isChan && !noWho}<div class="ch-who {nameColor(m.user_id)}">{#if m.former}{personName(m.author)}{:else}<a href="#/people/{m.user_id}?tab=profile" onclick={(e) => { e.preventDefault(); infoUser = m.user_id; showInfo = true; }}>{m.author}</a>{/if}{#if m.user_id == null}{:else if m.former}<small class="former">{wt('ch_former')}</small>{:else if m.bday}<small>🎂 {st('c_birthday')}</small>{:else if m.status}<small>{m.status}</small>{/if}</div>{/if}
              {#if sf(m)}<div class="ch-who"><span>{personName(m.fwd_from)}</span></div>
              {:else if m.fwd_from}{#if origin(m)}<button type="button" class="ch-fwd link" onclick={() => go(origin(m)!)}>{wt('ch_fwd_from', { n: personName(m.fwd_from) })}</button>{:else}<div class="ch-fwd">{wt('ch_fwd_from', { n: personName(m.fwd_from) })}</div>{/if}{/if}
              {#if m.reply_to && m.reply_author}
                <Quote {m} onclick={() => quoteJump(m)} />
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
                <VoicePlayer file={m.file} item={voiceItem(m)} queue={voiceQueue}>{#if metaAt === 'voice'}{@render metaRow(m)}{/if}</VoicePlayer>
              {:else if m.file}
                {@const fs = filesOf(m)}
                {@const imgs = fs.filter(isImg)}
                <div class="ch-media" class:ch-files={!visual(m)}>
                {#if imgs.length === 1}<button type="button" class="ch-img-open" class:spoil={hid(imgs[0])} use:sand={hid(imgs[0])} class:sized={!!imgs[0].w} style={[photoBox(imgs[0], !bare(m)), miniBg(imgs[0])].filter(Boolean).join(';')} aria-label={hid(imgs[0]) ? wt('ch_spoil_open') : imgs[0].name} onclick={() => openImage(imgs[0].id, fs)}><img class="ch-img" src={picSrc(imgs[0], 'm')} alt={imgs[0].name} loading="lazy" /></button>
                {:else if imgs.length > 1}
                  <div class="ch-album">
                    {#each albumRows(imgs) as row (row.from)}<div class="ch-arow" style={`aspect-ratio:${row.ratio}`}>{#each imgs.slice(row.from, row.from + row.ratios.length) as f, k (f.id)}<button type="button" class:spoil={hid(f)} use:sand={hid(f)} style={`flex:${row.ratios[k]} 1 0;${miniBg(f)}`} aria-label={hid(f) ? wt('ch_spoil_open') : f.name} onclick={() => openImage(f.id, fs)}><img src={picSrc(f, 'm')} alt={f.name} loading="lazy" /></button>{/each}</div>{/each}
                  </div>
                {/if}
                {#each fs.filter((f) => !isImg(f)) as f (f.id)}
                  {#if hid(f)}<button type="button" class="ch-vid-spoil spoil" use:sand={true} aria-label={wt('ch_spoil_open')} onclick={() => reveal(fs)}><Icon name="video" /></button>
                  {:else if /^video\//.test(f.mime) && !f.as_doc}<video class="ch-video" src="/api/chat/file/{f.id}" controls preload="metadata"><track kind="captions" /></video>
                  {:else if isSong(f)}<MusicPlayer file={f} item={songItem(m, f)} queue={songQueue} all={allSongs} size={sizeL(f.size)} />
                  {:else}<a class="ch-file" href="/api/chat/file/{f.id}" download={f.name}>📎 <span><b>{f.name}</b><small>{sizeL(f.size)}</small></span></a>{/if}
                {/each}
                {#if metaAt === 'over'}<!-- у видео снизу кнопки плеера, поэтому время сверху -->{@render metaRow(m, true, fs.some((f) => !isImg(f) && !hid(f)))}{/if}
                </div>
              {/if}
              {#if m.ariza}<ArizaMsg id={m.id} request={m.ariza} onopen={(x) => { if (!selecting) arizaOpen = x; }} />{/if}
              {#if m.poll}
                <PollView poll={m.poll} canClose={mine(m) || canMod} names={(id) => byId.get(id)?.name ?? ''} onvote={(o) => vote(m, o)} onclose={() => closePoll(m)}>{#if metaAt === 'poll'}{@render metaRow(m)}{/if}</PollView>
              {:else if m.body && !m.sticker && !bareAriza(m)}
                {@const nodes = rich(m)}
                {@const link = previewOf(m, nodes)}
                <div class="ch-body">{@render richText(nodes)}{#if metaAt === 'body' && !link}{@render metaRow(m)}{/if}</div>
                {#if link}<LinkPreview url={link} />{#if metaAt === 'body'}{@render metaRow(m)}{/if}{/if}
              {/if}
              
              {#if metaAt === 'end'}{@render metaRow(m)}{/if}

              {#if !bare(m)}{@render rxRow(m)}{/if}
              {#if cur?.kind === 'channel' && m.id > 0 && cur?.comments !== false}
                <button type="button" class="ch-comments" onclick={() => (threadFor = m.id)}>
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1.1-4.6A8 8 0 1 1 21 12z" /></svg>
                  <span>{m.comments ? wt('ch_comments_n', { n: m.comments }) : wt('ch_leave_comment')}</span><Icon name="chev" />
                </button>
              {/if}
            </div>
            {#if bare(m)}{@render rxRow(m)}{/if}
            </div>
            {#if sf(m) && origin(m) && !selecting}<button type="button" class="ch-share" title={wt('ch_to_original')} aria-label={wt('ch_to_original')} onclick={() => go(origin(m)!)}><svg viewBox="0 0 24 24" aria-hidden="true" class="ch-share-go"><path d="M5 12h14M13 6l6 6-6 6" /></svg></button>
            {:else if (isChan || sf(m)) && m.id > 0 && !selecting}<button type="button" class="ch-share" title={wt('ch_forward')} aria-label={wt('ch_forward')} onclick={() => (fwdIds = [m.id])}><Icon name="send" /></button>{/if}

          </div>
        {/if}
      {:else}{#if !msgsReady && channel && !err}<Skeleton bubbles={7} />{:else if loaded && !hasMore && !allEtas.length && !unhappy.length}<p class="muted" style="text-align: center; margin: 40px 0;">{st('c_empty')}</p>{/if}{/each}
      {#if line}{@render etaCards(line.tail)}{/if}
    </div>

    {#if rxIds.length}
      <button type="button" class="ch-down ch-rxb" class:up={!atBottom !== !!mnIds.length} class:up2={!atBottom && !!mnIds.length} aria-label={wt('ch_to_rx')} title={wt('ch_to_rx')} onclick={nextReaction}>
        <Icon name="heart" /><em>{rxIds.length > 99 ? '99+' : rxIds.length}</em>
      </button>
    {/if}
    {#if mnIds.length}
      <button type="button" class="ch-down ch-mn" class:up={!atBottom} aria-label={wt('ch_to_mention')} title={wt('ch_to_mention')} onclick={nextMention}>
        <span aria-hidden="true">@</span><em>{mnIds.length > 99 ? '99+' : mnIds.length}</em>
      </button>
    {/if}
    {#if !atBottom}
      <button type="button" class="ch-down" aria-label={wt('ch_to_bottom')} title={wt('ch_to_bottom')} onclick={toBottom}>
        <Icon name="chev" />{#if newBelow}<em>{newBelow > 99 ? '99+' : newBelow}</em>{/if}
      </button>
    {/if}
    </div>
    {#if etaMenu}
      <!-- r читается из etaMenu в момент обращения: меню закрываем последним действием -->
      {@const r = etaMenu.r}
      <div class="ch-context-menu" role="menu" style={`left:${etaMenu.x}px;top:${etaMenu.y}px`} use:fitMenu use:menuLock={closeContext}>
        <button type="button" role="menuitem" onclick={() => { arizaOpen = r.request; etaMenu = null; }}><Icon name="info" /><span>{at('Подробнее', 'Batafsil')}</span></button>
        <button type="button" role="menuitem" onclick={() => fwdCard(r)}><Icon name="forward" /><span>{wt('ch_forward')}</span></button>
        <button type="button" role="menuitem" onclick={() => { void navigator.clipboard.writeText(r.request); etaMenu = null; }}><Icon name="copy" /><span>{at('Скопировать номер', 'Raqamini nusxalash')}</span></button>
        <button type="button" role="menuitem" onclick={() => { sel = [etaKey(r.id)]; etaMenu = null; }}><Icon name="check" /><span>{wt('ch_select')}</span></button>
      </div>
    {/if}
    {#if contextMessage || etaMenu}<div class="ch-ctx-dim" aria-hidden="true"></div>{/if}
    {#if partOf}<SelectText body={String(partOf.body)} canReply={!archived && !peerGone && !!canPostHere} onclose={() => (partOf = null)} onquote={(q) => { const m = partOf; partOf = null; replyToMessage(m, q); }} />{/if}
    {#if contextMessage}
      <div class="ch-context-menu" role="menu" style={`left:${contextX}px;top:${contextY}px`} use:fitMenu use:menuLock={closeContext}>
        <div class="ch-context-reactions" hidden={reactOff}>
          {#each EMOJIS as em}<button type="button" title={em} onclick={() => { react(contextMessage, em); contextMessageId = null; }}>{em}</button>{/each}
          <button type="button" class="ch-react-more" class:on={moreReacts} title={wt('ch_more_reacts')} aria-label={wt('ch_more_reacts')} aria-expanded={moreReacts} onclick={() => (moreReacts = !moreReacts)}><Icon name="chev" /></button>
        </div>
        {#if moreReacts}
          <div class="ch-react-grid">{#each REACTIONS as em}<button type="button" title={em} onclick={() => { react(contextMessage, em); contextMessageId = null; moreReacts = false; }}>{em}</button>{/each}</div>
        {:else}
        {#if !archived && !peerGone && canPostHere}{#if ctxQuote}<button type="button" role="menuitem" onclick={() => { replyToMessage(contextMessage, ctxQuote); window.getSelection()?.removeAllRanges(); contextMessageId = null; }}><Icon name="reply" /><span>{wt('ch_reply_quote')}</span></button>{/if}<button type="button" role="menuitem" onclick={() => { replyToMessage(contextMessage); contextMessageId = null; }}><Icon name="reply" /><span>{st('c_reply')}</span></button>{/if}
        {#if mine(contextMessage) && !contextMessage.file && !contextMessage.sticker && !contextMessage.poll && !archived}<button type="button" role="menuitem" onclick={() => { startEdit(contextMessage); contextMessageId = null; }}><Icon name="pencil" /><span>{wt('ch_edit')}</span></button>{/if}
        {#if canPin(contextMessage)}<button type="button" role="menuitem" onclick={() => pin(contextMessage)}><Icon name="pin" /><span>{contextMessage.pinned ? wt('ch_unpin') : wt('ch_pin')}</span></button>{/if}
        {#if touch?.matches && contextMessage.body && !contextMessage.sticker && !contextMessage.poll && !contextMessage.ariza}<button type="button" role="menuitem" onclick={() => { partOf = contextMessage; contextMessageId = null; }}><Icon name="cursor-text" d="M9 4h6M12 4v16M9 20h6M4 8v8M20 8v8" /><span>{wt('ch_pick_part')}</span></button>{/if}
        <button type="button" role="menuitem" onclick={() => copyMessageText(contextMessage)}><Icon name="copy" /><span>{wt('ch_copy_text')}</span></button>
        {#if cur?.kind !== 'dm' && cur?.kind !== 'saved'}<button type="button" role="menuitem" onclick={() => copyMessageLink(contextMessage)}><Icon name="link" /><span>{wt('ch_copy_link')}</span></button>{/if}
        {#if forwardable(contextMessage)}<button type="button" role="menuitem" onclick={() => { fwdIds = [contextMessage.id]; contextMessageId = null; }}><Icon name="forward" /><span>{wt('ch_forward')}</span></button>{/if}
        <button type="button" role="menuitem" onclick={() => { sel = [contextMessage.id]; contextMessageId = null; }}><Icon name="check" /><span>{wt('ch_select')}</span></button>
        <button type="button" role="menuitem" class="danger" onclick={() => del(contextMessage)}><Icon name="trash" /><span>{wt('ch_delete')}</span></button>
        {#if !isChan && contextMessage.reactions?.length}
          <button type="button" role="menuitem" class="ch-seen-row" aria-haspopup="dialog" onclick={(e) => { e.stopPropagation(); openReactors(e.currentTarget, contextMessage, null); }}>
            <Icon name="heart" /><span>{wt('ch_rx_n', { n: contextMessage.reactions.reduce((n: number, r: any) => n + r.count, 0) })}</span>
          </button>
        {/if}
        {#if cur?.kind === 'dm' && mine(contextMessage) && messageReaders.length}
          <div class="ch-seen-row static"><Icon name="checks" /><span>{wt('ch_seen')}: {readWhen(messageReaders[0].read_at)}</span></div>
        {:else if multiRead && mine(contextMessage)}
          {#if messageReaders.length}
            <!-- «Просмотрели: N», как в Telegram: список людей раскрывается сбоку при наведении -->
            <button type="button" role="menuitem" class="ch-seen-row" aria-haspopup="dialog" aria-expanded={!!seenPos}
              onpointerenter={(e) => { if (e.pointerType === 'mouse') openSeen(e.currentTarget); }} onpointerleave={(e) => { if (e.pointerType === 'mouse') closeSeenSoon(); }}
              onclick={(e) => { if (seenPos && (e as unknown as PointerEvent).pointerType === 'touch') seenPos = null; else openSeen(e.currentTarget); }}>
              <Icon name="checks" /><span>{wt('ch_seen_n', { n: messageReaders.length })}</span>
              <span class="ch-seen-avas">{#each messageReaders.slice(0, 3) as r (r.user_id)}<Avatar u={{ id: r.user_id, name: r.name, avatar_v: r.avatar_v }} size={24} />{/each}</span>
            </button>
          {:else}<div class="ch-seen-row static"><Icon name="check" /><span>{readersLoading ? wt('ch_loading') : wt('ch_seen_none')}</span></div>{/if}
        {/if}
        {/if}
      </div>
      {#if seenPos && messageReaders.length && !moreReacts}
        <div class="ch-seen-pop" role="dialog" tabindex="-1" aria-label={wt('ch_seen_list')} style:left="{seenPos.left}px" style:bottom="{seenPos.bottom}px" use:fitMenu use:menuLock
          onpointerenter={keepSeen} onpointerleave={(e) => { if (e.pointerType === 'mouse') closeSeenSoon(); }}>
          {#each messageReaders as r (r.user_id)}{@render reader(r)}{/each}
        </div>
      {/if}
    {/if}

    {#if rxFor && rxMsg}
      {#key rxFor}<Reactors id={rxFor.id} x={rxFor.x} y={rxFor.y} start={rxFor.emoji} stamp={rxMsg.reactions.map((r: any) => r.emoji + r.count).join()} when={readWhen}
        onperson={(id) => { rxFor = null; openReader(id); }} onclose={() => (rxFor = null)} />{/key}
    {/if}

    <div class="ch-form">
      {#if err}<div class="alert">{err}</div>{/if}
      {#if archived}<p class="muted small">{wt('ch_archived_note')}</p>
      {:else if peerGone}<p class="muted small">{wt(cur?.peer?.id == null ? 'ch_deleted_note' : 'ch_gone_note')}</p>
      {:else if !canPostHere && cur?.kind === 'group'}<p class="muted small">{wt('ch_no_rights')}</p>
      {:else if !canPostHere}
        <button type="button" class="ch-subbar" onclick={() => mute(!cur?.muted)}>{cur?.muted ? wt('ch_unmute') : wt('ch_mute')}</button>
      {:else}
        {#if editingMsg}
          <div class="ch-replybar">
            <span class="ch-replybar-ic"><Icon d={MI.edit} /></span>
            <div class="ch-replybar-t"><b>{wt('ch_editing')}</b><span>{editingMsg.body}</span></div>
            <button type="button" class="ch-ib" aria-label={app.lang === "uz" ? "Tahrirlashni bekor qilish" : "Отменить редактирование"} onclick={cancelEdit}><Icon name="close" /></button>
          </div>
        {/if}
        {#if replyTo}
          <ReplyBar msg={replyTo} onjump={() => jump(replyTo.id)} onclose={() => (replyTo = null)} />
        {/if}
        {#if fwdHere}
          <div class="ch-replybar">
            <span class="ch-replybar-ic"><Icon d={MI.fwd} /></span>
            {#if fwdHere.items[0]?.thumb}<img class="ch-fwdbar-th" src="/api/chat/file/{fwdHere.items[0].thumb}?s=s" alt="" />{/if}
            <button type="button" class="ch-replybar-t" title={wt('ch_fwd_options')} onclick={() => { if (fwdHere.items.length) fwdOpts = true; else { fwdChange = true; fwdIds = []; } }}>
                <b>{!fwdHere.items.length ? fwdHere.cards.map((x) => `${at('Заявка', 'Ariza')} ${x.request}`).join(', ') : fwdHere.hide ? wt('ch_fwd_hidden_name') : [...new Set(fwdHere.items.map((x) => x.author))].join(', ')}</b>
                <span>{fwdHere.items.length + fwdHere.cards.length === 1 ? (fwdHere.items[0] ?? fwdHere.cards[0]).text : wt('ch_fwd_msgs_n', { n: fwdHere.items.length + fwdHere.cards.length })}</span>
            </button>
            <button type="button" class="ch-ib" title={wt('ch_fwd_cancel')} aria-label={wt('ch_fwd_cancel')} onclick={() => (fwdDraft = null)}><Icon name="close" /></button>
          </div>
        {/if}
        {#if pending.length}<SendMedia items={pending} caption={text} busy={uploading} pct={uploadPct} error={err} reply={replyTo} onunreply={() => (replyTo = null)} onremove={removePending} onpatch={(i, p) => (pending = patchPending(pending, i, p))} onpaste={onPaste} onadd={() => fileIn?.click()} oncancel={clearPending} onsend={sendMedia} />{/if}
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
        {#if emojiOpen}<EmojiPanel onemoji={insertEmoji} onsticker={mayHere('send_stickers') ? sendSticker : undefined} onclose={() => (emojiOpen = false)} onhover={emojiHover} />{/if}
        {#if hasSel && !editingMsg?.sticker}
          <div class="ch-fmt" role="toolbar" aria-label={wt('ch_format')}>
            <button type="button" title="Ctrl+B" onmousedown={(e) => { e.preventDefault(); mark('**'); }}><b>B</b></button>
            <button type="button" title="Ctrl+I" onmousedown={(e) => { e.preventDefault(); mark('__'); }}><i>I</i></button>
            <button type="button" title="Ctrl+Shift+X" onmousedown={(e) => { e.preventDefault(); mark('~~'); }}><s>S</s></button>
            <button type="button" title="Ctrl+Shift+M" onmousedown={(e) => { e.preventDefault(); mark('`'); }}><code>&lt;/&gt;</code></button>
            <button type="button" title="Ctrl+Shift+P" onmousedown={(e) => { e.preventDefault(); mark('||'); }}>{wt('ch_fmt_spoiler')}</button>
          </div>
        {/if}
        <div class="ch-in">
          <input type="file" class="sr" multiple bind:this={fileIn} onchange={attach} accept={FILE_ACCEPT} />
          <input type="file" class="sr" multiple bind:this={mediaIn} onchange={attach} accept=".jpg,.jpeg,.png,.gif,.webp,.mp4,.webm" />
          {#if mayHere('send_media') || mayHere('send_polls')}<button class="ch-ib ch-clip" type="button" title={wt('ch_attach')} aria-label={wt('ch_attach')} disabled={uploading}
            onclick={() => { if (mayHere('send_media')) pickFile(() => fileIn); else { if (clipT) clearTimeout(clipT); clipMenu = !clipMenu; } }}
            onmouseenter={() => clipHover(true)} onmouseleave={() => clipHover(false)} aria-haspopup="menu" aria-expanded={clipMenu}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.5 11.5l-8.2 8.2a5 5 0 0 1-7.1-7.1l8.5-8.5a3.5 3.5 0 0 1 5 5l-8.5 8.5a2 2 0 0 1-2.8-2.8l7.8-7.8" /></svg></button>{/if}
          {#if clipMenu}
            <div class="ch-popmenu ch-clipmenu" role="menu" tabindex="-1" use:fitMenu use:menuLock={(e) => { clipMenu = false; if (mayHere('send_media') && (e?.target as Element | null)?.closest?.('.ch-clip')) pickFile(() => fileIn); }} onmouseenter={() => clipHover(true)} onmouseleave={() => clipHover(false)}>
              {#if mayHere('send_media')}<button type="button" role="menuitem" onclick={() => pickFile(() => mediaIn)}><Icon name="image" />{wt('ch_attach_media')}</button>
              <button type="button" role="menuitem" onclick={() => pickFile(() => fileIn)}><Icon name="file" />{wt('ch_attach_doc')}</button>{/if}
              {#if mayHere('send_polls')}<button type="button" role="menuitem" onclick={() => { clipMenu = false; pollNew = true; }}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 20V10M12 20V4M19 20v-7" /></svg>{wt('ch_poll_new')}</button>{/if}
            </div>
          {/if}
          {#if scheduled.length}<button class="ch-ib ch-sched-btn" type="button" title={wt('ch_scheduled')} aria-label={wt('ch_scheduled')} onclick={() => (schedMode = 'list')}><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4M12 13v3l2 1" /></svg><em>{scheduled.length}</em></button>{/if}
          <textarea bind:this={ta} bind:value={text} placeholder={cur?.kind === 'channel' ? wt('ch_broadcast_ph') : st('c_ph')} maxlength="4096" rows="1" readonly={recording} oninput={onInput} onkeydown={onKey} onpaste={onPaste}></textarea>
          <button class="ch-ib ch-emoji-btn" class:on={emojiOpen} type="button" title={wt('ch_emoji')} aria-label={wt('ch_emoji')} aria-expanded={emojiOpen}
            onclick={emojiClick} onpointerenter={(e) => emojiHover(true, e)} onpointerleave={(e) => emojiHover(false, e)}><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M8.5 14.5a4.5 4.5 0 0 0 7 0M9 9.5h.01M15 9.5h.01" /></svg></button>
          {#if recording || (!editingMsg && !text.trim() && !pending.length && !fwdHere && canRecord())}
            <VoiceRec bind:this={voiceRec} bind:active={recording} disabled={uploading} onsend={(r) => void sendVoice(r)} onerror={(t) => (err = t)} />
          {:else}
          <button type="button" class="ch-ib ch-send" class:edit={!!editingMsg} title={st('c_send')} onclick={() => send()} oncontextmenu={(e) => { e.preventDefault(); openSendMenu(e); }}
            ontouchstart={(e) => { sendPressed = false; const t = e.touches[0]; sendPress = setTimeout(() => { sendPressed = true; openSendMenu(t); }, 450); }}
            ontouchend={(e) => { if (sendPress) clearTimeout(sendPress); if (sendPressed) { e.preventDefault(); sendPressed = false; } }} disabled={sending || uploading || (!text.trim() && !pending.length && !fwdHere)} aria-label={st('c_send')}>
            {#if editingMsg}<Icon name="check" />{:else}<Icon d={MI.plane} />{/if}
          </button>
          {/if}
        </div>
      {/if}
    </div>
      {/if}
  </section>
</div>

{#if sendMenu}
  <div class="ch-menu-back" role="presentation" onclick={() => (sendMenu = null)} oncontextmenu={(e) => { e.preventDefault(); sendMenu = null; }}></div>
  <div class="ch-popmenu ch-sendmenu" role="menu" use:fitMenu style:left="{sendMenu.x}px" style:bottom="{window.innerHeight - sendMenu.y + 12}px">
    <button type="button" role="menuitem" onclick={() => send({ silent: true })}><Icon name="mute" />{wt('ch_send_silent')}</button>
    <button type="button" role="menuitem" onclick={() => { sendMenu = null; schedMode = 'pick'; }}><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></svg>{wt('ch_schedule')}</button>
  </div>
{/if}
{#if schedMode === 'pick'}<Scheduled mode="pick" onclose={() => (schedMode = null)} onpick={(at, silent) => { schedMode = null; void send({ send_at: at, silent }); }} />{/if}
{#if schedMode === 'list'}<Scheduled mode="list" items={scheduled} onclose={() => (schedMode = null)}
  onsendnow={async (it) => { try { await api.post(`/api/chat/scheduled/${it.id}/send`); } catch (e) { err = sendError(e); } await loadScheduled(); if (!scheduled.length) schedMode = null; }}
  ondelete={async (it) => { await api.del(`/api/chat/scheduled/${it.id}`).catch(() => {}); await loadScheduled(); if (!scheduled.length) schedMode = null; }} />{/if}
{#if pollNew}<PollCreate onclose={() => (pollNew = false)} onsend={createPoll} />{/if}
{#if folderEdit !== undefined}<FolderEditor {folders} {channels} start={folderEdit} onclose={() => (folderEdit = undefined)} ondone={() => { void loadFolders(); }} />{/if}
{#if toast}<div class="ch-toast" role="status">{toast}</div>{/if}
{#if undoLeft}<div class="ch-toast ch-undo" role="status"><span>{wt('ch_you_left', { n: undoLeft.name })}</span><button type="button" onclick={() => returnTo(undoLeft!.id)}>{wt('ch_return')}</button></div>{/if}
{#if removeAsk}<RemoveChat chan={removeAsk} onclose={() => (removeAsk = null)} ondone={(r) => removeDone(removeAsk, r)} />{/if}
{#if showNew}<NewChat {people} onclose={() => (showNew = false)} ondone={loadChannels} />{/if}
{#if join}<JoinDialog code={join} onclose={() => go('/chat')} onopen={async (ch) => { await loadChannels(); go(`/chat/${encodeURIComponent(ch)}`); }} />{/if}
{#if showInfo && cur}{#key infoUser}<ChatInfo chan={cur} {people} userId={infoUser} onsource={(src) => { showInfo = false; savedSrc = src; void scroll(true); }} onleave={() => { showInfo = false; removeAsk = cur; }} onmedia={(t) => (mediaTab = t)} onclose={() => { showInfo = false; infoUser = null; }} onchange={async (leave) => { await loadChannels(); await loadMembers(); if (leave) { showInfo = false; go('/chat'); } }} />{/key}{/if}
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
      {#if g?.message_id}<button type="button" onclick={() => { const id = g.message_id!, to = card?.id; imageDialog?.close(); if (to) { cardId = cardMedia = null; go(`/chat/${encodeURIComponent(to)}?message=${id}`); } else void jump(id); }}>{wt('ch_to_msg')}</button>{/if}
      {#if g}<a href={g.url} download={g.name}>{wt('ch_download')}</a>{/if}
    </div>
  {/if}
</dialog>
{#if card}
  {@const c = card}
  <ChatInfo chan={c} {people} away onclose={() => (cardId = cardMedia = null)} onmedia={(t) => (cardMedia = t)} onleave={() => { removeAsk = c; cardId = null; }}
    onsource={(src) => { if (channel === c.id) { savedSrc = src; void scroll(true); } else { nextSrc = src; go(`/chat/${encodeURIComponent(c.id)}`); } cardId = null; }}
    onchange={async (leave) => { const id = c.id; await loadChannels(); if (leave) { cardId = null; if (channel === id) go('/chat'); } }} />
  {#if cardMedia}<ChatMedia channel={c.id} start={cardMedia} onclose={() => (cardMedia = null)} onjump={(id) => { const to = `/chat/${encodeURIComponent(c.id)}?message=${id}`; cardId = cardMedia = null; go(to); }} onphotos={(items, i) => openGallery(items, i)} />{/if}
{/if}
{#if mediaTab && channel}<ChatMedia channel={channel} start={mediaTab} onclose={() => (mediaTab = null)} onjump={(id) => { mediaTab = null; showInfo = false; void jump(id); }} onphotos={(items, i) => openGallery(items, i)} />{/if}

<!-- Время, «изм.» и галочки: стоят в последней строке текста, в ряду реакций, в подвале опроса или голосового; на фото без подписи — поверх снимка -->
{#snippet rxRow(m: any)}
  <!-- Реакции эмодзи -->
  {@const rxs = m.reactions ?? []}
  {#if rxs.length}
    {@const few = !isChan && rxs.reduce((n: number, r: any) => n + r.count, 0) <= 3}
    <div class="ch-reactions">
      {#each rxs as r (r.emoji)}
        <!-- до трёх реакций — лица, дальше — число (как в Telegram); правая кнопка или долгое нажатие — кто отреагировал -->
        <button type="button" class="ch-reaction-btn" data-rx={r.emoji} class:mine={r.has_mine} class:faces={few} title={r.names?.join(', ')} aria-label={`${r.emoji} ${r.count}`} onclick={() => react(m, r.emoji)}
          ontouchstart={(e) => rxDown(e, m, r.emoji)} ontouchmove={rxCancel} ontouchcancel={rxCancel} ontouchend={rxUp}>
          <span>{r.emoji}</span>{#if few && r.people?.length}<span class="ch-rx-avas">{#each r.people as p (p.id)}<Avatar u={p} size={20} />{/each}</span>{:else}<span>{r.count}</span>{/if}
        </button>
      {/each}
      {#if metaPlace(m) === 'rx'}{@render metaRow(m)}{/if}
    </div>
  {/if}
{/snippet}
{#snippet metaRow(m: any, over = false, top = false)}
  <div class="ch-meta" class:over class:top>
    {#if isChan && !m.system && m.id > 0}<span class="ch-views" title={wt('ch_views', { n: m.views ?? 1 })}><Icon name="eye" inline />{shortN(m.views ?? 1)}</span>{/if}
    {#if m.pinned}<span class="ch-meta-pin" title={m.pinned_me ? wt('ch_pin_mine') : wt('ch_pinned_msg')}><Icon name="pin" /></span>{/if}
    {#if isChan && cur?.sign_posts}<span class="ch-sign">{personName(m.author)}</span>{/if}
    {#if m.edited_at}<span class="ch-edited">{wt('ch_edited')}</span>{/if}
    <span>{fmtTime(m.created_at)}</span>
    {#if m.sending}<span class="ch-clock" title={wt('ch_sending')} use:bump={{ k: `t${m.client_id ?? m.id}`, v: 0 }}><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8" /><path d="M12 8v4l3 2" /></svg></span>
    {:else if mine(m) && (multiRead || readers.length)}
      {#if cur?.kind === 'dm'}<span class="tick" class:seen={readN(m) > 0} use:bump={{ k: `t${m.client_id ?? m.id}`, v: readN(m) > 0 ? 2 : 1 }}><Icon name={readN(m) ? 'checks' : 'check'} inline /></span>
      {:else if multiRead}
        <span class="ch-read-wrap" role="group" onmouseenter={() => openReaders(m)} onmouseleave={closeReadersSoon}>
          <button type="button" class="tick ch-read-trigger" class:seen={readN(m) > 0} use:bump={{ k: `t${m.client_id ?? m.id}`, v: readN(m) > 0 ? 2 : 1 }} aria-label={app.lang === 'uz' ? `Xabarni ${readN(m)} kishi ko‘rgan` : `Просмотрели: ${readN(m)}`} aria-expanded={readInfoId === m.id} onclick={(e) => { e.stopPropagation(); if (readInfoId === m.id) readInfoId = null; else openReaders(m); }}><Icon name={readN(m) ? 'checks' : 'check'} inline /></button>
          {#if readInfoId === m.id}
            <div class="ch-read-pop" use:fitMenu role="dialog" aria-label={app.lang === 'uz' ? 'Xabarni ko‘rganlar' : 'Кто прочитал сообщение'}>
              <div class="ch-read-title">{app.lang === 'uz' ? `Ko‘rganlar · ${popLoading ? readN(m) : popReaders.length}` : `Просмотрели · ${popLoading ? readN(m) : popReaders.length}`}<button type="button" aria-label={app.lang === 'uz' ? 'Yopish' : 'Закрыть'} onclick={(e) => { e.stopPropagation(); readInfoId = null; }}>×</button></div>
              {#if popLoading}<p>{app.lang === 'uz' ? 'Yuklanmoqda…' : 'Загрузка…'}</p>
              {:else if popReaders.length}
                {#each popReaders as r (r.user_id)}{@render reader(r)}{/each}
              {:else}<p>{app.lang === 'uz' ? 'Hozircha hech kim ko‘rmadi' : 'Пока никто не просмотрел'}</p>{/if}
            </div>
          {/if}
        </span>
      {/if}
    {/if}
  </div>
{/snippet}
{#snippet reader(r: any)}
  <button type="button" class="ch-read-person" onclick={(e) => { e.stopPropagation(); openReader(r.user_id); }}><Avatar u={{ id: r.user_id, name: r.name, avatar_v: r.avatar_v }} size={34} /><span><b>{r.name}</b><small><Icon name="checks" inline />{readWhen(r.read_at)}</small></span></button>
{/snippet}

{#snippet dayPill(iso: string)}{@const d = dayKey(iso)}<button type="button" class="ch-day" data-day={d} title={wt('ch_jump_date')} onclick={() => (calAt = d)}>{dayName(d)}</button>{/snippet}
{#snippet etaCards(list: Placed[])}{#each list as x (x.r.id)}{#if x.day}{@render dayPill(x.r.at!)}{/if}{#if x.r.opinion}<div class="ch-etarow"><OpinionCard o={x.r.opinion} changed={etaChanged} onopen={(id) => (arizaOpen = id)} onuser={openReader} known={(id) => byId.has(id)} /></div>{:else}{@render etaRow(x.r, true)}{/if}{/each}{/snippet}
<!-- pick — строку можно отметить вместе с сообщениями; в списке «Обещано» выбора нет, только «Переслать» -->
{#snippet etaRow(r: any, pick: boolean)}
  <div class="ch-etarow" class:hit={pick && etaHit === r.id} class:ctx-selected={pick && sel.includes(etaKey(r.id))} data-id={pick ? etaKey(r.id) : undefined}>
    {#if pick && selecting}<span class="ch-check" class:on={sel.includes(etaKey(r.id))} aria-hidden="true">{#if sel.includes(etaKey(r.id))}<Icon name="check" />{/if}</span>{/if}
    <EtaBubble {r} compact hit={etaHit === r.id && (!pick || etaUnfold)} changed={etaChanged} onopen={(id) => (arizaOpen = id)} onuser={openReader} known={(id) => byId.has(id)} />
    {#if !selecting}<button type="button" class="ch-share" title={wt('ch_forward')} aria-label={wt('ch_forward')} onclick={() => fwdCard(r)}><Icon name="forward" /></button>{/if}
  </div>
{/snippet}
{#snippet richText(nodes: RichNode[])}{#each nodes as n}{#if n.t === 'text'}{n.s}{:else if n.t === 'url'}<a class="ch-link" href={n.href} target={internalRoute(n.href ?? n.s) ? undefined : '_blank'} rel="noopener noreferrer" onclick={(e) => openLink(e, n.href ?? n.s)}>{n.s}</a>{:else if n.t === 'mn'}{@const uid = mnId(n.s)}{#if uid}<a class="mn" href="#/people/{uid}?tab=profile" onclick={(e) => { e.preventDefault(); e.stopPropagation(); infoUser = uid; showInfo = true; }}>{n.s}</a>{:else}<span class="mn">{n.s}</span>{/if}{:else if n.t === 'code'}<code class="ch-code">{n.s}</code>{:else if n.t === 'pre'}<pre class="ch-pre">{n.s}</pre>{:else if n.t === 'b'}<b>{@render richText(n.c)}</b>{:else if n.t === 'i'}<i>{@render richText(n.c)}</i>{:else if n.t === 's'}<s>{@render richText(n.c)}</s>{:else if n.t === 'spoiler'}<span class="ch-spoiler" role="button" tabindex="0" title={wt('ch_fmt_spoiler')} use:sandText>{@render richText(n.c)}</span>{/if}{/each}{/snippet}

{#if pinAsk}
  <div class="ch-modal-back" role="presentation" onclick={(e) => { if (e.target === e.currentTarget) pinAsk = null; }}>
    <div class="ch-modal" role="dialog" aria-modal="true" aria-label={wt('ch_pin')}>
      <p class="ch-pin-q">{wt(cur?.kind === 'group' ? 'ch_pin_q_group' : isChan ? 'ch_pin_q_channel' : 'ch_pin_q')}</p>
      {#if pinAsk.all}
        {#if cur?.kind === 'dm'}<label class="ch-chk"><input type="checkbox" bind:checked={pinAsk.both} />{wt('ch_pin_for_peer', { n: label(cur) })}</label>
        {:else if canTell}<label class="ch-chk"><input type="checkbox" bind:checked={pinAsk.tell} />{wt('ch_pin_notify')}</label>{/if}
      {:else}<p class="muted small">{wt('ch_pin_only_me_note')}</p>{/if}
      <div class="ch-modal-acts">
        <button class="btn sm" type="button" onclick={() => (pinAsk = null)}>{st('c_cancel')}</button>
        <button class="btn sm grad" type="button" onclick={doPin}>{wt('ch_pin')}</button>
      </div>
    </div>
  </div>
{/if}
{#if arizaOpen}{#key arizaOpen}<Lazy load={detailsLoader} id={arizaOpen} changed={etaChanged} onuser={openReader} known={(id: number) => byId.has(id)} onclose={() => { if (!showInfo) arizaOpen = ''; /* Esc закрывает сначала профиль поверх окна */ }} />{/key}{/if}
{#if bulk}<BulkAnswer rows={bulk} onclose={() => (bulk = null)} done={(left) => { sel = left.map(etaKey); selMode = false; etaChanged(); }} />{/if}
{#if fwdIds}<ForwardDialog {channels} ids={fwdIds} onclose={() => { fwdIds = null; fwdChange = false; }} ondone={forwardDone} />{/if}
{#if fwdOpts && fwdHere}<FwdOptions items={fwdHere.items} hide={fwdHere.hide} onclose={() => (fwdOpts = false)}
  onsave={(h) => { if (fwdDraft) fwdDraft = { ...fwdDraft, hide: h }; fwdOpts = false; ta?.focus(); }}
  onchange={() => { fwdOpts = false; fwdChange = true; fwdIds = fwdHere!.ids; }}
  oncancel={() => { fwdDraft = null; fwdOpts = false; }} />{/if}
{#if delAsk}
  <div class="ch-dlgwrap" role="presentation" onclick={(e) => { if (e.target === e.currentTarget) delAsk = null; }}>
    <div class="ch-dlg ch-deldlg" role="dialog" aria-modal="true" aria-label={wt('ch_del_title', { n: delAsk.ids.length })}>
      <b>{delAsk.ids.length > 1 ? wt('ch_del_title', { n: delAsk.ids.length }) : wt('ch_del_one')}</b>
      <p>{delAsk.ids.length > 1 ? wt('ch_del_sure_n') : wt('ch_del_sure')}{#if !delAsk.all && cur?.kind !== 'saved'} {wt('ch_del_hint_me')}{/if}</p>
      {#if delAsk.all && cur?.kind !== 'saved'}
        <label class="ch-delboth"><input type="checkbox" bind:checked={delBoth} />
          <span>{cur?.kind === 'dm' ? wt('ch_del_also', { n: label(cur).split(' ')[0] }) : wt('ch_del_all')}</span></label>
      {/if}
      <div class="ch-dlg-row">
        <button class="btn" type="button" onclick={() => (delAsk = null)}>{st('c_cancel')}</button>
        <!-- svelte-ignore a11y_autofocus -->
        <button class="btn ch-danger" type="button" autofocus onclick={() => doDelete(delAsk!.all && (delBoth || cur?.kind === 'saved') ? 'all' : 'me')}>{wt('ch_del_do')}</button>
      </div>
    </div>
  </div>
{/if}
