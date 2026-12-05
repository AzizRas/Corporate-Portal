<script lang="ts">
  import { app, has } from '../lib/state.svelte';
  import { api as api, ApiError } from '../lib/api';
  import { onDestroy } from 'svelte';
  import Modal from '../components/Modal.svelte';
  import { confirmBox } from '../lib/dialog.svelte';
  import { onHireChange } from './live.svelte';
  import { hs, isRec, toast, dismiss, errText, ht, hg, fullName, posName, fmtD, fmtDT, extraLabel, extraHref } from './store.svelte';
  import { hn } from './h18n';
  import AddCandidate from './AddCandidate.svelte';
  import ResumeView from './ResumeView.svelte';

  let { id, immersive = false, onBack, vacancyOptions = [], onSelectVacancy }: { id: number; immersive?: boolean; onBack?: () => void; vacancyOptions?: any[]; onSelectVacancy?: (id: number) => void } = $props();
  let choosingVacancy = $state(false);
  let d: any = $state(null), failed = $state(false);
  let panel: any = $state(null), panelTo = $state(0), panelNote = $state('');
  let reject: null | { pid: number; from: number; to: number } = $state(null), rejReason = $state(0), rejNote = $state('');
  let adding = $state(false), batchFirst = $state(false), matches: any = $state(null), closing = $state(false), closeNote = $state(''), over = $state(0);
  type ReviewRow = { pipeline_id: number; applicant_id: number; first_name: string; last_name: string; has_resume: boolean; has_text: boolean; result: any; reviewed_at: string | null; stale: boolean };
  let aiRows = $state<ReviewRow[]>([]), aiOpen = $state(false), aiBusy = $state(false), aiProgress = $state(''), aiError = $state('');
  let aiDestroyed = false;
  let view = $state<'list' | 'board'>((() => { try { return localStorage.getItem('hire_view') === 'board' ? 'board' : 'list'; } catch { return 'list'; } })());
  let stage = $state(0), sel = $state(0), det: any = $state(null);
  const rec = $derived(isRec());
  // guided vacancies: columns are the workflow steps and a drop runs the workflow action (HR only); others: the configured stages
  const guided = $derived(!!d?.vacancy.guided);
  // guided: HR works the vacancy; the deciding head watches it and decides — no moving, adding or closing
  const hrUser = $derived(!!app.user?.roles.some((r) => r === 'hr' || r === 'recruiter'));
  const headView = $derived(!!d?.vacancy.guided && !hrUser);
  const manage = $derived(rec && !headView);
  const canMove = $derived(d?.vacancy.state !== 'closed' && (guided ? hrUser : rec));
  const awaitsMe = (c: any) => headView && (c.flow_step === 'review' || c.flow_step === 'decision');
  const awaitingN = $derived(headView ? (d?.cards ?? []).filter(awaitsMe).length : 0);
  const openAsks = $derived((d?.asks ?? []).filter((a: any) => !a.done_at));
  let ask = $state<null | 'note' | 'close' | 'hold' | 'reopen' | 'resume' | 'delete'>(null), askText = $state('');
  const ASKS: Record<string, [string, string, string, string]> = {         // the button (uz, ru) and how a sent ask reads (uz, ru)
    note: ['HR’ga yozish', 'Написать HR', 'Rahbar xabari', 'Сообщение руководителя'],
    close: ['Yopishni so‘rash', 'Попросить закрыть', 'Yopishni so‘ramoqda', 'Просит закрыть'],
    hold: ['To‘xtatishni so‘rash', 'Попросить приостановить', 'To‘xtatishni so‘ramoqda', 'Просит приостановить'],
    reopen: ['Qayta ochishni so‘rash', 'Попросить открыть снова', 'Qayta ochishni so‘ramoqda', 'Просит открыть снова'],
    resume: ['Davom ettirishni so‘rash', 'Попросить возобновить', 'Davom ettirishni so‘ramoqda', 'Просит возобновить'],
    delete: ['O‘chirishni so‘rash', 'Попросить удалить', 'O‘chirishni so‘ramoqda', 'Просит удалить'],
  };
  const askTitle = (k: string) => (ASKS[k] ?? ASKS.note)[uz() ? 0 : 1];
  const asked = (k: string) => openAsks.some((a: any) => a.kind === k);
  // HR puts the vacancy in its unit (or fixes a wrong one); the candidates' units follow on the server
  let unitEdit = $state(false), unitBusy = $state(false);
  async function setUnit(nodeId: number) {
    if (!nodeId || unitBusy) return; unitBusy = true;
    try { await api.patch(`/api/hire/vacancies/${id}`, { node_id: nodeId }); unitEdit = false; toast(uz() ? 'Bo‘linma saqlandi.' : 'Подразделение сохранено.'); await load(); }
    catch (x) { toast(errText(x), true); } finally { unitBusy = false; }
  }
  // HR deletes any vacancy, guided or not (its requests and the candidates' way through it go; candidates stay in the base)
  async function removeVacancy() {
    if (!await confirmBox(uz() ? `«${d.vacancy.title}» o‘chirilsinmi? Vakansiya, uning arizasi va nomzodlarning shu vakansiyadagi yo‘li o‘chadi; nomzodlar bazada qoladi. Qaytarib bo‘lmaydi.`
      : `Удалить «${d.vacancy.title}»? Удалятся вакансия, её заявка и путь кандидатов по ней; сами кандидаты останутся в базе. Отменить нельзя.`)) return;
    try { await api.del(`/api/hire/vacancies/${id}`); toast(uz() ? 'Vakansiya o‘chirildi.' : 'Вакансия удалена.'); if (onBack) onBack(); else location.hash = immersive ? '#/team/hire?tab=vacancies' : '#/hire'; }
    catch (x) { toast(errText(x), true); }
  }
  // how a sent ask reads in the vacancy (HR and the head see the same line)
  const askLabel = (k: string) => (ASKS[k] ?? ASKS.note)[uz() ? 2 : 3];
  async function sendAsk(e: Event) {
    e.preventDefault(); if (!ask) return;
    try { await api.post(`/api/hire/vacancies/${id}/ask`, { kind: ask, text: askText.trim() }); ask = null; askText = ''; toast(uz() ? 'HR’ga yuborildi.' : 'Отправлено в HR.'); await load(); }
    catch (x) { toast(errText(x), true); }
  }
  async function askDone(a: any) { try { await api.post(`/api/hire/vacancies/${id}/asks/${a.id}/done`, {}); await load(); } catch (x) { toast(errText(x), true); } }
  // the head: a card waiting for their decision goes to «Мои решения»; any other card shows the candidate read-only
  function cardClick(c: any) {
    if (!headView) return openPanel(c);
    if (awaitsMe(c)) { location.hash = '#/team/hire?tab=decisions'; return; }
    setView('list'); void pick(c);
  }
  type BoardMove = { from: string; to: string; action: string; note: boolean; date: boolean; reason: boolean };
  let gm: null | { c: any; m: BoardMove } = $state(null), gmNote = $state(''), gmDate = $state(''), gmReason = $state(0), gmBusy = $state(false);
  // a move to «Собеседование» books the meeting at once
  let gmIv = $state({ starts_local: '', kind: 'office', place: '', link: '', duration_min: 60, with_head: true });
  const uz = () => app.lang === 'uz';
  let lateNote: null | { c: any; log: number } = $state(null), lateText = $state(''), lateBusy = $state(false);
  const setView = (v: 'list' | 'board') => { view = v; try { localStorage.setItem('hire_view', v); } catch { /* приватный режим */ } };

  async function load() {
    try { d = await api.get(`/api/hire/vacancies/${id}`); failed = false; } catch { failed = true; }
    if (d && sel && !d.cards.some((c: any) => c.id === sel)) sel = 0;
    if (d && !sel && d.cards.length) sel = d.cards[0].id;
    if (d && sel) loadDet();
  }
  load();
  // live: reload on any hiring change unless a form is open here (it would lose what is typed); the 30 s timer catches up after
  const idle = () => !panel && !removing && !reject && !gm && !sub && !lateNote && !adding && !matches && !closing && !ask;
  onHireChange(() => { if (idle()) void load(); });
  const timer = setInterval(() => { if (idle()) load(); }, 30000);
  onDestroy(() => { aiDestroyed = true; clearInterval(timer); dismiss(undoToast); });
  async function loadAiReviews() {
    const result = await api.get<{ reviews: ReviewRow[] }>(`/api/hire/vacancies/${id}/ai-reviews`);
    aiRows = result.reviews;
  }
  async function openAiReviews() {
    aiOpen = true; aiError = '';
    await reviewAll();
  }
  const ranked = $derived([...aiRows].sort((a, b) => (b.stale ? -1 : b.result?.score ?? -1) - (a.stale ? -1 : a.result?.score ?? -1)));
  async function reviewAll() {
    if (aiBusy) return;
    aiBusy = true; aiError = '';
    try {
      await loadAiReviews();
      const status = await api.get<{ available: boolean; reason: string | null }>('/api/hire/ai/status');
      if (!status.available) { aiError = `${ht('aiOff')}: ${ht('aiOff_' + (status.reason ?? 'no_key'))}`; return; }
      if (!String(d?.vacancy.description ?? '').trim()) { aiError = ht('aiNoRequirements'); return; }
      const pending = aiRows.filter(row => row.has_text && (!row.result || row.stale));
      const jobs: { id: string; pipeline: number }[] = [];
      let failed = 0;
      for (const row of pending) {
        try {
          const result = await api.post<{ job_id: string }>(`/api/hire/pipeline/${row.pipeline_id}/ai-review?background=1`);
          jobs.push({ id: result.job_id, pipeline: row.pipeline_id });
        } catch { failed++; }
      }
      if (!pending.length) { aiProgress = app.lang === 'uz' ? 'Barcha mavjud tahlillar dolzarb' : 'Все доступные анализы актуальны'; return; }
      aiProgress = `0/${jobs.length}`;
      const active = new Map(jobs.map(job => [job.id, job.pipeline]));
      let completed = 0;
      const deadline = Date.now() + 15 * 60_000;
      while (active.size && !aiDestroyed && Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 2500));
        if (aiDestroyed) return;
        const results = await Promise.allSettled([...active.keys()].map(jobId => api.get<{ status: string }>(`/api/hire/ai-review-jobs/${jobId}`)));
        let index = 0;
        for (const jobId of [...active.keys()]) {
          const result = results[index++];
          if (result.status === 'rejected' || result.value.status === 'done') { active.delete(jobId); completed++; if (result.status === 'rejected') failed++; }
        }
        aiProgress = `${completed}/${jobs.length}`;
        await loadAiReviews();
      }
      if (active.size) aiError = app.lang === 'uz' ? 'Tahlil davom etmoqda. Natijalarni keyinroq yangilang.' : 'Анализ продолжается. Обновите результаты позже.';
      else if (failed) aiError = app.lang === 'uz' ? `${failed} ta tahlil bajarilmadi. Qayta urinib ko‘ring.` : `${failed} анализов не выполнено. Повторите попытку.`;
    } catch (e) { aiError = errText(e); }
    finally { aiBusy = false; }
  }

  const cardsOf = (col: number | string) => (d?.cards ?? []).filter((c: any) => c.col === col);
  const shown = $derived(d ? (stage ? cardsOf(stage) : d.cards) : []);
  const cur = $derived(d?.cards.find((c: any) => c.id === sel) ?? null);
  const stOf = (col: number | string) => d?.columns.find((s: any) => s.id === col);
  const PAL = ['#25CFE8', '#FFD95C', '#FF8E7D', '#B8A8FF', '#3CF686'];
  const tint = (n: number) => PAL[n % PAL.length];
  const initials = (c: any) => ((c.first_name ?? '').slice(0, 1) + (c.last_name ?? '').slice(0, 1)).toUpperCase() || '·';
  const photoUrl = (c: any) => c?.resume_id && !String(c.resume_mime ?? '').startsWith('image/')
    ? `/api/hire/resumes/${c.resume_id}/photo` : '';

  async function pick(c: any) { sel = c.id; det = null; await loadDet(); }
  async function loadDet() {
    const c = d?.cards.find((x: any) => x.id === sel); if (!c) return;
    try { const r = await api.get(`/api/hire/applicants/${c.applicant_id}`); if (sel === c.id) det = r; } catch { det = null; }
  }
  const money = (n: number | null) => (n ? `${n.toLocaleString('ru-RU').replace(/,/g, ' ')}` : '—');
  const feed = $derived(det ? det.timeline.filter((t: any) => t.kind !== 'stage' || t.pipeline_id === sel).slice(0, 12) : []);

  async function move(c: any, to: number, comment = '', reason_id: number | null = null) {
    try {
      const r = await api.post(`/api/hire/pipeline/${c.id}/move`, { from_status_id: c.status_id, to_status_id: to, reason_id, comment });
      toast(ht('hMoved') + (r.quota_reached ? ' ✓' : ''));
    } catch (e: any) { toast(e?.code === 'stale' ? ht('hStale') : errText(e), true); }
    await load();
  }
  // the «Отменить» toast of the last move: gone once anything else is moved (the undo would no longer apply) or the vacancy is closed
  let undoToast = 0;
  function askMove(c: any, to: any, note = '') {
    dismiss(undoToast);
    if (to === c.col) return;
    if (guided) return askGuided(c, to, note);
    const st = d.statuses.find((s: any) => s.id === to);
    if (st.type === 'rejected') { reject = { pid: c.id, from: c.status_id, to }; rejReason = d.reasons[0]?.id ?? 0; rejNote = note; }
    else move(c, to, note);
  }
  // guided: the move must be one HR can make; sending to the head and onboarding have their own screens
  function askGuided(c: any, to: string, note = '') {
    // «Решение руководителя»: HR sends the candidate to the vacancy's head with a conclusion; the head decides
    //   from «Резюме»/«Подходят» the head looks at the resume (invite to the interview or not), from «Собеседование» decides on hiring
    if (to === 'decision') {
      const kind = c.flow_step === 'resume' ? 'resume' : c.flow_step === 'interview' ? 'hire' : '';
      if (!kind) { toast(uz() ? 'Rahbarga rezyume bosqichidan yoki suhbatdan keyin yuboriladi.' : 'Руководителю передают резюме (из «Резюме»/«Подходят») или кандидата после собеседования.', true); return; }
      if (!d.head) { toast(uz() ? 'Vakansiyada qaror qabul qiluvchi rahbar belgilanmagan.' : 'У вакансии не указан руководитель, который принимает решение.', true); return; }
      sub = { c, kind }; subText = note; subOutcome = ''; return;
    }
    // «Резюме» ↔ «Подходят»: only the category changes (same as «В подходящие» in the candidate card)
    if (c.flow_step === 'resume' && (to === 'match' || to === 'resume')) {
      const bucket = to === 'match' ? 'match' : c.ai_recommendation === 'advance' ? 'reserve' : null;
      api.patch(`/api/hire/workflow/${c.id}/bucket`, { bucket }).then(() => { toast(`${fullName(c)} → ${hn(stOf(to))}`); load(); }).catch((x) => toast(errText(x), true));
      return;
    }
    const m = (d.moves as BoardMove[] | null)?.find((x) => x.from === c.flow_step && x.to === to);
    if (!m) {
      const why = ['ready', 'approved'].includes(to) ? (uz() ? 'Bu qarorni bo‘lim rahbari qabul qiladi.' : 'Это решение принимает руководитель отдела.')
        : to === 'hired' ? (uz() ? 'Xodimni administrator «Ishga chiqadiganlar» bo‘limida rasmiylashtiradi.' : 'Сотрудника оформляет администратор во вкладке «Выход на работу».')
        : (uz() ? 'Bu bosqichga to‘g‘ridan-to‘g‘ri o‘tkazib bo‘lmaydi.' : 'В этот этап нельзя перенести напрямую.');
      toast(why, true); return;
    }
    if (!m.note && !m.date && !m.reason) { void runGuided(c, m, '', '', 0); return; }
    gm = { c, m }; gmNote = note; gmDate = ''; gmReason = d.reasons[0]?.id ?? 0;
    gmIv = { starts_local: '', kind: 'office', place: '', link: '', duration_min: 60, with_head: !!d.head };
  }
  async function runGuided(c: any, m: BoardMove, note: string, date: string, reason: number) {
    gmBusy = true;
    try {
      const r = await api.post<{ log_id: number; undo: number }>(`/api/hire/workflow/${c.id}/action`, { action: m.action, note, start_date: date, reason_id: m.reason ? reason : null,
        interview: m.to === 'interview' ? gmIv : undefined });
      gm = null;
      const text = `${fullName(c)} → ${hn(stOf(m.to))}`;
      // nothing was asked: offer to add a comment or take the move back (the server allows it for r.undo seconds)
      dismiss(undoToast);
      if (r.undo) undoToast = toast(text, false, [
        { label: uz() ? 'Izoh qo‘shish' : 'Добавить комментарий', run: () => { lateNote = { c, log: r.log_id }; lateText = ''; } },
        { label: uz() ? 'Bekor qilish' : 'Отменить', run: () => void undo(c, r.log_id) },
      ], Math.min(15000, r.undo * 1000 - 5000));
      else toast(text);
    } catch (e) {
      const code = e instanceof ApiError ? e.code : '';
      toast(code === 'reason_required' ? (uz() ? 'Izoh yozing.' : 'Добавьте комментарий.')
        : code === 'invalid' && m.to === 'interview' ? (uz() ? 'Suhbat sanasi va vaqtini kelajakda tanlang.' : 'Выберите дату и время собеседования в будущем.')
        : code === 'interview_pending' ? (uz() ? 'Avval belgilangan suhbatni yakunlang yoki bekor qiling.' : 'Сначала завершите или отмените назначенную встречу.')
        : code === 'approval_ai_required' ? (uz() ? 'Rezyumeni yuklang va AI tahlilini bajaring.' : 'Загрузите резюме и выполните анализ ИИ.')
        : code === 'stale' ? ht('hStale') : errText(e), true);
    } finally { gmBusy = false; }
    await load();
  }
  async function undo(c: any, log: number) {
    try { await api.post(`/api/hire/workflow/${c.id}/undo`, { log_id: log }); toast(uz() ? 'Qaytarildi' : 'Перенос отменён'); }
    catch (e) { toast(e instanceof ApiError && e.code === 'undo_expired' ? (uz() ? 'Bekor qilish vaqti o‘tib ketdi yoki nomzod boshqa bosqichga o‘tgan.' : 'Отменить уже нельзя: прошло время или кандидата уже перенесли дальше.') : errText(e), true); }
    await load();
  }
  async function saveLateNote(e: Event) {
    e.preventDefault(); if (!lateNote || lateBusy) return;
    lateBusy = true;
    try { await api.patch(`/api/hire/workflow/${lateNote.c.id}/log/${lateNote.log}`, { note: lateText.trim() }); lateNote = null; toast(uz() ? 'Izoh saqlandi' : 'Комментарий сохранён'); }
    catch (e) { toast(errText(e), true); } finally { lateBusy = false; }
  }
  // a board vacancy → guided: candidates keep their place (Новый → Резюме, Скрининг → Звонок, Интервью → Собеседование, Оффер → Дата выхода)
  let conv: null | { id: number; name: string }[] = $state(null), convHead = $state(''), convBusy = $state(false);
  async function openConvert() { try { conv = (await api.get('/api/hire/deciders')).deciders; convHead = ''; } catch (e) { toast(errText(e), true); } }
  async function convert(e: Event) {
    e.preventDefault(); if (convBusy) return; convBusy = true;
    try { await api.post(`/api/hire/vacancies/${id}/guided`, { hiring_manager_id: Number(convHead) }); conv = null; toast(uz() ? 'Vakansiya yangi jarayonga o‘tkazildi' : 'Вакансия переведена на новый процесс'); await load(); }
    catch (x) { toast(errText(x), true); } finally { convBusy = false; }
  }
  let sub: null | { c: any; kind: 'resume' | 'hire' } = $state(null), subText = $state(''), subOutcome = $state(''), subBusy = $state(false);
  async function sendToHead(e: Event) {
    e.preventDefault(); if (!sub || subBusy) return; subBusy = true;
    const c = sub.c;
    try {
      await api.post(`/api/hire/pipeline/${c.id}/approval`, { reviewer_id: d.head.id, summary: subText.trim(), kind: sub.kind, interview_outcome: sub.kind === 'hire' ? subOutcome.trim() : undefined });
      sub = null; toast(`${fullName(c)} → ${d.head.name}`);
    } catch (x) {
      const code = x instanceof ApiError ? x.code : '';
      toast(code === 'interview_required' ? (uz() ? 'Avval suhbatni o‘tkazing va natijasini yozing (rejalashtirilgan suhbat qolmasin).' : 'Сначала проведите собеседование и запишите его итог (запланированных встреч быть не должно).')
        : code === 'approval_ai_stale' ? (uz() ? 'Rezyume o‘zgargan: AI tahlilini qayta bajaring.' : 'Резюме изменилось: повторите анализ ИИ.')
        : code === 'stale' ? (uz() ? 'Nomzod allaqachon rahbarga yuborilgan.' : 'Кандидат уже отправлен руководителю.') : errText(x), true);
    } finally { subBusy = false; }
    await load();
  }
  const nowLocal = () => { const t = new Date(Date.now() + 5 * 60000); t.setMinutes(t.getMinutes() - t.getTimezoneOffset()); return t.toISOString().slice(0, 16); };
  function submitGuided(e: Event) { e.preventDefault(); if (gm && !gmBusy) void runGuided(gm.c, gm.m, gmNote.trim(), gmDate, gmReason); }
  async function confirmReject(e: Event) {
    e.preventDefault();
    const r = reject!, c = d.cards.find((x: any) => x.id === r.pid);
    reject = null;
    if (c) await move(c, r.to, rejNote, rejReason);
  }
  async function stateAct(action: string, reason?: string, note?: string) {
    try { await api.post(`/api/hire/vacancies/${id}/state`, { action, reason, ...(note ? { note } : {}) }); closing = false; closeNote = ''; await load(); } catch (e) { toast(errText(e), true); }
  }
  // guided: the server decides «filled» by itself (everyone hired); with places left it needs a written reason
  const hiredN = $derived(d?.vacancy?.guided ? (d.cards ?? []).filter((c: any) => c.flow_step === 'ready' || c.flow_step === 'hired').length : 0);
  const leftN = $derived(d?.vacancy?.guided ? Math.max(0, Number(d.vacancy.quota) - hiredN) : 0);
  function closeGuided(e: Event) { e.preventDefault(); void stateAct('close', leftN ? 'cancelled' : 'filled', closeNote.trim()); }
  async function addMember(e: Event) {
    const uid = Number((e.currentTarget as HTMLSelectElement).value); if (!uid) return;
    try { await api.put(`/api/hire/vacancies/${id}/members/${uid}`, { role: 'recruiter' }); await load(); } catch (x) { toast(errText(x), true); }
  }
  async function openMatches() { try { matches = await api.get(`/api/hire/vacancies/${id}/matches`); } catch (e) { toast(errText(e), true); } }
  async function asCandidate(uid: number) {
    try {
      const a = await api.post(`/api/hire/applicants/from-user/${uid}`);
      try { await api.post(`/api/hire/vacancies/${id}/applicants`, { applicant_id: a.applicant.id }); } catch (e: any) { if (e?.code !== 'already') throw e; }
      matches = null; await load();
    } catch (e) { toast(errText(e), true); }
  }
  // перетаскивание мышью; на телефоне основной путь — панель карточки
  function drop(e: DragEvent, sid: number | string) {
    e.preventDefault(); over = 0;
    const pid = (e.dataTransfer?.getData('text/plain') ?? '').split(':')[0];
    const c = d.cards.find((x: any) => x.id === Number(pid));
    if (c && canMove) askMove(c, sid);
  }
  // доска как в amoCRM: занимает всю высоту окна, колонки листаются сами по себе,
  // доску можно тянуть мышью за пустое место, а при перетаскивании карточки к краю она прокручивается
  let boardEl: HTMLDivElement | undefined = $state(), boardH = $state(0);
  const pan = $state({ on: false, x: 0, left: 0, id: 0 });
  function fit() {
    if (!boardEl) return;
    const top = boardEl.getBoundingClientRect().top + window.scrollY;
    const main = boardEl.closest('.main');
    const pad = main ? parseFloat(getComputedStyle(main).paddingBottom) || 0 : 0;
    boardH = Math.max(360, window.innerHeight - top - pad);
  }
  $effect(() => {
    if (view !== 'board' || !d || !boardEl) return;
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  });
  function panStart(e: PointerEvent) {
    if (e.pointerType !== 'mouse' || e.button !== 0 || (e.target as HTMLElement).closest('.kc, button, a, select, input')) return;
    Object.assign(pan, { on: true, x: e.clientX, left: boardEl!.scrollLeft, id: e.pointerId });
    boardEl!.setPointerCapture(e.pointerId);
  }
  function panMove(e: PointerEvent) { if (pan.on) boardEl!.scrollLeft = pan.left - (e.clientX - pan.x); }
  function panEnd() { if (pan.on) { pan.on = false; try { boardEl!.releasePointerCapture(pan.id); } catch { /* уже отпущен */ } } }
  function edgeScroll(e: DragEvent) {
    const r = boardEl!.getBoundingClientRect(), zone = 80;
    if (e.clientX < r.left + zone) boardEl!.scrollLeft -= 18;
    else if (e.clientX > r.right - zone) boardEl!.scrollLeft += 18;
  }
  // «Убрать из вакансии»: the candidate leaves this vacancy and stays in «База кандидатов»; hired ones cannot be taken off
  let removing: any = $state(null), remReason = $state(''), remBusy = $state(false);
  const canRemove = (c: any) => canMove && hrUser && !c.user_id && !['ready', 'hired'].includes(c.flow_step) && stOf(c.col)?.type !== 'hired';
  function askRemove(c: any) { panel = null; removing = c; remReason = ''; }
  async function removeCand(e: Event) {
    e.preventDefault(); if (!removing || remBusy) return; remBusy = true;
    const c = removing;
    try {
      await api.del(`/api/hire/pipeline/${c.id}${remReason.trim() ? `?reason=${encodeURIComponent(remReason.trim())}` : ""}`);
      removing = null; if (sel === c.id) sel = 0;
      toast(uz() ? `${fullName(c)} vakansiyadan olib tashlandi — nomzodlar bazasida qoldi.` : `${fullName(c)} убран из вакансии — остался в базе кандидатов.`);
    } catch (x) {
      toast(x instanceof ApiError && x.code === 'already_hired' ? (uz() ? 'Nomzod ishga qabul qilingan — uni olib tashlab bo‘lmaydi.' : 'Кандидат уже принят — убрать его нельзя.') : errText(x), true);
    } finally { remBusy = false; }
    await load();
  }
  function openPanel(c: any) { panel = c; panelTo = c.col; panelNote = ''; }
  function applyPanel() {
    const c = panel, to = panelTo, note = panelNote;
    panel = null;
    if (c && to !== c.col) askMove(c, to, note);
  }
</script>

{#if failed}<p class="alert">{hg('hErr', 'not_found')}</p>
{:else if !d}<p class="muted"><span class="spin"></span></p>
{:else}
  {#if !d.vacancy.guided && immersive && app.user?.roles.includes('hr') && d.vacancy.state !== 'closed'}
    <div class="card legacy-note">
      <p>{uz() ? 'Bu vakansiya eski sxema bo‘yicha ishlaydi: ustunlar sozlamalardagi bosqichlar, qadamlar va muddatlar yo‘q.' : 'Эта вакансия работает по старой схеме: колонки — этапы из настроек, без шагов и сроков.'}</p>
      {#if conv}
        <form class="row wrap" onsubmit={convert}>
          <select bind:value={convHead} required aria-label={uz() ? 'Qarorni kim qabul qiladi' : 'Кто принимает решение'}><option value="">{uz() ? 'Qarorni kim qabul qiladi' : 'Кто принимает решение по кандидатам'}</option>{#each conv as h (h.id)}<option value={h.id}>{h.name}</option>{/each}</select>
          <button class="btn grad" disabled={convBusy}>{uz() ? 'O‘tkazish' : 'Перевести'}</button><button type="button" class="btn" onclick={() => (conv = null)}>{ht('hCancel')}</button>
        </form>
      {:else}<button class="btn grad" onclick={openConvert}>{uz() ? 'Yangi jarayonga o‘tkazish' : 'Перевести на новый процесс'}</button>{/if}
    </div>
  {/if}
  {#if d.vacancy.guided && !headView}<p class="card"><a class="btn" href="#/team/hire?tab=candidates">{app.lang==='uz'?'Nomzodlarning keyingi qadami':'Следующие шаги кандидатов'}</a></p>{/if}
  <header class="vh">
    <div class="vh-main">
      {#if onBack}<button type="button" class="muted small board-back" onclick={onBack}>← {ht('hBack')}</button>{:else}<a class="muted small" href={immersive ? '#/team/hire?tab=vacancies' : '#/hire'}>← {ht('hBack')}</a>{/if}
      {#if onSelectVacancy}
        <div class="vacancy-picker">
          <button type="button" class="vacancy-title" aria-expanded={choosingVacancy} aria-label={app.lang === 'uz' ? 'Boshqa vakansiyani tanlash' : 'Выбрать другую вакансию'} onclick={() => choosingVacancy = !choosingVacancy}>{d.vacancy.title} <span aria-hidden="true">⌄</span></button>
          {#if choosingVacancy}<div class="vacancy-menu" role="group" aria-label={app.lang === 'uz' ? 'Vakansiyalar' : 'Вакансии'}>
            {#each vacancyOptions as option (option.id)}<button type="button" class:current={option.id === id} onclick={() => { choosingVacancy = false; onSelectVacancy?.(option.id); }}>{option.title}</button>{/each}
          </div>{/if}
        </div>
      {:else}<h2>{d.vacancy.title}</h2>{/if}
      <!-- the unit the vacancy hires for: the candidate base is filed by it; HR fixes it here -->
      {#if unitEdit}
        <label class="unit-edit">{uz() ? 'Bo‘linma' : 'Подразделение'}
          <select value={d.vacancy.node_id ?? ''} onchange={(e) => setUnit(Number((e.currentTarget as HTMLSelectElement).value))} disabled={unitBusy}>
            <option value="" disabled>{uz() ? 'Tanlang' : 'Выберите'}</option>{#each hs.meta?.nodes ?? [] as n (n.id)}<option value={n.id}>{n.name}</option>{/each}
          </select><button type="button" class="btn sm" onclick={() => (unitEdit = false)}>{uz() ? 'Bekor qilish' : 'Отмена'}</button></label>
      {:else}
        <p class="unit-line" class:missing={!d.vacancy.node_id}>{d.vacancy.node_id ? d.vacancy.node_name : (uz() ? 'Bo‘linma ko‘rsatilmagan' : 'Подразделение не указано')}
          {#if rec && !headView}<button type="button" class="link-btn" onclick={() => (unitEdit = true)}>{d.vacancy.node_id ? (uz() ? 'o‘zgartirish' : 'изменить') : (uz() ? 'ko‘rsatish' : 'указать')}</button>{/if}</p>
      {/if}
      <p class="muted small">{posName(d.vacancy.position_code)}{d.vacancy.position_code ? ' · ' : ''}{hg('hState', d.vacancy.state)} · {ht('hQuota')}: {d.vacancy.quota}{d.vacancy.closed_at ? ` · ${fmtD(d.vacancy.closed_at)}` : ''}</p>
    </div>
    <div class="row wrap vh-act">
      <div class="seg" role="group" aria-label={ht('vList')}><button type="button" class:on={view === 'list'} onclick={() => setView('list')}>{ht('vList')}</button><button type="button" class:on={view === 'board'} onclick={() => setView('board')}>{ht('vBoard')}</button></div>
      {#if headView}
        {#if d.vacancy.state !== 'closed'}<button class="btn sm" onclick={() => { ask = 'note'; askText = ''; }}>{askTitle('note')}</button>{/if}
        {#if d.vacancy.state === 'open' && !asked('hold')}<button class="btn sm" onclick={() => { ask = 'hold'; askText = ''; }}>{askTitle('hold')}</button>{/if}
        {#if d.vacancy.state === 'hold' && !asked('resume')}<button class="btn sm" onclick={() => { ask = 'resume'; askText = ''; }}>{askTitle('resume')}</button>{/if}
        {#if d.vacancy.state !== 'closed' && !asked('close')}<button class="btn sm" onclick={() => { ask = 'close'; askText = ''; }}>{askTitle('close')}</button>{/if}
        {#if d.vacancy.state === 'closed' && !asked('reopen')}<button class="btn sm" onclick={() => { ask = 'reopen'; askText = ''; }}>{askTitle('reopen')}</button>{/if}
        {#if !asked('delete')}<button class="btn sm danger" onclick={() => { ask = 'delete'; askText = ''; }}>{askTitle('delete')}</button>{/if}
      {/if}
      {#if manage}
        {#if d.vacancy.state !== 'closed'}<button class="btn grad sm" onclick={() => { batchFirst = false; adding = true; }}>+ {ht('hAddCand')}</button><button class="btn sm" onclick={() => { batchFirst = true; adding = true; }}>{app.lang === 'uz' ? 'Rezyumelarni yuklash' : 'Загрузить резюме'}</button><button class="btn sm" onclick={openAiReviews}>{app.lang === 'uz' ? 'Barcha nomzodlarni tahlil qilish' : 'Анализировать всех кандидатов'}</button><button class="btn sm" onclick={openMatches} title={app.lang === 'uz' ? 'Kompaniya xodimlaridan shu lavozimni maqsad qilganlar va ularning tayyorligi — birini nomzod qilib qo‘shish mumkin' : 'Сотрудники компании, которые метят на эту должность, и их готовность — любого можно добавить кандидатом'}>{ht('hMatches')}</button>{/if}
        {#if d.vacancy.state === 'open'}<button class="btn sm" onclick={() => stateAct('hold')}>{ht('hPause')}</button>{/if}
        {#if d.vacancy.state === 'hold'}<button class="btn sm" onclick={() => stateAct('resume')}>{ht('hResume')}</button>{/if}
        {#if d.vacancy.state !== 'closed'}<button class="btn sm danger" onclick={() => (closing = true)}>{ht('hClose')}</button>{:else}<button class="btn sm" onclick={() => stateAct('reopen')}>{ht('hReopen')}</button>{/if}
        {#if app.user?.roles.includes('hr')}<button class="btn sm danger" onclick={removeVacancy}>{uz() ? 'O‘chirish' : 'Удалить'}</button>{/if}
      {/if}
    </div>
  </header>
  <div class="row wrap members">
    <span class="muted xs">{ht('hMembers')}:</span>
    {#each d.members as m}<span class="chip">{m.name}</span>{/each}
    {#if manage}<select class="mini" aria-label={ht('hAdd')} onchange={addMember}><option value="">+ {ht('hAdd')}</option>{#each hs.meta!.team.filter((u) => !d.members.some((m: any) => m.id === u.id)) as u}<option value={u.id}>{u.name}</option>{/each}</select>{/if}
  </div>

  {#if headView}
    <section class="head-sum card">
      <span>{uz() ? `Qabul qilindi: ${hiredN} / ${d.vacancy.quota}` : `Принято: ${hiredN} из ${d.vacancy.quota}`}</span>
      {#if d.vacancy.needed_by}<span>{uz() ? 'Kerak' : 'Нужен к'}: {d.vacancy.needed_by.split('-').reverse().join('.')}</span>{/if}
      <span>HR: {d.members.filter((m: any) => m.role === 'recruiter').map((m: any) => m.name).join(', ') || '—'}</span>
      {#if awaitingN}<a class="btn grad sm" href="#/team/hire?tab=decisions">{uz() ? `Qaroringizni kutmoqda: ${awaitingN} — ko‘rib chiqish` : `Ждут вашего решения: ${awaitingN} — рассмотреть`}</a>{/if}
    </section>
  {/if}
  {#if d.vacancy.guided && (d.asks ?? []).length && (headView || openAsks.length)}
    <section class="asks">
      {#each headView ? (d.asks ?? []).slice(0, 5) : openAsks as a (a.id)}
        <div class="ask-row card" class:open={!a.done_at}>
          <span><b>{askLabel(a.kind)}</b> · {a.author} · {fmtDT(a.created_at)}</span>
          <span class="ask-text">{a.text}</span>
          {#if a.done_at && a.outcome === 'declined'}<small class="bad-text">{uz() ? 'HR rad etdi' : 'HR отказал'}{a.answer ? ` — ${a.answer}` : ''}</small>
          {:else if a.done_at}<small class="muted">{uz() ? 'Bajarildi' : 'Выполнено'}{a.done_by_name ? ` · ${a.done_by_name}` : ''}</small>
          {:else if headView}<small class="muted">{uz() ? 'HR javobini kutmoqda' : 'Ждёт HR'}</small>
          {:else}<button class="btn sm" onclick={() => askDone(a)}>{uz() ? 'Bajarildi' : 'Готово'}</button>{/if}
        </div>
      {/each}
    </section>
  {/if}

  {#if view === 'list'}
    <nav class="stages" aria-label={ht('hStatusF')}>
      <button type="button" class:on={!stage} onclick={() => (stage = 0)}>{ht('hAll')}<b>{d.cards.length}</b></button>
      {#each d.columns as s (s.id)}<button type="button" class:on={stage === s.id} onclick={() => (stage = s.id)}><i style:background={s.color}></i>{hn(s)}<b>{cardsOf(s.id).length}</b></button>{/each}
    </nav>
    <div class="split" class:has-sel={!!cur}>
      <section class="people" aria-label={ht('hPeople')}>
        {#each shown as c (c.id)}
          {@const st = stOf(c.col)}
          <button type="button" class="prow" class:on={sel === c.id} onclick={() => pick(c)}>
            <span class="ava" style:background={tint(c.applicant_id)}>{initials(c)}{#if photoUrl(c)}<img class="avatar-photo" src={photoUrl(c)} alt="" onerror={(e) => { (e.currentTarget as HTMLImageElement).remove(); }} />{/if}</span>
            <span class="pt"><b>{fullName(c)}</b><span class="muted small">{c.position || '—'}</span>{#if !stage}<span class="muted xs"><i class="dot" style:background={st?.color}></i>{st ? hn(st) : ''}{c.source ? ` · ${c.source}` : ''}</span>{:else if c.source}<span class="muted xs">{c.source}</span>{/if}</span>
            {#if c.late}<span class="late" title={ht('hLate', { n: c.late })}>{c.late}</span>{/if}
          </button>
        {:else}<p class="muted small empty">{ht('vEmpty')}</p>{/each}
      </section>
      <section class="detail" aria-live="polite">
        {#if !cur}<p class="muted pick">{ht('vPick')}</p>
        {:else}
          {@const st = stOf(cur.col)}
          <button type="button" class="back muted small" onclick={() => (sel = 0)}>← {ht('vBackList')}</button>
          <div class="who2">
            <div>
              <h2>{fullName(cur)}</h2>
              <dl>
                <dt>{ht('vSal')}</dt><dd>{det?.applicant?.salary_expect ? money(det.applicant.salary_expect) : '—'}</dd>
                <dt>{ht('hPhone')}</dt><dd>{cur.phone || '—'}</dd>
                <dt>{ht('hEmail')}</dt><dd>{cur.email || '—'}</dd>
                <dt>{ht('hPosition')}</dt><dd>{cur.position || '—'}</dd>
                <dt>{ht('hSource')}</dt><dd>{cur.source || '—'}</dd>
              </dl>
            </div>
            <span class="ava big" style:background={tint(cur.applicant_id)}>{initials(cur)}{#if photoUrl(cur)}<img class="avatar-photo" src={photoUrl(cur)} alt="" onerror={(e) => { (e.currentTarget as HTMLImageElement).remove(); }} />{/if}</span>
          </div>
          {#if det?.extras?.length}<div class="xtra">{#each det.extras.filter((x: any) => ['telegram', 'whatsapp', 'instagram', 'linkedin', 'website', 'phone2', 'email2', 'city'].includes(x.kind)) as x (x.id)}{@const href = extraHref(x.kind, x.value)}<span class="chip">{extraLabel(x.kind)}: {#if href}<a {href} target="_blank" rel="noopener noreferrer">{x.value}</a>{:else}{x.value}{/if}</span>{/each}</div>{/if}
          <div class="stage-card" style:--c={st?.color}>
            <div class="sc-top"><div><b class="sc-name">{st ? hn(st) : ''}</b><div class="muted small">{d.vacancy.title}{cur.late ? ` · ${ht('hLate', { n: cur.late })}` : ''}</div></div>
              {#if canMove}<button class="btn go" onclick={() => openPanel(cur)}>{ht('vChange')}</button>{/if}</div>
            <ul class="feed">
              {#each feed as t}
                <li><span class="fd">{t.kind === 'stage' ? t.text : t.kind === 'interview' ? `${ht('hInterview')} · ${fmtDT(t.starts_at)}` : t.text}</span><span class="muted xs">{t.author ? `${t.author}, ` : ''}{fmtD(t.at)}</span></li>
              {:else}<li class="muted small">—</li>{/each}
            </ul>
          </div>
          <div class="row wrap u-33fcd4c">
            <a class="btn sm" href={immersive ? `#/team/hire?tab=candidates&applicant=${cur.applicant_id}` : `#/hire/a/${cur.applicant_id}`}>{ht('vProfile')}</a>
            {#each det?.resumes ?? [] as r (r.id)}<a class="btn sm" href={`/api/hire/resumes/${r.id}/file`} download>{ht('vResumeFile')} · {r.filename.slice(0, 24)}</a>{/each}
            {#if canRemove(cur)}<button class="btn sm danger" onclick={() => askRemove(cur)}>{uz() ? 'Vakansiyadan olib tashlash' : 'Убрать из вакансии'}</button>{/if}
          </div>
          {#if det?.resumes?.length}
            <details class="resume-files" open>
              <summary>{app.lang === 'uz' ? 'Rezyumening asl fayli va rasmi' : 'Оригинал резюме и фотография'}</summary>
              {#each det.resumes as r (r.id)}
                {#if r.mime === 'application/pdf'}<iframe class="resume-pdf" src={`/api/hire/resumes/${r.id}/file?inline=1`} title={`${app.lang === 'uz' ? 'Rezyume' : 'Резюме'}: ${r.filename}`}></iframe>
                {:else if String(r.mime).startsWith('image/')}<img class="resume-image" src={`/api/hire/resumes/${r.id}/file?inline=1`} alt={`${app.lang === 'uz' ? 'Rezyume rasmi' : 'Изображение резюме'}: ${r.filename}`} />
                {:else}<img class="resume-image embedded-photo" src={`/api/hire/resumes/${r.id}/photo`} alt={app.lang === 'uz' ? 'Rezyumega joylangan surat' : 'Фотография из резюме'} onerror={(e) => { (e.currentTarget as HTMLImageElement).hidden = true; }} />
                {/if}
                {#if r.mime !== 'application/pdf' && !String(r.mime).startsWith('image/')}<a class="btn sm" href={`/api/hire/resumes/${r.id}/file`} download>{app.lang === 'uz' ? 'Asl faylni yuklab olish' : 'Скачать оригинал'} · {r.filename}</a>{/if}
              {/each}
            </details>
          {/if}
          {#if det?.profile}<ResumeView profile={det.profile} {rec} applicantId={cur.applicant_id} aiOn={false} onchange={loadDet} />{/if}
        {/if}
      </section>
    </div>
  {:else}
    <div class="board" role="region" aria-label={ht('vBoard')} class:panning={pan.on} bind:this={boardEl} style:height={boardH ? `${boardH}px` : null} onpointerdown={panStart} onpointermove={panMove} onpointerup={panEnd} onpointercancel={panEnd} ondragover={edgeScroll}>
      {#each d.columns as s (s.id)}
        <section class="col" class:over={over === s.id} style:--c={s.color} ondragover={(e) => { e.preventDefault(); over = s.id; }} ondragleave={() => (over = 0)} ondrop={(e) => drop(e, s.id)} aria-label={hn(s)}>
          <h3 class="colh">{hn(s)}<b>{cardsOf(s.id).length}</b></h3>
          <div class="cards">
          {#each cardsOf(s.id) as c (c.id)}
            <div class="kwrap">
            {#if canRemove(c)}<button class="kx" title={uz() ? 'Vakansiyadan olib tashlash' : 'Убрать из вакансии'} aria-label={`${uz() ? 'Vakansiyadan olib tashlash' : 'Убрать из вакансии'}: ${fullName(c)}`} onclick={() => askRemove(c)}>×</button>{/if}
            <button class="kc" class:mine={awaitsMe(c)} draggable={canMove} ondragstart={(e) => e.dataTransfer?.setData('text/plain', `${c.id}:${c.col}`)} onclick={() => cardClick(c)}>
              <span class="who"><span class="ava sm" style:background={tint(c.applicant_id)}>{initials(c)}{#if photoUrl(c)}<img class="avatar-photo" src={photoUrl(c)} alt="" onerror={(e) => { (e.currentTarget as HTMLImageElement).remove(); }} />{/if}</span><b>{fullName(c)}</b></span>
              {#if c.position}<span class="muted small">{c.position}</span>{/if}
              <span class="row wrap u-f0abc1d">{#if c.source}<span class="chip">{c.source}</span>{/if}{#if c.internal}<span class="chip">{ht('hInternal')}</span>{/if}</span>
              {#if c.flow_step === 'review'}<span class="chip">{uz() ? 'Rezyume' : 'Резюме'}</span>{/if}
              {#if awaitsMe(c)}<span class="chip mine-chip">{uz() ? 'Sizning qaroringiz' : 'Ваше решение'}</span>{/if}
              {#if c.late}<span class="late2">{ht('hLate', { n: c.late })}</span>{/if}
            </button>
            </div>
          {:else}<p class="muted small empty">{ht('hEmptyCol')}</p>{/each}
          </div>
        </section>
      {/each}
    </div>
  {/if}
{/if}

{#if aiOpen}
  <Modal wide onclose={() => { aiOpen = false; }}>
    <section class="stack" aria-label={app.lang === 'uz' ? 'Nomzodlar AI tahlili' : 'ИИ-анализ кандидатов'}>
      <h2>{app.lang === 'uz' ? 'Nomzodlar mosligi' : 'Соответствие кандидатов'} · {d?.vacancy.title}</h2>
      <p class="muted small">{app.lang === 'uz' ? 'AI rezyumeni vakansiya talablari bilan solishtiradi. Yakuniy qarorni HR qabul qiladi.' : 'ИИ сравнивает резюме с требованиями вакансии. Окончательное решение принимает HR.'}</p>
      <div class="row wrap"><button class="btn grad" disabled={aiBusy} onclick={reviewAll}>{aiBusy ? (app.lang === 'uz' ? 'Tahlil qilinmoqda…' : 'Анализ выполняется…') : (app.lang === 'uz' ? 'Qayta tahlil qilish' : 'Повторить анализ')}</button><button class="btn" disabled={aiBusy} onclick={loadAiReviews}>{app.lang === 'uz' ? 'Natijalarni yangilash' : 'Обновить результаты'}</button>{#if aiProgress}<span role="status">{aiProgress}</span>{/if}</div>
      {#if aiError}<p class="alert" role="alert">{aiError}</p>{/if}
      <div class="ai-results">
        {#each ranked as row (row.pipeline_id)}
          <button type="button" class="ai-result" onclick={() => { aiOpen = false; view = 'list'; stage = 0; void pick(d.cards.find((c: any) => c.id === row.pipeline_id)); }}>
            <strong>{row.last_name} {row.first_name}</strong>
            {#if row.result && !row.stale}<span>{row.result.score ?? '—'}/100 · {row.result.summary || row.result.reason || '—'}</span>
            {:else if row.stale}<span class="muted">{app.lang === 'uz' ? 'Tahlilni yangilash kerak' : 'Анализ нужно обновить'}</span>
            {:else if !row.has_resume}<span class="muted">{app.lang === 'uz' ? 'Rezyume yo‘q' : 'Нет резюме'}</span>
            {:else if !row.has_text}<span class="muted">{app.lang === 'uz' ? 'Rezyume matni o‘qilmadi' : 'Текст резюме не прочитан'}</span>
            {:else}<span class="muted">{app.lang === 'uz' ? 'Tahlil kutilmoqda' : 'Ожидает анализа'}</span>{/if}
          </button>
        {:else}<p class="muted">{app.lang === 'uz' ? 'Bu vakansiyada nomzod yo‘q.' : 'В этой вакансии нет кандидатов.'}</p>{/each}
      </div>
    </section>
  </Modal>
{/if}

{#if removing}
  <Modal onclose={() => (removing = null)}>
    <form class="stack" onsubmit={removeCand}>
      <h2>{uz() ? 'Vakansiyadan olib tashlash' : 'Убрать из вакансии'}: {fullName(removing)}</h2>
      <p class="muted">{uz() ? `Nomzod «${d.vacancy.title}» vakansiyasidan chiqadi, lekin nomzodlar bazasida qoladi — keyin boshqa vakansiyaga qo‘shish mumkin. Belgilangan uchrashuvlar va rahbar qarori bekor bo‘ladi.` : `Кандидат уйдёт из вакансии «${d.vacancy.title}», но останется в базе кандидатов — его можно будет добавить в другую вакансию. Назначенные встречи и решение руководителя отменятся.`}</p>
      <label class="f">{uz() ? 'Sabab (ixtiyoriy)' : 'Причина (необязательно)'}<input bind:value={remReason} maxlength="1000" /></label>
      <div class="row u-455f8cc"><button type="button" class="btn" onclick={() => (removing = null)}>{ht('hCancel')}</button><button class="btn danger" disabled={remBusy}>{uz() ? 'Olib tashlash' : 'Убрать'}</button></div>
    </form>
  </Modal>
{/if}

{#if panel}
  <Modal onclose={() => (panel = null)}>
    <div class="stack">
      <h2>{fullName(panel)}</h2>
      {#if panel.position}<p class="muted">{panel.position}</p>{/if}
      {#if panel.phone || panel.email}<p class="small">{panel.phone} {panel.email}</p>{/if}
      {#if canMove}
        <label class="f">{ht('hMoveSel')}<select bind:value={panelTo}>{#each d.columns as s}<option value={s.id}>{hn(s)}</option>{/each}</select></label>
        <label class="f">{ht('hComment')}<input bind:value={panelNote} maxlength="1000" /></label>
      {/if}
      <div class="row wrap u-455f8cc">
        <button class="btn" onclick={() => (panel = null)}>{ht('hCancel')}</button>
        <a class="btn" href={immersive ? `#/team/hire?tab=candidates&applicant=${panel.applicant_id}` : `#/hire/a/${panel.applicant_id}`} onclick={() => (panel = null)}>{ht('hOpen')}</a>
        {#if canRemove(panel)}<button class="btn danger" onclick={() => askRemove(panel)}>{uz() ? 'Vakansiyadan olib tashlash' : 'Убрать из вакансии'}</button>{/if}
        {#if canMove}<button class="btn grad" onclick={applyPanel}>{ht('hMove')}</button>{/if}
      </div>
    </div>
  </Modal>
{/if}

{#if sub}
  <Modal onclose={() => (sub = null)}>
    <form class="stack" onsubmit={sendToHead}>
      <h2>{fullName(sub.c)} → {uz() ? 'Rahbar qarori' : 'Решение руководителя'}</h2>
      {#if sub.kind === 'resume'}<p>{uz() ? 'Rahbar rezyume va AI tahlilini ko‘rib, suhbatga chaqirish yoki chaqirmaslikni hal qiladi. Tasdiqlansa, nomzod «Qo‘ng‘iroq» bosqichiga o‘tadi.' : 'Руководитель посмотрит резюме и анализ ИИ и решит, приглашать ли на собеседование. Если да — кандидат перейдёт в «Звонок».'}</p>{/if}
      <p class="muted">{uz() ? 'Qarorni qabul qiladi' : 'Решение примет'}: <b>{d.head.name}</b><br />{uz() ? 'Nomzod rahbarning «Mening qarorlarim» ro‘yxatida paydo bo‘ladi, u yerda tasdiqlanadi yoki rad etiladi.' : 'Кандидат появится в списке «Мои решения» руководителя — там его одобрят или откажут.'}</p>
      {#if sub.kind === 'hire'}<label class="f">{uz() ? 'Suhbat natijasi' : 'Итог собеседования'} *<textarea bind:value={subOutcome} required maxlength="2000" placeholder={uz() ? 'Suhbat qanday o‘tdi: bilimi, muloqoti, savollarga javoblari…' : 'Как прошло собеседование: знания, общение, ответы на вопросы…'}></textarea></label>{/if}
      <label class="f">{sub.kind === 'resume' ? (uz() ? 'Rahbar uchun izoh' : 'Комментарий для руководителя') : (uz() ? 'HR xulosasi' : 'Заключение HR')} *<textarea bind:value={subText} required maxlength="4000" placeholder={uz() ? 'Nega tavsiya qilasiz: tajriba, suhbat natijasi, maosh kutilmasi…' : 'Почему рекомендуете: опыт, итог собеседования, ожидания по зарплате…'}></textarea></label>
      <div class="row u-455f8cc"><button type="button" class="btn" onclick={() => (sub = null)}>{ht('hCancel')}</button><button class="btn grad" disabled={subBusy}>{uz() ? 'Rahbarga yuborish' : 'Отправить руководителю'}</button></div>
    </form>
  </Modal>
{/if}

{#if lateNote}
  <Modal onclose={() => (lateNote = null)}>
    <form class="stack" onsubmit={saveLateNote}>
      <h2>{fullName(lateNote.c)}</h2>
      <label class="f">{ht('hComment')} *<textarea bind:value={lateText} required maxlength="4000"></textarea></label>
      <div class="row u-455f8cc"><button type="button" class="btn" onclick={() => (lateNote = null)}>{ht('hCancel')}</button><button class="btn grad" disabled={lateBusy}>{uz() ? 'Saqlash' : 'Сохранить'}</button></div>
    </form>
  </Modal>
{/if}

{#if gm}
  <Modal onclose={() => (gm = null)}>
    <form class="stack" onsubmit={submitGuided}>
      <h2>{fullName(gm.c)} → {hn(stOf(gm.m.to))}</h2>
      {#if gm.m.reason}<label class="f">{ht('hReason')} *<select bind:value={gmReason} required>{#each d.reasons as r}<option value={r.id}>{hn(r)}</option>{/each}</select></label>{/if}
      {#if gm.m.date}<label class="f">{uz() ? 'Ishga chiqish sanasi' : 'Дата выхода'} *<input type="date" required bind:value={gmDate} /></label>{/if}
      {#if gm.m.to === 'interview'}
        <label class="f">{uz() ? 'Suhbat sanasi va vaqti (Toshkent)' : 'Дата и время собеседования (Ташкент)'} *<input type="datetime-local" required min={nowLocal()} bind:value={gmIv.starts_local} /></label>
        <div class="row wrap">
          <label class="f">{uz() ? 'Turi' : 'Вид'}<select bind:value={gmIv.kind}><option value="office">{uz() ? 'Ofisda' : 'В офисе'}</option><option value="online">{uz() ? 'Onlayn' : 'Онлайн'}</option></select></label>
          <label class="f">{uz() ? 'Davomiyligi (daq.)' : 'Длительность (мин)'}<input type="number" min="5" max="600" bind:value={gmIv.duration_min} /></label>
        </div>
        {#if gmIv.kind === 'online'}<label class="f">{uz() ? 'Onlayn havola' : 'Ссылка на встречу'} *<input type="url" required bind:value={gmIv.link} /></label>
        {:else}<label class="f">{uz() ? 'Joy' : 'Место'}<input maxlength="200" bind:value={gmIv.place} /></label>{/if}
        {#if d.head}<label><input type="checkbox" bind:checked={gmIv.with_head} /> {uz() ? 'Rahbarni taklif qilish' : 'Пригласить руководителя'}: {d.head.name}</label>{/if}
      {/if}
      {#if gm.m.note}<label class="f">{gm.m.reason ? (uz() ? 'Rad etish sababi (izoh)' : 'Комментарий к отказу') : (uz() ? 'Qo‘ng‘iroq natijasi' : 'Итог звонка')} *<textarea bind:value={gmNote} required maxlength="4000"></textarea></label>{/if}
      <div class="row u-455f8cc"><button type="button" class="btn" onclick={() => (gm = null)}>{ht('hCancel')}</button><button class="btn" class:danger={gm.m.reason} class:grad={!gm.m.reason} disabled={gmBusy}>{ht('hMove')}</button></div>
    </form>
  </Modal>
{/if}

{#if reject}
  <Modal onclose={() => (reject = null)}>
    <form class="stack" onsubmit={confirmReject}>
      <h2>{ht('hReason')}</h2>
      <label class="f">{ht('hReason')} *<select bind:value={rejReason} required>{#each d.reasons as r}<option value={r.id}>{hn(r)}</option>{/each}</select></label>
      <label class="f">{ht('hComment')}<textarea bind:value={rejNote} maxlength="1000"></textarea></label>
      <div class="row u-455f8cc"><button type="button" class="btn" onclick={() => (reject = null)}>{ht('hCancel')}</button><button class="btn danger">{ht('hMove')}</button></div>
    </form>
  </Modal>
{/if}

{#if ask}
  <Modal onclose={() => (ask = null)}>
    <form class="stack" onsubmit={sendAsk}><h2>{askTitle(ask)}</h2>
      <p class="muted">{ask === 'note' ? (uz() ? 'Xabar vakansiya bo‘yicha HR’ga boradi va shu yerda qoladi.' : 'Сообщение уйдёт HR по этой вакансии и останется здесь.') : (uz() ? 'Buni HR bajaradi — sababini yozing; javobi shu yerda ko‘rinadi.' : 'Это делает HR — напишите причину; ответ появится здесь.')}</p>
      <textarea bind:value={askText} required minlength="3" maxlength="1000" rows="4" aria-label={askTitle(ask)} placeholder={ask === 'note' ? (uz() ? 'Masalan: rus tili talab qilinmaydi' : 'Например: русский язык не обязателен') : (uz() ? 'Masalan: ichkaridan odam topdik' : 'Например: нашли человека внутри компании')}></textarea>
      <div class="row"><button class="btn grad">{uz() ? 'Yuborish' : 'Отправить'}</button><button type="button" class="btn" onclick={() => (ask = null)}>{ht('hCancel')}</button></div>
    </form>
  </Modal>
{/if}

{#if closing}
  <Modal onclose={() => (closing = false)}>
    {#if d.vacancy.guided}
    <form class="stack" onsubmit={closeGuided}><h2>{ht('hCloseWhy')}</h2>
      <p class="muted">{uz() ? `Qabul qilindi: ${hiredN} / ${d.vacancy.quota}` : `Принято: ${hiredN} из ${d.vacancy.quota}`}</p>
      {#if leftN}
        <label class="f">{uz() ? `Yana ${leftN} o‘rin bo‘sh — nega yopamiz?` : `Не закрыто мест: ${leftN} — почему закрываем?`} *
          <textarea bind:value={closeNote} required minlength="3" maxlength="1000" rows="3" placeholder={uz() ? 'Masalan: shtat qisqardi, ehtiyoj qolmadi' : 'Например: сократили штат, потребность отпала'}></textarea></label>
        <p class="muted small">{uz() ? 'Sabab bo‘lim rahbariga yuboriladi va vakansiya tarixida qoladi.' : 'Причину получит руководитель отдела, она останется в истории вакансии.'}</p>
      {/if}
      <button class="btn grad">{leftN ? (uz() ? 'Vakansiyani yopish' : 'Закрыть вакансию') : ht('hFilled')}</button>
      <button type="button" class="btn" onclick={() => (closing = false)}>{ht('hCancel')}</button>
    </form>
    {:else}
    <div class="stack"><h2>{ht('hCloseWhy')}</h2>
      <button class="btn grad" onclick={() => stateAct('close', 'filled')}>{ht('hFilled')}</button>
      <button class="btn" onclick={() => stateAct('close', 'cancelled')}>{ht('hCancelled')}</button>
      <button class="btn" onclick={() => (closing = false)}>{ht('hCancel')}</button></div>
    {/if}
  </Modal>
{/if}

{#if adding}<AddCandidate vacancyId={id} {batchFirst} onclose={() => (adding = false)} ondone={() => { adding = false; load(); }} />{/if}

{#if matches}
  <Modal onclose={() => (matches = null)} wide>
    <div class="stack"><h2>{ht('hMatches')}</h2><h3 class="card-title">{ht('hInternalMatch')}</h3>
      {#each matches.internal as m}
        <div class="row u-ed7b3d8"><div class="u-97445a8"><b>{m.user.name}</b><div class="muted small">{m.pct != null ? `${ht('hReadiness')}: ${m.pct}%` : ht('hNoData')}</div></div>
          {#if !m.on_vacancy}<button class="btn sm grad" onclick={() => asCandidate(m.user.id)}>{ht('hAsCand')}</button>{/if}</div>
      {:else}<p class="muted">{ht('hNoInternal')}</p>{/each}
      <div class="row u-455f8cc"><button class="btn" onclick={() => (matches = null)}>{ht('hCancel')}</button></div></div>
  </Modal>
{/if}

<style>
  .ai-results { display:grid; gap:8px; max-height:55vh; overflow:auto; }
  .ai-result { display:grid; gap:5px; width:100%; padding:12px 14px; border:1px solid var(--border); border-radius:10px; background:var(--card); color:var(--text); font:inherit; text-align:left; cursor:pointer; }
  .ai-result:hover { border-color:var(--accent); }
  .ai-result span { font-size:13px; line-height:1.4; }
  .vacancy-picker { position:relative; width:max-content; max-width:100%; }
  .vacancy-title { display:flex; align-items:center; gap:.65rem; max-width:100%; padding:0; border:0; background:transparent; color:var(--text); font:inherit; font-size:1.7rem; font-weight:700; text-align:left; cursor:pointer; }
  .vacancy-title span { font-size:1rem; color:var(--muted); }
  .vacancy-menu { position:absolute; top:100%; left:0; z-index:10; width:min(430px,80vw); max-height:50vh; overflow:auto; padding:.4rem; border:1px solid var(--border); border-radius:10px; background:var(--card); box-shadow:0 12px 32px #0007; }
  .vacancy-menu button { display:block; width:100%; padding:.65rem .75rem; border:0; border-radius:7px; background:transparent; color:var(--text); font:inherit; text-align:left; cursor:pointer; }
  .vacancy-menu button:hover,.vacancy-menu button.current { background:var(--card-2); }
  .vh { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; flex-wrap: wrap; margin: 4px 0 12px; }
  .board-back { border:0; padding:0; background:none; cursor:pointer; }
  .resume-files { margin-top: 14px; border-top: 1px solid var(--border); padding-top: 12px; }
  .resume-files summary { cursor: pointer; color: var(--muted); margin-bottom: 10px; }
  .resume-pdf { display: block; width: 100%; height: min(70vh, 900px); border: 1px solid var(--border); border-radius: 10px; background: white; }
  .resume-image { display: block; max-width: 100%; max-height: 70vh; object-fit: contain; border-radius: 10px; background: white; }
  .embedded-photo { max-width: 220px; max-height: 280px; margin-bottom: 12px; }
  .vh h2 { font-size: 26px; margin: 4px 0 2px; }
  .vh-act { gap: 8px; }
  .members { gap: 8px; margin-bottom: 16px; }
  .mini { width: auto; padding: 4px 10px; border-radius: 999px; font-size: 12px; background: var(--chip); }
  .seg { display: inline-flex; border: 1px solid var(--border); border-radius: 10px; overflow: hidden; }
  .seg button { border: 0; background: none; padding: 6px 14px; font-weight: 600; font-size: 13px; cursor: pointer; color: var(--muted); }
  .seg .on { background: var(--chip-on-bg); color: var(--chip-on-ink); }

  /* верхняя панель этапов — как вкладки с подчёркиванием */
  .stages { display: flex; gap: 22px; overflow-x: auto; border-bottom: 1px solid var(--border); margin-bottom: 14px; scrollbar-width: none; }
  .stages button { border: 0; background: none; padding: 10px 0; font-weight: 600; font-size: 14px; color: var(--muted); cursor: pointer; white-space: nowrap; display: inline-flex; align-items: center; gap: 7px; border-bottom: 2px solid transparent; margin-bottom: -1px; }
  .stages button:hover { color: var(--text); }
  .stages button.on { color: var(--text); border-bottom-color: var(--accent); }
  .stages i, .dot { width: 8px; height: 8px; border-radius: 50%; display: inline-block; flex: none; }
  .dot { margin-right: 6px; }
  .stages b { font-size: 12px; color: var(--muted); font-weight: 600; }

  .split { display: grid; grid-template-columns: minmax(280px, 360px) 1fr; gap: 16px; align-items: start; }
  .people { background: var(--card); border: 1px solid var(--border); border-radius: 16px; padding: 8px; display: flex; flex-direction: column; gap: 2px; max-height: calc(100vh - 260px); overflow-y: auto; }
  .prow { display: flex; align-items: center; gap: 12px; text-align: left; border: 0; background: none; padding: 10px; border-radius: 12px; cursor: pointer; width: 100%; font: inherit; color: var(--text); }
  .prow:hover { background: var(--card-2); }
  .prow.on { background: var(--card-2); }
  .pt { display: flex; flex-direction: column; min-width: 0; flex: 1; line-height: 1.3; }
  .pt b { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .pt .muted { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ava { width: 40px; height: 40px; border-radius: 50%; display: grid; place-items: center; font-weight: 700; font-size: 14px; color: #1d1d1f; flex: none; position: relative; overflow: hidden; }
  .avatar-photo { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; object-position: center 25%; }
  .ava.sm { width: 28px; height: 28px; font-size: 11px; }
  .ava.big { width: 96px; height: 96px; border-radius: 20px; font-size: 30px; }
  .late { background: color-mix(in srgb, var(--warn) 22%, transparent); color: var(--warn); font-size: 12px; font-weight: 700; border-radius: 999px; min-width: 22px; height: 22px; display: grid; place-items: center; padding: 0 6px; }
  .late2 { color: var(--warn); font-size: 12px; font-weight: 600; }
  .empty { text-align: center; padding: 28px 0; }

  .detail { background: var(--card); border: 1px solid var(--border); border-radius: 16px; padding: 24px; min-height: 320px; display: flex; flex-direction: column; gap: 18px; }
  .pick { margin: auto; }
  .back { display: none; border: 0; background: none; cursor: pointer; text-align: left; padding: 0; }
  .who2 { display: flex; justify-content: space-between; gap: 16px; align-items: flex-start; }
  .who2 h2 { font-size: 30px; line-height: 1.1; margin-bottom: 14px; }
  dl { display: grid; grid-template-columns: max-content 1fr; gap: 6px 22px; margin: 0; font-size: 15px; }
  dt { color: var(--muted); }
  dd { margin: 0; overflow-wrap: anywhere; }
  .xtra { display: flex; flex-wrap: wrap; gap: 6px; }
  .stage-card { border-left: 4px solid var(--c, var(--accent)); background: var(--stage-bg); border-radius: 4px 12px 12px 4px; padding: 18px 20px; display: flex; flex-direction: column; gap: 14px; }
  .sc-top { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; border-bottom: 1px solid var(--border); padding-bottom: 14px; }
  .sc-name { font-size: 20px; color: color-mix(in srgb, var(--c, var(--accent)) 60%, var(--text)); }
  .btn.go { background: #3cf686; color: #0e2a18; border-color: transparent; }
  .btn.go:hover { background: #2fe178; border-color: transparent; }
  .feed { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 10px; }
  .feed li { display: flex; flex-direction: column; gap: 1px; padding-left: 12px; border-left: 2px solid var(--border); }
  .fd { overflow-wrap: anywhere; }

  /* в режиме доски рабочая область без ограничения ширины */
  :global(.main:has(.board)) { max-width: none; }
  @media (min-width: 1181px) { :global(.main:has(.board)) { padding-bottom: 16px; } }
  .board { display: flex; gap: 12px; overflow-x: auto; overflow-y: hidden; padding-bottom: 10px; min-height: 360px; cursor: grab; scrollbar-color: var(--border) transparent; }
  .board.panning { cursor: grabbing; user-select: none; }
  .col { flex: 0 0 272px; background: var(--card-2); border-radius: 14px; border-top: 3px solid var(--c); padding: 10px 6px 10px 10px; display: flex; flex-direction: column; gap: 8px; min-height: 0; cursor: default; }
  .cards { flex: 1; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 8px; padding-right: 4px; scrollbar-width: thin; scrollbar-color: var(--border) transparent; }
  .col.over { outline: 2px dashed var(--accent); outline-offset: -4px; }
  .colh { display: flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 600; color: var(--text); padding: 2px 2px 4px; }
  .colh b { margin-left: auto; font-size: 12px; color: var(--muted); }
  .kc { background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 10px; display: flex; flex-direction: column; gap: 6px; text-align: left; font: inherit; color: var(--text); cursor: grab; width: 100%; flex: none; }
  .kc:hover { border-color: var(--accent); }
  .kwrap { position: relative; flex: none; }
  .kx { position: absolute; top: 6px; right: 6px; z-index: 1; width: 24px; height: 24px; border-radius: 7px; border: 1px solid var(--border); background: var(--card-2); color: var(--muted);
    font-size: 16px; line-height: 1; cursor: pointer; opacity: 0; transition: opacity .12s; }
  .kwrap:hover .kx, .kx:focus-visible { opacity: 1; }
  .kx:hover { color: var(--bad); border-color: var(--bad); }
  @media (hover: none) { .kx { opacity: 1; } }
  .kc.mine { border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent); }
  .mine-chip { color: var(--accent); border-color: currentColor; }
  .head-sum { display: flex; flex-wrap: wrap; gap: .4rem 1.2rem; align-items: center; margin: .5rem 0; }
  .asks { display: flex; flex-direction: column; gap: .4rem; margin: .5rem 0; }
  .ask-row { display: flex; flex-wrap: wrap; gap: .3rem 1rem; align-items: center; padding: .6rem .9rem; }
  .ask-row.open { border-color: var(--warn, #d97706); }
  .ask-text { flex: 1; min-width: 200px; white-space: pre-wrap; }
  .bad-text { color: var(--bad); }
  .unit-line { margin: 2px 0 0; font-size: 14px; font-weight: 600; }
  .unit-line.missing { color: var(--warn, #d97706); }
  .link-btn { border: 0; background: none; padding: 0 0 0 6px; color: var(--accent); font: inherit; font-size: 13px; font-weight: 400; cursor: pointer; text-decoration: underline; }
  .unit-edit { display: flex; align-items: center; gap: 8px; font-size: 13px; color: var(--muted); margin-top: 4px; }
  .unit-edit select { width: auto; min-width: 260px; }
  .who { display: flex; align-items: center; gap: 8px; }

  @media (max-width: 880px) {
    .split { grid-template-columns: 1fr; }
    .split.has-sel .people { display: none; }
    .split:not(.has-sel) .detail { display: none; }
    .back { display: block; }
    .people { max-height: none; }
    .who2 { flex-direction: column-reverse; }
    .ava.big { width: 64px; height: 64px; font-size: 22px; }
    .board { scroll-snap-type: x mandatory; cursor: auto; }
    .col { flex-basis: 84vw; scroll-snap-align: start; }
  }
  .legacy-note { display: flex; flex-direction: column; gap: 10px; }
</style>
