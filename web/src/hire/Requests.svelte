<script lang="ts">
  import { onMount } from 'svelte';
  import { api, ApiError } from '../lib/api';
  import Icon from '../components/Icon.svelte';
  import { confirmBox } from '../lib/dialog.svelte';
  import { app } from '../lib/state.svelte';
  import Modal from '../components/Modal.svelte';
  import { hs, toast, errText, ht, hg, fmtD, OPENING_REASONS } from './store.svelte';

  let { guided = false, onopenCandidates = () => {}, onchanged = () => {}, modalOnly = false, initialOpen = false, direct = false, initialSource = 'new', onclose = () => {}, prefill = null, editId = 0 }: { guided?: boolean; onopenCandidates?: (vacancyId: number) => void; onchanged?: () => void; modalOnly?: boolean; initialOpen?: boolean; direct?: boolean; initialSource?: 'new'|'previous'; onclose?: () => void; prefill?: Record<string, any> | null; editId?: number } = $props();
  let busy = $state(false);
  let items: any[] = $state([]), loading = $state(true), creating = $state(false), createStep = $state<'choose'|'form'>('choose'), requestSource = $state<'new'|'previous'>('new'), data: Record<string, any> = $state({ quota: 1 }), err = $state(''), declining: null | number = $state(null), approvalRejecting: null | number = $state(null), approvalRejectNote = $state(''), closing: any = $state(null), note = $state(''), closeNote = $state('');
  onMount(() => { if (initialOpen) { creating = true; requestSource = initialSource; if (direct) continueCreate(); } });
  const hrRequest = $derived(guided && !!app.user?.roles.includes('hr'));
  // a department head's request in «Моя команда»: the unit comes from the head, the reason is a choice, requirements are required (with an AI draft)
  const headMode = $derived(guided && !hrRequest);
  const tr = (uz: string, ru: string) => (app.lang === 'uz' ? uz : ru);
  let form: { nodes: { id: number; name: string }[]; team: { id: number; name: string; position: string | null; left: boolean }[] } = $state({ nodes: [], team: [] });
  let nodeId = $state(0), drafting = $state(false);
  const reasonKey = $derived(OPENING_REASONS.find((r) => r.ru === data.opening_reason)?.key ?? '');
  async function draftWithAi() {
    if (drafting) return;
    if (String(data.description ?? '').trim() && !await confirmBox(tr('Joriy matn AI qoralamasi bilan almashtiriladi. Davom etasizmi?', 'Текущий текст заменится черновиком ИИ. Продолжить?'))) return;
    drafting = true; err = '';
    try { data.description = (await api.post<{ description: string }>('/api/hire/vacancies/draft', { title: data.title, node_id: nodeId || form.nodes[0]?.id || null, salary_range: data.salary_range, quota: data.quota })).description; }
    catch (x) { err = x instanceof ApiError && x.code === 'ai_unavailable' ? tr('AI hozir mavjud emas — matnni qo‘lda yozing.', 'ИИ сейчас недоступен — заполните текст вручную.') : errText(x); }
    finally { drafting = false; }
  }
  let vacancyGroup = $state('all');
  $effect(() => {
    const routeBase = app.route.split('?')[0], params = new URLSearchParams(app.route.split('?')[1] ?? '');
    const isRequestRoute = routeBase === '/hire/req' || (guided && routeBase === '/team/hire' && params.get('tab') === 'requests');
    if (!modalOnly && isRequestRoute && params.has('new')) {
      startCreate();
      const cleanHash = guided ? '#/team/hire?tab=requests' : '#/hire/req';
      history.replaceState(null, '', `${location.pathname}${location.search}${cleanHash}`);
    }
  });
  const fields = $derived(hs.meta!.fields.filter((f) => f.form === 'request' && f.active));
  const label = (f: any) => (app.lang === 'uz' && f.label_uz) || f.label;
  const selectedDepartment = $derived((hs.meta?.departments ?? []).find((d: any) => String(d.id) === String(data.dept_id)));
  const previousRequests = $derived(items.filter((r) => r.requester_id === app.user?.id));
  const requestFieldOrder = ['title','dept_id','salary_range','category','opening_reason','description'];
  const mainFields = $derived(fields.filter((f) => !['quota','start_date'].includes(f.key) && !(headMode && ['dept_id','category'].includes(f.key))).sort((a,b) => requestFieldOrder.indexOf(a.key)-requestFieldOrder.indexOf(b.key)));
  const sideFields = $derived(fields.filter((f) => ['quota','start_date'].includes(f.key)));
  const vacancyGroups = $derived([
    { id: 'all', label: app.lang === 'uz' ? 'Barchasi' : 'Все', count: items.length },
    { id: 'active', label: app.lang === 'uz' ? 'Faol' : 'Активные', count: items.filter((r) => r.status === 'accepted' && r.vacancy_state === 'open').length },
    { id: 'review', label: app.lang === 'uz' ? 'Ko‘rib chiqilmoqda' : 'На рассмотрении', count: items.filter((r) => r.status === 'new').length },
    { id: 'hold', label: app.lang === 'uz' ? 'To‘xtatilgan' : 'Приостановленные', count: items.filter((r) => r.status === 'accepted' && r.vacancy_state === 'hold').length },
    { id: 'closed', label: app.lang === 'uz' ? 'Yopilgan' : 'Закрытые', count: items.filter((r) => r.status === 'accepted' && r.vacancy_state === 'closed').length },
    { id: 'declined', label: app.lang === 'uz' ? 'Rad etilgan' : 'Отклонённые', count: items.filter((r) => r.status === 'declined').length },
  ]);
  const visibleItems = $derived(items.filter((r) => {
    if (!guided || vacancyGroup === 'all') return true;
    if (vacancyGroup === 'active') return r.status === 'accepted' && r.vacancy_state === 'open';
    if (vacancyGroup === 'review') return r.status === 'new';
    if (vacancyGroup === 'hold') return r.status === 'accepted' && r.vacancy_state === 'hold';
    if (vacancyGroup === 'closed') return r.status === 'accepted' && r.vacancy_state === 'closed';
    return vacancyGroup === 'declined' && r.status === 'declined';
  }));

  async function load() { try { items = (await api.get('/api/hire/requests')).requests.filter((r: any) => !guided || r.data.guided); onchanged(); } catch (e) { err=errText(e); } finally { loading = false; } }
  load();
  function startCreate() { creating = true; createStep = 'choose'; requestSource = 'new'; data = { quota: 1 }; err = ''; }
  function closeCreate() { creating = false; if (modalOnly) onclose(); }
  function continueCreate() {
    if (requestSource === 'previous' && previousRequests.length) {
      const previous = structuredClone(previousRequests[0].data ?? {});
      delete previous.guided;
      data = previous;
    } else if (prefill) {
      // «Изменить» / «Подать снова» / «Повторить заявку» from «Мои заявки»: the form starts from that request
      data = structuredClone($state.snapshot(prefill)); delete data.guided;
    } else data = { quota: 1 };
    if (headMode) { delete data.dept_id; delete data.category; api.get<typeof form>('/api/hire/requests/form').then((r) => { form = r; nodeId = r.nodes[0]?.id ?? 0; }).catch(() => {}); }
    createStep = 'form';
    err = '';
  }
  async function create(e: Event) {
    e.preventDefault(); if(busy) return; busy=true; err = '';
    try {
      if (headMode && reasonKey !== 'replace') delete data.replaces_id;
      if (headMode && reasonKey !== 'new') delete data.reason_note;
      if (editId) {
        await api.patch(`/api/hire/requests/${editId}`, { data, ...(nodeId ? { node_id: nodeId } : {}) }); closeCreate(); data = {};
        toast(tr('Ariza yangilandi, HR’ga xabar berildi.', 'Заявка изменена, HR уведомлён.')); onchanged(); return;
      }
      const r = await api.post('/api/hire/requests', { data, guided, ...(headMode && nodeId ? { node_id: nodeId } : {}) }); closeCreate(); data = {};
      toast(r.vacancy ? (app.lang==='uz'?'Vakansiya ochildi, bo‘lim rahbariga xabar yuborildi.':'Вакансия открыта, руководитель отдела уведомлён.')
        : guided ? (app.lang==='uz'?'Ariza HR’ga yuborildi. Tasdiqlangach vakansiya ochiladi.':'Заявка отправлена в HR. После одобрения откроется вакансия.') : ht('hReqSent'));
      onchanged(); if (!modalOnly) await load();
    }
    catch (x) {
      const code = (x as { code?: string })?.code;
      err = code === 'department_head_required' ? (app.lang==='uz'?'Tanlangan bo‘limga boshliq biriktirilmagan.':'У выбранного отдела нет назначенного руководителя.')
        : code === 'department_required' ? (app.lang==='uz'?'Bo‘limni tanlang.':'Выберите отдел.') : errText(x);
    } finally {busy=false;}
  }
  async function accept(id: number) { try { const r = await api.post(`/api/hire/requests/${id}/accept`, {}); if (guided) { await load(); } else location.hash = `#/hire/v/${r.vacancy.id}`; } catch (e) { toast(errText(e), true); } }
  async function decline(e: Event) {
    e.preventDefault();
    try { await api.post(`/api/hire/requests/${declining}/decline`, { note }); declining = null; note = ''; await load(); } catch (x) { toast(errText(x), true); }
  }
  async function decideApproval(id: number, status: 'approved'|'rejected') {
    if (status === 'rejected') { approvalRejecting = id; approvalRejectNote = ''; return; }
    try { await api.post(`/api/hire/requests/${id}/approval`, { status, note: '' }); await load(); } catch (e) { toast(errText(e), true); }
  }
  async function rejectApproval(e: Event) {
    e.preventDefault(); if (!approvalRejecting || !approvalRejectNote.trim()) return;
    try { await api.post(`/api/hire/requests/${approvalRejecting}/approval`, { status: 'rejected', note: approvalRejectNote.trim() }); approvalRejecting = null; approvalRejectNote = ''; await load(); } catch (e) { toast(errText(e), true); }
  }
  const remaining = (r: any) => Math.max(0, Number(r.vacancy_quota ?? r.data?.quota ?? 1) - Number(r.vacancy_hired ?? 0));
  async function closeVacancy(e: Event) {
    e.preventDefault(); if (busy || !closing) return; busy = true; err = '';
    try {
      const left = remaining(closing);
      await api.post(`/api/hire/vacancies/${closing.vacancy_id}/state`, { action: 'close', reason: left ? 'cancelled' : 'filled', note: closeNote.trim() });
      closing = null; closeNote = ''; await load();
    } catch (x) { err = errText(x); } finally { busy = false; }
  }
</script>

{#if !modalOnly}
{#if !guided || hrRequest || app.user?.roles.includes('head')}<div class="row u-251bc14"><button class="btn grad" onclick={startCreate}>{guided ? (app.lang==='uz'?'Vakansiya yaratish':'Создать заявку на вакансию') : ht('hNewReq')}</button></div>{/if}

{#if err && !creating}<p class="alert" role="alert">{err}</p>{/if}
{#if loading}<p class="muted"><span class="spin"></span></p>
{:else if !items.length}<section class="card u-a4c941d"><p class="muted">{ht('hNoReq')}</p></section>
{:else}
  {#if guided}<nav class="vacancy-groups" aria-label={app.lang==='uz'?'Vakansiyalar holati':'Статус вакансий'}>
    {#each vacancyGroups as group (group.id)}<button type="button" class="btn" class:grad={vacancyGroup===group.id} aria-pressed={vacancyGroup===group.id} onclick={()=>vacancyGroup=group.id}>{group.label} ({group.count})</button>{/each}
  </nav>{/if}
  {#if !visibleItems.length}<section class="card u-a4c941d"><p class="muted">{app.lang==='uz'?'Bu bo‘limda vakansiyalar yo‘q.':'В этом разделе вакансий пока нет.'}</p></section>
  {:else}
  <div class="stack">
    {#each visibleItems as r (r.id)}
      <article class="card">
        <div class="row wrap u-33fcd4c"><b class="u-5915f0f">{r.data.title ?? `#${r.id}`}</b><span class="chip sm2 req-status" class:pending={r.status === 'new'} class:accepted={r.status === 'accepted'} class:declined={r.status === 'declined'}>{hg('hReqSt', r.status)}</span></div>
        <p class="muted small">{guided ? (app.lang==='uz'?'Yaratgan':'Создал') : ht('hFrom')}: <b>{r.requester}</b> · {fmtD(r.created_at)}{r.data.quota ? ` · ${ht('hQuota')}: ${r.data.quota}` : ''}</p>
        {#if r.approval_status}
          <div class="approval-status" class:approved={r.approval_status==='approved'} class:rejected={r.approval_status==='rejected'}>
            <span>{app.lang==='uz'?'Bo‘lim rahbari roziligi':'Согласование руководителя отдела'}: <b>{r.approval_status==='approved'?(app.lang==='uz'?'Rozilik berdi':'Согласовано'):r.approval_status==='rejected'?(app.lang==='uz'?'Rad etdi':'Отказано'):r.approval_status==='pending'?(app.lang==='uz'?'Kutilmoqda':'Ожидается'):(app.lang==='uz'?'Rahbar biriktirilmagan':'Руководитель не назначен')}</b>{#if r.approval_reviewer} · {r.approval_reviewer}{/if}</span>
            {#if r.approval_note}<small>{r.approval_note}</small>{/if}
          </div>
          {#if r.approval_status==='pending' && r.approval_reviewer_id===app.user?.id}
            <div class="row approval-actions"><button class="btn sm grad" onclick={()=>decideApproval(r.id,'approved')}>{app.lang==='uz'?'Rozilik berish':'Согласовать'}</button><button class="btn sm danger" onclick={()=>decideApproval(r.id,'rejected')}>{app.lang==='uz'?'Rad etish':'Отклонить'}</button></div>
          {/if}
        {/if}
        {#if r.data.description}<p class="u-6a9144a">{r.data.description}</p>{/if}
        {#if r.status === 'declined' && r.note}<div class="decision-note"><b>{app.lang==='uz'?'Rad etilish sababi':'Причина отказа'}</b><p>{r.note}</p></div>
        {:else if r.note}<p class="muted small">{r.note}</p>{/if}
        {#if guided && r.vacancy_id && app.user?.roles.includes('hr')}
          <div class="row wrap u-6491f85">
            <span class="muted small">{app.lang==='uz'?'Ishga olingan':'Принято'}: {r.vacancy_hired ?? 0} / {r.vacancy_quota ?? r.data.quota ?? 1}</span>
            {#if r.vacancy_state !== 'closed'}
              <button type="button" class="btn sm danger" onclick={() => { closing = r; closeNote = ''; err = ''; }}>{app.lang==='uz'?'Vakansiyani yopish':'Закрыть вакансию'}</button>
            {:else}<span class="chip sm2 accepted">{app.lang==='uz'?'Vakansiya yopilgan':'Вакансия закрыта'}</span>{/if}
          </div>
          {#if r.vacancy_state === 'closed' && r.vacancy_close_note}<div class="decision-note"><b>{app.lang==='uz'?'Yopilish sababi':'Причина закрытия'}</b><p>{r.vacancy_close_note}</p></div>{/if}
        {/if}
        {#if r.vacancy_id && r.vacancy_state !== 'closed' && (!guided || app.user?.roles.includes('hr'))}
          {#if guided}<button type="button" class="link-action" onclick={() => onopenCandidates(r.vacancy_id)}>{app.lang==='uz'?'Nomzod qo‘shish va davom etish':'Добавить кандидата и продолжить'} →</button>
          {:else}<a href={`#/hire/v/${r.vacancy_id}`}>{ht('hVac')} →</a>{/if}
        {/if}
        {#if app.user?.roles.includes('hr') && r.status === 'new' && (!r.approval_status || r.approval_status==='approved' || r.approval_status==='unassigned')}<div class="row u-6491f85"><button class="btn sm grad" onclick={() => accept(r.id)}>{ht('hAccept')}</button><button class="btn sm danger" onclick={() => (declining = r.id)}>{ht('hDecline')}</button></div>{/if}
      </article>
    {/each}
  </div>
  {/if}
{/if}
{/if}

{#if creating}
  <Modal wide={createStep === 'form'} onclose={closeCreate}>
    {#if createStep === 'choose'}
      <section class="stack request-choice">
        <header class="request-form-head"><h2>{editId ? tr('Arizani o‘zgartirish', 'Изменить заявку') : ht('hNewReq')}</h2><button type="button" class="request-close" aria-label={app.lang==='uz'?'Yopish':'Закрыть'} onclick={closeCreate}>×</button></header>
        <label><input type="radio" name="request-source" value="new" bind:group={requestSource} /> {app.lang==='uz'?'Yangi ariza':'Новая заявка'}</label>
        <label class:disabled-choice={!previousRequests.length}><input type="radio" name="request-source" value="previous" bind:group={requestSource} disabled={!previousRequests.length} /> {app.lang==='uz'?'Oldingi arizadagi matnni qo‘llash':'Подставить текст из прошлой заявки'}</label>
        {#if requestSource==='previous' && previousRequests.length}<p class="muted small">{app.lang==='uz'?'Oxirgi yuborilgan ariza ma’lumotlari olinadi.':'Будут подставлены данные последней отправленной заявки.'}</p>{/if}
        <div class="row request-actions"><button type="button" class="btn grad" onclick={continueCreate}>{app.lang==='uz'?'Davom etish':'Продолжить'}</button><button type="button" class="btn" onclick={closeCreate}>{ht('hCancel')}</button></div>
      </section>
    {:else}
      <form class="stack request-form" onsubmit={create}>
        <header class="request-form-head"><h2>{editId ? tr('Arizani o‘zgartirish', 'Изменить заявку') : ht('hNewReq')}</h2><button type="button" class="request-close" aria-label={app.lang==='uz'?'Yopish':'Закрыть'} onclick={closeCreate}>×</button></header>
        <div class="request-form-grid">
          <div class="request-main-fields">
            {#if headMode && form.nodes.length > 1}<label class="f">{tr('Bo‘linma','Подразделение')} *<select bind:value={nodeId} required>{#each form.nodes as n (n.id)}<option value={n.id}>{n.name}</option>{/each}</select></label>{/if}
            {#each mainFields as f (f.id)}
              {#if headMode && f.key === 'opening_reason'}
                <label class="f">{label(f)} *<select bind:value={data.opening_reason} required><option value="">{tr('Tanlang','Выберите')}</option>{#each OPENING_REASONS as r}<option value={r.ru}>{app.lang === 'uz' ? r.uz : r.ru}</option>{/each}</select></label>
                {#if reasonKey === 'replace'}<label class="f">{tr('Kimning o‘rniga','Кого заменяем')} *<select bind:value={data.replaces_id} required><option value="">{tr('Tanlang','Выберите')}</option>{#each form.team as t (t.id)}<option value={t.id}>{t.name}{t.position ? ` · ${t.position}` : ''}{t.left ? ` · ${tr('ketgan','уволен(а)')}` : ''}</option>{/each}</select></label>{/if}
                {#if reasonKey === 'new'}<label class="f">{tr('Nega yangi o‘rin kerak','Зачем нужно новое место')} *<textarea bind:value={data.reason_note} required minlength="10" maxlength="500" rows="2" placeholder={tr('Masalan: qo‘ng‘iroqlar soni 30% oshdi','Например: звонков стало на 30% больше')}></textarea></label>{/if}
              {:else if headMode && f.key === 'description'}
                <div class="req-desc">
                  <div class="req-desc-head"><span>{label(f)} *</span><button type="button" class="btn sm" disabled={drafting || String(data.title ?? '').trim().length < 2} title={String(data.title ?? '').trim().length < 2 ? tr('Avval lavozim nomini yozing','Сначала укажите название должности') : ''} onclick={draftWithAi}><Icon inline name="bot" /> {drafting ? tr('Yozilmoqda…','Пишу…') : tr('AI bilan to‘ldirish','Заполнить с ИИ')}</button></div>
                  <textarea bind:value={data.description} required minlength="20" maxlength="2000" rows="8" aria-label={label(f)} placeholder={tr('Vazifalar, talablar (tajriba, ko‘nikmalar, tillar, grafik)','Обязанности, требования (опыт, навыки, языки, график)')}></textarea>
                  <small>{tr('Tasdiqlangach bu matn vakansiya tavsifiga o‘tadi, AI rezyumelarni shu bo‘yicha saralaydi.','После одобрения текст станет описанием вакансии — ИИ сортирует резюме по нему.')}</small>
                </div>
              {:else}
              <label class="f">{label(f)}{f.required || (hrRequest && f.key==='dept_id') ? ' *' : ''}
                {#if f.key === 'dept_id'}<select bind:value={data[f.key]} required={f.required || hrRequest}><option value="">{app.lang==='uz'?'Tanlanmagan':'Не выбрано'}</option>{#each hs.meta?.departments ?? [] as d}<option value={String(d.id)}>{app.lang==='uz'?d.name_uz:d.name_ru}</option>{/each}</select>
                {:else if f.type === 'textarea'}<textarea bind:value={data[f.key]} maxlength="2000" required={f.required}></textarea>
                {:else}<input type={f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'} bind:value={data[f.key]} required={f.required} />{/if}</label>
              {/if}
            {/each}
          </div>
          <aside class="request-side-fields">
            {#each sideFields as f (f.id)}
              <label class="f">{label(f)}{f.required ? ' *' : ''}<input type={f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'} min={f.type==='number'?'1':undefined} bind:value={data[f.key]} required={f.required} /></label>
            {/each}
            <div class="request-approval"><b>{hrRequest ? (app.lang==='uz'?'Vakansiya darhol ochiladi':'Вакансия откроется сразу') : guided ? (app.lang==='uz'?'HR tasdiqlaydi':'Одобряет HR') : (app.lang==='uz'?'Bo‘lim rahbari bilan kelishish':'Согласование руководителем отдела')}</b><span>{hrRequest ? (app.lang==='uz'?'Tasdiqlash kerak emas: tanlangan bo‘lim rahbariga xabar boradi, nomzodlar bo‘yicha qarorlarni u qabul qiladi.':'Согласование не нужно: руководитель выбранного отдела получит уведомление и будет принимать решения по кандидатам.') : guided ? (app.lang==='uz'?'Ariza HR’ga yuboriladi. HR tasdiqlagach vakansiya ochiladi, nomzodlar bo‘yicha qarorlarni siz qabul qilasiz.':'Заявка уйдёт в HR. После одобрения откроется вакансия, решения по кандидатам будете принимать вы.') : selectedDepartment ? (app.lang==='uz'?`Ariza «${selectedDepartment.name_uz || selectedDepartment.name_ru}» bo‘limi rahbariga, so‘ng HR’ga yuboriladi.`:`Заявка будет направлена руководителю отдела «${selectedDepartment.name_ru}», затем — в HR.`) : (app.lang==='uz'?'Avval bo‘limni tanlang. Ariza shu bo‘lim rahbariga, so‘ng HR’ga yuboriladi.':'Сначала выберите отдел. Заявка поступит его руководителю, затем — в HR.')}</span></div>
          </aside>
        </div>
        {#if err}<p class="alert">{err}</p>{/if}
        <div class="row request-actions"><button class="btn grad" disabled={busy || drafting}>{editId ? tr('Saqlash','Сохранить изменения') : headMode ? tr('HR’ga yuborish','Отправить в HR') : app.lang==='uz'?'Saqlash':'Сохранить'}</button><button type="button" class="btn" disabled={busy} onclick={closeCreate}>{ht('hCancel')}</button></div>
      </form>
    {/if}
  </Modal>
{/if}

{#if declining}
  <Modal onclose={() => (declining = null)}>
    <form class="stack" onsubmit={decline}>
      <h2>{ht('hDecline')}</h2>
      <label class="f">{ht('hComment')}<textarea bind:value={note} maxlength="500" required></textarea></label>
      <div class="row u-455f8cc"><button type="button" class="btn" onclick={() => (declining = null)}>{ht('hCancel')}</button><button class="btn danger">{ht('hDecline')}</button></div>
    </form>
  </Modal>
{/if}

{#if approvalRejecting}
  <Modal onclose={() => { approvalRejecting = null; approvalRejectNote = ''; }}>
    <form class="stack" onsubmit={rejectApproval}>
      <h2>{app.lang==='uz'?'Arizani rad etish':'Отклонить заявку'}</h2>
      <label class="f">{app.lang==='uz'?'Rad etish sababi *':'Причина отказа *'}<textarea bind:value={approvalRejectNote} maxlength="500" required></textarea></label>
      <div class="row u-455f8cc"><button type="button" class="btn" onclick={() => { approvalRejecting = null; approvalRejectNote = ''; }}>{ht('hCancel')}</button><button class="btn danger">{app.lang==='uz'?'Rad etish':'Отклонить'}</button></div>
    </form>
  </Modal>
{/if}

{#if closing}
  <Modal onclose={() => { if (!busy) { closing = null; closeNote = ''; err = ''; } }}>
    <form class="stack" onsubmit={closeVacancy}>
      <h2>{app.lang==='uz'?'Vakansiyani yopish':'Закрыть вакансию'} · {closing.data.title}</h2>
      {#if remaining(closing) > 0}
        <div class="decision-note"><b>{app.lang==='uz'?'Diqqat: reja to‘liq bajarilmadi':'Внимание: план выполнен не полностью'}</b>
          <p>{app.lang==='uz'?`Yana ${remaining(closing)} ta xodim kerak. Yopilsa, bu vakansiyaga boshqa nomzod qo‘shib bo‘lmaydi. HR baribir yopishi mumkin.`:`Осталось принять ещё ${remaining(closing)} чел. После закрытия добавить кандидатов на эту вакансию будет нельзя. HR всё равно может её закрыть.`}</p>
        </div>
        <label class="f">{app.lang==='uz'?'Yopish sababi *':'Причина закрытия *'}<textarea bind:value={closeNote} maxlength="1000" rows="4" required></textarea></label>
      {:else}
        <p>{app.lang==='uz'?'Rejadagi xodimlar soni to‘ldi. Vakansiya faqat HR tasdiqlagach yopiladi.':'Нужное количество кандидатов принято. Вакансия закроется только после подтверждения HR.'}</p>
      {/if}
      {#if err}<p class="alert" role="alert">{err}</p>{/if}
      <div class="row u-455f8cc"><button type="button" class="btn" disabled={busy} onclick={() => { closing = null; closeNote = ''; }}>{app.lang==='uz'?'Bekor qilish':'Отмена'}</button><button class="btn danger" disabled={busy}>{busy?(app.lang==='uz'?'Yopilmoqda…':'Закрытие…'):(app.lang==='uz'?'Vakansiyani yopish':'Закрыть вакансию')}</button></div>
    </form>
  </Modal>
{/if}

<style>
  /* a div, not a label: a label would click the AI button when its text is clicked */
  .req-desc { margin-bottom:14px; font-size:13px; color:var(--muted); display:flex; flex-direction:column; gap:6px; }
  .req-desc textarea { color:var(--text); }
  .req-desc-head { display:flex; justify-content:space-between; align-items:center; gap:.5rem; flex-wrap:wrap; }
  .vacancy-groups { display: flex; flex-wrap: wrap; gap: .6rem; margin: 1rem 0; }
  .sm2 { padding: 4px 10px; font-size: 12px; }
  .req-status { border-color: transparent; }
  .req-status.pending { color: var(--warn); background: color-mix(in srgb, var(--warn) 14%, transparent); }
  .req-status.accepted { color: var(--good); background: color-mix(in srgb, var(--good) 14%, transparent); }
  .req-status.declined { color: var(--bad); background: color-mix(in srgb, var(--bad) 14%, transparent); }
  .decision-note { margin-top: .75rem; padding: .75rem 1rem; border-left: 3px solid var(--bad); border-radius: .5rem; background: color-mix(in srgb, var(--bad) 9%, var(--card)); }
  .decision-note p { margin: .35rem 0 0; white-space: pre-wrap; }
  .link-action { border: 0; padding: 0; background: transparent; color: var(--accent); cursor: pointer; font: inherit; text-align: left; }
  .link-action:hover { text-decoration: underline; }
  .request-choice { min-width:min(480px,75vw); }
  .request-choice>label { display:flex; align-items:center; gap:.55rem; padding:.2rem 0; }
  .request-choice>label.disabled-choice { opacity:.55; }
  .request-choice input[type="radio"] { accent-color:var(--accent); }
  .request-actions { justify-content:flex-start; padding-top:.45rem; }
  .request-form { width:100%; min-width:0; box-sizing:border-box; }
  :global(.modal.wide) { width:min(920px,calc(100vw - 32px)); box-sizing:border-box; overflow-x:hidden; }
  .request-form-head { display:flex; align-items:center; justify-content:space-between; gap:1rem; }
  .request-form-head h2 { margin:0; }
  .request-close { border:0; background:transparent; color:var(--muted); font-size:1.5rem; line-height:1; cursor:pointer; }
  .request-form-grid { display:grid; grid-template-columns:minmax(0,2.2fr) minmax(210px,.9fr); gap:1.25rem; align-items:stretch; min-width:0; }
  .request-main-fields,.request-side-fields { display:flex; flex-direction:column; gap:.65rem; }
  .request-approval { display:flex; flex-direction:column; gap:.25rem; padding:.7rem; border-radius:.5rem; background:var(--card-2); font-size:.8rem; }
  .request-approval span { color:var(--muted); }
  .approval-status { display:flex; flex-direction:column; gap:.25rem; margin:.65rem 0; padding:.65rem .8rem; border-radius:.55rem; background:color-mix(in srgb,var(--warn) 12%,var(--card)); font-size:.85rem; }
  .approval-status.approved { background:color-mix(in srgb,var(--good) 12%,var(--card)); }
  .approval-status.rejected { background:color-mix(in srgb,var(--bad) 12%,var(--card)); }
  .approval-actions { margin:.4rem 0 .7rem; }
  .request-form textarea { min-height:120px; }
  @media(max-width:880px) { :global(.modal.wide) { width:100%; max-width:100%; } .request-form-grid { grid-template-columns:minmax(0,1fr) minmax(190px,.8fr); gap:.85rem; } }
  @media(max-width:620px) { .request-form-grid { grid-template-columns:1fr; } .request-side-fields { display:grid; grid-template-columns:1fr 1fr; } .request-side-fields .f:last-child { grid-column:1/-1; } }
</style>
