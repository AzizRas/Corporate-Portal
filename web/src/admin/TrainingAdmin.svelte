<script lang="ts">
  import { confirmBox } from '../lib/dialog.svelte';
  // Админка обучения: курсы и уроки по дням, редактор тестов, сценарии тренажёра, запись сотрудников и наставники.
  import { api, ApiError } from '../lib/api';
  import Modal from '../components/Modal.svelte';
  import { fmtDate } from '../lib/format';
  import { wt } from '../lib/w18n';
  import Segmented from '../components/Segmented.svelte';
  import Icon from '../components/Icon.svelte';
  import Builder from './training/Builder.svelte';
  import { AREAS, critToText, textToCrit } from './training/LessonEditor.svelte';
  import '../training/training.css';

  // mode «courses» — «Курсы отдела» руководителя в «Моей команде»: только курсы и конструктор, без сценариев и записи
  let { mode = 'all' }: { mode?: 'all' | 'courses' } = $props();
  let tab: 'plan' | 'scen' | 'enr' = $state('plan');
  let ov: any = $state(null), msg = $state(''), err = $state(''), busy = $state(false);
  let courseId: number | null = $state(null);
  let scenarios: any[] = $state([]), enr: any[] = $state([]), people: any[] = $state([]);

  const flash = (m: string) => { msg = m; err = ''; setTimeout(() => { if (msg === m) msg = ''; }, 4000); };
  const fail = (e: unknown) => { err = e instanceof ApiError ? `Ошибка: ${e.code}` : 'Не удалось выполнить'; msg = ''; };

  async function loadOv() {
    try {
      ov = await api.get('/api/admin/training');
      if (courseId && !ov.courses.some((c: any) => c.id === courseId)) courseId = null;
    } catch (e) { fail(e); }
  }
  async function loadScen() { scenarios = (await api.get('/api/admin/training/scenarios')).scenarios; }
  async function loadEnr() {
    enr = (await api.get('/api/admin/training/enrollments')).rows;
    if (!people.length) people = (await api.get('/api/admin/training/people')).people;
  }
  loadOv();
  $effect(() => { if (tab === 'scen' && !scenarios.length) loadScen().catch(fail); if (tab === 'enr') loadEnr().catch(fail); });

  const course = $derived(ov?.courses.find((c: any) => c.id === courseId) ?? null);

  /* ---------- курсы: список и конструктор ---------- */
  let newTitle: string | null = $state(null);
  async function createCourse() {
    if (!newTitle?.trim()) return;
    busy = true;
    try { const r = await api.post('/api/admin/training/builder/courses', { title_ru: newTitle.trim() }); newTitle = null; await loadOv(); courseId = r.course.id; }
    catch (e) { fail(e); } finally { busy = false; }
  }
  const audText = (c: any) => {
    if (c.is_default) return 'все новые стажёры';
    const a = c.audience ?? {}, parts: string[] = [];
    if (a.all) parts.push('все сотрудники');
    if (a.interns) parts.push('новые стажёры');
    if (a.nodes?.length) parts.push(`подразделений: ${a.nodes.length}`);
    if (a.positions?.length) parts.push(a.positions.slice(0, 2).join(', ') + (a.positions.length > 2 ? '…' : ''));
    if (a.roles?.length) parts.push(`ролей: ${a.roles.length}`);
    if (a.users?.length) parts.push(`людей: ${a.users.length}`);
    return parts.join(' · ') || 'аудитория не выбрана';
  };

  /* ---------- сценарии ---------- */
  let sed: any = $state(null);
  function editScenario(s: any | null) {
    err = '';
    sed = s ? { ...s, options: s.options.map((o: any) => ({ ...o })), criteria: critToText(s.criteria), forbid: critToText(s.forbid) } : {
      id: 0, title_ru: '', title_uz: '', area: 'situation', client_lang: 'ru', client_ru: '', client_uz: '', context_ru: '', context_uz: '', active: true, sort: 0,
      options: [{ rating: 'best', t_ru: '', t_uz: '', why_ru: '', why_uz: '' }, { rating: 'ok', t_ru: '', t_uz: '', why_ru: '', why_uz: '' }, { rating: 'bad', t_ru: '', t_uz: '', why_ru: '', why_uz: '' }],
      criteria: '', forbid: '', model_ru: '', model_uz: '', why_ru: '', why_uz: '' };
  }
  async function saveScenario() {
    busy = true; err = '';
    const body = { ...sed, criteria: textToCrit(sed.criteria), forbid: textToCrit(sed.forbid), sort: Number(sed.sort) || 0 };
    try {
      if (sed.id) await api.patch(`/api/admin/training/scenarios/${sed.id}`, body); else await api.post('/api/admin/training/scenarios', body);
      sed = null; await loadScen(); flash('Сценарий сохранён');
    } catch { err = 'Проверьте: название, реплика клиента, минимум 2 варианта (один «лучший»), образцовый ответ и обоснование.'; } finally { busy = false; }
  }
  async function delScenario(s: any) {
    if (!await confirmBox(`Удалить сценарий «${s.title_ru}»?`)) return;
    try { await api.del(`/api/admin/training/scenarios/${s.id}`); await loadScen(); } catch (e) { fail(e); }
  }
  async function toggleScenario(s: any) { try { await api.patch(`/api/admin/training/scenarios/${s.id}`, { active: !s.active }); await loadScen(); } catch (e) { fail(e); } }

  /* ---------- запись и наставники ---------- */
  let nu: { user_id: string; course_id: string; mentor_id: string } = $state({ user_id: '', course_id: '', mentor_id: '' });
  $effect(() => { if (!nu.course_id && courseId) nu.course_id = String(courseId); });
  async function enroll() {
    if (!nu.user_id || !nu.course_id) return;
    try { await api.post('/api/admin/training/enrollments', { user_id: Number(nu.user_id), course_id: Number(nu.course_id), mentor_id: nu.mentor_id ? Number(nu.mentor_id) : null }); nu.user_id = ''; await loadEnr(); flash('Сотрудник записан'); }
    catch (e) { fail(e); }
  }
  async function setMentor(e: any, v: string) { try { await api.patch(`/api/admin/training/enrollments/${e.id}`, { mentor_id: v ? Number(v) : null }); await loadEnr(); flash('Наставник назначен'); } catch (x) { fail(x); } }
  async function unenroll(e: any) {
    if (!await confirmBox(`Отписать ${e.name} от курса? Прогресс по курсу будет потерян.`)) return;
    try { await api.del(`/api/admin/training/enrollments/${e.id}`); await loadEnr(); } catch (x) { fail(x); }
  }
  const courseName = (id: number) => ov?.courses.find((c: any) => c.id === id)?.title_ru ?? id;
</script>

<div class="tr">
  {#if ov && mode === 'all'}
    {#if !ov.ai}
      <div class="alert info u-87c136d"><b>ИИ выключен.</b> Не задан OPENROUTER_API_KEY — тренажёр, проверка уроков и интервью работают во встроенном режиме
        (готовые вопросы и сверка по ключевым словам). Сотрудники видят пометку «ИИ не подключён». Чтобы включить ИИ, добавьте ключ в переменные сервиса; модель — TRAIN_MODEL, лимит — {ov.ai_limit} запросов в сутки на человека.</div>
    {:else}
      <div class="alert ok u-87c136d">ИИ подключён (модель {ov.model}, лимит {ov.ai_limit} запросов в сутки на человека). ИИ опирается только на текст урока или сценария.</div>
    {/if}
  {/if}
  {#if msg}<div class="alert ok u-da12f28">{msg}</div>{/if}
  {#if err && !sed}<div class="alert u-da12f28">{err}</div>{/if}

  <!-- виды одной страницы «Курсы и уроки» — переключатель, а не вкладки раздела: вкладки группы «Курсы и тесты» рисует HubTabs -->
  {#if mode === 'all'}<div class="mb-4"><Segmented label={wt('ai_a_training')} value={tab} options={[{ id: 'plan', label: 'Курсы и уроки' }, { id: 'scen', label: 'Сценарии тренажёра' }, { id: 'enr', label: 'Запись и наставники' }]} onchange={(id) => (tab = id as typeof tab)} /></div>{/if}

  {#if !ov}<span class="spin"></span>
  {:else if tab === 'plan'}
    {#if course}
      {#key course.id}<Builder {course} canAuthor={!!ov.can_author} canSetDefault={mode === 'all'} onback={() => (courseId = null)} onchanged={loadOv} />{/key}
    {:else}
      <div class="row wrap trb-between mb-4">
        <p class="muted small">Курс собирается по шагам: основное, для кого, программа, проверка, публикация. Черновик сотрудники не видят.</p>
        {#if ov.can_author}<button class="btn grad sm" onclick={() => (newTitle = '')}>+ Новый курс</button>{/if}
      </div>
      <div class="tra-courses">
        {#each mode === 'courses' && !ov.is_admin ? ov.courses.filter((c: any) => c.created_by === ov.me) : ov.courses as c (c.id)}
          <button class="card tra-cc" onclick={() => (courseId = c.id)}>
            <span class="tr-i lg c-{c.color ?? 'cyan'}" aria-hidden="true"><Icon name={c.icon ?? 'training'} /></span>
            <span class="tra-cc-t"><b>{c.title_ru}</b>
              <small class="muted">{c.lessons} ур. · записано {c.enrolled} · {c.is_default ? 'программа стажёра' : c.required ? 'обязательный' : 'по желанию'}</small>
              <small class="muted">{audText(c)}</small></span>
            <span class="trb-st" class:pub={c.status === 'published' && c.active}>{c.status === 'draft' ? 'Черновик' : c.active ? 'Опубликован' : 'Выключен'}</span>
          </button>
        {:else}<p class="muted">{mode === 'courses' ? 'Здесь будут курсы для вашего подразделения. Начните с «+ Новый курс».' : 'Курсов пока нет.'}</p>{/each}
      </div>
      {#if !ov.can_author}<p class="muted xs">Новые курсы создают администратор и руководитель отдела.</p>{/if}
    {/if}

  {:else if tab === 'scen'}
    <div class="row wrap u-2b583d7"><button class="btn grad sm" onclick={() => editScenario(null)}>+ Сценарий</button>
      <span class="muted small">Сценарии видят все сотрудники в разделе «Тренажёр».</span></div>
    <div class="card">
      {#each scenarios as s}
        <div class="tra-les" class:off={!s.active}>
          <div class="t"><b>{s.title_ru}</b><div class="muted xs">{s.client_lang === 'uz' ? 'клиент по-узбекски' : 'клиент по-русски'} · вариантов {s.options.length} · критериев {s.criteria.length}{#if !s.active} · скрыт{/if}</div>
            <div class="muted small">«{s.client_ru}»</div></div>
          <div class="tra-btns">
            <button class="tra-icon" title={s.active ? 'Скрыть' : 'Показать'} onclick={() => toggleScenario(s)}>{s.active ? '◉' : '○'}</button>
            <button class="btn sm" onclick={() => editScenario(s)}>Править</button>
            <button class="tra-icon" title="Удалить" onclick={() => delScenario(s)}>✕</button>
          </div>
        </div>
      {:else}<p class="muted">Сценариев нет. «Вернуть план по умолчанию» на вкладке «Курсы и уроки» добавит стандартные.</p>{/each}
    </div>

  {:else}
    <section class="card u-49f14f8">
      <h3 class="u-da12f28">Записать сотрудника на курс</h3>
      <div class="tra-form">
        <label class="f">Сотрудник
          <select bind:value={nu.user_id}><option value="">—</option>{#each people as p}<option value={String(p.id)}>{p.name}{p.position ? ` · ${p.position}` : ''}{p.roles.includes('newbie') ? ' (новичок)' : ''}</option>{/each}</select></label>
        <label class="f">Курс
          <select bind:value={nu.course_id}>{#each ov.courses as c}<option value={String(c.id)}>{c.title_ru}</option>{/each}</select></label>
        <label class="f">Наставник
          <select bind:value={nu.mentor_id}><option value="">— не назначен —</option>{#each people as p}<option value={String(p.id)}>{p.name}</option>{/each}</select></label>
      </div>
      <button class="btn grad" disabled={!nu.user_id} onclick={enroll}>Записать</button>
      <p class="muted xs u-8a77e5a">Новички с ролью «newbie» записываются на основной курс сами при первом заходе в раздел.</p>
    </section>
    <section class="card">
      <div class="scroll-x">
        <table class="table">
          <thead><tr><th>Сотрудник</th><th>Курс</th><th>Прогресс</th><th>Наставник</th><th>Статус</th><th></th></tr></thead>
          <tbody>
            {#each enr as e}
              <tr>
                <td><b>{e.name}</b><div class="muted xs">{e.position}</div></td>
                <td>{courseName(e.course_id)}<div class="muted xs">с {fmtDate(e.started_at)}</div></td>
                <td>{e.done}/{e.total}</td>
                <td><select class="g-sel" value={e.mentor_id ? String(e.mentor_id) : ''} onchange={(ev) => setMentor(e, (ev.currentTarget as HTMLSelectElement).value)}>
                  <option value="">—</option>{#each people as p}<option value={String(p.id)}>{p.name}</option>{/each}</select></td>
                <td class="small">{#if e.cleared_at}<span class="pill-ok">допущен</span>{:else if e.ready_at}<span class="pill-warn">готов, ждёт допуска</span>{:else}<span class="muted">учится</span>{/if}</td>
                <td><button class="tra-icon" title="Отписать" onclick={() => unenroll(e)}>✕</button></td>
              </tr>
            {:else}<tr><td colspan="6" class="muted">Пока никто не записан.</td></tr>{/each}
          </tbody>
        </table>
      </div>
    </section>
  {/if}
</div>

<!-- новый курс: название, дальше — конструктор -->
{#if newTitle !== null}
  <Modal onclose={() => (newTitle = null)}>
    <h2>Новый курс</h2>
    <label class="f">Название (RU)<input bind:value={newTitle} /></label>
    <p class="muted xs">Курс создастся черновиком — его никто не увидит до публикации.</p>
    <div class="row u-65878ff"><button class="btn" onclick={() => (newTitle = null)}>Отмена</button><button class="btn grad" disabled={busy || !newTitle.trim()} onclick={createCourse}>Создать и продолжить</button></div>
  </Modal>
{/if}

<!-- сценарий -->
{#if sed}
  <Modal wide onclose={() => (sed = null)}>
    <h2>{sed.id ? 'Сценарий тренажёра' : 'Новый сценарий'}</h2>
    <div class="tra-form">
      <label class="f">Название (RU)<input bind:value={sed.title_ru} /></label>
      <label class="f">Название (UZ)<input bind:value={sed.title_uz} /></label>
      <label class="f">Область<select bind:value={sed.area}>{#each AREAS.slice(1) as a}<option value={a[0]}>{a[1]}</option>{/each}</select></label>
      <label class="f">Язык клиента<select bind:value={sed.client_lang}><option value="ru">русский</option><option value="uz">узбекский</option></select></label>
      <label class="f">Реплика клиента (RU / перевод)<textarea rows="2" bind:value={sed.client_ru}></textarea></label>
      <label class="f">Реплика клиента (UZ)<textarea rows="2" bind:value={sed.client_uz}></textarea></label>
      <label class="f">Что видно в CRM (RU), подсказка<input bind:value={sed.context_ru} /></label>
      <label class="f">Что видно в CRM (UZ)<input bind:value={sed.context_uz} /></label>
    </div>

    <h3 class="u-f4e719a">Варианты ответа ({sed.options.length})</h3>
    <p class="muted xs">Нужно минимум 2 варианта и хотя бы один «лучший». Сотруднику они показываются в перемешанном порядке. «Почему» — разбор варианта.</p>
    {#each sed.options as o, i}
      <div class="tra-q">
        <div class="head"><select class="u-30e741d" bind:value={o.rating}><option value="best">лучший</option><option value="ok">приемлемый</option><option value="bad">плохой</option></select>
          <button class="tra-icon" title="Удалить" onclick={() => sed.options.splice(i, 1)}>✕</button></div>
        <div class="tra-form">
          <label class="f">Ответ (RU)<textarea rows="2" bind:value={o.t_ru}></textarea></label>
          <label class="f">Ответ (UZ)<textarea rows="2" bind:value={o.t_uz}></textarea></label>
          <label class="f">Почему (RU)<textarea rows="2" bind:value={o.why_ru}></textarea></label>
          <label class="f">Почему (UZ)<textarea rows="2" bind:value={o.why_uz}></textarea></label>
        </div>
      </div>
    {/each}
    <button class="btn sm" onclick={() => sed.options.push({ rating: 'ok', t_ru: '', t_uz: '', why_ru: '', why_uz: '' })}>+ Вариант</button>

    <h3 class="u-66be9e2">Критерии свободного ответа</h3>
    <p class="muted xs">По строке: «что должно быть (RU) | то же (UZ) | ключевые слова через запятую (основы слов на ru и uz)». Оценка: ≥ 66% критериев — лучший, ≥ 34% — приемлемо; слова из «Чего быть не должно» понижают оценку. ИИ при наличии ключа оценивает по тем же критериям.</p>
    <div class="tra-form">
      <label class="f wide">Что должно быть<textarea rows="5" bind:value={sed.criteria} placeholder="извинение | uzr | извин, жаль, uzr, kechir"></textarea></label>
      <label class="f wide">Чего быть не должно<textarea rows="3" bind:value={sed.forbid} placeholder="обещание точного времени | aniq vaqtga va’da | обещаю, завтра в"></textarea></label>
      <label class="f">Образцовый ответ (RU)<textarea rows="4" bind:value={sed.model_ru}></textarea></label>
      <label class="f">Образцовый ответ (UZ)<textarea rows="4" bind:value={sed.model_uz}></textarea></label>
      <label class="f">Обоснование «Потому что…» (RU)<textarea rows="4" bind:value={sed.why_ru}></textarea></label>
      <label class="f">Обоснование (UZ)<textarea rows="4" bind:value={sed.why_uz}></textarea></label>
      <label class="f">Порядок в списке<input type="number" bind:value={sed.sort} /></label>
      <label class="chk f u-53cf909"><input type="checkbox" bind:checked={sed.active} /> Показывать сотрудникам</label>
    </div>
    {#if err}<div class="alert u-56f4356">{err}</div>{/if}
    <div class="tra-modal-foot"><button class="btn" onclick={() => (sed = null)}>Отмена</button><button class="btn grad" disabled={busy} onclick={saveScenario}>Сохранить сценарий</button></div>
  </Modal>
{/if}
