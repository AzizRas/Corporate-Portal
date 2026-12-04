<script lang="ts">
  import { onMount } from 'svelte';
  import { api, ApiError } from '../lib/api';
  import { app } from '../lib/state.svelte';
  import { errText, fmtDT, fullName, hs, ht } from './store.svelte';
  import { onHireChange } from './live.svelte';

  type Candidate = {
    id: number; applicant_id: number; vacancy_id: number; title: string; first_name: string; last_name: string;
    phone: string; email: string; has_resume: boolean; guided: boolean; flow_step: string; status_id: number;
    stage_type: string; queue_date: string | null; status_changed_at: string; max_days: number | null;
    head_ids: number[]; created_at: string; phone_summary: string; approval_summary: string; decision_reason: string;
    bucket: Exclude<Group, 'all'>; due_at: string | null; waiting_on: string | null; completed_interview: boolean;
    meeting: Meeting | null; outcomes: { id: number; starts_at: string; outcome: string }[];
  };
  type Meeting = { id: number; pipeline_id: number; starts_at: string; status: string; kind: string; first_name: string; last_name: string; outcome?: string };
  type Vacancy = { id: number; title: string; hh_url: string | null };
  type Request = { id: number; data: { title?: string; guided?: boolean }; status: string; approval_status: string; approval_reviewer?: string; approval_note?: string };
  type Group = 'all' | 'overdue' | 'today' | 'new' | 'review' | 'work' | 'waiting' | 'later';
  type Row = { candidate: Candidate; group: Exclude<Group, 'all'>; meeting?: Meeting; completedInterview: boolean };
  type QueueData = { pipelines: Candidate[]; counts: Record<Exclude<Group, 'all'>, number>; total: number; next_offset: number | null; vacancies: Vacancy[]; today: string };
  const PAGE = 50;
  let { vacancyId = $bindable(0), onaction, onadd, onrequest, onrequests }: {
    vacancyId?: number; onaction: (kind: string, item: any) => void; onadd: (vacancy: number) => void; onrequest: () => void; onrequests: () => void;
  } = $props();

  const tr = (uz: string, ru: string) => app.lang === 'uz' ? uz : ru;
  let data = $state<QueueData | null>(null), loadingMore = $state(false);
  let requests = $state<Request[]>([]);
  let selectedId = $state(0), group = $state<Group>('all');
  let detail = $state<any>(null), detailError = $state(''), error = $state(''), feedback = $state(''), detailVersion = $state(0);
  let busy = $state(false), editingLink = $state(false), postingLink = $state(''), choosingUpload = $state(false);
  let editingContact = $state(0), contact = $state({ first_name: '', last_name: '', phone: '', email: '' });
  let loadNumber = 0;
  const vacancies = $derived(data?.vacancies ?? []);
  const vacancy = $derived(vacancies.find(v => v.id === vacancyId));
  // a department head asked to open a vacancy and only HR can approve it: not hidden in the collapsed list below
  const hrRequests = $derived(requests.filter((r: any) => r.data.guided && r.status === 'new' && (!r.approval_status || r.approval_status === 'approved' || r.approval_status === 'unassigned')));
  const pendingRequests = $derived(requests.filter(r => r.data.guided && r.status === 'new' && r.approval_status !== 'rejected'));
  const rejectedRequests = $derived(requests.filter(r => r.data.guided && r.approval_status === 'rejected'));
  const buckets = $derived([
    { key: 'all', title: tr('Barchasi', 'Все') }, { key: 'overdue', title: tr('Muddati o‘tgan', 'Просрочено') }, { key: 'today', title: tr('Bugun', 'Сегодня') },
    { key: 'new', title: tr('Yangi', 'Новые') }, { key: 'review', title: tr('Tekshirish kerak', 'Проверить') },
    { key: 'waiting', title: tr('Kutilmoqda', 'Ожидают') }, { key: 'later', title: tr('Keyinga qoldirilgan', 'Отложены') },
  ] as const);

  // grouping, order and paging are done by the server (GET /api/hire/queue)
  const rows = $derived((data?.pipelines ?? []).map((candidate): Row => ({
    candidate, group: candidate.bucket, meeting: candidate.meeting ?? undefined, completedInterview: candidate.completed_interview,
  })));
  const countOf = (key: Group) => !data ? 0 : key === 'all' ? data.total : data.counts[key] ?? 0;
  const visible = $derived(rows);
  const selected = $derived(visible.find(row => row.candidate.id === selectedId));
  const resume = $derived(detail?.resumes?.[0]);
  const photo = $derived(resume && ['application/pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.oasis.opendocument.text'].includes(resume.mime)
    ? '/api/hire/resumes/' + resume.id + '/photo' : '');

  function setGroup(next: Group) { group = next; selectedId = 0; editingContact = 0; feedback = ''; void refresh(); }
  function startUpload() {
    if (!vacancyId && vacancies.length > 1) { choosingUpload = true; return; }
    vacancyId ||= vacancies[0]?.id ?? 0;
    if (!vacancyId) return;
    choosingUpload = false;
    setGroup('all');
    onadd(vacancyId);
  }

  const queueUrl = (offset: number, limit: number) => {
    const params = new URLSearchParams({ limit: String(limit), offset: String(offset) });
    if (vacancyId) params.set('vacancy', String(vacancyId));
    if (group !== 'all') params.set('bucket', group);
    return '/api/hire/queue?' + params;
  };
  /** Reload what is on screen (at least one page, as many rows as already loaded, so the list does not jump). */
  export async function refresh(advance = false, reloadDetail = false) {
    const request = ++loadNumber;
    const before = visible.map(row => row.candidate.id);
    const current = selectedId;
    try {
      const limit = Math.min(200, Math.max(PAGE, data?.pipelines.length ?? 0));
      const [queue, approvals] = await Promise.all([api.get<QueueData>(queueUrl(0, limit)), api.get('/api/hire/requests')]);
      if (request !== loadNumber) return;
      data = queue;
      requests = approvals.requests;
      if (vacancyId && !vacancies.some(v => v.id === vacancyId)) vacancyId = 0;
      if (advance && selectedId === current) {
        const possible = new Set(visible.map(row => row.candidate.id));
        selectedId = before.slice(before.indexOf(current) + 1).find(id => possible.has(id)) ?? 0;
        feedback = tr('Saqlandi', 'Сохранено');
      }
      if (reloadDetail && selectedId === current && !advance) detailVersion += 1;
      error = '';
    } catch (e) { if (request === loadNumber) error = errText(e); }
  }

  async function loadMore() {
    if (!data?.next_offset || loadingMore) return;
    loadingMore = true;
    const request = loadNumber;
    try {
      const page = await api.get<QueueData>(queueUrl(data.next_offset, PAGE));
      if (request !== loadNumber || !data) return;
      const seen = new Set(data.pipelines.map(p => p.id));
      data = { ...page, pipelines: [...data.pipelines, ...page.pipelines.filter(p => !seen.has(p.id))] };
    } catch (e) { error = errText(e); }
    finally { loadingMore = false; }
  }

  onMount(() => {
    void refresh();
    const timer = setInterval(() => { if (!busy) void refresh(); }, 60_000);
    return () => clearInterval(timer);
  });
  onHireChange(() => { if (!busy) void refresh(); });

  $effect(() => {
    const id = selected?.candidate.applicant_id;
    void detailVersion;
    detail = null;
    detailError = '';
    if (!id) return;
    let active = true;
    api.get('/api/hire/applicants/' + id).then(result => { if (active) detail = result; })
      .catch(e => { if (active) detailError = errText(e); });
    return () => { active = false; };
  });

  async function snooze(p: Candidate, postpone: boolean) {
    busy = true;
    try {
      await api.patch('/api/hire/workflow/' + p.id + '/snooze', { snooze: postpone });
      await refresh(postpone);
    } catch (e) { error = errText(e); }
    finally { busy = false; }
  }

  async function saveLink(e: SubmitEvent) {
    e.preventDefault();
    busy = true;
    try {
      await api.patch('/api/hire/vacancies/' + vacancyId + '/posting-link', { url: postingLink });
      editingLink = false;
      await refresh();
    } catch (e) {
      error = e instanceof ApiError && e.code === 'invalid_posting_link'
        ? tr('hh.uz e’lonining to‘liq havolasini kiriting.', 'Введите полную ссылку на объявление hh.uz.') : errText(e);
    } finally { busy = false; }
  }

  function editContact(p: Candidate) {
    contact = { first_name: p.first_name, last_name: p.last_name, phone: p.phone, email: p.email };
    editingContact = p.id;
  }

  async function saveContact(e: SubmitEvent, p: Candidate) {
    e.preventDefault();
    if (busy) return;
    busy = true;
    try {
      await api.patch('/api/hire/applicants/' + p.applicant_id, contact);
      editingContact = 0;
      await refresh(false, true);
    } catch (e) { error = errText(e); }
    finally { busy = false; }
  }

  async function uploadResume(p: Candidate, file: File | undefined) {
    if (!file || busy) return;
    busy = true;
    try {
      const form = new FormData(); form.append('file', file);
      await api.upload('/api/hire/applicants/' + p.applicant_id + '/resume', form);
      await refresh(false, true);
    } catch (e) { error = errText(e); }
    finally { busy = false; }
  }

  function actionLabel(row: Row) {
    const p = row.candidate;
    if (row.meeting) return tr('Suhbat', 'Собеседование');
    if (p.guided && p.flow_step === 'review') return tr('Rezyume rahbarda', 'Резюме у руководителя');
    if (p.guided && p.flow_step === 'decision') return tr('Rahbar qarori', 'Решение руководителя');
    if (p.guided && p.flow_step === 'ready') return tr('Rasmiylashtirish', 'Оформление');
    if (p.guided && p.flow_step === 'approved') return tr('Ishga chiqish sanasi', 'Дата выхода');
    if (row.group === 'review') return tr('Rezyume va aloqa', 'Резюме и контакты');
    if (p.guided) {
      if (p.flow_step === 'resume') return tr('Rezyumeni ko‘rish', 'Просмотр резюме');
      if (p.flow_step === 'phone') return tr('Qo‘ng‘iroq', 'Звонок');
      if (p.flow_step === 'interview') return row.completedInterview ? tr('Qarorga yuborish', 'Передать на решение') : tr('Suhbat belgilash', 'Назначить собеседование');
    }
    const stage = hs.meta?.statuses.find(s => s.id === p.status_id);
    return (app.lang === 'uz' && stage?.name_uz) || stage?.name || tr('Nomzod', 'Кандидат');
  }
  /** Whole days from today to the deadline in Tashkent time: negative — late. */
  const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tashkent' });
  const daysTo = (iso: string) => Math.round((Date.parse(dayFmt.format(new Date(iso))) - Date.parse(data?.today ?? dayFmt.format(new Date()))) / 86_400_000);
  function dueReason(row: Row) {
    const p = row.candidate;
    if (row.meeting && row.group === 'today') return tr('Suhbat vaqti keldi', 'Время собеседования');
    if (row.group === 'overdue') {
      const late = p.due_at ? -daysTo(p.due_at) : 0;
      return late > 0 ? tr(`${late} kun kechikdi`, `Опоздание ${late} дн.`) : tr('Bosqich muddati o‘tdi', 'Срок этапа истёк');
    }
    if (row.group === 'today') return tr('Muddat bugun', 'Срок сегодня');
    if (p.due_at && ['new', 'work'].includes(row.group)) { const left = daysTo(p.due_at); return tr(`${left} kun qoldi`, `Осталось ${left} дн.`); }
    if (row.group === 'review') {
      if (!p.has_resume) return tr('Rezyume yo‘q', 'Нет резюме');
      return tr('Aloqa ma’lumoti yo‘q', 'Нет контактов');
    }
    return '';
  }
</script>

<section class="queue">
  <header class="queue-head">
    <h1>{tr('Yollash navbati', 'Очередь подбора')}</h1>
    <div class="buttons">
      <button class="btn" onclick={onrequest}>{tr('Yangi ariza', 'Новая заявка')}</button>
      <button class="btn grad" disabled={!vacancies.length} onclick={startUpload}>
        {tr('Rezyumelarni yuklash', 'Загрузить резюме')}
      </button>
    </div>
  </header>
  {#if error}<p class="alert" role="alert">{error} <button class="btn sm" onclick={() => refresh()}>{tr('Qayta urinish', 'Повторить')}</button></p>{/if}
  {#if feedback}<p class="sr" role="status">{feedback}</p>{/if}
  {#if data}
    <div class="controls">
      <label class="f">{tr('Vakansiya', 'Вакансия')}
        <select bind:value={vacancyId} onchange={() => { selectedId = 0; editingLink = false; void refresh(); }}>
          <option value={0}>{tr('Barcha vakansiyalar', 'Все вакансии')}</option>
          {#each vacancies as v (v.id)}<option value={v.id}>{v.title}</option>{/each}
        </select>
      </label>
      {#if choosingUpload}<button class="btn grad" disabled={!vacancyId} onclick={startUpload}>{tr('Shu vakansiyaga yuklash', 'Загрузить в выбранную вакансию')}</button>{/if}
      {#if vacancy && !editingLink}
        <div class="buttons">
          {#if vacancy.hh_url}<a class="btn sm" href={vacancy.hh_url} target="_blank" rel="noopener noreferrer">{tr('hh.uz e’loni', 'Объявление на hh.uz')} ↗</a>{/if}
          <button class="btn sm" onclick={() => { postingLink = vacancy?.hh_url ?? ''; editingLink = true; }}>{vacancy.hh_url ? tr('Havolani tahrirlash', 'Изменить ссылку') : tr('hh.uz havolasini qo‘shish', 'Добавить ссылку hh.uz')}</button>
        </div>
      {/if}
    </div>
    {#if editingLink && vacancy}
      <form class="controls" onsubmit={saveLink}>
        <label class="f">{tr('hh.uz e’loni havolasi', 'Ссылка на объявление hh.uz')}<input type="url" bind:value={postingLink} placeholder="https://hh.uz/vacancy/…" /></label>
        <button class="btn grad" disabled={busy}>{tr('Saqlash', 'Сохранить')}</button>
        <button type="button" class="btn" onclick={() => editingLink = false}>{tr('Bekor qilish', 'Отмена')}</button>
      </form>
    {/if}
    {#if !vacancyId && hrRequests.length}
      <section class="card req-alert" role="status">
        <b>{tr('Bo‘lim rahbarlari vakansiya ochishni so‘ramoqda', 'Руководители просят открыть вакансию')}: {hrRequests.length}</b>
        <ul>{#each hrRequests.slice(0, 5) as r (r.id)}<li>{r.data.title || '#' + r.id}{(r as any).requester ? ` · ${(r as any).requester}` : ''}</li>{/each}</ul>
        <button class="btn sm grad" onclick={onrequests}>{tr('Ko‘rib chiqish', 'Рассмотреть')}</button>
      </section>
    {/if}
    {#if !vacancyId && (pendingRequests.length || rejectedRequests.length)}
      <details class="approvals">
        <summary>{tr('Vakansiya arizalari', 'Заявки на вакансии')} · {pendingRequests.length} {tr('kutilmoqda', 'ожидают')} · {rejectedRequests.length} {tr('rad etilgan', 'отклонено')}</summary>
        {#each [...pendingRequests, ...rejectedRequests] as r (r.id)}
          <p><strong>{r.data.title || '#' + r.id}</strong> · {r.approval_status === 'rejected' ? tr('Rad etildi', 'Отклонена') : r.approval_status === 'pending' ? tr('Tasdiq kutilmoqda', 'На согласовании') : tr('HR ko‘rib chiqadi', 'На рассмотрении HR')}
            {#if r.approval_reviewer} · {r.approval_reviewer}{/if}{#if r.approval_note}<br />{r.approval_note}{/if}</p>
        {/each}
        <button class="btn sm" onclick={onrequests}>{tr('Arizalarni ochish', 'Открыть заявки')}</button>
      </details>
    {/if}
    <nav class="queue-filters" aria-label={tr('Navbat holati', 'Статус в очереди')}>
      {#each buckets as bucket (bucket.key)}
        <button class="btn sm" class:current={group === bucket.key} aria-pressed={group === bucket.key} onclick={() => setGroup(bucket.key)}>
          {bucket.title} <span>{countOf(bucket.key)}</span>
        </button>
      {/each}
    </nav>
    <div class="queue-body" class:split={!!selected}>
      <ul class="queue-list">
        {#each visible as row (row.candidate.id)}
          <li><button class="queue-row" class:current={selectedId === row.candidate.id} aria-pressed={selectedId === row.candidate.id} onclick={() => { selectedId = row.candidate.id; editingContact = 0; feedback = ''; }}>
            <span><strong>{fullName(row.candidate)}</strong><small>{row.candidate.title}</small></span>
            <span class="queue-next">{actionLabel(row)}{#if dueReason(row)}<small class:late={row.group === 'overdue'}>{dueReason(row)}</small>{/if}{#if row.meeting}<small>{fmtDT(row.meeting.starts_at)}</small>{/if}</span>
          </button></li>
        {:else}
          <li class="queue-empty">{tr('Bu navbatda hozircha ish yo‘q.', 'В этой очереди пока нет задач.')}</li>
        {/each}
        {#if data.next_offset}<li><button class="btn sm more" disabled={loadingMore} onclick={loadMore}>{loadingMore ? tr('Yuklanmoqda…', 'Загрузка…') : tr('Yana ko‘rsatish', 'Показать ещё')}</button></li>{/if}
      </ul>
      {#if selected}
        {@const p = selected.candidate}
        <section class="candidate-panel" aria-label={tr('Nomzod tafsilotlari', 'Карточка кандидата')}>
          <header class="panel-head">
            {#if photo}{#key photo}<img class="portrait" src={photo} alt="" onerror={e => e.currentTarget.hidden = true} />{/key}{/if}
            <div><h2>{fullName(p)}</h2><p class="muted">{p.title} · {actionLabel(selected)}</p></div>
            <button class="btn sm" onclick={() => selectedId = 0}>{tr('Yopish', 'Закрыть')}</button>
          </header>
          <div class="contacts">
            {#if p.phone}<a href={'tel:' + p.phone}>{p.phone}</a>{/if}
            {#if p.email}<a href={'mailto:' + p.email}>{p.email}</a>{/if}
            {#if !p.phone && !p.email}<span class="muted">{tr('Aloqa ma’lumoti kiritilmagan', 'Контакты не указаны')}</span>{/if}
            <button class="btn sm" disabled={busy} onclick={() => editContact(p)}>{tr('Kontaktlarni tahrirlash', 'Изменить контакты')}</button>
          </div>
          {#if editingContact === p.id}
            <form class="stack" onsubmit={e => saveContact(e,p)}>
              <div class="controls">
                <label class="f">{ht('hFirst')}<input bind:value={contact.first_name} required maxlength="80" /></label>
                <label class="f">{ht('hLast')}<input bind:value={contact.last_name} maxlength="80" /></label>
                <label class="f">{ht('hPhone')}<input type="tel" bind:value={contact.phone} /></label>
                <label class="f">Email<input type="email" bind:value={contact.email} /></label>
              </div>
              <div class="buttons"><button class="btn grad sm" disabled={busy}>{tr('Saqlash', 'Сохранить')}</button><button type="button" class="btn sm" disabled={busy} onclick={() => editingContact = 0}>{tr('Bekor qilish', 'Отмена')}</button></div>
            </form>
          {/if}
          <div class="buttons">
            {#if selected.meeting}
              <button class="btn grad" onclick={() => onaction('done', selected?.meeting)}>{tr('Suhbat natijasi', 'Итог встречи')}</button>
              <button class="btn" onclick={() => onaction('reschedule', selected?.meeting)}>{tr('Vaqtini o‘zgartirish', 'Перенести')}</button>
              <button class="btn" onclick={() => onaction('cancel', selected?.meeting)}>{tr('Bekor qilish', 'Отменить встречу')}</button>
            {:else if p.guided}
              {#if p.flow_step === 'resume'}<button class="btn grad" onclick={() => onaction('call_result', p)}>{tr('Qo‘ng‘iroq natijasi', 'Итог звонка')}</button>{/if}
              {#if p.flow_step === 'phone'}
                <button class="btn grad" onclick={() => onaction('phone', p)}>{tr('Qo‘ng‘iroq natijasi', 'Итог звонка')}</button>
                <button class="btn" onclick={() => onaction('schedule', p)}>{tr('Qo‘ng‘iroq belgilash', 'Назначить звонок')}</button>
              {/if}
              {#if p.flow_step === 'interview'}
                {#if selected.completedInterview && p.head_ids.length && p.head_ids[0] !== app.user?.id}<button class="btn grad" onclick={() => onaction('approval', p)}>{tr('Bo‘lim boshlig‘iga yuborish', 'Передать руководителю')}</button>{/if}
                <button class="btn" onclick={() => onaction('schedule', p)}>{tr('Suhbat belgilash', 'Назначить собеседование')}</button>
              {/if}
              {#if p.flow_step === 'approved'}<button class="btn grad" onclick={() => onaction('start', p)}>{tr('Ishga chiqish sanasini belgilash', 'Назначить дату выхода')}</button>{/if}
              {#if ['resume', 'phone', 'interview'].includes(p.flow_step)}<button class="btn" onclick={() => onaction('reject', p)}>{tr('Rad etish', 'Отклонить')}</button>{/if}
            {:else}
              <button class="btn grad" onclick={() => onaction('move', p)}>{tr('Bosqich va natija', 'Этап и результат')}</button>
              <button class="btn" onclick={() => onaction('schedule', p)}>{tr('Suhbat belgilash', 'Назначить собеседование')}</button>
            {/if}
            <button class="btn" onclick={() => onaction('note', p)}>{tr('Izoh yozish', 'Добавить заметку')}</button>
            {#if !selected.meeting}<button class="btn" disabled={busy} onclick={() => snooze(p, selected?.group !== 'later')}>{selected.group === 'later' ? tr('Navbatga qaytarish', 'Вернуть в очередь') : tr('Ertaga qoldirish', 'Отложить до завтра')}</button>{/if}
          </div>
          {#if detailError}<p class="alert" role="alert">{detailError}</p>
          {:else if detail}
            {#if detail.applicant.position}<p>{detail.applicant.position}{#if detail.applicant.company} · {detail.applicant.company}{/if}</p>{/if}
            {#if resume}
              <a href={'/api/hire/resumes/' + resume.id + '/file'} download>{resume.filename}</a>
              {#if resume.mime === 'application/pdf'}
                {#key resume.id}<iframe title={resume.filename} src={'/api/hire/resumes/' + resume.id + '/file?inline=1'}></iframe>{/key}
              {:else if String(resume.mime).startsWith('image/')}
                <img class="resume-image" src={'/api/hire/resumes/' + resume.id + '/file?inline=1'} alt={resume.filename} />
              {:else if detail.profile?.raw_text}<pre>{detail.profile.raw_text}</pre>{/if}
            {:else}
              <label class="f">{tr('Rezyumeni biriktirish', 'Прикрепить резюме')}<input type="file" accept=".pdf,.doc,.docx,.odt,.rtf,.txt,.png,.jpg,.jpeg" disabled={busy} onchange={e => uploadResume(p,e.currentTarget.files?.[0])} /></label>
            {/if}
            {#if p.phone_summary}<p><strong>{tr('Qo‘ng‘iroq natijasi', 'Итог звонка')}</strong><br />{p.phone_summary}</p>{/if}
            {#if p.approval_summary}<p><strong>{tr('HR xulosasi', 'Заключение HR')}</strong><br />{p.approval_summary}</p>{/if}
            {#if p.decision_reason}<p>{p.decision_reason}</p>{/if}
            <details><summary>{tr('Izohlar va tarix', 'Заметки и история')}</summary>
              {#each p.outcomes as meeting (meeting.id)}
                <p>{fmtDT(meeting.starts_at)}<br />{meeting.outcome}</p>
              {/each}
              {#each (detail.timeline ?? []).filter((entry: any) => !entry.pipeline_id || entry.pipeline_id === p.id).slice(0, 20) as entry}
                <p>{fmtDT(entry.at)}{#if entry.author} · {entry.author}{/if}<br />{entry.text}</p>
              {:else}<p class="muted">{tr('Izohlar yo‘q', 'Заметок пока нет')}</p>{/each}
            </details>
          {:else}<p class="muted">{tr('Yuklanmoqda…', 'Загрузка…')}</p>{/if}
        </section>
      {/if}
    </div>
  {:else if !error}<p class="muted">{tr('Yuklanmoqda…', 'Загрузка…')}</p>{/if}
</section>

<style>
  .queue { display: grid; gap: 1rem; max-width: 100rem; margin: auto; }
  .queue h1, .queue h2, .queue p { margin: 0; }
  .queue-head, .panel-head { display: flex; gap: .85rem; align-items: center; justify-content: space-between; flex-wrap: wrap; }
  .buttons, .controls, .queue-filters, .contacts { display: flex; align-items: center; gap: .55rem; flex-wrap: wrap; }
  .controls { align-items: end; }
  .controls .f { min-width: min(100%, 18rem); }
  .approvals { border: 1px solid var(--border); border-radius: .8rem; padding: .8rem 1rem; background: var(--card); }
  summary { cursor: pointer; font-weight: 600; }
  details > p { padding: .55rem 0; white-space: pre-wrap; }
  .queue-filters { border-bottom: 1px solid var(--border); padding-bottom: .7rem; }
  .queue-filters span { margin-inline-start: .3rem; opacity: .75; }
  .queue-body { display: grid; min-width: 0; gap: 1rem; align-items: start; }
  .queue-body.split { grid-template-columns: minmax(15rem, 1fr) minmax(0, 2fr); }
  .queue-list { list-style: none; margin: 0; padding: 0; border: 1px solid var(--border); border-radius: .9rem; overflow: auto; max-height: 72vh; background: var(--card); }
  .queue-list li + li { border-top: 1px solid var(--border); }
  .queue-row { display: flex; gap: .7rem; justify-content: space-between; align-items: center; width: 100%; text-align: start; background: transparent; color: inherit; border: 0; padding: .8rem 1rem; cursor: pointer; font: inherit; }
  .queue-row small { display: block; color: var(--muted); margin-top: .15rem; }
  .queue-next { text-align: end; font-size: .86rem; color: var(--accent); }
  .queue-row:hover, .current { background: color-mix(in srgb, var(--accent) 13%, var(--card)); }
  .queue-empty { padding: 1rem; color: var(--muted); }
  .more { margin: .6rem 1rem; }
  .queue-row small.late { color: var(--bad); font-weight: 600; }
  .candidate-panel { min-width: 0; overflow-wrap: anywhere; display: grid; gap: .7rem; padding: 1rem; border: 1px solid var(--border); border-radius: .9rem; background: var(--card); }
  .panel-head { justify-content: start; }
  .panel-head .btn { margin-inline-start: auto; }
  .portrait { width: 3.25rem; height: 3.25rem; object-fit: cover; border-radius: .75rem; }
  iframe { width: 100%; height: min(57vh, 36rem); border: 1px solid var(--border); border-radius: .6rem; }
  .resume-image { max-width: 100%; max-height: 57vh; object-fit: contain; }
  pre { margin: 0; white-space: pre-wrap; font: inherit; max-height: 50vh; overflow: auto; }
  @media (max-width: 850px) {
    .queue-body.split { grid-template-columns: 1fr; }
    .split .queue-list { max-height: 28vh; }
  }
  .req-alert { display:flex; flex-direction:column; gap:.5rem; border-color: var(--bad); margin-bottom: 1rem; }
  .req-alert ul { margin:0; padding-left:1.2rem; }
  .req-alert .btn { align-self:flex-start; }
</style>
