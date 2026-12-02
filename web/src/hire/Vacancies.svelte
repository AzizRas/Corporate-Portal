<script lang="ts">
  import { api } from '../lib/api';
  import Modal from '../components/Modal.svelte';
  import { app, go } from '../lib/state.svelte';
  import { hs, isRec, toast, errText, ht, hg, posName } from './store.svelte';
  import { hn } from './h18n';

  let { immersive = false }: { immersive?: boolean } = $props();

  let stateFilter = $state(''), items: any[] = $state([]), loading = $state(true), failed = $state(false);
  let creating = $state(false), busy = $state(false), err = $state(''), actionsOpen = $state(false);
  let recruiterFilter = $state(''), stageFilter = $state(0), view = $state<'vacancies'|'plan'>('vacancies');
  let f = $state({ title: '', dept_id: '', node_id: '', position_code: '', quota: 1, description: '', salary_range: '', category: '', opening_reason: '' });

  const uz = $derived(app.lang === 'uz');
  const tr = (a: string, b: string) => uz ? a : b;
  const inWorkspace = (tab: string) => { if (immersive) location.hash = `#/team/hire?tab=${tab}`; else go(tab === 'candidates' ? '/hire/people' : tab === 'interviews' ? '/hire/cal' : '/hire/req'); };
  const statuses = $derived((hs.meta?.statuses ?? []).filter((s: any) => s.active).sort((a: any,b: any) => a.ord-b.ord));
  const stages = $derived([
    { id: 0, label: tr('Barcha nomzodlar','Все кандидаты'), count: matchingCandidates() },
    ...statuses.map((s: any) => ({ id: s.id, label: hn(s), count: matchingCandidates(s.id) }))
  ]);
  const recruiters = $derived([...new Map(items.flatMap((v) => v.members ?? []).filter((m: any) => m.role === 'recruiter').map((m: any) => [m.id, m])).values()]);
  const filtered = $derived(items.filter((v) => (!recruiterFilter || (v.members ?? []).some((m: any) => String(m.id) === recruiterFilter))
    && (!stageFilter || Number(v.status_counts?.[stageFilter] ?? 0) > 0)));
  const plans = $derived(recruiters.map((person: any) => {
    const own = items.filter((v) => (v.members ?? []).some((m: any) => m.id === person.id));
    return { ...person, vacancies: own.filter((v) => v.state === 'open').length,
      active: own.reduce((n, v) => n + Number(v.active ?? 0), 0), hired: own.reduce((n, v) => n + Number(v.hired ?? 0), 0),
      late: own.reduce((n, v) => n + Number(v.late_count ?? 0), 0) };
  }));

  function matchingCandidates(statusId = 0) {
    const rows = items.filter((v) => v.state !== 'closed' && (!recruiterFilter || (v.members ?? []).some((m: any) => String(m.id) === recruiterFilter)));
    return rows.reduce((n, v) => n + (statusId ? Number(v.status_counts?.[statusId] ?? 0) : Number(v.total ?? 0)), 0);
  }
  async function load() {
    loading = true;
    try { items = (await api.get(`/api/hire/vacancies${stateFilter ? `?state=${stateFilter}` : ''}`)).vacancies; failed = false; }
    catch { failed = true; } finally { loading = false; }
  }
  load();
  async function create(e: Event) {
    e.preventDefault(); if (busy) return; busy = true; err = '';
    try {
      const r = await api.post('/api/hire/vacancies', { ...f, dept_id: f.dept_id || null, node_id: f.node_id || null, position_code: f.position_code || null });
      location.hash = `#/hire/v/${r.vacancy.id}`;
    } catch (x) { err = errText(x); } finally { busy = false; }
  }
  function quick(action: string) {
    actionsOpen = false;
    if (action === 'vacancy' || action === 'multi') { f = { title: '', dept_id: '', node_id: '', position_code: '', quota: action === 'multi' ? 2 : 1, description: '', salary_range: '', category: '', opening_reason: '' }; creating = true; err = ''; }
    else if (action === 'candidate') immersive ? inWorkspace('candidates') : go('/hire/people?add=1');
    else if (action === 'request') immersive ? inWorkspace('requests') : go('/hire/req?new=1');
    else if (action === 'event') immersive ? inWorkspace('interviews') : go('/hire/cal?new=1');
  }
  const ageDays = (v: any) => Math.max(0, Math.floor((Date.now() - new Date(v.opened_at ?? v.created_at).getTime()) / 86400000));
  const deptName = (id: number) => { const d = hs.meta?.departments.find((x: any) => x.id === id); return d ? (uz ? d.name_uz : d.name_ru) : ''; };
  const stateLabel = (s: string) => ({ open: tr('Faol','Активна'), hold: tr('To‘xtatilgan','Приостановлена'), closed: tr('Yopilgan','Закрыта') }[s] ?? s);
</script>

<section class="hf-dashboard">
  <div class="hf-workspace">
    <aside class="hf-tools">
      <a class="hf-brand" href="#/home"><i></i><b>Qadam</b><span>{tr('Portalga qaytish','Вернуться в портал')}</span></a>
      <a href={immersive?'#/team/hire?tab=candidates':'#/hire/people'}>♙ <span>{tr('Barcha nomzodlar','Все кандидаты')}</span></a>
      {#if !immersive}<a href="#/hire/rep">▥ <span>{tr('Analitika','Аналитика')}</span></a>{/if}
      <a href={immersive?'#/team/hire?tab=interviews':'#/hire/cal'}>▦ <span>{tr('Kalendar','Календарь')}</span></a>
      <a href={immersive?'#/team/hire?tab=requests':'#/hire/req'}>▤ <span>{tr('Arizalar','Заявки')}</span></a>
      {#if immersive}<a href="#/team/hire?tab=ready">✓ <span>{tr('Ishga chiqish','Выход на работу')}</span></a>{/if}
      <button type="button" class:active={stateFilter==='open'} onclick={() => { stateFilter=stateFilter==='open'?'':'open'; load(); }}>▰ <span>{tr('Mening vakansiyalarim','Мои вакансии')}</span></button>
      <button type="button" class:active={stateFilter==='closed'} onclick={() => { stateFilter=stateFilter==='closed'?'':'closed'; load(); }}>▱ <span>{tr('Yopilgan vakansiyalar','Закрытые вакансии')}</span></button>
      <div class="hf-plus-wrap">
        <button class="hf-plus" type="button" aria-label={tr('Yaratish','Создать')} aria-expanded={actionsOpen} onclick={() => actionsOpen=!actionsOpen}>+</button>
        {#if actionsOpen}<div class="hf-plus-menu">
          {#if isRec()}<button onclick={() => quick('vacancy')}>{tr('Vakansiya yaratish','Добавить вакансию')}</button>{/if}
          <button onclick={() => quick('multi')}>{tr('Bir nechta xodim uchun vakansiya','Добавить мультивакансию')}</button>
          <button onclick={() => quick('candidate')}>{tr('Nomzod qo‘shish','Добавить кандидата')}</button>
          <button onclick={() => quick('request')}>{tr('Vakansiya uchun ariza','Заявка на подбор')}</button>
          <button onclick={() => quick('event')}>{tr('Suhbat yoki tadbir','Добавить событие')}</button>
        </div>{/if}
      </div>
    </aside>

    <main class="hf-content">
      <header class="hf-title-row">
        <div><h2>◈ {tr('Kun manzarasi','Картина дня')}</h2><p class="muted small">{tr('Vakansiyalar, nomzodlar va bugungi ishlar','Вакансии, кандидаты и текущие задачи')}</p></div>
        <label class="f hf-filter">{tr('Rekruterlar','Рекрутеры')}<select bind:value={recruiterFilter}><option value="">{tr('Barchasi','Все')}</option>{#each recruiters as r}<option value={r.id}>{r.name}</option>{/each}</select></label>
      </header>

      <nav class="hf-pipeline" aria-label={tr('Nomzodlar bosqichlari','Этапы кандидатов')}>
        {#each stages as s (s.id)}<button type="button" class:active={stageFilter===s.id} onclick={() => stageFilter=s.id}><span>{s.label}</span><b>{s.count}</b></button>{/each}
      </nav>

      <div class="hf-main">
      <div class="hf-main-head">
        <div class="hf-switch"><button class:active={view==='vacancies'} onclick={() => view='vacancies'}>{tr('Vakansiyalar','Вакансии')}</button><button class:active={view==='plan'} onclick={() => view='plan'}>{tr('Yollash rejasi','План подбора')}</button></div>
        <div class="row wrap">
          <select aria-label={tr('Vakansiyalar holati','Статус вакансий')} bind:value={stateFilter} onchange={load}>
            <option value="">{tr('Barcha holatlar','Все статусы')}</option><option value="open">{stateLabel('open')}</option><option value="hold">{stateLabel('hold')}</option><option value="closed">{stateLabel('closed')}</option>
          </select>
          {#if isRec()}<button class="btn grad" onclick={() => quick('vacancy')}>+ {ht('hNewVac')}</button>{/if}
        </div>
      </div>

      {#if loading}<p class="muted"><span class="spin"></span></p>
      {:else if failed}<p class="alert">{hg('hErr','x')}</p>
      {:else if view==='plan'}
        <div class="hf-plan">
          {#each plans as p (p.id)}<article class="hf-plan-row"><div><b>{p.name}</b><small>{p.vacancies} {tr('faol vakansiya','активных вакансий')}</small></div><span>{tr('Nomzodlar','Кандидаты')}: <b>{p.active}</b></span><span>{tr('Ishga olindi','Нанято')}: <b>{p.hired}</b> / {p.vacancies}</span><span class:late={p.late>0}>{p.late ? `${tr('Kechikkan bosqichlar','Просроченные этапы')}: ${p.late}` : tr('Kechikish yo‘q','Без просрочек')}</span></article>
          {:else}<p class="muted">{tr('Rekruterlar vakansiyaga tayinlanmagan.','Рекрутеры пока не назначены на вакансии.')}</p>{/each}
        </div>
      {:else if !filtered.length}<section class="card"><p class="muted">{stageFilter ? tr('Bu bosqichda nomzodli vakansiyalar yo‘q.','Нет вакансий с кандидатами на этом этапе.') : ht('hEmptyVac')}</p></section>
      {:else}
        <div class="hf-table-head"><span>{tr('Vakansiya','Вакансия')}</span><span>{tr('Ish vaqti','В работе, дней')}</span><span>{tr('Nomzodlar','Кандидаты')}</span><span>{tr('Mas’ul','Ответственный')}</span></div>
        {#each filtered as v (v.id)}
          <a class="hf-vacancy" href={`#/hire/v/${v.id}`}>
            <div class="hf-v-title"><b>⚑ {v.title}</b><span class="hf-state" class:hold={v.state==='hold'} class:closed={v.state==='closed'}>{stateLabel(v.state)} · {v.hired}/{v.quota}</span>
              <small>{deptName(v.dept_id) || v.node_id || posName(v.position_code) || tr('Bo‘lim ko‘rsatilmagan','Подразделение не указано')} · {v.active} {tr('ochiq nomzod','активных кандидатов')}{v.request_count?` · ${v.request_count} ${tr('ariza','заявки')}`:''}</small>
              {#if v.late_count}<em>{tr(`${v.late_count} ta bosqich kechikmoqda`,`Просрочено этапов: ${v.late_count}`)}</em>{/if}
            </div>
            <span>{ageDays(v)}</span><span>{v.total}</span><span>{v.owner_name || '—'}</span>
          </a>
        {/each}
      {/if}
      </div>
    </main>
  </div>
</section>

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
  .hf-title-row { display:flex; justify-content:space-between; align-items:end; gap:1rem; margin-bottom:1rem; }
  .hf-title-row h2 { font-size:1.35rem; margin:0; }
  .hf-title-row p { margin:.25rem 0 0; }
  .hf-filter { min-width:220px; }
  .hf-pipeline { display:flex; overflow:auto; gap:.3rem; border-bottom:1px solid var(--border); margin-bottom:1rem; }
  .hf-pipeline button { display:flex; align-items:center; gap:.5rem; white-space:nowrap; border:0; border-bottom:2px solid transparent; padding:.7rem .8rem; background:transparent; color:var(--muted); cursor:pointer; }
  .hf-pipeline button.active { color:var(--accent-ink); border-color:var(--accent); font-weight:700; }
  .hf-pipeline b { font-size:.75rem; color:var(--muted); }
  .hf-workspace { display:grid; grid-template-columns:250px minmax(0,1fr); gap:0; align-items:stretch; min-height:100vh; }
  .hf-tools { position:sticky; top:0; display:flex; flex-direction:column; gap:.25rem; box-sizing:border-box; width:250px; height:100vh; min-height:100vh; padding:1rem 1rem 4.5rem; background:linear-gradient(160deg,#203d63 0%,#172b47 42%,#142239 100%); color:#e8eef8; }
  .hf-tools a,.hf-tools>button { display:flex; align-items:center; gap:.7rem; width:100%; border:0; border-radius:8px; padding:.65rem .7rem; background:transparent; color:inherit; text-align:left; text-decoration:none; font:inherit; cursor:pointer; }
  .hf-tools .hf-brand { display:grid; grid-template-columns:28px 1fr; gap:0 .65rem; align-items:center; margin-bottom:.7rem; padding:.55rem .65rem .8rem; border-bottom:1px solid #ffffff20; }
  .hf-brand i { grid-row:span 2; width:28px; height:28px; border-radius:50%; background:#25cfe8; }
  .hf-brand b { font-size:1rem; }
  .hf-brand span { color:#aab5c8; font-size:.72rem; }
  .hf-tools a:hover,.hf-tools>button:hover,.hf-tools .active { background:var(--hf-side-hover); }
  .hf-tools span { flex:1; }
  .hf-plus-wrap { position:absolute; left:.75rem; bottom:.75rem; }
  .hf-plus { width:44px; height:44px; border:0; border-radius:50%; background:var(--accent); color:var(--accent-ink); font-size:30px; line-height:1; cursor:pointer; box-shadow:0 6px 18px #0003; }
  .hf-plus-menu { position:absolute; left:0; bottom:52px; z-index:5; width:245px; padding:.4rem; background:var(--card); border:1px solid var(--border); border-radius:12px; box-shadow:0 10px 28px #0003; }
  .hf-plus-menu button { display:block; width:100%; border:0; border-radius:8px; padding:.65rem .7rem; background:transparent; color:var(--text); text-align:left; cursor:pointer; }
  .hf-plus-menu button:hover { background:var(--card-2); }
  .hf-content { min-width:0; padding:28px 36px 48px; }
  .hf-main { min-width:0; }
  .hf-main-head { display:flex; justify-content:space-between; align-items:center; gap:1rem; margin-bottom:.75rem; }
  .hf-switch { display:flex; gap:.4rem; }
  .hf-switch button { border:0; padding:.45rem .2rem; margin-right:.65rem; background:transparent; color:var(--muted); font:inherit; cursor:pointer; }
  .hf-switch button.active { color:var(--accent); font-weight:700; border-bottom:2px solid var(--accent); }
  .hf-table-head,.hf-vacancy { display:grid; grid-template-columns:minmax(240px,1fr) 130px 110px minmax(150px,.55fr); gap:1rem; align-items:center; }
  .hf-table-head { padding:.55rem .85rem; border-radius:8px; background:var(--card-2); color:var(--muted); font-size:.78rem; }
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
  @media(max-width:950px) { .hf-workspace { grid-template-columns:1fr; } .hf-tools { position:relative; top:auto; width:100%; height:auto; min-height:0; flex-direction:row; flex-wrap:wrap; padding:1rem 1rem 4rem; } .hf-tools a,.hf-tools>button { width:auto; } .hf-tools .hf-brand { flex:1 0 100%; } .hf-plus-wrap { bottom:.55rem; } .hf-content { padding:20px 18px 36px; } }
  @media(max-width:650px) { .hf-title-row,.hf-main-head { align-items:stretch; flex-direction:column; } .hf-table-head { display:none; } .hf-vacancy { grid-template-columns:1fr auto; gap:.25rem .75rem; } .hf-v-title { grid-column:1/-1; } .hf-plan-row { grid-template-columns:1fr 1fr; } .hf-filter { min-width:0; } .hf-content { padding:18px 12px 28px; } }
</style>
