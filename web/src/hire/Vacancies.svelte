<script lang="ts">
  import { esc } from '../lib/esc';
  import { api, ApiError } from '../lib/api';
  import Modal from '../components/Modal.svelte';
  import Icon from '../components/Icon.svelte';
  import { confirmBox } from '../lib/dialog.svelte';
  import Board from './Board.svelte';
  import { app } from '../lib/state.svelte';
  import { hs, isRec, toast, errText, ht, hg, posName, OPENING_REASONS } from './store.svelte';
  import { hn } from './h18n';
  import { onHireChange } from './live.svelte';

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
    { id: 0, label: tr('Barcha bosqichlar','Все этапы'), count: matchingCandidates() },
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
    .sort((a, b) => Number(!!b.priority_at) - Number(!!a.priority_at) || String(b.priority_at ?? '').localeCompare(String(a.priority_at ?? ''))
      || STATE_ORDER[a.state] - STATE_ORDER[b.state] || Number(needsWork(b)) - Number(needsWork(a))
      || String(a.title).localeCompare(String(b.title), app.lang === 'uz' ? 'uz' : 'ru')));
  // the list: open, paused, then closed (folded away unless asked for or a filter picks them)
  const STATE_ORDER: Record<string, number> = { open: 0, hold: 1, closed: 2 };
  const isOverdue = (v: any) => !!v.needed_by && v.state !== 'closed' && daysLeft(v.needed_by) < 0;
  const needsWork = (v: any) => v.state !== 'closed' && (!!v.awaiting_me || (isHr && !!v.open_asks) || !!v.late_count || isOverdue(v));
  let showClosed = $state(false);
  const shown = $derived(stateFilter || search.trim() || showClosed ? filtered : filtered.filter((v) => v.state !== 'closed' || v.priority_at));
  const closedHidden = $derived(filtered.length - shown.length);
  const stateChips = $derived([['', tr('Barchasi', 'Все')], ['open', tr('Faol', 'Активные')], ['hold', tr('To‘xtatilgan', 'На паузе')], ['closed', tr('Yopilgan', 'Закрытые')]]
    .map(([id, label]) => ({ id, label, n: items.filter((v) => !id || v.state === id).length })));
  // HR flags a vacancy as a priority (it goes to the top); a second click takes the flag off
  async function togglePriority(v: any) {
    const was = v.priority_at;
    v.priority_at = was ? null : new Date().toISOString();
    try { v.priority_at = (await api.post(`/api/hire/vacancies/${v.id}/priority`, { on: !was })).priority_at; }
    catch (x) { v.priority_at = was; toast(errText(x), true); }
  }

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
  // first load shows the spinner; later reloads (live changes) swap the rows in place
  async function load(quiet = false) {
    if (!quiet) loading = true;
    try { items = (await api.get('/api/hire/vacancies')).vacancies; failed = false; }
    catch { if (!quiet) failed = true; } finally { loading = false; }
  }
  load();
  onHireChange(() => load(true));
  let wasOpen = 0;
  $effect(() => { if (wasOpen && !selectedVacancyId) void load(true); wasOpen = selectedVacancyId; });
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
  // «Компания / Отдел / Группа» → the last two parts: enough to tell units apart in one line
  const unitShort = (path: string) => (path || '').split(' / ').slice(-2).join(' / ');
  const deptName = (id: number) => { const d = hs.meta?.departments.find((x: any) => x.id === id); return d ? (uz ? d.name_uz : d.name_ru) : ''; };
  const stateLabel = (s: string) => ({ open: tr('Faol','Активна'), hold: tr('To‘xtatilgan','Приостановлена'), closed: tr('Yopilgan','Закрыта') }[s] ?? s);
</script>

{#snippet vacancyRow(v: any)}
  <!-- one line a vacancy; the title is the link (the whole row opens it), the flag is its own button -->
  <div class="hf-vacancy" class:prio={!!v.priority_at} class:closed={v.state === 'closed'} role="presentation" onclick={(e) => { if (!(e.target as HTMLElement).closest('a,button')) openVacancy(e, v.id); }}>
    {#if isHr}<button type="button" class="hf-flag" class:on={!!v.priority_at} aria-pressed={!!v.priority_at} onclick={() => togglePriority(v)}
        title={v.priority_at ? tr('Ustuvorlikdan olish', 'Снять приоритет') : tr('Ustuvor qilish — ro‘yxat tepasida turadi', 'Сделать приоритетной — будет вверху списка')}
        aria-label={v.priority_at ? tr('Ustuvorlikdan olish', 'Снять приоритет') : tr('Ustuvor qilish', 'Сделать приоритетной')}>⚑</button>
    {:else}<span class="hf-flag" class:on={!!v.priority_at} aria-label={v.priority_at ? tr('Ustuvor', 'Приоритет') : undefined}>{v.priority_at ? '⚑' : ''}</span>{/if}
    <div class="hf-v-title">
      <a href={`#/hire/v/${v.id}`} onclick={(e) => openVacancy(e, v.id)}>{v.title}</a>
      <small>{unitShort(v.node_name) || deptName(v.dept_id) || posName(v.position_code) || ''}</small>
      {#if v.awaiting_me}<em class="hf-tag mine">{tr(`Qaroringiz kerak: ${v.awaiting_me}`, `Ваше решение: ${v.awaiting_me}`)}</em>{/if}
      {#if v.open_asks && isHr && v.state !== 'closed'}<em class="hf-tag ask">{tr(`Rahbar so‘rovi: ${v.open_asks}`, `Просьба руководителя: ${v.open_asks}`)}</em>{/if}
      {#if v.late_count && v.state !== 'closed'}<em class="hf-tag bad">{tr(`Kechikkan: ${v.late_count}`, `Просрочено: ${v.late_count}`)}</em>{/if}
      {#if v.request_count && !immersive}<em class="hf-tag">{v.request_count} {tr('ariza', 'заявки')}</em>{/if}
    </div>
    <span class="hf-state" class:hold={v.state === 'hold'} class:closed={v.state === 'closed'}><i></i>{stateLabel(v.state)}</span>
    <span class="hf-num" title={tr('Qabul qilindi / kerak', 'Принято / нужно')}>{v.hired}/{v.quota}</span>
    <span class="hf-cands" title={tr(`Jami ${v.total}, jarayonda ${v.active}`, `Всего ${v.total}, в работе ${v.active}`)}>
      <b>{v.total}</b>{#if v.total}<span class="hf-bar">{#each statuses as st (st.id)}{#if v.status_counts?.[st.id]}<i style:flex={v.status_counts[st.id]} style:background={st.color}></i>{/if}{/each}</span>{/if}
    </span>
    <span class="hf-days">{#if v.state === 'closed'}<small>{tr('yopilgan', 'закрыта')}</small>{:else}{ageDays(v)} {tr('kun', 'дн')}{#if v.needed_by}{@const d = daysLeft(v.needed_by)}<small class:soon={d >= 0 && d <= 7} class:over={d < 0}>{d < 0 ? tr(`muddat o‘tdi ${fmtDay(v.needed_by)}`, `срок прошёл ${fmtDay(v.needed_by)}`) : tr(`${fmtDay(v.needed_by)} gacha`, `до ${fmtDay(v.needed_by)}`)}</small>{/if}{/if}</span>
    <span class="hf-owner" title={v.owner_name || ''}>{v.owner_name || '—'}</span>
  </div>
{/snippet}

<section class="hf-dashboard" class:immersive>
  <header class="hf-heading">
    <h2>{tr('Vakansiyalar','Вакансии')} <span>{items.length}</span></h2>
    {#if immersive ? app.user?.roles.some((r) => r === 'hr' || r === 'recruiter') : isRec()}<button class="btn grad" onclick={newVacancy}>{tr('Yangi vakansiya','Новая вакансия')}</button>{/if}
  </header>
  <div class="hf-filters">
    <input type="search" aria-label={tr('Vakansiyani qidirish','Поиск вакансии')} placeholder={tr('Vakansiyani qidirish','Поиск вакансии')} bind:value={search} />
    <div class="hf-chips" role="group" aria-label={tr('Holati','Статус')}>
      {#each stateChips as c (c.id)}<button type="button" class:on={stateFilter === c.id} aria-pressed={stateFilter === c.id} onclick={() => (stateFilter = c.id)}>{c.label} <b>{c.n}</b></button>{/each}
    </div>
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
    <div class="hf-table-head"><span></span><span>{tr('Vakansiya','Вакансия')}</span><span>{tr('Holati','Статус')}</span><span>{tr('Qabul','Нанято')}</span><span>{tr('Nomzodlar','Кандидаты')}</span><span>{tr('Ishda','В работе')}</span><span>{immersive ? 'HR' : tr('Mas’ul','Рекрутер')}</span></div>
    {#each shown as v (v.id)}{@render vacancyRow(v)}{/each}
    {#if closedHidden}<button type="button" class="hf-more" onclick={() => (showClosed = true)}>{tr(`Yopilganlar (${closedHidden}) ▸`, `Закрытые (${closedHidden}) ▸`)}</button>
    {:else if showClosed && !stateFilter}<button type="button" class="hf-more" onclick={() => (showClosed = false)}>{tr('Yopilganlarni yashirish ▴', 'Скрыть закрытые ▴')}</button>{/if}
  {/if}
</section>

{#if immersive && selectedVacancyId}<div class="hf-vacancy-backdrop" role="presentation" onclick={(e) => { if (e.target === e.currentTarget) selectedVacancyId = 0; }}><div class="hf-vacancy-overlay" use:esc={() => (selectedVacancyId = 0)} bind:this={vacancyOverlay} role="dialog" aria-modal="true" aria-label={tr('Vakansiya nomzodlari','Кандидаты вакансии')}><button type="button" class="hf-overlay-close" aria-label={tr('Yopish','Закрыть')} onclick={() => selectedVacancyId = 0}>×</button>{#key selectedVacancyId}<Board id={selectedVacancyId} immersive onBack={() => selectedVacancyId = 0} vacancyOptions={items} onSelectVacancy={switchVacancy} />{/key}</div></div>{/if}

{#if creating}
  <Modal onclose={() => { if(!busy) creating=false; }}>
    <form class="stack" onsubmit={create}>
      <h2>{ht('hNewVac')}</h2>
      <label class="f">{ht('hTitle')} *<input bind:value={f.title} required maxlength="120" /></label>
      <label class="f">{tr('Bo‘linma','Подразделение')}{immersive ? ' *' : ''}<select bind:value={f.node_id} onchange={pickNodeHead} required={immersive}><option value="">{immersive ? tr('Tanlang — nomzodlar shu bo‘linma bo‘yicha saqlanadi','Выберите — кандидаты сохранятся по этому подразделению') : ht('hNone')}</option>{#each hs.meta?.nodes ?? [] as n}<option value={n.id}>{n.name}</option>{/each}</select></label>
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
  .hf-filters select { flex:0 1 13rem; min-width:10rem; }
  .hf-chips { display:flex; gap:2px; padding:3px; border:1px solid var(--border); border-radius:12px; background:var(--card-2); flex:0 0 auto; }
  .hf-chips button { border:0; background:none; color:var(--muted); padding:.35rem .7rem; border-radius:9px; font:inherit; font-size:.85rem; cursor:pointer; }
  .hf-chips button b { font-weight:600; opacity:.7; margin-left:.15rem; }
  .hf-chips button.on { background:var(--card); color:var(--text); box-shadow:0 1px 3px #0003; }
  .hf-table-head,.hf-vacancy { display:grid; grid-template-columns:28px minmax(220px,1fr) 120px 64px 120px 110px minmax(100px,.45fr); gap:.75rem; align-items:center; }
  .hf-table-head { padding:.5rem .7rem; border-radius:8px; background:var(--card-2); color:var(--muted); font-size:.78rem; }
  .hf-vacancy { padding:.5rem .7rem; border-bottom:1px solid var(--border); color:var(--text); cursor:pointer; font-size:.9rem; min-height:44px; }
  .hf-vacancy:hover { background:color-mix(in srgb,var(--accent) 7%,var(--card)); }
  .hf-vacancy.prio { background:color-mix(in srgb,var(--warn,#d97706) 7%,transparent); }
  .hf-vacancy.closed { color:var(--muted); }
  .hf-flag { width:26px; height:26px; display:grid; place-items:center; border:0; border-radius:7px; background:none; color:var(--muted); opacity:.35; font-size:15px; cursor:pointer; padding:0; }
  span.hf-flag { cursor:default; }
  .hf-vacancy:hover button.hf-flag { opacity:.8; }
  .hf-flag.on { opacity:1 !important; color:var(--warn,#d97706); }
  button.hf-flag:hover,button.hf-flag:focus-visible { background:var(--card-2); }
  .hf-v-title { display:flex; align-items:baseline; gap:.5rem; flex-wrap:wrap; min-width:0; }
  .hf-v-title>a { color:var(--accent); font-weight:600; text-decoration:none; }
  .hf-vacancy.closed .hf-v-title>a { color:var(--text); opacity:.75; }
  .hf-v-title small { color:var(--muted); font-size:.8rem; }
  .hf-tag { font-style:normal; font-size:.72rem; padding:.05rem .45rem; border-radius:99px; background:var(--card-2); color:var(--muted); white-space:nowrap; }
  .hf-tag.mine { color:var(--accent); background:color-mix(in srgb,var(--accent) 14%,transparent); font-weight:600; }
  .hf-tag.ask { color:var(--warn,#d97706); background:color-mix(in srgb,var(--warn,#d97706) 14%,transparent); }
  .hf-tag.bad { color:var(--bad); background:color-mix(in srgb,var(--bad) 12%,transparent); }
  .hf-state { display:inline-flex; align-items:center; gap:.4rem; font-size:.82rem; color:var(--good); }
  .hf-state i { width:8px; height:8px; border-radius:50%; background:currentColor; }
  .hf-state.hold { color:var(--warn); }
  .hf-state.closed { color:var(--muted); }
  .hf-num { font-variant-numeric:tabular-nums; }
  .hf-cands { display:flex; align-items:center; gap:.5rem; }
  .hf-cands b { font-weight:500; min-width:1.4em; font-variant-numeric:tabular-nums; }
  .hf-bar { display:flex; width:70px; height:6px; border-radius:3px; overflow:hidden; background:var(--card-2); }
  .hf-days { display:flex; flex-direction:column; line-height:1.2; font-variant-numeric:tabular-nums; }
  .hf-days small { color:var(--muted); font-size:.72rem; }
  .hf-days small.soon { color:var(--warn,#d97706); }
  .hf-days small.over { color:var(--bad); }
  .hf-owner { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .hf-more { margin-top:.5rem; border:0; background:none; color:var(--muted); font:inherit; font-size:.85rem; cursor:pointer; padding:.4rem .7rem; text-align:left; }
  .hf-more:hover { color:var(--text); }
  .hf-vacancy-backdrop { position:fixed; inset:0; z-index:1800; display:grid; place-items:center; padding:20px; background:#000a; }
  .hf-vacancy-overlay { position:relative; box-sizing:border-box; width:min(1600px,96vw); height:min(94vh,1100px); overflow:auto; padding:22px 28px; border:1px solid var(--border); border-radius:18px; box-shadow:0 24px 80px #0008; background:var(--bg,#171719); }
  .hf-overlay-close { position:sticky; top:0; float:right; z-index:2; width:36px; height:36px; border:1px solid var(--border); border-radius:50%; background:var(--card); color:var(--text); font-size:24px; cursor:pointer; }
  @media(max-width:700px) {
    .hf-dashboard { padding:1rem; }
    .hf-table-head { display:none; }
    .hf-vacancy { grid-template-columns:28px 1fr auto; gap:.35rem .5rem; padding:.7rem .5rem; }
    .hf-v-title { grid-column:2/-1; }
    .hf-vacancy>.hf-num,.hf-vacancy>.hf-days,.hf-vacancy>.hf-owner { display:none; }
    .hf-vacancy>.hf-state { grid-column:2; }
    .hf-chips { width:100%; overflow-x:auto; }
    .hf-vacancy-backdrop { padding:0; }
    .hf-vacancy-overlay { width:100vw; height:100vh; border-radius:0; padding:12px; }
  }
</style>
