<script lang="ts">
  // Шаг 4 «Проверка» (макет «Конструктор теста»): правила теста, вопросы трёх типов с фото, темой, пояснением
  // и уроком «что повторить при ошибке»; справа — банк вопросов курса по темам.
  import { api, ApiError } from '../../lib/api';
  import { confirmBox } from '../../lib/dialog.svelte';
  import Icon from '../../components/Icon.svelte';
  import { AREAS } from './LessonEditor.svelte';

  let { lesson, lessons, courseId, onback, onsaved, onstep }: {
    lesson: any; lessons: any[]; courseId: number; onback: () => void; onsaved: () => Promise<void> | void; onstep: (n: number) => void;
  } = $props();

  const TYPES: [string, string][] = [['one', 'Один ответ'], ['multi', 'Несколько ответов'], ['yesno', 'Да / нет']];
  const typeName = (t: string) => TYPES.find((x) => x[0] === t)?.[1] ?? 'Один ответ';
  const areaName = (a: string) => AREAS.find((x) => x[0] === a)?.[1] ?? a;
  type Opt = { ru: string; uz: string };
  type Q = { t: string; area: string; q_ru: string; q_uz: string; opts: Opt[]; a: number; as: number[]; e_ru: string; e_uz: string; img: number; review: number | '' };

  const toEd = (x: any): Q => ({
    t: x.t ?? 'one', area: x.area ?? '', q_ru: x.q_ru ?? '', q_uz: x.q_uz ?? '',
    opts: (x.o_ru ?? []).map((ru: string, i: number) => ({ ru, uz: x.o_uz?.[i] ?? '' })),
    a: x.a ?? 0, as: x.as ?? (x.t === 'multi' ? [x.a ?? 0] : []), e_ru: x.e_ru ?? '', e_uz: x.e_uz ?? '', img: x.img ?? 0, review: x.review ?? '',
  });
  const blankQ = (): Q => ({ t: 'one', area: qs[open]?.area ?? '', q_ru: '', q_uz: '', opts: [{ ru: '', uz: '' }, { ru: '', uz: '' }, { ru: '', uz: '' }], a: 0, as: [], e_ru: '', e_uz: '', img: 0, review: '' });
  const fromEd = (q: Q) => {
    const opts = q.t === 'yesno' ? [] : q.opts.filter((o) => o.ru.trim());
    const idx = (k: number) => opts.indexOf(q.opts[k]);   // номер варианта после удаления пустых
    return {
      t: q.t, area: q.area || null, q_ru: q.q_ru.trim(), q_uz: q.q_uz.trim(), e_ru: q.e_ru.trim(), e_uz: q.e_uz.trim(), img: q.img || null, review: q.review || null,
      o_ru: opts.map((o) => o.ru.trim()), o_uz: opts.every((o) => o.uz.trim()) ? opts.map((o) => o.uz.trim()) : [],
      a: q.t === 'yesno' ? q.a : Math.max(0, idx(q.a)), as: q.t === 'multi' ? q.as.map(idx).filter((k) => k >= 0) : undefined,
    };
  };

  // svelte-ignore state_referenced_locally
  let qs: Q[] = $state((lesson.quiz ?? []).map(toEd));
  // svelte-ignore state_referenced_locally
  let pass = $state(lesson.pass_score ?? 70), ask = $state<number | ''>(lesson.ask ?? '');
  let open = $state(0), dirty = $state(false), busy = $state(false), err = $state(''), msg = $state(''), upBusy = $state(false);
  const touch = () => { dirty = true; msg = ''; };
  const askEff = $derived(Math.max(1, Math.min(qs.length || 1, ask === '' ? (lesson.kind === 'quiz' && qs.length >= 12 ? 8 : qs.length || 1) : Number(ask))));

  function addQ() { qs.push(blankQ()); open = qs.length - 1; touch(); }
  function delQ(i: number) { qs.splice(i, 1); open = Math.min(open, qs.length - 1); touch(); }
  function moveQ(i: number, d: number) { const j = i + d; if (j < 0 || j >= qs.length) return; const [x] = qs.splice(i, 1); qs.splice(j, 0, x); open = j; touch(); }
  function addOpt(q: Q) { if (q.opts.length < 8) q.opts.push({ ru: '', uz: '' }); touch(); }
  function delOpt(q: Q, k: number) {
    if (q.opts.length <= 2) return;
    q.opts.splice(k, 1);
    q.a = q.a === k ? 0 : q.a > k ? q.a - 1 : q.a;
    q.as = q.as.filter((x) => x !== k).map((x) => (x > k ? x - 1 : x));
    touch();
  }
  function setType(q: Q, t: string) {
    if (t === 'multi' && q.t !== 'multi') q.as = [q.a];
    if (t !== 'multi' && q.t === 'multi') q.a = q.as[0] ?? 0;
    if (t === 'yesno') q.a = Math.min(q.a, 1);
    if (t !== 'yesno' && q.opts.length < 2) q.opts = [{ ru: '', uz: '' }, { ru: '', uz: '' }];
    q.t = t; touch();
  }
  const toggleAs = (q: Q, k: number) => { q.as = q.as.includes(k) ? q.as.filter((x) => x !== k) : [...q.as, k].sort((p, r) => p - r); touch(); };
  const isRight = (q: Q, k: number) => (q.t === 'multi' ? q.as.includes(k) : q.a === k);

  async function upload(q: Q, ev: Event) {
    const input = ev.currentTarget as HTMLInputElement, f = input.files?.[0];
    input.value = '';
    if (!f) return;
    upBusy = true; err = '';
    try {
      const fd = new FormData(); fd.append('file', f);
      q.img = (await api.upload(`/api/admin/training/courses/${courseId}/files?kind=img`, fd)).file.id; touch();
    } catch (e) {
      const c = e instanceof ApiError ? e.code : '';
      err = c === 'too_big' ? 'Фото больше 5 МБ' : c === 'bad_type' ? 'Нужна картинка JPG, PNG, WEBP или GIF' : 'Не удалось загрузить фото';
    } finally { upBusy = false; }
  }

  /** Что не так с вопросом — или пусто. */
  function problem(q: Q): string {
    if (!q.q_ru.trim()) return 'нет текста вопроса';
    if (q.t === 'yesno') return '';
    const filled = q.opts.filter((o) => o.ru.trim());
    if (filled.length < 2) return 'нужно минимум 2 варианта';
    if (q.t === 'multi' ? !q.as.some((k) => q.opts[k]?.ru.trim()) : !q.opts[q.a]?.ru.trim()) return 'не отмечен верный вариант';
    return '';
  }
  async function save() {
    const bad = qs.findIndex((q) => problem(q));
    if (bad >= 0) { open = bad; err = `Вопрос ${bad + 1}: ${problem(qs[bad])}`; return; }
    busy = true; err = '';
    try {
      await api.patch(`/api/admin/training/lessons/${lesson.id}`, { quiz: qs.map(fromEd), pass_score: Number(pass) || 70, ask: ask === '' ? null : Number(ask) });
      dirty = false; msg = 'Вопросы сохранены'; await onsaved();
    } catch (e) { err = e instanceof ApiError && e.code === 'forbidden' ? 'Нет прав менять этот курс.' : 'Не удалось сохранить'; }
    finally { busy = false; }
  }
  async function back() {
    if (dirty && !(await confirmBox('Есть несохранённые изменения. Уйти без сохранения?', { ok: 'Уйти', danger: true }))) return;
    onback();
  }

  // банк вопросов курса по темам: этот тест — из редактора, остальные — как сохранены
  const bank = $derived.by(() => {
    const all = [...lessons.filter((l) => l.id !== lesson.id && (l.kind === 'quiz' || l.kind === 'exam')).flatMap((l) => l.quiz ?? []), ...qs];
    const m = new Map<string, number>();
    for (const q of all) m.set(q.area || '', (m.get(q.area || '') ?? 0) + 1);
    return [...m.entries()].sort((a, b) => (a[0] === '' ? 1 : b[0] === '' ? -1 : b[1] - a[1]));
  });
  const spare = $derived(qs.length - askEff);
  const reviewable = $derived(lessons.filter((l) => l.id !== lesson.id && l.kind !== 'quiz' && l.kind !== 'exam'));
</script>

<header class="trq-head">
  <div class="trq-title"><button class="trb-link" onclick={back}>← Все тесты курса</button>
    <span class="muted small">Шаг 4 · Проверка · день {lesson.day}</span><h2>{lesson.title_ru}</h2></div>
  <button class="btn grad" disabled={busy || !dirty} onclick={save}>{busy ? 'Сохранение…' : 'Сохранить вопросы'}</button>
</header>
{#if err}<div class="alert">{err}</div>{/if}
{#if msg}<div class="alert ok" role="status">{msg}</div>{/if}

<section class="trq-rules" aria-label="Правила теста">
  <label class="f">Проходной балл, %<input type="number" min="1" max="100" bind:value={pass} oninput={touch} /></label>
  <label class="f">Вопросов в попытке<span class="trq-ask"><input type="number" min="1" max="60" bind:value={ask} oninput={touch} placeholder={String(askEff)} /><small class="muted">из {qs.length} в банке</small></span></label>
  <span class="f trb-ro">Попыток до наставника<b>3</b></span>
  <span class="f trb-ro">Пауза после неудачи<b>30 минут</b></span>
</section>

<div class="trq-cols">
  <main class="trq-main">
    {#each qs as q, i (q)}
      {#if i === open}
        <article class="trq-q on" aria-label="Вопрос {i + 1}">
          <div class="trq-qbar">
            <b class="muted">Вопрос {i + 1}</b>
            <label class="trq-inl">Тип<select value={q.t} onchange={(e) => setType(q, (e.currentTarget as HTMLSelectElement).value)}>{#each TYPES as [v, n]}<option value={v}>{n}</option>{/each}</select></label>
            <label class="trq-inl">Тема<select bind:value={q.area} onchange={touch}>{#each AREAS as [v, n]}<option value={v}>{v ? n : 'без темы'}</option>{/each}</select></label>
            <button class="tra-icon" title="Выше" aria-label="Вопрос {i + 1} выше" disabled={i === 0} onclick={() => moveQ(i, -1)}>↑</button>
            <button class="tra-icon" title="Ниже" aria-label="Вопрос {i + 1} ниже" disabled={i === qs.length - 1} onclick={() => moveQ(i, 1)}>↓</button>
            <button class="tra-icon" title="Удалить вопрос" aria-label="Удалить вопрос {i + 1}" onclick={() => delQ(i)}>✕</button>
          </div>
          <div class="tra-form">
            <label class="f">Текст вопроса (RU)<textarea rows="2" bind:value={q.q_ru} oninput={touch}></textarea></label>
            <label class="f">Текст вопроса (UZ)<textarea rows="2" bind:value={q.q_uz} oninput={touch}></textarea></label>
          </div>
          <div class="trq-photo">
            {#if q.img}<img src="/api/training/files/{q.img}" alt="" /><button class="btn sm" onclick={() => { q.img = 0; touch(); }}>Убрать фото</button>{/if}
            <label class="btn sm trb-pick">{upBusy ? 'Загрузка…' : q.img ? 'Заменить фото' : '+ Фото к вопросу'}
              <input type="file" class="trb-file-in" accept="image/jpeg,image/png,image/webp,image/gif" disabled={upBusy} onchange={(e) => upload(q, e)} /></label>
            {#if !q.img}<span class="muted xs">Например: «что не так на этом фото?» — JPG, PNG, WEBP, GIF до 5 МБ</span>{/if}
          </div>

          <fieldset class="trq-opts">
            <legend class="muted small">{q.t === 'multi' ? 'Варианты — отметьте все верные' : 'Варианты — отметьте верный'}</legend>
            {#if q.t === 'yesno'}
              {#each ['Да', 'Нет'] as o, k}
                <label class="trq-opt" class:right={q.a === k}><input type="radio" name="q{i}" checked={q.a === k} onchange={() => { q.a = k; touch(); }} /><span class="trq-o1">{o}</span>{#if q.a === k}<span class="trq-ok">верный</span>{/if}</label>
              {/each}
            {:else}
              {#each q.opts as o, k}
                <div class="trq-opt" class:right={isRight(q, k)}>
                  {#if q.t === 'multi'}<input type="checkbox" checked={q.as.includes(k)} aria-label="Вариант {k + 1} верный" onchange={() => toggleAs(q, k)} />
                  {:else}<input type="radio" name="q{i}" checked={q.a === k} aria-label="Вариант {k + 1} верный" onchange={() => { q.a = k; touch(); }} />{/if}
                  <input class="trq-o1" bind:value={o.ru} oninput={touch} placeholder="Вариант {k + 1} (RU)" aria-label="Вариант {k + 1} (RU)" />
                  <input class="trq-o2" bind:value={o.uz} oninput={touch} placeholder="UZ" aria-label="Вариант {k + 1} (UZ)" />
                  {#if isRight(q, k)}<span class="trq-ok">верный</span>{/if}
                  <button class="tra-icon" title="Убрать вариант" aria-label="Убрать вариант {k + 1}" disabled={q.opts.length <= 2} onclick={() => delOpt(q, k)}>✕</button>
                </div>
              {/each}
              {#if q.opts.length < 8}<button class="trq-addopt" onclick={() => addOpt(q)}>+ Вариант</button>{/if}
              <p class="muted xs">Сотруднику варианты показываются в перемешанном порядке. {#if q.t === 'multi'}Засчитывается, только если отмечены все верные и ни одного лишнего.{/if}</p>
            {/if}
          </fieldset>

          <div class="tra-form">
            <label class="f">Пояснение (RU) — видно после сдачи теста<textarea rows="2" bind:value={q.e_ru} oninput={touch}></textarea></label>
            <label class="f">Пояснение (UZ)<textarea rows="2" bind:value={q.e_uz} oninput={touch}></textarea></label>
            <label class="f wide">При ошибке отправить повторить
              <select bind:value={q.review} onchange={touch}><option value="">— не указывать —</option>
                {#each reviewable as l}<option value={l.id}>День {l.day} · {l.title_ru}</option>{/each}</select></label>
          </div>
          {#if problem(q)}<p class="trb-warn small">Не готов: {problem(q)}.</p>{/if}
        </article>
      {:else}
        <button class="trq-q row" onclick={() => (open = i)} aria-label="Открыть вопрос {i + 1}">
          <b class="muted">{i + 1}</b><span class="trq-qt">{q.q_ru || 'Без текста'}</span>
          {#if q.img}<Icon name="image" inline />{/if}
          {#if problem(q)}<span class="trq-chip bad">не готов</span>{/if}
          <span class="trq-chip">{typeName(q.t)}</span>
        </button>
      {/if}
    {/each}
    <button class="trq-add" onclick={addQ}>+ Добавить вопрос</button>
  </main>

  <aside class="trq-side">
    <section class="card trq-bank">
      <b>Банк вопросов курса</b>
      {#each bank as [a, n]}<div class="trq-brow"><span>{a ? areaName(a) : 'Без темы'}</span><b>{n}</b></div>
      {:else}<p class="muted small">Вопросов пока нет.</p>{/each}
      {#if qs.length && spare <= 0}<p class="trq-warn">В этом тесте нет запаса: при пересдаче будут те же {askEff} вопросов. Добавьте ещё {askEff}, чтобы ошибочный заменялся другим.</p>
      {:else if qs.length && spare < askEff}<p class="trq-warn">Мало вопросов для замены при повторе — добавьте ещё {askEff - spare}.</p>{/if}
    </section>
    <section class="card trq-bank">
      <b>Блоки урока</b>
      <span class="muted small">Шаг 3 «Программа»: урок собирается из блоков</span>
      <div class="trq-chips">{#each ['Текст', 'Фото', 'YouTube', 'Файл PDF', '«Важно»', 'Проверь себя'] as c}<span>{c}</span>{/each}</div>
      <button class="trb-link small" onclick={() => onstep(3)}>Открыть программу →</button>
    </section>
  </aside>
</div>
