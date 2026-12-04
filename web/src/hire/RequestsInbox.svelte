<script lang="ts">
  // «Мои заявки» (department head) and «Заявки на вакансию» (HR).
  //   head: a new request + the history of their requests (waiting for HR / approved → vacancy / declined with the reason),
  //         and the vacancies HR opened for them without a request (they decide on its candidates).
  //   HR:   requests from heads waiting for HR (approve → the vacancy opens, decline with a reason) + the history.
  import { api, ApiError } from '../lib/api';
  import { app } from '../lib/state.svelte';
  import { notif } from '../lib/notify.svelte';
  import { errText, fmtD, toast } from './store.svelte';

  let { mode, onnew, oncount, freshSince = '' }: { mode: 'head' | 'hr'; onnew: () => void; oncount?: (n: number) => void; freshSince?: string } = $props();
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

  export async function load() {
    try {
      const [r, o] = await Promise.all([api.get<{ requests: Req[] }>('/api/hire/requests'),
        mode === 'head' ? api.get<{ vacancies: Opened[] }>('/api/hire/requests/opened-for-me') : Promise.resolve({ vacancies: [] })]);
      reqs = r.requests.filter((x) => x.data?.guided && (mode === 'hr' || x.requester_id === app.user?.id));
      opened = o.vacancies; failed = false;
    } catch { failed = true; } finally { loaded = true; }
  }
  // a new notification (HR decided, a head asked) shows up without a reload
  $effect(() => { void notif.unread; void load(); });

  const hrWaits = (r: Req) => r.status === 'new' && r.approval_status !== 'pending' && r.approval_status !== 'rejected';
  const waiting = $derived(mode === 'hr' ? reqs.filter(hrWaits) : []);
  const history = $derived(mode === 'hr' ? reqs.filter((r) => !hrWaits(r)) : [...reqs].sort((a, b) => Number(fresh(b)) - Number(fresh(a))));
  const fresh = (r: Req) => isNew(r.decided_at) || isNew(r.vacancy_closed_at);
  $effect(() => { oncount?.(waiting.length); });

  // an approved request shows where its vacancy is now: open, paused or closed (filled or not)
  function reqStatus(r: Req): { cls: string; text: string } {
    if (r.status === 'accepted' && r.vacancy_state === 'closed') return r.vacancy_close_reason === 'filled'
      ? { cls: 'done', text: tr('Vakansiya yopildi — hamma o‘rin to‘ldi', 'Вакансия закрыта — все места заняты') }
      : { cls: 'closed', text: tr('Vakansiya yopildi', 'Вакансия закрыта') };
    if (r.status === 'accepted' && r.vacancy_state === 'hold') return { cls: 'wait', text: tr('Vakansiya to‘xtatilgan', 'Вакансия приостановлена') };
    if (r.status === 'accepted') return { cls: 'ok', text: tr('Tasdiqlandi — vakansiya ochiq', 'Одобрена — вакансия открыта') };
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
  {#if !history.length}<p class="card muted">{mode === 'head' ? tr('Siz hali ariza yaratmagansiz.', 'Вы ещё не создавали заявок.') : tr('Tarix bo‘sh.', 'История пуста.')}</p>{/if}
  {#each history as r (r.id)}
    {@const s = reqStatus(r)}
    <article class="card item" class:fresh={mode === 'head' && fresh(r)}>
      <div class="top"><b>{r.data.title || '#' + r.id}{#if mode === 'head' && fresh(r)} <span class="new">{tr('Yangi', 'Новое')}</span>{/if}</b><span class="st {s.cls}">{s.text}</span></div>
      <p class="muted">{mode === 'hr' ? `${tr('Kimdan', 'От')}: ${r.requester} · ` : ''}{tr('Yaratilgan', 'Создана')}: {fmtD(r.created_at)}{r.data.quota ? ` · ${tr('Soni', 'Количество')}: ${r.data.quota}` : ''}{r.decided_at ? ` · ${tr('Qaror', 'Решение')}: ${fmtD(r.decided_at)}${r.decided_by_name ? ` (${r.decided_by_name})` : ''}` : ''}</p>
      {#if r.status === 'accepted' && r.vacancy_state === 'closed'}<p class="reason closed-why"><b>{tr('Yopildi', 'Закрыта')}{r.vacancy_closed_at ? ` ${fmtD(r.vacancy_closed_at)}` : ''}:</b> {r.vacancy_close_reason === 'filled' ? tr('kerakli odamlar topildi', 'нужные люди найдены') : (r.vacancy_close_note || tr('sabab ko‘rsatilmagan', 'причина не указана'))}</p>{/if}
      {#if s.cls === 'bad' && why(r)}<p class="reason"><b>{tr('Sabab', 'Причина')}:</b> {why(r)}</p>{/if}
      {#if r.status === 'accepted' && r.vacancy_id}<p class="muted">{tr('Vakansiya', 'Вакансия')}: <a href={`#/team/hire?tab=vacancies&open=${r.vacancy_id}`}>{r.vacancy_title || r.data.title}</a> · {vacState(r.vacancy_state)}{r.vacancy_quota ? ` · ${tr('qabul qilindi', 'принято')} ${r.vacancy_hired ?? 0}/${r.vacancy_quota}` : ''}</p>{/if}
    </article>
  {/each}
  {/if}
</section>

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
  .new { margin-left: .4rem; padding: .05em .5em; border-radius: 999px; background: var(--accent); color: #fff; font-size: .75em; font-weight: 600; vertical-align: middle; }
  .grow { flex: 1; min-width: 220px; }
</style>
