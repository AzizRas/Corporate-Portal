<script lang="ts">
  // «Мои заявки» (department head) and «Заявки на вакансию» (HR).
  //   head: a new request + the history of their requests (waiting for HR / approved → vacancy / declined with the reason),
  //         and the vacancies HR opened for them without a request (they decide on its candidates).
  //   HR:   requests from heads waiting for HR (approve → the vacancy opens, decline with a reason) + the history.
  // A head does not close, reopen or delete: they ask HR (reopen / resume / delete) and see the answer here;
  // while HR has not decided a request they may edit or withdraw it. HR deletes a request (and its vacancy) at any time.
  import { api, ApiError } from '../lib/api';
  import { app } from '../lib/state.svelte';
  import { notif } from '../lib/notify.svelte';
  import { errText, fmtD, fmtDT, toast } from './store.svelte';
  import { confirmBox } from '../lib/dialog.svelte';
  import Modal from '../components/Modal.svelte';
  import { onHireChange } from './live.svelte';

  let { mode, onnew, oncount, freshSince = '', onedit, onrepeat }: { mode: 'head' | 'hr'; onnew: () => void; oncount?: (n: number) => void; freshSince?: string;
    onedit?: (id: number, data: Record<string, any>) => void; onrepeat?: (data: Record<string, any>) => void } = $props();
  // answered / opened since the head last looked (the tab badge): marked «Новое» and shown first
  const isNew = (at: string | null | undefined) => !!freshSince && !!at && Date.parse(at) >= Date.parse(freshSince);
  const tr = (uz: string, ru: string) => (app.lang === 'uz' ? uz : ru);

  type Req = { id: number; data: { title?: string; quota?: number; salary_range?: string; description?: string; guided?: boolean; opening_reason?: string; reason_note?: string; start_date?: string }; replaces_name?: string | null; status: string; note: string | null;
    created_at: string; decided_at: string | null; requester: string; requester_id: number; decided_by_name: string | null;
    vacancy_id: number | null; vacancy_title: string | null; vacancy_state: string | null; vacancy_close_reason: string | null; vacancy_close_note: string | null; vacancy_closed_at: string | null; vacancy_hired: number | null; vacancy_quota: number | null;
    approval_status: string | null; approval_reviewer: string | null; approval_note: string | null };
  type Opened = { id: number; title: string; state: string; quota: number; created_at: string; opened_by: string };
  let reqs: Req[] = $state([]), opened: Opened[] = $state([]), loaded = $state(false), failed = $state(false);
  let declining = $state(0), reason = $state(''), busy = $state(0);
  type AskKind = 'note' | 'close' | 'hold' | 'reopen' | 'resume' | 'delete';
  type Ask = { id: number; kind: AskKind; text: string; created_at: string; done_at: string | null; outcome: 'done' | 'declined' | null; answer: string | null;
    vacancy_id: number | null; request_id: number | null; author: string; done_by_name: string | null; title: string | null; vacancy_state: string | null };
  let asks: Ask[] = $state([]);
  const openAsks = $derived(asks.filter((a) => !a.done_at));
  const ASK_LABEL: Record<AskKind, [string, string]> = {
    note: ['Rahbar xabari', 'Сообщение руководителя'], close: ['Yopishni so‘ramoqda', 'Просит закрыть'], hold: ['To‘xtatishni so‘ramoqda', 'Просит приостановить'],
    reopen: ['Qayta ochishni so‘ramoqda', 'Просит открыть снова'], resume: ['Davom ettirishni so‘ramoqda', 'Просит возобновить'], delete: ['O‘chirishni so‘ramoqda', 'Просит удалить'],
  };
  const askLabel = (k: AskKind) => tr(...ASK_LABEL[k]);
  // the head's latest ask about this request or its vacancy (shown under it; an open one hides the same button)
  const asksOf = (r: Req) => asks.filter((a) => a.request_id === r.id || (!!r.vacancy_id && a.vacancy_id === r.vacancy_id));
  const asking = (r: Req, k: AskKind) => asksOf(r).some((a) => a.kind === k && !a.done_at);

  export async function load() {
    try {
      const [r, o, a] = await Promise.all([api.get<{ requests: Req[] }>('/api/hire/requests'),
        mode === 'head' ? api.get<{ vacancies: Opened[] }>('/api/hire/requests/opened-for-me') : Promise.resolve({ vacancies: [] }),
        api.get<{ asks: Ask[] }>('/api/hire/asks').catch(() => ({ asks: [] as Ask[] }))]);
      reqs = r.requests.filter((x) => x.data?.guided && (mode === 'hr' || x.requester_id === app.user?.id));
      opened = o.vacancies; asks = a.asks; failed = false;
    } catch { failed = true; } finally { loaded = true; }
  }
  // a new notification (HR decided, a head asked) shows up without a reload
  $effect(() => { void notif.unread; void load(); });
  onHireChange(() => { if (!declining && !answering && !askFor) void load(); });

  const hrWaits = (r: Req) => r.status === 'new' && r.approval_status !== 'pending' && r.approval_status !== 'rejected';
  const waiting = $derived(mode === 'hr' ? reqs.filter(hrWaits) : []);
  const history = $derived(mode === 'hr' ? reqs.filter((r) => !hrWaits(r)) : [...reqs].sort((a, b) => Number(fresh(b)) - Number(fresh(a))));
  const fresh = (r: Req) => isNew(r.decided_at) || isNew(r.vacancy_closed_at);
  // HR's tab badge: requests to decide and asks from heads to handle
  $effect(() => { oncount?.(waiting.length + (mode === 'hr' ? openAsks.length : 0)); });

  // the head's list: groups, and an archive of what ended more than 90 days ago
  type Group = 'all' | 'active' | 'waiting' | 'closed' | 'declined';
  let filter = $state<Group>('all'), showArchive = $state(false);
  const groupOf = (r: Req): Exclude<Group, 'all'> => r.status === 'new' ? 'waiting' : r.status === 'accepted' ? (r.vacancy_state === 'closed' ? 'closed' : 'active') : 'declined';
  const archived = (r: Req) => (groupOf(r) === 'closed' || groupOf(r) === 'declined') && !fresh(r)
    && Date.now() - Date.parse(r.vacancy_closed_at || r.decided_at || r.created_at) > 90 * 864e5;
  const inView = $derived(history.filter((r) => (showArchive || !archived(r)) && (filter === 'all' || groupOf(r) === filter)));
  const archivedN = $derived(history.filter(archived).length);
  const groups = $derived(([['all', tr('Barchasi', 'Все')], ['active', tr('Faol', 'Активные')], ['waiting', tr('HR kutilmoqda', 'Ждут HR')], ['closed', tr('Yopilgan', 'Закрытые')], ['declined', tr('Rad etilgan / qaytarilgan', 'Отклонённые')]] as [Group, string][])
    .map(([id, label]) => ({ id, label, n: history.filter((r) => (showArchive || !archived(r)) && (id === 'all' || groupOf(r) === id)).length })));

  // ask HR (a head): about a vacancy (reopen / resume / delete) or a request without one (delete)
  let askFor = $state<null | { kind: AskKind; vacancyId: number | null; requestId: number | null; title: string }>(null), askText = $state('');
  const askTitle = (k: AskKind) => k === 'reopen' ? tr('Qayta ochishni so‘rash', 'Попросить открыть снова') : k === 'resume' ? tr('Davom ettirishni so‘rash', 'Попросить возобновить')
    : k === 'delete' ? tr('O‘chirishni so‘rash', 'Попросить удалить') : k === 'close' ? tr('Yopishni so‘rash', 'Попросить закрыть') : k === 'hold' ? tr('To‘xtatishni so‘rash', 'Попросить приостановить') : tr('HR’ga yozish', 'Написать HR');
  function openAsk(kind: AskKind, r: Req) { askFor = { kind, vacancyId: r.vacancy_id, requestId: r.vacancy_id ? null : r.id, title: r.vacancy_title || r.data.title || `№${r.id}` }; askText = ''; }
  async function sendAsk(e: Event) {
    e.preventDefault(); const a = askFor; if (!a || busy) return; busy = -1;
    try {
      await api.post(a.vacancyId ? `/api/hire/vacancies/${a.vacancyId}/ask` : `/api/hire/requests/${a.requestId}/ask`, { kind: a.kind, text: askText.trim() });
      askFor = null; toast(tr('So‘rov HR’ga yuborildi.', 'Просьба отправлена HR.'));
    } catch (x) { toast(x instanceof ApiError && x.code === 'already_asked' ? tr('Bu so‘rov allaqachon yuborilgan.', 'Такая просьба уже отправлена.') : errText(x), true); }
    finally { busy = 0; }
    await load();
  }
  async function withdraw(r: Req) {
    if (!await confirmBox(tr(`«${r.data.title}» arizasini qaytarib olasizmi? U tarixda «Qaytarilgan» bo‘lib qoladi.`, `Отозвать заявку «${r.data.title}»? Она останется в истории как «Отозвана».`))) return;
    try { await api.post(`/api/hire/requests/${r.id}/withdraw`, {}); toast(tr('Ariza qaytarib olindi.', 'Заявка отозвана.')); } catch (x) { toast(errText(x), true); }
    await load();
  }

  // HR: delete at any time; act on a head's ask or decline it with an answer
  async function remove(t: { vacancyId: number | null; requestId: number | null; title: string }) {
    if (!await confirmBox(tr(`«${t.title}» o‘chirilsinmi? Vakansiya, ariza va nomzodlarning shu vakansiyadagi yo‘li o‘chadi; nomzodlar bazada qoladi. Bu amalni qaytarib bo‘lmaydi.`,
      `Удалить «${t.title}»? Удалятся вакансия, заявка и путь кандидатов по ней; сами кандидаты останутся в базе. Отменить нельзя.`))) return;
    try { await api.del(t.vacancyId ? `/api/hire/vacancies/${t.vacancyId}` : `/api/hire/requests/${t.requestId}`); toast(tr('O‘chirildi, rahbarga xabar yuborildi.', 'Удалено, руководитель уведомлён.')); }
    catch (x) { toast(errText(x), true); }
    await load();
  }
  async function setState(vid: number, action: 'reopen' | 'resume' | 'hold') {
    try { await api.post(`/api/hire/vacancies/${vid}/state`, { action }); toast(action === 'hold' ? tr('Vakansiya to‘xtatildi.', 'Вакансия приостановлена.') : tr('Vakansiya ochildi, rahbarga xabar berildi.', 'Вакансия открыта, руководитель уведомлён.')); }
    catch (x) { toast(errText(x), true); }
    await load();
  }
  let answering = $state(0), answerText = $state('');
  async function answer(a: Ask, outcome: 'done' | 'declined', e?: Event) {
    e?.preventDefault();
    try { await api.post(`/api/hire/asks/${a.id}/answer`, { outcome, answer: outcome === 'declined' ? answerText.trim() : '' }); answering = 0; answerText = ''; }
    catch (x) { toast(errText(x), true); }
    await load();
  }

  // an approved request shows where its vacancy is now: open, paused or closed (filled or not)
  function reqStatus(r: Req): { cls: string; text: string } {
    if (r.status === 'accepted' && r.vacancy_state === 'closed') return r.vacancy_close_reason === 'filled'
      ? { cls: 'done', text: tr('Vakansiya yopildi — hamma o‘rin to‘ldi', 'Вакансия закрыта — все места заняты') }
      : { cls: 'closed', text: tr('Vakansiya yopildi', 'Вакансия закрыта') };
    if (r.status === 'accepted' && r.vacancy_state === 'hold') return { cls: 'wait', text: tr('Vakansiya to‘xtatilgan', 'Вакансия приостановлена') };
    if (r.status === 'accepted') return { cls: 'ok', text: tr('Tasdiqlandi — vakansiya ochiq', 'Одобрена — вакансия открыта') };
    if (r.status === 'withdrawn') return { cls: 'closed', text: tr('Qaytarib olingan', 'Отозвана') };
    if (r.status === 'declined' || r.approval_status === 'rejected') return { cls: 'bad', text: tr('Rad etildi', 'Отклонена') };
    if (r.approval_status === 'pending') return { cls: 'wait', text: tr('Bo‘lim rahbari tasdig‘ida', 'На согласовании у руководителя') };
    return { cls: 'wait', text: tr('HR qarorini kutmoqda', 'Ждёт решения HR') };
  }
  const why = (r: Req) => r.note || r.approval_note || '';
  const vacState = (s: string | null) => s === 'closed' ? tr('yopilgan', 'закрыта') : s === 'hold' ? tr('to‘xtatilgan', 'приостановлена') : tr('faol', 'активна');

  async function accept(r: Req) {
    busy = r.id;
    try { await api.post(`/api/hire/requests/${r.id}/accept`, {}); toast(tr('Vakansiya ochildi, rahbarga xabar yuborildi.', 'Вакансия открыта, руководитель уведомлён.')); }
    catch (e) { toast(e instanceof ApiError && e.code === 'decided' ? tr('Bu ariza allaqachon ko‘rib chiqilgan.', 'Заявка уже рассмотрена.') : errText(e), true); }
    finally { busy = 0; }
    await load();
  }
  async function decline(e: Event) {
    e.preventDefault(); const id = declining; if (!id || busy) return;
    busy = id;
    try { await api.post(`/api/hire/requests/${id}/decline`, { note: reason.trim() }); declining = 0; reason = ''; toast(tr('Ariza rad etildi, rahbarga sababi yuborildi.', 'Заявка отклонена, руководитель получил причину.')); }
    catch (x) { toast(errText(x), true); } finally { busy = 0; }
    await load();
  }
</script>

<section class="ri">
  <header class="ri-head">
    <div>
      <h1>{mode === 'head' ? tr('Mening arizalarim', 'Мои заявки') : tr('Vakansiya arizalari', 'Заявки на вакансию')}</h1>
      <p class="muted">{mode === 'head'
        ? tr('Yangi xodim kerak bo‘lsa — ariza yarating. HR tasdiqlagach vakansiya ochiladi, nomzodlar bo‘yicha qarorni siz qabul qilasiz.', 'Нужен новый сотрудник — создайте заявку. После одобрения HR откроется вакансия, решения по кандидатам принимаете вы.')
        : tr('Bo‘lim rahbarlarining arizalari. Tasdiqlasangiz vakansiya darhol ochiladi, rad etsangiz rahbar sababini ko‘radi.', 'Заявки руководителей отделов. Одобрите — вакансия откроется сразу; откажете — руководитель увидит причину.')}</p>
    </div>
    <button class="btn grad" onclick={onnew}>+ {mode === 'head' ? tr('Yangi ariza', 'Новая заявка') : tr('Vakansiya yaratish', 'Создать вакансию')}</button>
  </header>

  {#if failed}<p class="alert" role="alert">{tr('Yuklab bo‘lmadi.', 'Не удалось загрузить.')} <button class="btn sm" onclick={load}>{tr('Qayta urinish', 'Повторить')}</button></p>{/if}
  {#if !loaded}<p class="muted">{tr('Yuklanmoqda…', 'Загрузка…')}</p>{:else}

  {#if mode === 'hr'}
    <h2>{tr('Qaroringizni kutmoqda', 'Ждут вашего решения')} <span class="n">{waiting.length}</span></h2>
    {#if !waiting.length}<p class="card muted">{tr('Hozircha yangi arizalar yo‘q.', 'Новых заявок нет.')}</p>{/if}
    {#each waiting as r (r.id)}
      <article class="card item wait-item">
        <div class="top"><b>{r.data.title || '#' + r.id}</b><small class="muted">{fmtD(r.created_at)}</small></div>
        <p class="muted">{tr('Kimdan', 'От')}: <b>{r.requester}</b>{r.data.quota ? ` · ${tr('Soni', 'Количество')}: ${r.data.quota}` : ''}{r.data.salary_range ? ` · ${r.data.salary_range}` : ''}</p>
        {#if r.data.opening_reason || r.data.start_date}<p><b>{tr('Sabab', 'Причина')}:</b> {r.data.opening_reason || '—'}{r.replaces_name ? ` — ${r.replaces_name}` : ''}{r.data.start_date ? ` · ${tr('Kerak', 'Нужен к')}: ${r.data.start_date.split('-').reverse().join('.')}` : ''}</p>{/if}
        {#if r.data.reason_note}<p class="muted">{r.data.reason_note}</p>{/if}
        {#if r.data.description}<p class="pre">{r.data.description}</p>{/if}
        {#if declining === r.id}
          <form class="row wrap" onsubmit={decline}>
            <input class="grow" required maxlength="500" placeholder={tr('Rad etish sababi', 'Причина отказа')} bind:value={reason} />
            <button class="btn danger" disabled={busy === r.id}>{tr('Rad etish', 'Отклонить')}</button>
            <button type="button" class="btn" onclick={() => (declining = 0)}>{tr('Bekor qilish', 'Отмена')}</button>
          </form>
        {:else}
          <div class="row wrap">
            <button class="btn grad" disabled={busy === r.id} onclick={() => accept(r)}>{tr('Tasdiqlash va vakansiyani ochish', 'Одобрить и открыть вакансию')}</button>
            <button class="btn" onclick={() => { declining = r.id; reason = ''; }}>{tr('Rad etish', 'Отклонить')}</button>
          </div>
        {/if}
      </article>
    {/each}

    <h2>{tr('Rahbarlar so‘rovlari', 'Просьбы руководителей')} <span class="n">{openAsks.length}</span></h2>
    {#if !openAsks.length}<p class="card muted">{tr('Ochiq so‘rovlar yo‘q.', 'Открытых просьб нет.')}</p>{/if}
    {#each openAsks as a (a.id)}
      <article class="card item ask-item">
        <div class="top"><b>{askLabel(a.kind)}: {a.title || '—'}</b><small class="muted">{a.author} · {fmtDT(a.created_at)}</small></div>
        <p class="pre">{a.text}</p>
        {#if answering === a.id}
          <form class="row wrap" onsubmit={(e) => answer(a, 'declined', e)}>
            <input class="grow" required minlength="3" maxlength="1000" placeholder={tr('Rahbarga javob: nega yo‘q', 'Ответ руководителю: почему нет')} bind:value={answerText} />
            <button class="btn danger">{tr('Rad etish', 'Отклонить')}</button>
            <button type="button" class="btn" onclick={() => (answering = 0)}>{tr('Bekor qilish', 'Отмена')}</button>
          </form>
        {:else}
          <div class="row wrap">
            {#if a.kind === 'reopen' && a.vacancy_state === 'closed' && a.vacancy_id}<button class="btn grad" onclick={() => setState(a.vacancy_id!, 'reopen')}>{tr('Qayta ochish', 'Открыть снова')}</button>{/if}
            {#if a.kind === 'resume' && a.vacancy_state === 'hold' && a.vacancy_id}<button class="btn grad" onclick={() => setState(a.vacancy_id!, 'resume')}>{tr('Davom ettirish', 'Возобновить')}</button>{/if}
            {#if a.kind === 'hold' && a.vacancy_state === 'open' && a.vacancy_id}<button class="btn grad" onclick={() => setState(a.vacancy_id!, 'hold')}>{tr('To‘xtatish', 'Приостановить')}</button>{/if}
            {#if a.kind === 'delete'}<button class="btn danger" onclick={() => remove({ vacancyId: a.vacancy_id, requestId: a.request_id, title: a.title || '' })}>{tr('O‘chirish', 'Удалить')}</button>{/if}
            {#if a.vacancy_id && (a.kind === 'close' || a.kind === 'note')}<a class="btn sm" href={`#/team/hire?tab=vacancies&open=${a.vacancy_id}`}>{a.kind === 'close' ? tr('Vakansiyani ochib yopish', 'Открыть вакансию и закрыть') : tr('Vakansiyani ochish', 'Открыть вакансию')}</a>{/if}
            {#if a.kind === 'note'}<button class="btn" onclick={() => answer(a, 'done')}>{tr('Bajarildi', 'Готово')}</button>{/if}
            <button class="btn" onclick={() => { answering = a.id; answerText = ''; }}>{tr('Rad etish', 'Отклонить')}</button>
          </div>
        {/if}
      </article>
    {/each}
  {/if}

  {#if mode === 'head' && opened.length}
    <h2>{tr('HR siz uchun ochgan vakansiyalar', 'Вакансии, открытые HR для вас')}</h2>
    {#each opened as v (v.id)}
      <article class="card item note-item" class:fresh={isNew(v.created_at)}>
        <div class="top"><b>{v.title}{#if isNew(v.created_at)} <span class="new">{tr('Yangi', 'Новое')}</span>{/if}</b><small class="muted">{fmtD(v.created_at)}</small></div>
        <p class="muted">{tr('Ochdi', 'Открыл(а)')}: {v.opened_by} · {tr('Soni', 'Количество')}: {v.quota} · {vacState(v.state)}</p>
        <p>{tr('Bu vakansiya nomzodlari bo‘yicha qarorni siz qabul qilasiz — ular «Mening qarorlarim»da paydo bo‘ladi.', 'Решения по кандидатам этой вакансии принимаете вы — они появятся в «Мои решения».')}</p>
        <a class="btn sm" href={`#/team/hire?tab=vacancies&open=${v.id}`}>{tr('Vakansiyani ochish', 'Открыть вакансию')}</a>
      </article>
    {/each}
  {/if}

  <h2>{mode === 'head' ? tr('Arizalar tarixi', 'История заявок') : tr('Tarix', 'История')}</h2>
  {#if mode === 'head' && history.length}
    <div class="row wrap filters" role="group" aria-label={tr('Filtr', 'Фильтр')}>
      {#each groups as g (g.id)}<button class="btn sm" class:grad={filter === g.id} aria-pressed={filter === g.id} onclick={() => (filter = g.id)}>{g.label} ({g.n})</button>{/each}
      {#if archivedN}<button class="btn sm link" onclick={() => (showArchive = !showArchive)}>{showArchive ? tr('Arxivni yashirish', 'Скрыть архив') : tr(`Arxivni ko‘rsatish (${archivedN})`, `Показать архив (${archivedN})`)}</button>{/if}
    </div>
  {/if}
  {#if !history.length}<p class="card muted">{mode === 'head' ? tr('Siz hali ariza yaratmagansiz.', 'Вы ещё не создавали заявок.') : tr('Tarix bo‘sh.', 'История пуста.')}</p>
  {:else if mode === 'head' && !inView.length}<p class="card muted">{tr('Bu bo‘limda ariza yo‘q.', 'Здесь заявок нет.')}</p>{/if}
  {#each mode === 'head' ? inView : history as r (r.id)}
    {@const s = reqStatus(r)}
    <article class="card item" class:fresh={mode === 'head' && fresh(r)}>
      <div class="top"><b>{r.data.title || '#' + r.id}{#if mode === 'head' && fresh(r)} <span class="new">{tr('Yangi', 'Новое')}</span>{/if}</b><span class="st {s.cls}">{s.text}</span></div>
      <p class="muted">{mode === 'hr' ? `${tr('Kimdan', 'От')}: ${r.requester} · ` : ''}{tr('Yaratilgan', 'Создана')}: {fmtD(r.created_at)}{r.data.quota ? ` · ${tr('Soni', 'Количество')}: ${r.data.quota}` : ''}{r.decided_at ? ` · ${tr('Qaror', 'Решение')}: ${fmtD(r.decided_at)}${r.decided_by_name ? ` (${r.decided_by_name})` : ''}` : ''}</p>
      {#if r.status === 'accepted' && r.vacancy_state === 'closed'}<p class="reason closed-why"><b>{tr('Yopildi', 'Закрыта')}{r.vacancy_closed_at ? ` ${fmtD(r.vacancy_closed_at)}` : ''}:</b> {r.vacancy_close_reason === 'filled' ? tr('kerakli odamlar topildi', 'нужные люди найдены') : (r.vacancy_close_note || tr('sabab ko‘rsatilmagan', 'причина не указана'))}</p>{/if}
      {#if s.cls === 'bad' && why(r)}<p class="reason"><b>{tr('Sabab', 'Причина')}:</b> {why(r)}</p>{/if}
      {#if r.status === 'accepted' && r.vacancy_id}<p class="muted">{tr('Vakansiya', 'Вакансия')}: <a href={`#/team/hire?tab=vacancies&open=${r.vacancy_id}`}>{r.vacancy_title || r.data.title}</a> · {vacState(r.vacancy_state)}{r.vacancy_quota ? ` · ${tr('qabul qilindi', 'принято')} ${r.vacancy_hired ?? 0}/${r.vacancy_quota}` : ''}</p>{/if}
      {#if mode === 'head'}
        {#each asksOf(r).filter((a) => !a.done_at || a.outcome === 'declined').slice(0, 2) as a (a.id)}
          <p class="ask-line" class:declined={a.outcome === 'declined'}>{askTitle(a.kind)}: {a.done_at ? tr(`HR rad etdi — ${a.answer ?? ''}`, `HR отказал — ${a.answer ?? ''}`) : tr('yuborildi, HR javobini kutmoqda', 'отправлено, ждёт ответа HR')}</p>
        {/each}
        <div class="row wrap acts">
          {#if r.status === 'new'}
            {#if onedit}<button class="btn sm" onclick={() => onedit(r.id, r.data)}>{tr('O‘zgartirish', 'Изменить')}</button>{/if}
            <button class="btn sm" onclick={() => withdraw(r)}>{tr('Qaytarib olish', 'Отозвать')}</button>
          {:else if r.status === 'declined' || r.status === 'withdrawn'}
            {#if onrepeat}<button class="btn sm" onclick={() => onrepeat(r.data)}>{tr('Qayta yuborish', 'Подать снова')}</button>{/if}
          {:else if r.vacancy_id && r.vacancy_state === 'closed'}
            {#if !asking(r, 'reopen')}<button class="btn sm" onclick={() => openAsk('reopen', r)}>{askTitle('reopen')}</button>{/if}
            {#if onrepeat}<button class="btn sm" onclick={() => onrepeat(r.data)}>{tr('Arizani takrorlash', 'Повторить заявку')}</button>{/if}
          {:else if r.vacancy_id && r.vacancy_state === 'hold' && !asking(r, 'resume')}
            <button class="btn sm" onclick={() => openAsk('resume', r)}>{askTitle('resume')}</button>
          {/if}
          {#if r.status !== 'new' && !asking(r, 'delete')}<button class="btn sm danger-ghost" onclick={() => openAsk('delete', r)}>{askTitle('delete')}</button>{/if}
        </div>
      {:else}
        <div class="row wrap acts"><button class="btn sm danger-ghost" onclick={() => remove({ vacancyId: r.vacancy_id, requestId: r.id, title: r.data.title || `№${r.id}` })}>{tr('O‘chirish', 'Удалить')}</button></div>
      {/if}
    </article>
  {/each}
  {/if}
</section>

{#if askFor}
  <Modal onclose={() => (askFor = null)}>
    <form class="stack" onsubmit={sendAsk}>
      <h2>{askTitle(askFor.kind)}: {askFor.title}</h2>
      <p class="muted">{askFor.kind === 'delete' ? tr('O‘chirishni HR qiladi. Nega kerakligini yozing — HR rozi bo‘lmasa, javobini shu yerda ko‘rasiz.', 'Удаляет HR. Напишите, зачем, — если HR не согласится, ответ появится здесь.')
        : tr('So‘rov HR’ga boradi; HR bajarganda shu yerda ko‘rinadi.', 'Просьба уйдёт HR; когда HR выполнит её, это будет видно здесь.')}</p>
      <textarea bind:value={askText} required minlength="3" maxlength="1000" rows="4" aria-label={tr('Sabab', 'Причина')}
        placeholder={askFor.kind === 'delete' ? tr('Masalan: ariza xato yaratilgan', 'Например: заявка создана по ошибке') : askFor.kind === 'reopen' ? tr('Masalan: yana odam kerak bo‘ldi', 'Например: снова нужен человек') : tr('Sabab', 'Причина')}></textarea>
      <div class="row"><button class="btn grad" disabled={busy === -1}>{tr('Yuborish', 'Отправить')}</button><button type="button" class="btn" onclick={() => (askFor = null)}>{tr('Bekor qilish', 'Отмена')}</button></div>
    </form>
  </Modal>
{/if}

<style>
  .ri { display: flex; flex-direction: column; gap: .75rem; padding: 1.5rem 0; }
  .ri-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 1rem; flex-wrap: wrap; }
  .ri-head h1 { margin: 0 0 .25rem; }
  h2 { margin: 1rem 0 .25rem; font-size: 1.05rem; display: flex; align-items: center; gap: .5rem; }
  .n { min-width: 1.6em; padding: 0 .45em; border-radius: 999px; background: var(--bad); color: #fff; font-size: .8em; text-align: center; }
  .item { display: flex; flex-direction: column; gap: .4rem; }
  .item p { margin: 0; }
  .item > a.btn { align-self: flex-start; }
  .top { display: flex; justify-content: space-between; gap: 1rem; align-items: baseline; flex-wrap: wrap; }
  .wait-item { border-color: color-mix(in srgb, var(--bad) 55%, var(--border)); }
  .note-item { border-color: color-mix(in srgb, var(--accent) 55%, var(--border)); }
  .st { font-size: .85em; padding: .15em .6em; border-radius: 999px; border: 1px solid var(--border); }
  .st.ok { color: var(--ok, #16a34a); border-color: currentColor; }
  .st.bad { color: var(--bad); border-color: currentColor; }
  .st.wait { color: var(--warn, #d97706); border-color: currentColor; }
  .st.done { color: var(--muted); border-color: currentColor; }
  .st.closed { color: var(--muted); border-color: currentColor; }
  .closed-why { background: color-mix(in srgb, var(--muted) 12%, transparent); }
  .reason { padding: .5rem .75rem; border-radius: 10px; background: color-mix(in srgb, var(--bad) 10%, transparent); }
  .pre { white-space: pre-wrap; }
  .fresh { box-shadow: 0 0 0 2px var(--accent); }
  .new { margin-left: .4rem; padding: .05em .5em; border-radius: 999px; background: var(--accent); color: var(--grad-ink); font-size: .75em; font-weight: 600; vertical-align: middle; }
  .grow { flex: 1; min-width: 220px; }
  .filters { gap: .4rem; }
  .acts { gap: .4rem; margin-top: .2rem; }
  .danger-ghost { color: var(--bad); }
  .link { background: none; border: none; text-decoration: underline; color: var(--muted); }
  .ask-item { border-color: color-mix(in srgb, var(--warn, #d97706) 55%, var(--border)); }
  .ask-line { font-size: .9em; color: var(--warn, #d97706); }
  .ask-line.declined { color: var(--bad); }

</style>
