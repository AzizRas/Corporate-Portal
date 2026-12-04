<script lang="ts">
  import { api, ApiError } from '../lib/api';
  import Modal from '../components/Modal.svelte';
  import Icon from '../components/Icon.svelte';
  import { confirmBox } from '../lib/dialog.svelte';
  import Board from './Board.svelte';
  import { app } from '../lib/state.svelte';
  import { hs, isRec, toast, errText, ht, hg, posName, OPENING_REASONS } from './store.svelte';
  import { hn } from './h18n';

  let { immersive = false, vacancyId = $bindable(0) }: { immersive?: boolean; vacancyId?: number } = $props();

  let stateFilter = $state(''), items: any[] = $state([]), loading = $state(true), failed = $state(false);
  let creating = $state(false), busy = $state(false), err = $state('');
  // «Открыть вакансию» links come with ?open=ID and open it right away. ?vacancy=ID is only the filter carried between tabs:
  // it must not pop the vacancy up when someone just clicks «Вакансии»
  let selectedVacancyId = $state(immersive ? Number(new URLSearchParams(location.hash.split('?')[1] ?? '').get('open')) || 0 : 0);
  let vacancyOverlay = $state<HTMLDivElement>();
  let recruiterFilter = $state(''), stageFilter = $state(0), search = $state('');
  let f = $state({ title: '', dept_id: '', node_id: '', position_code: '', quota: 1, description: '', salary_range: '', category: '', opening_reason: '' });
  // «Моя команда» creates guided vacancies: candidates go through the steps and this head decides on them
  let deciders: { id: number; name: string; position: string | null }[] = $state([]), head: number | '' = $state('');
  // choosing a unit puts its head (or the nearest head above) as the deciding head; HR can still pick someone else
  let autoHead = $state(0);
  function pickNodeHead() {
    const id = (hs.meta?.nodes ?? []).find((n: any) => String(n.id) === String(f.node_id))?.head_id ?? 0;
    autoHead = deciders.some((d) => d.id === id) ? id : 0;
    if (autoHead) head = autoHead;
  }

  const uz = $derived(app.lang === 'uz');
  const tr = (a: string, b: string) => uz ? a : b;
  const statuses = $derived((hs.meta?.statuses ?? []).filter((s: any) => s.active).sort((a: any,b: any) => a.ord-b.ord));
  const stages = $derived([
    { id: 0, label: tr('Barcha nomzodlar','Все'), count: matchingCandidates() },
    ...statuses.map((s: any) => ({ id: s.id, label: stageLabel(s), count: matchingCandidates(s.id) }))
  ]);
  const recruiters = $derived.by(() => {
    const people = new Map<string, any>();
    for (const v of items) {
      for (const m of (v.members ?? []).filter((x: any) => x.role === 'recruiter')) people.set(String(m.id), m);
      if (v.owner_id != null && !people.has(String(v.owner_id))) people.set(String(v.owner_id), { id: v.owner_id, name: v.owner_name || tr('Rekruter','Рекрутер') });
    }
    return [...people.values()].sort((a: any, b: any) => String(a.name).localeCompare(String(b.name), app.lang === 'uz' ? 'uz' : 'ru'));
  });
  const recruitersOf = (v: any) => (v.members ?? []).filter((m: any) => m.role === 'recruiter').sort((a: any, b: any) => String(a.name).localeCompare(String(b.name), app.lang === 'uz' ? 'uz' : 'ru'));
  const matchesRecruiter = (v: any, id: unknown) => String(v.owner_id) === String(id) || recruitersOf(v).some((m: any) => String(m.id) === String(id));
  const filtered = $derived(items.filter((v) => (!stateFilter || v.state === stateFilter)
    && (!recruiterFilter || matchesRecruiter(v, recruiterFilter))
    && (!stageFilter || Number(v.status_counts?.[stageFilter] ?? 0) > 0)
    && (!search.trim() || String(v.title).toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())))
    .sort((a,b) => String(a.title).localeCompare(String(b.title), app.lang === 'uz' ? 'uz' : 'ru')));
  function matchingCandidates(statusId = 0) {
    const rows = items.filter((v) => v.state !== 'closed' && (!recruiterFilter || matchesRecruiter(v, recruiterFilter)));
    return rows.reduce((n, v) => n + (statusId ? Number(v.status_counts?.[statusId] ?? 0) : Number(v.total ?? 0)), 0);
  }
  function stageLabel(s: any) {
    if (uz) return hn(s);
    if (s.type === 'new') return 'Новые';
    if (s.type === 'work') return 'Оценка заказчиком';
    if (s.type === 'interview') {
      if (Number(s.ord) === 3) return 'Звонок';
      if (Number(s.ord) === 4) return 'Интервью с HR';
      if (Number(s.ord) === 5) return 'Согласование с заказчиком';
      if (Number(s.ord) >= 6) return 'Техническое интервью';
    }
    if (s.type === 'offer') return 'Анкета кандидата/ТЗ';
    if (s.type === 'hired') return 'Принят';
    if (s.type === 'rejected') return 'Отказ';
    return hn(s);
  }
  async function load() {
    loading = true;
    try { items = (await api.get('/api/hire/vacancies')).vacancies; failed = false; }
    catch { failed = true; } finally { loading = false; }
  }
  load();
  // why the vacancy opens: a fixed list instead of free text, so reports can count replacements
  let drafting = $state(false);
  async function draftWithAi() {
    if (drafting) return;
    if (f.description.trim() && !await confirmBox(tr('Joriy matn AI qoralamasi bilan almashtiriladi. Davom etasizmi?', 'Текущий текст заменится черновиком ИИ. Продолжить?'))) return;
    drafting = true; err = '';
    const pos = (hs.meta?.positions ?? []).find((p) => p.code === f.position_code);
    try { f.description = (await api.post<{ description: string }>('/api/hire/vacancies/draft', { title: f.title, node_id: f.node_id || null, position: pos ? pos.ru : '', salary_range: f.salary_range, quota: f.quota })).description; }
    catch (x) { err = x instanceof ApiError && x.code === 'ai_unavailable' ? tr('AI hozir mavjud emas — matnni qo‘lda yozing.', 'ИИ сейчас недоступен — заполните текст вручную.') : errText(x); }
    finally { drafting = false; }
  }
  const isHr = $derived(!!app.user?.roles.some((r) => r === 'hr' || r === 'recruiter'));
  // «Когда нужен сотрудник» from the head's request: days left until that date (local calendar days)
  const fmtDay = (d: string) => d.slice(8, 10) + '.' + d.slice(5, 7);
  function daysLeft(d: string) { const [y, m, day] = d.split('-').map(Number), t = new Date(); return Math.round((Date.UTC(y, m - 1, day) - Date.UTC(t.getFullYear(), t.getMonth(), t.getDate())) / 864e5); }
  async function create(e: Event) {
    e.preventDefault(); if (busy) return; busy = true; err = '';
    try {
      const r = await api.post('/api/hire/vacancies', { ...f, dept_id: f.dept_id || null, node_id: f.node_id || null, position_code: f.position_code || null,
        ...(immersive ? { guided: true, hiring_manager_id: Number(head) } : {}) });
      if (immersive) { creating = false; selectedVacancyId = r.vacancy.id; vacancyId = r.vacancy.id; await load(); }
      else location.hash = `#/hire/v/${r.vacancy.id}`;
    } catch (x) { err = errText(x); } finally { busy = false; }
  }
  function openVacancy(e: MouseEvent, id: number) {
    if (!immersive) return;
    e.preventDefault(); selectedVacancyId = id; vacancyId = id;
  }
  function switchVacancy(id: number) {
    selectedVacancyId = id; vacancyId = id;
    vacancyOverlay?.scrollTo({ top: 0 });
  }
  function newVacancy() {
    f = { title: '', dept_id: '', node_id: '', position_code: '', quota: 1, description: '', salary_range: '', category: '', opening_reason: '' };
    creating = true;
    err = ''; head = ''; autoHead = 0;
    if (immersive && !deciders.length) api.get('/api/hire/deciders').then((r) => (deciders = r.deciders)).catch(() => {});
  }
  const ageDays = (v: any) => Math.max(0, Math.floor((Date.now() - new Date(v.opened_at ?? v.created_at).getTime()) / 86400000));
  const deptName = (id: number) => { const d = hs.meta?.departments.find((x: any) => x.id === id); return d ? (uz ? d.name_uz : d.name_ru) : ''; };
  const stateLabel = (s: string) => ({ open: tr('Faol','Активна'), hold: tr('To‘xtatilgan','Приостановлена'), closed: tr('Yopilgan','Закрыта') }[s] ?? s);
</script>

{#snippet vacancyRow(v: any)}
  <a class="hf-vacancy" href={`#/hire/v/${v.id}`} onclick={(e) => openVacancy(e, v.id)}>
    <div class="hf-v-title"><b>⚑ {v.title}</b><span class="hf-state" class:hold={v.state==='hold'} class:closed={v.state==='closed'}>{stateLabel(v.state)} · {v.hired}/{v.quota}</span>
      <small>{deptName(v.dept_id) || v.node_id || posName(v.position_code) || tr('Bo‘lim ko‘rsatilmagan','Подразделение не указано')} · {v.active} {tr('ochiq nomzod','активных кандидатов')}{v.request_count?` · ${v.request_count} ${tr('ariza','заявки')}`:''}</small>
      {#if v.needed_by && v.state !== 'closed'}{@const d = daysLeft(v.needed_by)}<em class="hf-due" class:soon={d >= 0 && d <= 7} class:over={d < 0}>{d < 0 ? tr(`Muddat ${-d} kun oldin o‘tgan (${fmtDay(v.needed_by)})`, `Срок прошёл ${-d} дн. назад (${fmtDay(v.needed_by)})`) : tr(`${fmtDay(v.needed_by)} gacha kerak · ${d} kun qoldi`, `Нужен к ${fmtDay(v.needed_by)} · осталось ${d} дн.`)}</em>{/if}
      {#if v.awaiting_me}<em class="hf-mine">{tr(`Qaroringiz kerak: ${v.awaiting_me}`, `Ваше решение: ${v.awaiting_me}`)}</em>{/if}
      {#if v.open_asks && isHr}<em class="hf-ask">{tr(`Rahbar so‘rovlari: ${v.open_asks}`, `Просьбы руководителя: ${v.open_asks}`)}</em>{/if}
      {#if v.late_count}<em>{tr(`${v.late_count} ta bosqich kechikmoqda`,`Просрочено этапов: ${v.late_count}`)}</em>{/if}
    </div>
    <span>{ageDays(v)}</span><span>{v.total}</span><span>{v.owner_name || '—'}</span>
  </a>
{/snippet}

<section class="hf-dashboard" class:immersive>
  <header class="hf-heading">
    <h2>{tr('Vakansiyalar','Вакансии')} <span>{filtered.length}</span></h2>
    {#if immersive ? app.user?.roles.some((r) => r === 'hr' || r === 'recruiter') : isRec()}<button class="btn grad" onclick={newVacancy}>{tr('Yangi vakansiya','Новая вакансия')}</button>{/if}
  </header>
  <div class="hf-filters">
    <input type="search" aria-label={tr('Vakansiyani qidirish','Поиск вакансии')} placeholder={tr('Vakansiyani qidirish','Поиск вакансии')} bind:value={search} />
    <select aria-label={tr('Holati','Статус')} bind:value={stateFilter}>
      <option value="">{tr('Barcha holatlar','Все статусы')}</option>
      <option value="open">{tr('Faol','Активные')}</option>
      <option value="hold">{tr('To‘xtatilgan','Приостановленные')}</option>
      <option value="closed">{tr('Yopilgan','Закрытые')}</option>
    </select>
    <select aria-label={tr('Rekruterlar','Рекрутеры')} bind:value={recruiterFilter}>
      <option value="">{tr('Barcha rekruterlar','Все рекрутеры')}</option>
      {#each recruiters as r}<option value={String(r.id)}>{r.name}</option>{/each}
    </select>
    <select aria-label={tr('Nomzodlar bosqichi','Этап кандидата')} bind:value={stageFilter}>
      {#each stages as stage (stage.id)}<option value={stage.id}>{stage.label} ({stage.count})</option>{/each}
    </select>
  </div>
  {#if loading}<p class="muted"><span class="spin"></span></p>
  {:else if failed}<p class="alert">{hg('hErr','x')}</p>
  {:else if !filtered.length}
    <section class="card"><p class="muted">{search || recruiterFilter || stageFilter || stateFilter ? tr('Filtrlarga mos vakansiya topilmadi.','Вакансий по выбранным фильтрам нет.') : ht('hEmptyVac')}</p>
      {#if search || recruiterFilter || stageFilter || stateFilter}<button class="btn sm" onclick={() => { search=''; recruiterFilter=''; stageFilter=0; stateFilter=''; }}>{tr('Filtrlarni tozalash','Сбросить фильтры')}</button>{/if}
    </section>
  {:else}
    <div class="hf-table-head"><span>{tr('Vakansiya','Вакансия')}</span><span>{tr('Ish vaqti, kun','В работе, дн')}</span><span>{tr('Nomzodlar','Кандидатов')}</span><span>{immersive ? 'HR' : tr('Mas’ul','Рекрутер')}</span></div>
    {#each filtered as v (v.id)}{@render vacancyRow(v)}{/each}
  {/if}
</section>

{#if immersive && selectedVacancyId}<div class="hf-vacancy-backdrop" role="presentation" onclick={(e) => { if (e.target === e.currentTarget) selectedVacancyId = 0; }}><div class="hf-vacancy-overlay" bind:this={vacancyOverlay} role="dialog" aria-modal="true" aria-label={tr('Vakansiya nomzodlari','Кандидаты вакансии')}><button type="button" class="hf-overlay-close" aria-label={tr('Yopish','Закрыть')} onclick={() => selectedVacancyId = 0}>×</button>{#key selectedVacancyId}<Board id={selectedVacancyId} immersive onBack={() => selectedVacancyId = 0} vacancyOptions={items} onSelectVacancy={switchVacancy} />{/key}</div></div>{/if}

{#if creating}
  <Modal onclose={() => { if(!busy) creating=false; }}>
    <form class="stack" onsubmit={create}>
      <h2>{ht('hNewVac')}</h2>
      <label class="f">{ht('hTitle')} *<input bind:value={f.title} required maxlength="120" /></label>
      <label class="f">{tr('Tuzilmadagi bo‘linma','Подразделение в структуре')}<select bind:value={f.node_id} onchange={pickNodeHead}><option value="">{ht('hNone')}</option>{#each hs.meta?.nodes ?? [] as n}<option value={n.id}>{n.name}</option>{/each}</select></label>
      {#if immersive}<label class="f">{tr('Nomzodlar bo‘yicha qarorni kim qabul qiladi','Кто принимает решение по кандидатам')} *<select bind:value={head} required><option value="">—</option>{#each deciders as d (d.id)}<option value={d.id}>{d.name}{d.position ? ` · ${d.position}` : ''}</option>{/each}</select>{#if autoHead && String(autoHead)===String(head)}<small class="muted">{tr('Bo‘linma rahbari — avtomatik qo‘yildi, o‘zgartirish mumkin','Руководитель подразделения — подставлен автоматически, можно изменить')}</small>{/if}</label>{/if}
      <div class="vac-desc">
        <div class="vac-desc-head"><span>{tr('Vazifalar va talablar','Обязанности и требования')} *</span>
          <button type="button" class="btn sm" disabled={drafting || f.title.trim().length < 2} title={f.title.trim().length < 2 ? tr('Avval nomini yozing','Сначала укажите название') : ''} onclick={draftWithAi}><Icon inline name="bot" /> {drafting ? tr('Yozilmoqda…','Пишу…') : tr('AI bilan to‘ldirish','Заполнить с ИИ')}</button></div>
        <textarea bind:value={f.description} required minlength="40" maxlength="5000" rows="9" aria-label={tr('Vazifalar va talablar','Обязанности и требования')}
          placeholder={tr('Vazifalar, talablar (tajriba, ko‘nikmalar, tillar, ish grafigi), sharoitlar','Обязанности, требования (опыт, навыки, языки, график), условия')}></textarea>
        <small class="muted">{tr('AI rezyumelarni shu matn bo‘yicha saralaydi — talablarni aniq yozing.','ИИ сортирует резюме по этому тексту — пишите требования конкретно.')}</small>
      </div>
      <div class="vac-two">
        <label class="f">{ht('hQuota')}<input type="number" min="1" bind:value={f.quota} /></label>
        <label class="f">{tr('Maosh','Зарплата')}<input bind:value={f.salary_range} maxlength="200" placeholder={tr('Masalan: 8–12 mln so‘m','Например: 8–12 млн сум')} /></label>
      </div>
      <label class="f">{tr('Ochilish sababi','Причина открытия')}<select bind:value={f.opening_reason}><option value="">{ht('hNone')}</option>{#each OPENING_REASONS as r}<option value={r.ru}>{app.lang === 'uz' ? r.uz : r.ru}</option>{/each}</select></label>
      <div class="vac-two">
        <label class="f">{ht('hPosition2')}<select bind:value={f.position_code}><option value="">{ht('hNone')}</option>{#each hs.meta?.positions ?? [] as p}<option value={p.code}>{app.lang === 'uz' ? p.uz : p.ru}</option>{/each}</select></label>
        <label class="f">{ht('hDept')}<select bind:value={f.dept_id}><option value="">{ht('hNone')}</option>{#each hs.meta?.departments ?? [] as d}<option value={d.id}>{app.lang === 'uz' ? d.name_uz : d.name_ru}</option>{/each}</select></label>
      </div>
      {#if err}<p class="alert">{err}</p>{/if}
      <div class="row"><button type="button" class="btn" disabled={busy} onclick={() => creating=false}>{ht('hCancel')}</button><button class="btn grad" disabled={busy || drafting}>{ht('hCreate')}</button></div>
    </form>
  </Modal>
{/if}

<style>
  /* a div, not a label: a label would click the AI button when its text is clicked */
  .vac-desc { margin-bottom:14px; font-size:13px; color:var(--muted); }
  .vac-desc textarea { margin-top:6px; color:var(--text); }
  .vac-desc-head { display:flex; justify-content:space-between; align-items:center; gap:.5rem; flex-wrap:wrap; }
  .vac-two { display:grid; grid-template-columns:1fr 1fr; gap:.75rem; }
  @media (max-width:560px) { .vac-two { grid-template-columns:1fr; } }
  .hf-dashboard { min-height:70vh; max-width:1200px; margin:auto; padding:1.3rem 2rem 3rem; }
  .hf-heading { display:flex; align-items:center; justify-content:space-between; gap:1rem; flex-wrap:wrap; }
  .hf-heading h2 { margin:0; }
  .hf-heading h2 span { color:var(--muted); font-size:.85rem; font-weight:400; }
  .hf-filters { display:flex; flex-wrap:wrap; gap:.6rem; margin:1.2rem 0; }
  .hf-filters input,.hf-filters select { width:auto; min-width:12rem; flex:1 1 12rem; }
  .hf-table-head,.hf-vacancy { display:grid; grid-template-columns:minmax(240px,1fr) 120px 100px minmax(140px,.5fr); gap:1rem; align-items:center; }
  .hf-table-head { padding:.6rem .9rem; border-radius:8px; background:var(--card-2); color:var(--muted); font-size:.8rem; }
  .hf-vacancy { padding:.95rem .9rem; border-bottom:1px solid var(--border); color:var(--text); text-decoration:none; }
  .hf-vacancy:hover { background:color-mix(in srgb,var(--accent) 7%,var(--card)); }
  .hf-v-title { display:flex; flex-direction:column; gap:.25rem; }
  .hf-v-title>b { color:var(--accent); }
  .hf-v-title small { color:var(--muted); }
  .hf-v-title em { color:var(--bad); font-size:.78rem; font-style:normal; }
  .hf-v-title em.hf-due { color:var(--muted); }
  .hf-v-title em.hf-mine { color:var(--accent); font-weight:600; }
  .hf-v-title em.hf-ask { color:var(--warn, #d97706); }
  .hf-v-title em.hf-due.soon { color:var(--warn, #d97706); }
  .hf-v-title em.hf-due.over { color:var(--bad); }
  .hf-state { width:max-content; padding:.13rem .45rem; border-radius:99px; color:var(--good); background:color-mix(in srgb,var(--good) 12%,transparent); font-size:.72rem; }
  .hf-state.hold { color:var(--warn); background:color-mix(in srgb,var(--warn) 12%,transparent); }
  .hf-state.closed { color:var(--muted); background:var(--card-2); }
  .hf-vacancy-backdrop { position:fixed; inset:0; z-index:1800; display:grid; place-items:center; padding:20px; background:#000a; }
  .hf-vacancy-overlay { position:relative; box-sizing:border-box; width:min(1600px,96vw); height:min(94vh,1100px); overflow:auto; padding:22px 28px; border:1px solid var(--border); border-radius:18px; box-shadow:0 24px 80px #0008; background:var(--bg,#171719); }
  .hf-overlay-close { position:sticky; top:0; float:right; z-index:2; width:36px; height:36px; border:1px solid var(--border); border-radius:50%; background:var(--card); color:var(--text); font-size:24px; cursor:pointer; }
  @media(max-width:700px) {
    .hf-dashboard { padding:1rem; }
    .hf-table-head { display:none; }
    .hf-vacancy { grid-template-columns:repeat(2,1fr); gap:.35rem; }
    .hf-v-title { grid-column:1/-1; }
    .hf-vacancy-backdrop { padding:0; }
    .hf-vacancy-overlay { width:100vw; height:100vh; border-radius:0; padding:12px; }
  }
</style>
