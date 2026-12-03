<script lang="ts">
  import { api } from '../lib/api';
  import Modal from '../components/Modal.svelte';
  import Icon from '../components/Icon.svelte';
  import Requests from './Requests.svelte';
  import Board from './Board.svelte';
  import { app, go } from '../lib/state.svelte';
  import { hs, isRec, toast, errText, ht, hg, posName } from './store.svelte';
  import { hn } from './h18n';

  let { immersive = false }: { immersive?: boolean } = $props();

  let stateFilter = $state(''), items: any[] = $state([]), loading = $state(true), failed = $state(false);
  let creating = $state(false), busy = $state(false), err = $state(''), actionsOpen = $state(false);
  let requestModal = $state(false);
  let selectedVacancyId = $state(0);
  let requestSource = $state<'new'|'previous'>('new');
  let recruiterFilter = $state(''), groupBy = $state('recruiter'), stageFilter = $state(0), view = $state<'vacancies'|'plan'>('vacancies'), vacancyTreeOpen = $state(true), requestsOpen = $state(false);
  let f = $state({ title: '', dept_id: '', node_id: '', position_code: '', quota: 1, description: '', salary_range: '', category: '', opening_reason: '' });

  const uz = $derived(app.lang === 'uz');
  const tr = (a: string, b: string) => uz ? a : b;
  const inWorkspace = (tab: string) => { if (immersive) location.hash = `#/team/hire?tab=${tab}`; else go(tab === 'candidates' ? '/hire/people' : tab === 'interviews' ? '/hire/cal' : '/hire/req'); };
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
    && (!stageFilter || Number(v.status_counts?.[stageFilter] ?? 0) > 0))
    .sort((a,b) => groupBy === 'recruiter'
      ? String(recruitersOf(a)[0]?.name ?? a.owner_name ?? '').localeCompare(String(recruitersOf(b)[0]?.name ?? b.owner_name ?? ''), app.lang === 'uz' ? 'uz' : 'ru') || String(a.title).localeCompare(String(b.title), app.lang === 'uz' ? 'uz' : 'ru')
      : String(a.title).localeCompare(String(b.title), app.lang === 'uz' ? 'uz' : 'ru')));
  const recruiterGroups = $derived.by(() => {
    const groups = new Map<string, { id: string; name: string; vacancies: any[] }>();
    for (const v of filtered) {
      const assignedMembers = recruitersOf(v);
      const assigned = recruiterFilter
        ? (assignedMembers.filter((r: any) => String(r.id) === recruiterFilter).length
          ? assignedMembers.filter((r: any) => String(r.id) === recruiterFilter)
          : recruiters.filter((r: any) => String(r.id) === String(v.owner_id) && String(r.id) === recruiterFilter))
        : assignedMembers.length ? assignedMembers : recruiters.filter((r: any) => String(r.id) === String(v.owner_id));
      const targets = assigned.length ? assigned : [{ id: 'unassigned', name: tr('Tayinlanmagan','Не назначен') }];
      for (const r of targets) {
        const key = String(r.id);
        const group = groups.get(key) ?? { id: key, name: r.name, vacancies: [] };
        group.vacancies.push(v);
        groups.set(key, group);
      }
    }
    return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name, app.lang === 'uz' ? 'uz' : 'ru'));
  });
  const plans = $derived(recruiters.filter((person: any) => !recruiterFilter || String(person.id) === recruiterFilter).map((person: any) => {
    const own = items.filter((v) => matchesRecruiter(v, String(person.id)));
    return { ...person, vacancies: own.filter((v) => v.state === 'open').length,
      active: own.reduce((n, v) => n + Number(v.active ?? 0), 0), hired: own.reduce((n, v) => n + Number(v.hired ?? 0), 0),
      late: own.reduce((n, v) => n + Number(v.late_count ?? 0), 0) };
  }));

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
  async function create(e: Event) {
    e.preventDefault(); if (busy) return; busy = true; err = '';
    try {
      const r = await api.post('/api/hire/vacancies', { ...f, dept_id: f.dept_id || null, node_id: f.node_id || null, position_code: f.position_code || null });
      if (immersive) { selectedVacancyId = r.vacancy.id; await load(); }
      else location.hash = `#/hire/v/${r.vacancy.id}`;
    } catch (x) { err = errText(x); } finally { busy = false; }
  }
  function openVacancy(e: MouseEvent, id: number) {
    if (!immersive) return;
    e.preventDefault(); selectedVacancyId = id;
  }
  function quick(action: string) {
    if (action !== 'request') actionsOpen = false;
    if (action === 'vacancy' || action === 'multi') { f = { title: '', dept_id: '', node_id: '', position_code: '', quota: action === 'multi' ? 2 : 1, description: '', salary_range: '', category: '', opening_reason: '' }; creating = true; err = ''; }
    else if (action === 'candidate') immersive ? inWorkspace('candidates') : go('/hire/people?add=1');
    else if (action === 'request' || action === 'request-previous') { requestSource = action === 'request-previous' ? 'previous' : 'new'; requestModal = true; }
    else if (action === 'event') immersive ? inWorkspace('interviews') : go('/hire/cal?new=1');
  }
  const ageDays = (v: any) => Math.max(0, Math.floor((Date.now() - new Date(v.opened_at ?? v.created_at).getTime()) / 86400000));
  const deptName = (id: number) => { const d = hs.meta?.departments.find((x: any) => x.id === id); return d ? (uz ? d.name_uz : d.name_ru) : ''; };
  const stateLabel = (s: string) => ({ open: tr('Faol','Активна'), hold: tr('To‘xtatilgan','Приостановлена'), closed: tr('Yopilgan','Закрыта') }[s] ?? s);
  const requestsLabel = (count: number) => {
    if (uz) return `${count} ochiq ariza`;
    const lastTwo = count % 100, last = count % 10;
    const noun = lastTwo >= 11 && lastTwo <= 14 ? 'открытых заявок' : last === 1 ? 'открытая заявка' : last >= 2 && last <= 4 ? 'открытые заявки' : 'открытых заявок';
    return `${count} ${noun}`;
  };
</script>

{#snippet vacancyRow(v: any, grouped: boolean)}
  <a class="hf-vacancy" class:grouped href={`#/hire/v/${v.id}`} onclick={(e) => openVacancy(e, v.id)}>
    <div class="hf-v-title"><b>⚑ {v.title}</b><span class="hf-state" class:hold={v.state==='hold'} class:closed={v.state==='closed'}>{stateLabel(v.state)} · {v.hired}/{v.quota}</span>
      <small>{deptName(v.dept_id) || v.node_id || posName(v.position_code) || tr('Bo‘lim ko‘rsatilmagan','Подразделение не указано')} · {v.active} {tr('ochiq nomzod','активных кандидатов')}{v.request_count?` · ${v.request_count} ${tr('ariza','заявки')}`:''}</small>
      {#if v.late_count}<em>{tr(`${v.late_count} ta bosqich kechikmoqda`,`Просрочено этапов: ${v.late_count}`)}</em>{/if}
    </div>
    <span>{ageDays(v)}</span><span>{v.total}</span>{#if !grouped}<span>{v.owner_name || '—'}</span>{/if}
  </a>
{/snippet}

<section class="hf-dashboard" class:immersive>
  <div class="hf-workspace">
    <aside class="hf-tools">
      <a class="hf-brand" href="#/home"><i></i><b>Qadam</b></a>
      <a href={immersive?'#/team/hire?tab=candidates':'#/hire/people'}>♙ <span>{tr('Barcha nomzodlar','Все кандидаты')}</span></a>
      <a href={immersive?'#/hire/rep':'#/hire/rep'}>▥ <span>{tr('Analitika','Аналитика')}</span></a>
      <a href={immersive?'#/team/hire?tab=interviews':'#/hire/cal'}>▦ <span>{tr('Kalendar','Календарь')}</span></a>
      <div class="hf-side-section">
        <button type="button" aria-expanded={requestsOpen} onclick={() => requestsOpen=!requestsOpen}>▤ <span>{tr('Arizalar','Заявки')}</span><small>{requestsOpen?tr('Yopish','Скрыть'):tr('Ochish','Раскрыть')}</small></button>
        {#if requestsOpen}<a class="hf-sub-link" href={immersive?'#/team/hire?tab=requests':'#/hire/req'}>{tr('Barcha arizalar','Все заявки')}</a>{/if}
      </div>
      <button type="button" class="hf-vacancy-toggle" class:active={stateFilter==='open'} aria-expanded={vacancyTreeOpen} onclick={() => vacancyTreeOpen=!vacancyTreeOpen}>▰ <span>{tr('Mening vakansiyalarim','Мои вакансии')}</span><b>{vacancyTreeOpen?'⌄':'›'}</b></button>
      {#if vacancyTreeOpen}<div class="hf-vacancy-list">
        {#each items.filter((v:any)=>v.state!=='closed') as v (v.id)}
          <a class="hf-side-vacancy" href={`#/hire/v/${v.id}`} onclick={(e) => openVacancy(e, v.id)}>
            <b>{v.title} <span>{v.hired}/{v.quota}</span></b><small>{deptName(v.dept_id) || v.node_id || posName(v.position_code) || tr('Bo‘lim ko‘rsatilmagan','Подразделение не указано')}</small>
            <small>{requestsLabel(Number(v.request_count??0))}</small>
          </a>
        {:else}<p class="hf-empty-side">{tr('Faol vakansiyalar yo‘q','Нет активных вакансий')}</p>{/each}
      </div>{/if}
      {#if immersive}<a href="#/team/hire?tab=ready">✓ <span>{tr('Ishga chiqish','Выход на работу')}</span></a>{/if}
      <button type="button" class:active={stateFilter==='closed'} onclick={() => stateFilter=stateFilter==='closed'?'':'closed'}>▱ <span>{tr('Yopilgan vakansiyalar','Закрытые вакансии')}</span></button>
      <div class="hf-plus-wrap">
        <button class="hf-plus" type="button" aria-label={tr('Yaratish','Создать')} aria-expanded={actionsOpen} onclick={() => actionsOpen=!actionsOpen}>+</button>
        {#if actionsOpen}<div class="hf-plus-menu">
          {#if isRec()}<button onclick={() => quick('vacancy')}>{tr('Vakansiya yaratish','Добавить вакансию')}</button>{/if}
          <button onclick={() => quick('multi')}>{tr('Bir nechta xodim uchun vakansiya','Добавить мультивакансию')}</button>
          <button onclick={() => quick('candidate')}>{tr('Nomzod qo‘shish','Добавить кандидата')}</button>
          <div class="hf-request-menu">
            <button onclick={() => quick('request')}>{tr('Vakansiya uchun ariza','Заявка на подбор')} <span aria-hidden="true">›</span></button>
            <div class="hf-request-submenu">
              <button onclick={() => quick('request')}>{tr('Yangi ariza','Новая заявка на подбор')}</button>
              <button onclick={() => quick('request-previous')}>{tr('Oldingi arizadan foydalanish','Подставить текст из прошлой заявки')}</button>
            </div>
          </div>
          <button onclick={() => quick('event')}>{tr('Suhbat yoki tadbir','Добавить событие')}</button>
        </div>{/if}
      </div>
    </aside>

    <main class="hf-content">
      <nav class="hf-pipeline" aria-label={tr('Nomzodlar bosqichlari','Этапы кандидатов')}>
        {#each stages as s (s.id)}<button type="button" class:active={stageFilter===s.id} onclick={() => stageFilter=s.id}><span>{s.label}</span><b>{s.count}</b></button>{/each}
      </nav>

      <div class="hf-main">
      <header class="hf-title-row"><h2><Icon inline name="rocket" /> {tr('Kun manzarasi','Картина дня')}</h2></header>
      <div class="hf-main-head">
        <div class="hf-switch"><button class:active={view==='vacancies'} onclick={() => view='vacancies'}>{tr('Vakansiyalar','Вакансии')}</button><button class:active={view==='plan'} onclick={() => view='plan'}>{tr('Yollash rejasi','План подбора')}</button></div>
      </div>
      <div class="hf-filters">
        <select aria-label={tr('Tartiblash','Сортировка')} bind:value={groupBy}><option value="recruiter">{tr('Rekruterlar bo‘yicha','По рекрутерам')}</option><option value="vacancy">{tr('Vakansiyalar bo‘yicha','По вакансиям')}</option></select>
        <select aria-label={tr('Rekruterlar','Рекрутеры')} bind:value={recruiterFilter}><option value="">{tr('Rekruterlar: barchasi','Рекрутеры: Все')}</option>{#each recruiters as r}<option value={String(r.id)}>{r.name}</option>{/each}</select>
      </div>

      {#if loading}<p class="muted"><span class="spin"></span></p>
      {:else if failed}<p class="alert">{hg('hErr','x')}</p>
      {:else if view==='plan'}
        <div class="hf-plan">
          {#each plans as p (p.id)}<article class="hf-plan-row"><div><b>{p.name}</b><small>{p.vacancies} {tr('faol vakansiya','активных вакансий')}</small></div><span>{tr('Nomzodlar','Кандидаты')}: <b>{p.active}</b></span><span>{tr('Ishga olindi','Нанято')}: <b>{p.hired}</b> / {p.vacancies}</span><span class:late={p.late>0}>{p.late ? `${tr('Kechikkan bosqichlar','Просроченные этапы')}: ${p.late}` : tr('Kechikish yo‘q','Без просрочек')}</span></article>
          {:else}<p class="muted">{tr('Rekruterlar vakansiyaga tayinlanmagan.','Рекрутеры пока не назначены на вакансии.')}</p>{/each}
        </div>
      {:else if !filtered.length}<section class="card"><p class="muted">{recruiterFilter || stageFilter || stateFilter ? tr('Tanlangan filtrlarga mos vakansiyalar yo‘q.','По выбранным фильтрам вакансий нет.') : ht('hEmptyVac')}</p>{#if recruiterFilter || stageFilter || stateFilter}<button class="btn sm" onclick={() => { recruiterFilter=''; stageFilter=0; stateFilter=''; }}>{tr('Filtrlarni tozalash','Сбросить фильтры')}</button>{/if}</section>
      {:else if groupBy === 'recruiter'}
        {#each recruiterGroups as group (group.id)}
          <div class="hf-table-head grouped"><span>♙ {group.name} <small>{group.vacancies.length}</small></span><span>{tr('Ish vaqti, kun','В работе, дн')}</span><span>{tr('Nomzodlar','Кандидатов')}</span></div>
          {#each group.vacancies as v (`${group.id}:${v.id}`)}{@render vacancyRow(v, true)}{/each}
        {/each}
      {:else}
        <div class="hf-table-head"><span>{tr('Vakansiya','Вакансия')}</span><span>{tr('Ish vaqti, kun','В работе, дн')}</span><span>{tr('Nomzodlar','Кандидатов')}</span><span>{tr('Mas’ul','Рекрутер')}</span></div>
        {#each filtered as v (v.id)}{@render vacancyRow(v, false)}{/each}
      {/if}
      </div>
    </main>
  </div>
</section>

{#if requestModal}<Requests modalOnly initialOpen initialSource={requestSource} guided={!!app.user?.roles.includes('head')} onclose={() => { requestModal = false; actionsOpen = false; }} />{/if}
{#if immersive && selectedVacancyId}<div class="hf-vacancy-backdrop" role="presentation" onclick={(e) => { if (e.target === e.currentTarget) selectedVacancyId = 0; }}><div class="hf-vacancy-overlay" role="dialog" aria-modal="true" aria-label={tr('Vakansiya nomzodlari','Кандидаты вакансии')}><button type="button" class="hf-overlay-close" aria-label={tr('Yopish','Закрыть')} onclick={() => selectedVacancyId = 0}>×</button><Board id={selectedVacancyId} immersive onBack={() => selectedVacancyId = 0} /></div></div>{/if}

{#if creating}
  <Modal onclose={() => { if(!busy) creating=false; }}>
    <form class="stack" onsubmit={create}>
      <h2>{ht('hNewVac')}</h2>
      <label class="f">{ht('hTitle')} *<input bind:value={f.title} required maxlength="120" /></label>
      <label class="f">{ht('hDept')}<select bind:value={f.dept_id}><option value="">{ht('hNone')}</option>{#each hs.meta?.departments ?? [] as d}<option value={d.id}>{app.lang === 'uz' ? d.name_uz : d.name_ru}</option>{/each}</select></label>
      <label class="f">{tr('Tuzilmadagi bo‘linma','Подразделение в структуре')}<select bind:value={f.node_id}><option value="">{ht('hNone')}</option>{#each hs.meta?.nodes ?? [] as n}<option value={n.id}>{n.name}</option>{/each}</select></label>
      <label class="f">{ht('hPosition2')}<select bind:value={f.position_code}><option value="">{ht('hNone')}</option>{#each hs.meta?.positions ?? [] as p}<option value={p.code}>{app.lang === 'uz' ? p.uz : p.ru}</option>{/each}</select></label>
      <label class="f">{tr('Maosh','Зарплата')}<input bind:value={f.salary_range} maxlength="200" placeholder={tr('Masalan: 8–12 mln so‘m','Например: 8–12 млн сум')} /></label>
      <label class="f">{tr('Vakansiya toifasi','Категория вакансии')}<input bind:value={f.category} maxlength="120" /></label>
      <label class="f">{tr('Ochilish sababi','Причина открытия')}<input bind:value={f.opening_reason} maxlength="500" /></label>
      <label class="f">{ht('hQuota')}<input type="number" min="1" bind:value={f.quota} /></label>
      <label class="f">{ht('hDesc')}<textarea bind:value={f.description} maxlength="5000"></textarea></label>
      {#if err}<p class="alert">{err}</p>{/if}
      <div class="row"><button type="button" class="btn" disabled={busy} onclick={() => creating=false}>{ht('hCancel')}</button><button class="btn grad" disabled={busy}>{ht('hCreate')}</button></div>
    </form>
  </Modal>
{/if}

<style>
  .hf-dashboard { --hf-side:#18243a; --hf-side-hover:#273653; min-height:100vh; }
  .hf-title-row { display:flex; align-items:center; margin:1.5rem 0 .8rem; }
  .hf-title-row h2 { font-size:1.35rem; margin:0; }
  .hf-pipeline { display:flex; overflow:auto; gap:.3rem; margin:0 -36px; padding:0 20px; border-bottom:1px solid var(--border); background:var(--card-2); }
  .hf-pipeline button { display:flex; align-items:center; gap:.5rem; white-space:nowrap; border:0; border-bottom:2px solid transparent; padding:.7rem .8rem; background:transparent; color:var(--muted); cursor:pointer; }
  .hf-pipeline button.active { color:var(--accent-ink); border-color:var(--accent); font-weight:700; }
  .hf-pipeline b { font-size:.75rem; color:var(--muted); }
  .hf-workspace { display:grid; grid-template-columns:250px minmax(0,1fr); gap:0; align-items:stretch; min-height:100vh; }
  .hf-tools { position:sticky; top:0; z-index:2; display:flex; flex-direction:column; gap:.25rem; box-sizing:border-box; width:250px; height:100vh; min-height:100vh; overflow:visible; padding:1rem; background:linear-gradient(160deg,#203d63 0%,#172b47 42%,#142239 100%); color:#e8eef8; }
  .hf-tools a,.hf-tools>button,.hf-side-section button { display:flex; align-items:center; gap:.7rem; width:100%; border:0; border-radius:8px; padding:.65rem .7rem; background:transparent; color:inherit; text-align:left; text-decoration:none; font:inherit; cursor:pointer; }
  .hf-tools .hf-brand { display:grid; grid-template-columns:28px 1fr; gap:0 .65rem; align-items:center; margin-bottom:.7rem; padding:.55rem .65rem .8rem; border-bottom:1px solid #ffffff20; }
  .hf-brand i { grid-row:span 2; width:28px; height:28px; border-radius:50%; background:#25cfe8; }
  .hf-brand b { font-size:1rem; }
  .hf-tools a:hover,.hf-tools>button:hover,.hf-side-section button:hover,.hf-tools .active { background:var(--hf-side-hover); }
  .hf-tools span { flex:1; }
  .hf-tools .hf-side-section { margin-top:.5rem; padding-top:.45rem; border-top:1px solid #ffffff20; }
  .hf-side-section button small { color:#aab5c8; font-size:.7rem; }
  .hf-side-section .hf-sub-link { margin-left:1.9rem; width:calc(100% - 1.9rem); padding:.4rem .55rem; color:#c4cede; font-size:.78rem; }
  .hf-vacancy-toggle { flex:none; }
  .hf-vacancy-toggle b { color:#bcc8db; font-weight:500; }
  .hf-vacancy-list { flex:1 1 auto; min-height:0; overflow-y:auto; overscroll-behavior:contain; scrollbar-width:thin; scrollbar-color:#ffffff40 transparent; padding:0 .1rem .5rem; }
  .hf-side-vacancy { display:flex!important; flex-direction:column; align-items:flex-start!important; gap:.1rem!important; padding:.5rem .6rem!important; color:#dbe7f6!important; }
  .hf-side-vacancy b { width:100%; color:#e8eef8; font-size:.78rem; font-weight:600; }
  .hf-side-vacancy b span { float:right; color:#9eacc2; font-weight:400; }
  .hf-side-vacancy small { max-width:100%; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:#9eacc2; font-size:.68rem; }
  .hf-empty-side { padding:.5rem .6rem; color:#aab5c8; font-size:.75rem; }
  .hf-plus-wrap { position:relative; flex:none; margin-top:auto; }
  .hf-plus { width:44px; height:44px; border:0; border-radius:50%; background:var(--accent); color:var(--accent-ink); font-size:30px; line-height:1; cursor:pointer; box-shadow:0 6px 18px #0003; }
  .hf-plus-menu { position:absolute; left:0; bottom:52px; z-index:5; width:245px; padding:.4rem; background:var(--card); border:1px solid var(--border); border-radius:12px; box-shadow:0 10px 28px #0003; }
  .hf-plus-menu button { display:block; width:100%; border:0; border-radius:8px; padding:.65rem .7rem; background:transparent; color:var(--text); text-align:left; cursor:pointer; }
  .hf-plus-menu button:hover { background:var(--card-2); }
  .hf-request-menu { position:relative; }
  .hf-request-menu>button { display:flex; justify-content:space-between; align-items:center; }
  .hf-request-menu>button span { color:var(--muted); }
  .hf-request-submenu { display:none; position:absolute; left:100%; bottom:0; z-index:6; width:245px; padding:.4rem; background:var(--card); border:1px solid var(--border); border-radius:12px; box-shadow:0 10px 28px #0003; }
  .hf-request-menu:hover .hf-request-submenu,.hf-request-menu:focus-within .hf-request-submenu { display:block; }
  .hf-content { min-width:0; padding:0 36px 48px; }
  .hf-main { min-width:0; max-width:1100px; }
  .hf-main-head { display:flex; align-items:center; gap:1rem; border-bottom:1px solid var(--border); }
  .hf-switch { display:flex; gap:.4rem; }
  .hf-switch button { border:0; padding:.45rem .2rem; margin-right:.65rem; background:transparent; color:var(--muted); font:inherit; cursor:pointer; }
  .hf-switch button.active { color:var(--accent); font-weight:700; border-bottom:2px solid var(--accent); }
  .hf-filters { display:flex; align-items:center; gap:.5rem; margin:1rem 0 1.3rem; }
  .hf-filters select { width:auto; min-width:180px; }
  .hf-table-head,.hf-vacancy { display:grid; grid-template-columns:minmax(240px,1fr) 130px 110px minmax(150px,.55fr); gap:1rem; align-items:center; }
  .hf-table-head.grouped,.hf-vacancy.grouped { grid-template-columns:minmax(240px,1fr) 130px 110px; }
  .hf-table-head { padding:.55rem .85rem; border-radius:8px; background:var(--card-2); color:var(--muted); font-size:.78rem; }
  .hf-table-head small { margin-left:.35rem; color:var(--muted); }
  .hf-vacancy { padding:.9rem .85rem; border-bottom:1px solid var(--border); color:var(--text); text-decoration:none; }
  .hf-vacancy:hover { background:color-mix(in srgb,var(--accent) 7%,var(--card)); }
  .hf-v-title { display:flex; flex-direction:column; gap:.25rem; }
  .hf-v-title>b { color:var(--accent); }
  .hf-v-title small { color:var(--muted); }
  .hf-v-title em { color:var(--bad); font-size:.78rem; font-style:normal; }
  .hf-state { width:max-content; padding:.13rem .45rem; border-radius:99px; color:var(--good); background:color-mix(in srgb,var(--good) 12%,transparent); font-size:.72rem; }
  .hf-state.hold { color:var(--warn); background:color-mix(in srgb,var(--warn) 12%,transparent); }
  .hf-state.closed { color:var(--muted); background:var(--card-2); }
  .hf-plan { display:flex; flex-direction:column; }
  .hf-plan-row { display:grid; grid-template-columns:minmax(180px,1fr) repeat(3,minmax(130px,.6fr)); gap:1rem; align-items:center; padding:1rem .85rem; border-bottom:1px solid var(--border); }
  .hf-plan-row>div { display:flex; flex-direction:column; gap:.25rem; }
  .hf-plan-row small,.hf-plan-row>span:last-child { color:var(--muted); }
  .hf-plan-row .late { color:var(--bad)!important; }
  .hf-dashboard.immersive { box-sizing:border-box; height:100vh; overflow:hidden; }
  .hf-dashboard.immersive .hf-workspace { height:100%; min-height:0; overflow:hidden; }
  .hf-dashboard.immersive .hf-tools { height:100%; min-height:0; }
  .hf-dashboard.immersive .hf-content { position:sticky; top:0; height:100%; overflow-y:auto; overscroll-behavior:contain; scrollbar-width:thin; }
  .hf-vacancy-backdrop { position:fixed; inset:0; z-index:1800; display:grid; place-items:center; padding:20px; background:#000a; }
  .hf-vacancy-overlay { position:relative; box-sizing:border-box; width:min(1600px,96vw); height:min(94vh,1100px); overflow:auto; padding:22px 28px; border:1px solid var(--border); border-radius:18px; box-shadow:0 24px 80px #0008; background:var(--bg,#171719); }
  .hf-overlay-close { position:sticky; top:0; float:right; z-index:2; width:36px; height:36px; border:1px solid var(--border); border-radius:50%; background:var(--card); color:var(--text); font-size:24px; cursor:pointer; }
  @media(max-width:700px) { .hf-vacancy-backdrop { padding:0; } .hf-vacancy-overlay { width:100vw; height:100vh; border-radius:0; padding:12px; } }
  @media(max-width:950px) { .hf-dashboard.immersive { height:auto; min-height:100vh; overflow:visible; } .hf-workspace,.hf-dashboard.immersive .hf-workspace { height:auto; min-height:100vh; overflow:visible; grid-template-columns:1fr; } .hf-tools,.hf-dashboard.immersive .hf-tools { position:relative; top:auto; width:100%; height:auto; min-height:0; flex-direction:row; flex-wrap:wrap; padding:1rem 1rem 4rem; } .hf-vacancy-list { flex:1 0 100%; max-height:260px; } .hf-tools a,.hf-tools>button { width:auto; } .hf-tools .hf-brand { flex:1 0 100%; } .hf-plus-wrap { margin-top:0; } .hf-content,.hf-dashboard.immersive .hf-content { position:relative; top:auto; height:auto; overflow:visible; padding:0 18px 36px; } .hf-pipeline { margin:0 -18px; } }
  @media(max-width:650px) { .hf-filters { flex-wrap:wrap; } .hf-filters select { min-width:0; } .hf-table-head { display:none; } .hf-vacancy,.hf-vacancy.grouped { grid-template-columns:1fr auto; gap:.25rem .75rem; } .hf-v-title { grid-column:1/-1; } .hf-plan-row { grid-template-columns:1fr 1fr; } .hf-content { padding:0 12px 28px; } .hf-pipeline { margin:0 -12px; } }
</style>
