<script lang="ts">
  // Конструктор курса (макет «Конструктор курса: для кого»): 1 Основное · 2 Для кого · 3 Программа · 4 Проверка · 5 Сопровождение · 6 Публикация.
  // Основное, аудиторию и публикацию меняют администратор и руководитель отдела; уроки и тесты — все, кому открыта админка обучения.
  import { api, ApiError } from '../../lib/api';
  import { confirmBox } from '../../lib/dialog.svelte';
  import { fmtDateTime, fmtTime, initials } from '../../lib/format';
  import Icon from '../../components/Icon.svelte';
  import Modal from '../../components/Modal.svelte';
  import LessonEditor, { kindName } from './LessonEditor.svelte';
  import QuizBuilder from './QuizBuilder.svelte';
  import StageEvents from './StageEvents.svelte';

  let { course, canAuthor, canSetDefault = false, onback, onchanged }: { course: any; canAuthor: boolean; canSetDefault?: boolean; onback: () => void; onchanged: () => Promise<void> | void } = $props();

  const STEPS = [
    { t: 'Основное', s: 'название, значок, описание' },
    { t: 'Для кого', s: 'кто проходит и до какого срока' },
    { t: 'Программа', s: 'дни и уроки' },
    { t: 'Проверка', s: 'тесты, проходной балл, попытки' },
    { t: 'Сопровождение', s: 'сообщения, встречи, опросы' },
    { t: 'Публикация', s: 'проверка и запуск' },
  ];
  const ROLE_RU: Record<string, string> = { employee: 'Сотрудник', newbie: 'Новичок', senior: 'Старший оператор', mentor: 'Наставник', manager: 'Супервайзер', head: 'Руководитель отдела', hr: 'HR', recruiter: 'Рекрутер', accountant: 'Бухгалтер', editor: 'Редактор' };
  const COLOR_RU: Record<string, string> = { cyan: 'Бирюзовый', violet: 'Фиолетовый', red: 'Красный', green: 'Зелёный', amber: 'Жёлтый', blue: 'Синий' };
  const ICON_RU: Record<string, string> = { training: 'Обучение', lock: 'Безопасность', chat: 'Разговор', phone: 'Звонки', idea: 'Идея', target: 'Цель', heart: 'Сервис', briefcase: 'Работа' };

  let step = $state(1);
  let msg = $state(''), err = $state(''), busy = $state(false), savedAt: string | null = $state(null);
  const flash = (m: string) => { msg = m; err = ''; setTimeout(() => { if (msg === m) msg = ''; }, 4000); };
  const fail = (e: unknown) => { err = e instanceof ApiError ? (e.code === 'forbidden' ? 'Нет прав менять этот курс.' : e.code === 'scope' ? '«Все сотрудники» может выбрать только администратор.' : `Ошибка: ${e.code}`) : 'Не удалось выполнить'; msg = ''; };

  /* ---------- форма: основное и «для кого» ---------- */
  const toForm = (c: any) => ({
    title_ru: c.title_ru, title_uz: c.title_uz, descr_ru: c.descr_ru, descr_uz: c.descr_uz, icon: c.icon ?? 'training', color: c.color ?? 'cyan',
    audience: { all: false, interns: false, nodes: [] as number[], positions: [] as string[], roles: [] as string[], users: [] as number[], ...(c.audience ?? {}) },
    required: c.required ?? true, due: c.due_date ? 'date' : c.due_days ? 'days' : 'none', due_days: c.due_days ?? 14, due_date: c.due_date ?? '', auto_assign: c.auto_assign ?? true,
  });
  // svelte-ignore state_referenced_locally
  let f = $state(toForm(course));
  // svelte-ignore state_referenced_locally
  let on = $state({ nodes: !!f.audience.nodes.length, positions: !!f.audience.positions.length, roles: !!f.audience.roles.length, users: !!f.audience.users.length });
  const audienceOut = () => ({
    all: f.audience.all, interns: f.audience.interns, nodes: on.nodes ? f.audience.nodes : [], positions: on.positions ? f.audience.positions : [],
    roles: on.roles ? f.audience.roles : [], users: on.users ? f.audience.users : [],
  });
  let dirty = $state(false);
  const touch = () => { dirty = true; };

  async function save(quiet = false): Promise<boolean> {
    if (!f.title_ru.trim()) { err = 'Укажите название курса'; step = 1; return false; }
    busy = true;
    try {
      if (canAuthor) {
        const r = await api.put(`/api/admin/training/builder/courses/${course.id}`, {
          title_ru: f.title_ru, title_uz: f.title_uz, descr_ru: f.descr_ru, descr_uz: f.descr_uz, icon: f.icon, color: f.color,
          audience: audienceOut(), required: f.required, auto_assign: f.auto_assign,
          due_days: f.due === 'days' ? Number(f.due_days) : null, due_date: f.due === 'date' ? f.due_date : null,
        });
        if (r.added) flash(`Сохранено. Курс получили ещё ${r.added} чел.`); else if (!quiet) flash('Черновик сохранён');
      } else {
        await api.patch(`/api/admin/training/courses/${course.id}`, { title_ru: f.title_ru, title_uz: f.title_uz, descr_ru: f.descr_ru, descr_uz: f.descr_uz });
        if (!quiet) flash('Сохранено');
      }
      dirty = false; savedAt = new Date().toISOString();
      await onchanged();
      return true;
    } catch (e) {
      const c = e instanceof ApiError ? e.code : '';
      if (c === 'due_days') err = 'Срок — от 1 до 365 дней'; else if (c === 'due_date') err = 'Укажите дату срока'; else fail(e);
      return false;
    } finally { busy = false; }
  }
  let evDirty = $state(false);   // несохранённые события шага «Сопровождение»
  async function go(n: number) {
    if (n === step) return;
    if (step === 5 && evDirty && !(await confirmBox('Изменения сопровождения не сохранены. Уйти без сохранения?', { ok: 'Уйти' }))) return;
    if (dirty && !(await save(true))) return;
    step = n; err = ''; evDirty = false;
    if (n === 6) loadCheck();
  }

  /* ---------- справочники и итог аудитории ---------- */
  let opt: any = $state(null);
  // svelte-ignore state_referenced_locally
  if (canAuthor) api.get('/api/admin/training/builder/options').then((r) => (opt = r)).catch(fail);
  let sum: { count: number; interns: number; people: any[] } | null = $state(null), showList = $state(false);
  let sumTimer: ReturnType<typeof setTimeout> | undefined;
  $effect(() => {
    if (!canAuthor || course.is_default) return;
    const a = JSON.stringify(audienceOut());
    clearTimeout(sumTimer);
    sumTimer = setTimeout(async () => { try { sum = await api.post('/api/admin/training/builder/audience', { audience: JSON.parse(a) }); } catch { sum = null; } }, 300);
  });
  const nodeName = (id: number) => opt?.nodes.find((n: any) => n.id === id)?.name_ru ?? `#${id}`;
  const personName = (id: number) => opt?.people.find((p: any) => p.id === id)?.name ?? `#${id}`;
  // дерево подразделений плоским списком с отступом
  const nodeList = $derived.by(() => {
    if (!opt) return [];
    const ids = new Set(opt.nodes.map((n: any) => n.id));
    const out: { id: number; label: string }[] = [];
    const walk = (pid: number | null, depth: number) => {
      for (const n of opt.nodes.filter((x: any) => (pid === null ? !ids.has(x.parent_id) : x.parent_id === pid))) { out.push({ id: n.id, label: `${'  '.repeat(depth)}${n.name_ru}` }); walk(n.id, depth + 1); }
    };
    walk(null, 0);
    return out;
  });
  function addTo(list: (string | number)[], v: string | number) { if (v !== '' && !list.includes(v)) { list.push(v); touch(); } }
  function drop(list: (string | number)[], v: string | number) { const i = list.indexOf(v); if (i >= 0) { list.splice(i, 1); touch(); } }
  let who = $state('');
  const found = $derived(who.trim().length < 2 || !opt ? [] : opt.people.filter((p: any) => p.name.toLowerCase().includes(who.trim().toLowerCase()) && !f.audience.users.includes(p.id)).slice(0, 8));

  /* ---------- программа ---------- */
  let lessons: any[] = $state([]);
  const loadLessons = async () => { lessons = (await api.get(`/api/admin/training/courses/${course.id}/lessons`)).lessons; };
  loadLessons().catch(fail);
  const days = $derived([...new Set(lessons.map((l) => l.day))].sort((a: number, b: number) => a - b));
  const dayLessons = (d: number) => lessons.filter((l) => l.day === d);
  const tests = $derived(lessons.filter((l) => l.kind === 'quiz' || l.kind === 'exam'));
  let ed: { lesson: any | null; day: number } | null = $state(null);
  let qb: any = $state(null);   // тест, открытый в конструкторе вопросов (шаг 4)
  async function quizSaved() { await loadLessons(); qb = lessons.find((l) => l.id === qb?.id) ?? null; await onchanged(); }
  async function lessonSaved() { ed = null; await loadLessons(); await onchanged(); flash('Урок сохранён'); if (step === 6) loadCheck(); }
  async function delLesson(l: any) {
    if (!await confirmBox(`Удалить урок «${l.title_ru}»? Прогресс сотрудников по нему тоже удалится.`)) return;
    try { await api.del(`/api/admin/training/lessons/${l.id}`); await loadLessons(); await onchanged(); } catch (e) { fail(e); }
  }
  async function move(l: any, dir: 'up' | 'down') { try { await api.post(`/api/admin/training/lessons/${l.id}/move`, { dir }); await loadLessons(); } catch (e) { fail(e); } }
  async function toggleLesson(l: any) { try { await api.patch(`/api/admin/training/lessons/${l.id}`, { active: !l.active }); await loadLessons(); } catch (e) { fail(e); } }
  async function setRule(l: any, k: 'pass_score' | 'ask', v: string) {
    try { await api.patch(`/api/admin/training/lessons/${l.id}`, { [k]: v === '' ? null : Number(v) }); await loadLessons(); flash('Сохранено'); } catch (e) { fail(e); }
  }
  const askOf = (l: any) => Math.max(1, Math.min(l.quiz.length, l.ask ?? (l.kind === 'quiz' && l.quiz.length >= 12 ? 8 : l.quiz.length)));

  /* ---------- управление курсом ---------- */
  async function setDefault() { try { await api.patch(`/api/admin/training/courses/${course.id}`, { is_default: true }); await onchanged(); flash('Курс стал программой стажёра: на него записываются новые стажёры'); } catch (e) { fail(e); } }
  async function toggleCourse() { try { await api.patch(`/api/admin/training/courses/${course.id}`, { active: !course.active }); await onchanged(); } catch (e) { fail(e); } }
  async function delCourse() {
    if (!await confirmBox(`Удалить курс «${course.title_ru}» вместе с уроками и записями сотрудников?`)) return;
    try { await api.del(`/api/admin/training/courses/${course.id}`); await onchanged(); onback(); }
    catch (e) { err = e instanceof ApiError && e.code === 'default' ? 'Программу стажёра удалить нельзя: сначала назначьте другой курс.' : 'Не удалось удалить'; }
  }
  async function restore() {
    if (!await confirmBox('Добавить недостающие стандартные уроки и сценарии? Ваши уроки и правки не удаляются и не меняются.')) return;
    try { const r = await api.post(`/api/admin/training/courses/${course.id}/restore-defaults`); await loadLessons(); await onchanged(); flash(`Добавлено уроков: ${r.lessons}, сценариев: ${r.scenarios}`); } catch (e) { fail(e); }
  }

  /* ---------- публикация ---------- */
  let chk: any = $state(null);
  async function loadCheck() { try { chk = await api.get(`/api/admin/training/builder/courses/${course.id}/check`); } catch (e) { chk = null; fail(e); } }
  const PROBLEM: Record<string, [string, number]> = {
    title: ['Нет названия курса', 1], audience: ['Не выбрано, кто проходит курс', 2], due_past: ['Дата срока уже прошла', 2],
    lessons: ['В курсе нет ни одного урока', 3], empty_test: ['В тесте нет вопросов', 4],
  };
  async function publish() {
    if (dirty && !(await save(true))) return;
    busy = true;
    try { const r = await api.post(`/api/admin/training/builder/courses/${course.id}/publish`); await onchanged(); await loadCheck(); flash(f.required ? `Курс опубликован. Назначен: ${r.added} чел.` : 'Курс опубликован — он в каталоге «по желанию».'); }
    catch (e) { if (e instanceof ApiError && e.code === 'not_ready') { await loadCheck(); err = 'Курс ещё не готов — посмотрите список ниже.'; } else fail(e); }
    finally { busy = false; }
  }
  async function toggleTemplate() {
    try { await api.post(`/api/admin/training/builder/courses/${course.id}/template`, { on: !course.is_template }); await onchanged(); flash(course.is_template ? 'Курс сохранён как шаблон' : 'Курс убран из шаблонов'); } catch (e) { fail(e); }
  }
  async function unpublish() {
    if (!await confirmBox('Снять курс с публикации? Сотрудники перестанут его видеть; записи и прогресс сохранятся.')) return;
    try { await api.post(`/api/admin/training/builder/courses/${course.id}/unpublish`); await onchanged(); await loadCheck(); flash('Курс снова черновик'); } catch (e) { fail(e); }
  }
  const draft = $derived(course.status === 'draft');
</script>

<div class="trb">
  <header class="trb-head">
    <div class="trb-title">
      <button class="tr-back as-btn" onclick={async () => { if (dirty) await save(true); onback(); }}><Icon name="back" inline /> Все курсы</button>
      <h2>{f.title_ru || 'Новый курс'}</h2>
    </div>
    <span class="trb-st" class:pub={!draft}>{draft ? 'Черновик' : 'Опубликован'}{#if savedAt} · сохранён {fmtTime(savedAt)}{/if}</span>
    <a class="btn" href="#/training/course/{course.id}" target="_blank" rel="noopener"><span class="tr-i sm" aria-hidden="true"><Icon name="eye" /></span>Как увидит сотрудник</a>
  </header>
  {#if msg}<div class="alert ok mb-4">{msg}</div>{/if}
  {#if err}<div class="alert mb-4">{err}</div>{/if}

  <div class="trb-grid">
    <nav class="trb-steps" aria-label="Шаги">
      {#each STEPS as s, i}
        <button class="trb-step" class:on={step === i + 1} aria-current={step === i + 1 ? 'step' : undefined} onclick={() => go(i + 1)}>
          <span class="trb-n">{i + 1}</span><span class="trb-sl"><b>{s.t}</b><small class="muted">{s.s}</small></span>
        </button>
      {/each}
    </nav>

    <main class="trb-main">
      {#if step === 1}
        <section class="card trb-sec">
          <h3>Основное</h3>
          <div class="trb-form2">
            <label class="f">Название (RU)<input bind:value={f.title_ru} oninput={touch} /></label>
            <label class="f">Название (UZ)<input bind:value={f.title_uz} oninput={touch} /></label>
            <label class="f">Описание (RU)<textarea rows="3" bind:value={f.descr_ru} oninput={touch}></textarea></label>
            <label class="f">Описание (UZ)<textarea rows="3" bind:value={f.descr_uz} oninput={touch}></textarea></label>
          </div>
          {#if canAuthor && opt}
            <fieldset class="trb-pick"><legend>Значок курса</legend>
              {#each opt.icons as ic}
                <label class="trb-ic" title={ICON_RU[ic] ?? ic}><input type="radio" name="ic" value={ic} bind:group={f.icon} onchange={touch} /><span class="tr-i c-{f.color}" aria-hidden="true"><Icon name={ic} /></span><span class="trb-sr">{ICON_RU[ic] ?? ic}</span></label>
              {/each}
            </fieldset>
            <fieldset class="trb-pick"><legend>Цвет</legend>
              {#each opt.colors as c}
                <label class="trb-ic" title={COLOR_RU[c] ?? c}><input type="radio" name="col" value={c} bind:group={f.color} onchange={touch} /><span class="tr-i c-{c}" aria-hidden="true"><Icon name={f.icon} /></span><span class="trb-sr">{COLOR_RU[c] ?? c}</span></label>
              {/each}
            </fieldset>
          {/if}
        </section>
        <section class="card trb-sec">
          <h3>Управление курсом</h3>
          <div class="row wrap">
            {#if canSetDefault && !course.is_default && !draft}<button class="btn sm" onclick={setDefault}>Сделать программой стажёра</button>{/if}
            <button class="btn sm" onclick={toggleCourse}>{course.active ? 'Выключить' : 'Включить'}</button>
            {#if course.is_default}<button class="btn sm" onclick={restore}>Вернуть план по умолчанию</button>{/if}
            {#if !course.is_default}<button class="btn sm danger" onclick={delCourse}>Удалить курс</button>{/if}
          </div>
          <p class="muted xs">{course.is_default ? 'Это программа стажёра: на неё записывается каждый новый стажёр с даты выхода, наставник — супервайзер его группы. «Вернуть план» добавляет недостающие стандартные уроки, ничего не удаляя.' : 'Выключенный курс не виден сотрудникам, записи сохраняются.'}</p>
        </section>

      {:else if step === 2}
        {#if course.is_default}
          <section class="card trb-sec"><h3>Кто проходит курс</h3>
            <p>Все новые стажёры — с первого дня стажировки. Запись делается при оформлении, наставник — супервайзер группы, план считается от даты выхода.</p></section>
        {:else if !canAuthor}
          <section class="card trb-sec"><p class="muted">Кому назначать курс, решают администратор и руководитель отдела.</p></section>
        {:else if !opt}<span class="spin"></span>
        {:else}
          <section class="card trb-sec">
            <div><h3>Кто проходит курс</h3><p class="muted small">Можно выбрать несколько условий — курс получит каждый, кто подходит хотя бы под одно.</p></div>
            <fieldset class="trb-opts"><legend class="trb-sr">Аудитория</legend>
              {#if opt.admin}<label class="trb-opt"><input type="checkbox" bind:checked={f.audience.all} onchange={touch} /><span><b>Все сотрудники</b><small class="muted">вся компания</small></span></label>{/if}
              <label class="trb-opt"><input type="checkbox" bind:checked={on.nodes} onchange={touch} /><span><b>Подразделения</b><small class="muted">отделы и группы из структуры</small></span></label>
              <label class="trb-opt"><input type="checkbox" bind:checked={on.positions} onchange={touch} /><span><b>Должности</b><small class="muted">оператор, старший оператор…</small></span></label>
              <label class="trb-opt"><input type="checkbox" bind:checked={f.audience.interns} onchange={touch} /><span><b>Все новые стажёры</b><small class="muted">с первого дня стажировки</small></span></label>
              <label class="trb-opt"><input type="checkbox" bind:checked={on.roles} onchange={touch} /><span><b>Роли</b><small class="muted">супервайзеры, HR…</small></span></label>
              <label class="trb-opt"><input type="checkbox" bind:checked={on.users} onchange={touch} /><span><b>Конкретные люди</b><small class="muted">поиск по имени</small></span></label>
            </fieldset>

            {#if on.nodes}
              <div class="trb-chips"><b>Подразделения</b>
                <div class="row wrap">
                  {#each f.audience.nodes as id}<span class="trb-chip">{nodeName(id)}<button type="button" aria-label="Убрать «{nodeName(id)}»" onclick={() => drop(f.audience.nodes, id)}><Icon name="close" /></button></span>{/each}
                  <select class="trb-add" aria-label="Добавить подразделение" value="" onchange={(e) => { addTo(f.audience.nodes, Number((e.currentTarget as HTMLSelectElement).value)); (e.currentTarget as HTMLSelectElement).value = ''; }}>
                    <option value="">+ Добавить из структуры</option>{#each nodeList.filter((n) => !f.audience.nodes.includes(n.id)) as n}<option value={n.id}>{n.label}</option>{/each}</select>
                </div></div>
            {/if}
            {#if on.positions}
              <div class="trb-chips"><b>Должности</b>
                <div class="row wrap">
                  {#each f.audience.positions as p}<span class="trb-chip">{p}<button type="button" aria-label="Убрать «{p}»" onclick={() => drop(f.audience.positions, p)}><Icon name="close" /></button></span>{/each}
                  <select class="trb-add" aria-label="Добавить должность" value="" onchange={(e) => { addTo(f.audience.positions, (e.currentTarget as HTMLSelectElement).value); (e.currentTarget as HTMLSelectElement).value = ''; }}>
                    <option value="">+ Должность</option>{#each opt.positions.filter((p: string) => !f.audience.positions.includes(p)) as p}<option value={p}>{p}</option>{/each}</select>
                </div></div>
            {/if}
            {#if on.roles}
              <div class="trb-chips"><b>Роли</b>
                <div class="row wrap">
                  {#each f.audience.roles as r}<span class="trb-chip">{ROLE_RU[r] ?? r}<button type="button" aria-label="Убрать «{ROLE_RU[r] ?? r}»" onclick={() => drop(f.audience.roles, r)}><Icon name="close" /></button></span>{/each}
                  <select class="trb-add" aria-label="Добавить роль" value="" onchange={(e) => { addTo(f.audience.roles, (e.currentTarget as HTMLSelectElement).value); (e.currentTarget as HTMLSelectElement).value = ''; }}>
                    <option value="">+ Роль</option>{#each opt.roles.filter((r: string) => !f.audience.roles.includes(r)) as r}<option value={r}>{ROLE_RU[r] ?? r}</option>{/each}</select>
                </div></div>
            {/if}
            {#if on.users}
              <div class="trb-chips"><b>Конкретные люди</b>
                <div class="row wrap">
                  {#each f.audience.users as id}<span class="trb-chip">{personName(id)}<button type="button" aria-label="Убрать «{personName(id)}»" onclick={() => drop(f.audience.users, id)}><Icon name="close" /></button></span>{/each}
                </div>
                <input class="trb-find" placeholder="Начните вводить имя" aria-label="Поиск сотрудника" bind:value={who} />
                {#if found.length}<div class="trb-found">{#each found as p}<button type="button" onclick={() => { addTo(f.audience.users, p.id); who = ''; }}>{p.name}{#if p.position}<small class="muted"> · {p.position}</small>{/if}</button>{/each}</div>{/if}
              </div>
            {/if}
            {#if opt.scoped}<p class="muted xs">Руководитель отдела назначает курс только своему подразделению; администратор — любым.</p>{/if}
          </section>

          <section class="card trb-sec trb-two">
            <div class="trb-col"><b>Обязательность</b>
              <label class="trb-opt row1"><input type="radio" name="req" checked={f.required} onchange={() => { f.required = true; touch(); }} /><span><b>Обязательный</b> <small class="muted">— со сроком и напоминаниями</small></span></label>
              <label class="trb-opt row1"><input type="radio" name="req" checked={!f.required} onchange={() => { f.required = false; touch(); }} /><span><b>По желанию</b> <small class="muted">— в каталоге курсов</small></span></label>
            </div>
            {#if f.required}
              <div class="trb-col"><b>Срок</b>
                <label class="trb-opt row1"><input type="radio" name="due" value="days" bind:group={f.due} onchange={touch} /><span>Через <input class="trb-num" type="number" min="1" max="365" aria-label="Дней после назначения" bind:value={f.due_days} oninput={touch} /> дней после назначения</span></label>
                <label class="trb-opt row1"><input type="radio" name="due" value="date" bind:group={f.due} onchange={touch} /><span>До даты: <input class="trb-date" type="date" aria-label="Дата срока" bind:value={f.due_date} oninput={touch} /></span></label>
                <label class="trb-opt row1"><input type="radio" name="due" value="none" bind:group={f.due} onchange={touch} /><span>Без срока</span></label>
              </div>
              <label class="trb-auto"><input type="checkbox" bind:checked={f.auto_assign} onchange={touch} /><span><b>Назначать автоматически новым сотрудникам</b><small class="muted">Кто позже попадёт под эти условия (приём, перевод, новая должность), получит курс сам, со своим сроком.</small></span></label>
            {/if}
          </section>

          <section class="trb-sum" aria-label="Итог">
            <span class="trb-avas">{#each (sum?.people ?? []).slice(0, 3) as p}<span class="trb-ava">{initials(p.name)}</span>{/each}</span>
            <span class="trb-sum-t"><b>{sum ? (f.required ? `Курс получат ${sum.count} чел.` : `Курс увидят в каталоге ${sum.count} чел.`) : 'Считаем…'}</b>
              <small>{sum?.interns ? `из них стажёров: ${sum.interns} · ` : ''}{draft ? 'каждому придёт уведомление после публикации' : 'новым — уведомление сразу после сохранения'}</small></span>
            {#if sum?.count}<button class="btn sm" onclick={() => (showList = true)}>Посмотреть список</button>{/if}
          </section>
        {/if}

      {:else if step === 3}
        <section class="card trb-sec">
          <div class="row wrap trb-between"><div><h3>Программа</h3><p class="muted small">Дни и уроки. Сотруднику дни открываются по порядку.</p></div>
            <button class="btn grad sm" onclick={() => (ed = { lesson: null, day: days[days.length - 1] ?? 1 })}>+ Урок</button></div>
          {#each days as d}
            <div class="tra-day">
              <header><b>День {d}</b><button class="btn sm" onclick={() => (ed = { lesson: null, day: d })}>+ в день {d}</button></header>
              {#each dayLessons(d) as l, i (l.id)}
                <div class="tra-les" class:off={!l.active}>
                  <div class="t"><b>{l.title_ru}</b>
                    <div class="muted xs">{kindName(l.kind)}{#if l.quiz.length} · вопросов: {l.quiz.length} · проходной {l.pass_score}%{/if}{#if l.video_url} · видео{/if}{#if l.link} · {l.link}{/if}{#if !l.active} · скрыт{/if}</div></div>
                  <div class="tra-btns">
                    <button class="tra-icon" title="Выше" aria-label="Выше" disabled={i === 0} onclick={() => move(l, 'up')}>↑</button>
                    <button class="tra-icon" title="Ниже" aria-label="Ниже" disabled={i === dayLessons(d).length - 1} onclick={() => move(l, 'down')}>↓</button>
                    <button class="tra-icon" title={l.active ? 'Скрыть' : 'Показать'} aria-label={l.active ? 'Скрыть' : 'Показать'} onclick={() => toggleLesson(l)}>{l.active ? '◉' : '○'}</button>
                    <button class="btn sm" onclick={() => (ed = { lesson: l, day: l.day })}>Править</button>
                    <button class="tra-icon" title="Удалить" aria-label="Удалить урок" onclick={() => delLesson(l)}>✕</button>
                  </div>
                </div>
              {/each}
            </div>
          {:else}<p class="muted">В курсе пока нет уроков. Начните с «+ Урок».</p>{/each}
        </section>

      {:else if step === 4 && qb}
        <section class="card trb-sec">{#key qb.id}<QuizBuilder lesson={qb} {lessons} courseId={course.id} onback={() => (qb = null)} onsaved={quizSaved} onstep={(n) => { qb = null; go(n); }} />{/key}</section>
      {:else if step === 4}
        <section class="card trb-sec">
          <div><h3>Проверка</h3><p class="muted small">Тесты курса и их правила. Попыток без решения руководителя — 3, пауза после неудачной попытки — 30 минут; правильные ответы сотрудник видит, когда тест сдан.</p></div>
          {#each tests as l (l.id)}
            <article class="trb-test">
              <div class="row wrap trb-between"><div><b>{l.title_ru}</b><div class="muted xs">День {l.day} · {kindName(l.kind)} · вопросов в банке: {l.quiz.length}</div></div>
                <button class="btn sm grad" onclick={() => (qb = l)}>Вопросы</button></div>
              <div class="trb-rules">
                <label class="f">Проходной балл, %<input type="number" min="1" max="100" value={l.pass_score} onchange={(e) => setRule(l, 'pass_score', (e.currentTarget as HTMLInputElement).value)} /></label>
                <label class="f">Вопросов в попытке<input type="number" min="1" max="60" value={l.ask ?? ''} placeholder={String(askOf(l))} onchange={(e) => setRule(l, 'ask', (e.currentTarget as HTMLInputElement).value)} /></label>
                <span class="f trb-ro">Попыток до решения руководителя<b>3</b></span>
                <span class="f trb-ro">Пауза после неудачи<b>30 минут</b></span>
              </div>
              {#if !l.quiz.length}<p class="trb-warn small">В тесте нет вопросов — курс нельзя опубликовать.</p>
              {:else if l.quiz.length <= askOf(l)}<p class="muted xs">Запаса нет: при пересдаче будут те же вопросы в другом порядке. Добавьте ещё вопросов, чтобы ошибочный заменялся другим.</p>{/if}
            </article>
          {:else}<p class="muted">В курсе нет тестов. Добавьте урок типа «Тест» или «Экзамен» на шаге «Программа».</p>{/each}
        </section>

      {:else if step === 5}
        {#key course.id}<StageEvents courseId={course.id} ondirty={(d) => (evDirty = d)} />{/key}
      {:else}
        <section class="card trb-sec">
          <h3>Публикация</h3>
          {#if !chk}<span class="spin"></span>
          {:else}
            <ul class="trb-facts">
              <li><b>{chk.days}</b><small class="muted">дней</small></li><li><b>{chk.lessons}</b><small class="muted">уроков</small></li>
              <li><b>{chk.tests}</b><small class="muted">тестов</small></li><li><b>{chk.questions}</b><small class="muted">вопросов</small></li>
              <li><b>{course.is_default ? 'стажёры' : chk.audience}</b><small class="muted">{course.is_default ? 'кто проходит' : f.required ? 'получат курс' : 'увидят в каталоге'}</small></li>
              <li><b>{chk.enrolled}</b><small class="muted">уже записано</small></li>
            </ul>
            {#if chk.problems.length}
              <div class="trb-probs"><b>Перед публикацией:</b>
                <ul>{#each chk.problems as p}<li><button class="trb-link" onclick={() => go(PROBLEM[p]?.[1] ?? 1)}>{PROBLEM[p]?.[0] ?? p}</button></li>{/each}</ul></div>
            {:else if draft}<p class="small">Всё готово. После публикации {f.required ? 'курс назначится подходящим сотрудникам, каждому придёт уведомление' : 'курс появится в каталоге «по желанию»'}.</p>
            {:else}<p class="small">Курс опубликован{course.published_at ? ` ${fmtDateTime(course.published_at)}` : ''}. Изменения уроков сотрудники видят сразу.</p>{/if}
            <div class="row wrap">
              {#if draft}<button class="btn grad" disabled={busy || !canAuthor || chk.problems.length > 0} onclick={publish}>Опубликовать</button>
              {:else if !course.is_default && canAuthor}<button class="btn" onclick={unpublish}>Снять с публикации</button>{/if}
              <a class="btn" href="#/training/course/{course.id}" target="_blank" rel="noopener">Как увидит сотрудник</a>
              {#if canAuthor && !course.is_default}<button class="btn" onclick={toggleTemplate}>{course.is_template ? 'Убрать из шаблонов' : 'Сохранить как шаблон'}</button>{/if}
            </div>
            {#if course.is_default}<p class="muted xs">Программа стажёра — всегда в шаблонах «Новый курс» (рекомендуем).</p>
            {:else if course.is_template}<p class="muted xs">Курс — шаблон: другие авторы могут начать с него новый курс. Копия не меняет этот курс.</p>{/if}
            {#if !canAuthor}<p class="muted xs">Публикуют курс администратор и руководитель отдела.</p>{/if}
          {/if}
        </section>
      {/if}

      <div class="trb-foot">
        {#if step > 1}<button class="btn" onclick={() => go(step - 1)}>Назад</button>{/if}
        {#if step <= 2}<button class="btn" disabled={busy || !dirty} onclick={() => save()}>Сохранить{draft ? ' черновик' : ''}</button>{/if}
        {#if step < 6}<button class="btn grad" disabled={busy} onclick={() => go(step + 1)}>Дальше: {STEPS[step].t.toLowerCase()}</button>{/if}
      </div>
    </main>
  </div>
</div>

{#if ed}<LessonEditor lesson={ed.lesson} day={ed.day} courseId={course.id} onclose={() => (ed = null)} onsaved={lessonSaved} />{/if}

{#if showList && sum}
  <Modal onclose={() => (showList = false)}>
    <h2>Курс получат: {sum.count}</h2>
    <ul class="trb-people">{#each sum.people as p}<li><span class="trb-ava">{initials(p.name)}</span><span>{p.name}{#if p.position}<small class="muted"> · {p.position}</small>{/if}{#if p.employment === 'intern'} <span class="tr-tag">стажёр</span>{/if}</span></li>{/each}</ul>
    {#if sum.count > sum.people.length}<p class="muted xs">Показаны первые {sum.people.length}.</p>{/if}
  </Modal>
{/if}
