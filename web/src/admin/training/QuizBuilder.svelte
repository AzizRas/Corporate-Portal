<script lang="ts">
  // Шаг 4 «Проверка» (макет «Конструктор теста»): правила теста, вопросы трёх типов с фото, темой, пояснением
  // и уроком «что повторить при ошибке»; справа — банк вопросов курса по темам.
  import { api, ApiError } from '../../lib/api';
  import { confirmBox } from '../../lib/dialog.svelte';
  import Icon from '../../components/Icon.svelte';
  import Modal from '../../components/Modal.svelte';
  import { AREAS } from './LessonEditor.svelte';
  import { isYoutube } from './BlockEditor.svelte';

  let { lesson, lessons, courseId, onback, onsaved, onstep }: {
    lesson: any; lessons: any[]; courseId: number; onback: () => void; onsaved: () => Promise<void> | void; onstep: (n: number) => void;
  } = $props();

  const TYPES: [string, string][] = [['one', 'Один ответ'], ['multi', 'Несколько ответов'], ['yesno', 'Да / нет']];
  const typeName = (t: string) => TYPES.find((x) => x[0] === t)?.[1] ?? 'Один ответ';
  const areaName = (a: string) => AREAS.find((x) => x[0] === a)?.[1] ?? a;
  type Opt = { ru: string; uz: string; img?: number };
  /** Содержимое вопроса или его варианта (другими словами); тип, тема, фото и урок для повтора — общие у вопроса. */
  type V = { q_ru: string; q_uz: string; opts: Opt[]; a: number; as: number[]; e_ru: string; e_uz: string };
  type Q = V & { t: string; area: string; img: number; yt: string; review: number | ''; alts: V[] };

  const toV = (x: any, t: string): V => ({
    q_ru: x.q_ru ?? '', q_uz: x.q_uz ?? '', opts: (x.o_ru ?? []).map((ru: string, i: number) => ({ ru, uz: x.o_uz?.[i] ?? '', img: x.oi?.[i] || 0 })),
    a: x.a ?? 0, as: x.as ?? (t === 'multi' ? [x.a ?? 0] : []), e_ru: x.e_ru ?? '', e_uz: x.e_uz ?? '',
  });
  const toEd = (x: any): Q => {
    const t = x.t ?? 'one';
    return { ...toV(x, t), t, area: x.area ?? '', img: x.img ?? 0, yt: x.yt ?? '', review: x.review ?? '', alts: (x.alts ?? []).map((y: any) => toV(y, t)) };
  };
  const blankV = (t: string): V => ({ q_ru: '', q_uz: '', opts: t === 'yesno' ? [] : [{ ru: '', uz: '' }, { ru: '', uz: '' }, { ru: '', uz: '' }], a: 0, as: [], e_ru: '', e_uz: '' });
  const blankQ = (): Q => ({ ...blankV('one'), t: 'one', area: qs[open]?.area ?? '', img: 0, yt: '', review: '', alts: [] });
  const fromV = (v: V, t: string) => {
    const opts = t === 'yesno' ? [] : v.opts.filter((o) => o.ru.trim());
    const oi = opts.map((o) => o.img || 0);
    const idx = (k: number) => opts.indexOf(v.opts[k]);   // номер варианта после удаления пустых
    return {
      q_ru: v.q_ru.trim(), q_uz: v.q_uz.trim(), e_ru: v.e_ru.trim(), e_uz: v.e_uz.trim(),
      o_ru: opts.map((o) => o.ru.trim()), o_uz: opts.every((o) => o.uz.trim()) ? opts.map((o) => o.uz.trim()) : [],
      oi: oi.some(Boolean) ? oi : undefined, a: t === 'yesno' ? v.a : Math.max(0, idx(v.a)), as: t === 'multi' ? v.as.map(idx).filter((k) => k >= 0) : undefined,
    };
  };
  const fromEd = (q: Q) => ({ ...fromV(q, q.t), t: q.t, area: q.area || null, img: q.img || null, yt: q.yt.trim() || null, review: q.review || null, alts: q.alts.map((v) => fromV(v, q.t)) });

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
  function addOpt(v: V) { if (v.opts.length < 8) v.opts.push({ ru: '', uz: '' }); touch(); }
  function delOpt(v: V, k: number) {
    if (v.opts.length <= 2) return;
    v.opts.splice(k, 1);
    v.a = v.a === k ? 0 : v.a > k ? v.a - 1 : v.a;
    v.as = v.as.filter((x) => x !== k).map((x) => (x > k ? x - 1 : x));
    touch();
  }
  // тип общий у вопроса и его вариантов: меняем у всех
  function setType(q: Q, t: string) {
    for (const v of [q, ...q.alts]) {
      if (t === 'multi' && q.t !== 'multi') v.as = [v.a];
      if (t !== 'multi' && q.t === 'multi') v.a = v.as[0] ?? 0;
      if (t === 'yesno') v.a = Math.min(v.a, 1);
      if (t !== 'yesno' && v.opts.length < 2) v.opts = [{ ru: '', uz: '' }, { ru: '', uz: '' }];
    }
    q.t = t; touch();
  }
  const toggleAs = (v: V, k: number) => { v.as = v.as.includes(k) ? v.as.filter((x) => x !== k) : [...v.as, k].sort((p, r) => p - r); touch(); };
  const isRight = (v: V, t: string, k: number) => (t === 'multi' ? v.as.includes(k) : v.a === k);
  function addAlt(q: Q) { if (q.alts.length < 4) { q.alts.push(blankV(q.t)); touch(); } }
  const delAlt = (q: Q, j: number) => { q.alts.splice(j, 1); touch(); };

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

  async function uploadOpt(o: Opt, ev: Event) {
    const input = ev.currentTarget as HTMLInputElement, f = input.files?.[0];
    input.value = '';
    if (!f) return;
    upBusy = true; err = '';
    try {
      const fd = new FormData(); fd.append('file', f);
      o.img = (await api.upload(`/api/admin/training/courses/${courseId}/files?kind=img`, fd)).file.id; touch();
    } catch (e) {
      const c = e instanceof ApiError ? e.code : '';
      err = c === 'too_big' ? 'Фото больше 5 МБ' : c === 'bad_type' ? 'Нужна картинка JPG, PNG, WEBP или GIF' : 'Не удалось загрузить фото';
    } finally { upBusy = false; }
  }

  /** Что не так с вопросом — или пусто. */
  function problemV(v: V, t: string): string {
    if (!v.q_ru.trim()) return 'нет текста вопроса';
    if (t === 'yesno') return '';
    const filled = v.opts.filter((o) => o.ru.trim());
    if (filled.length < 2) return 'нужно минимум 2 варианта ответа';
    if (t === 'multi' ? !v.as.some((k) => v.opts[k]?.ru.trim()) : !v.opts[v.a]?.ru.trim()) return 'не отмечен верный вариант';
    return '';
  }
  function problem(q: Q): string {
    if (q.yt.trim() && !isYoutube(q.yt)) return 'ссылка на видео — только YouTube';
    const p = problemV(q, q.t);
    if (p) return p;
    const j = q.alts.findIndex((v) => problemV(v, q.t));
    return j >= 0 ? `вариант вопроса ${j + 2}: ${problemV(q.alts[j], q.t)}` : '';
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
  /* импорт из Excel и вопросы от ИИ: добавляются в конец списка, сохраняет автор */
  let impBusy = $state(false), impErrs: { row: number; error: string }[] = $state([]);
  function added(list: any[], what: string) {
    if (!list.length) return;
    const from = qs.length;
    qs.push(...list.map(toEd)); open = from; touch();
    msg = `${what}: добавлено вопросов — ${list.length}. Проверьте их и нажмите «Сохранить вопросы».`;
  }
  async function importXlsx(ev: Event) {
    const input = ev.currentTarget as HTMLInputElement, f = input.files?.[0];
    input.value = '';
    if (!f) return;
    impBusy = true; err = ''; impErrs = [];
    try {
      const fd = new FormData(); fd.append('file', f);
      const r = await api.upload(`/api/admin/training/lessons/${lesson.id}/quiz-import`, fd);
      impErrs = r.errors;
      if (!r.questions.length) err = 'В файле не нашлось вопросов' + (r.errors.length ? ' — см. ошибки ниже' : '');
      added(r.questions, 'Импорт из Excel');
    } catch (e) {
      const c = e instanceof ApiError ? e.code : '';
      err = c === 'bad_type' || c === 'bad_file' ? 'Нужен файл Excel (.xlsx) — скачайте шаблон' : c === 'too_big' ? 'Файл слишком большой' : 'Не удалось прочитать файл';
    } finally { impBusy = false; }
  }
  const textLessons = $derived(lessons.filter((l) => l.kind !== 'quiz' && l.kind !== 'exam' && (l.body_ru ?? '').trim().length >= 80));
  let aiOpen = $state(false), aiSrc = $state<number | ''>(''), aiN = $state(5), aiBusy = $state(false), aiErr = $state('');
  function openAi() { aiSrc = textLessons.find((l) => l.day <= lesson.day)?.id ?? textLessons[0]?.id ?? ''; aiErr = ''; aiOpen = true; }
  async function runAi() {
    if (!aiSrc) return;
    aiBusy = true; aiErr = '';
    try {
      const r = await api.post(`/api/admin/training/lessons/${lesson.id}/quiz-ai`, { source: aiSrc, n: aiN });
      if (!r.questions.length) { aiErr = 'ИИ не предложил подходящих вопросов. Попробуйте другой урок.'; return; }
      aiOpen = false; added(r.questions, 'ИИ');
    } catch (e) {
      const c = e instanceof ApiError ? e.code : '';
      aiErr = c === 'ai_off' ? 'ИИ сейчас недоступен (не подключён ключ или ошибка сервиса). Вопросы можно добавить вручную или из Excel.'
        : c === 'limit' ? 'Дневной лимит запросов к ИИ исчерпан — попробуйте завтра.' : c === 'short' ? 'В уроке слишком мало текста для вопросов.' : 'Не удалось получить вопросы';
    } finally { aiBusy = false; }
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

{#snippet optsEd(v: V, t: string, name: string, imgs = false)}
  <fieldset class="trq-opts">
    <legend class="muted small">{t === 'multi' ? 'Варианты — отметьте все верные' : 'Варианты — отметьте верный'}</legend>
    {#if t === 'yesno'}
      {#each ['Да', 'Нет'] as o, k}
        <label class="trq-opt" class:right={v.a === k}><input type="radio" name={name} checked={v.a === k} onchange={() => { v.a = k; touch(); }} /><span class="trq-o1">{o}</span>{#if v.a === k}<span class="trq-ok">верный</span>{/if}</label>
      {/each}
    {:else}
      {#each v.opts as o, k}
        <div class="trq-opt" class:right={isRight(v, t, k)}>
          {#if t === 'multi'}<input type="checkbox" checked={v.as.includes(k)} aria-label="Вариант {k + 1} верный" onchange={() => toggleAs(v, k)} />
          {:else}<input type="radio" name={name} checked={v.a === k} aria-label="Вариант {k + 1} верный" onchange={() => { v.a = k; touch(); }} />{/if}
          <input class="trq-o1" bind:value={o.ru} oninput={touch} placeholder="Вариант {k + 1} (RU)" aria-label="Вариант {k + 1} (RU)" />
          <input class="trq-o2" bind:value={o.uz} oninput={touch} placeholder="UZ" aria-label="Вариант {k + 1} (UZ)" />
          {#if imgs}
            {#if o.img}<img class="trq-oimg" src="/api/training/files/{o.img}" alt="" /><button class="tra-icon" title="Убрать фото варианта" aria-label="Убрать фото варианта {k + 1}" onclick={() => { o.img = 0; touch(); }}>✕</button>{/if}
            <label class="btn sm trb-pick" title="Фото к варианту">{#if o.img}Заменить{:else}<Icon name="image" inline />{/if}<input type="file" class="trb-file-in" accept="image/jpeg,image/png,image/webp,image/gif" disabled={upBusy} onchange={(e) => uploadOpt(o, e)} /></label>
          {/if}
          {#if isRight(v, t, k)}<span class="trq-ok">верный</span>{/if}
          <button class="tra-icon" title="Убрать вариант" aria-label="Убрать вариант {k + 1}" disabled={v.opts.length <= 2} onclick={() => delOpt(v, k)}>✕</button>
        </div>
      {/each}
      {#if v.opts.length < 8}<button class="trq-addopt" onclick={() => addOpt(v)}>+ Вариант</button>{/if}
      <p class="muted xs">Сотруднику варианты показываются в перемешанном порядке. {#if t === 'multi'}Засчитывается, только если отмечены все верные и ни одного лишнего.{/if}</p>
    {/if}
  </fieldset>
{/snippet}

<header class="trq-head">
  <div class="trq-title"><button class="trb-link" onclick={back}>← Все тесты курса</button>
    <span class="muted small">Шаг 4 · Проверка · день {lesson.day}</span><h2>{lesson.title_ru}</h2></div>
  <div class="trq-tools">
    <label class="btn trb-pick">{impBusy ? 'Чтение файла…' : 'Импорт из Excel'}
      <input type="file" class="trb-file-in" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" disabled={impBusy} onchange={importXlsx} /></label>
    <button class="btn trq-ai" onclick={openAi}>✦ ИИ: вопросы по тексту урока</button>
    <button class="btn grad" disabled={busy || !dirty} onclick={save}>{busy ? 'Сохранение…' : 'Сохранить вопросы'}</button>
  </div>
</header>
<p class="muted xs trq-tpl">Excel: одна строка — один вопрос. <a href="/api/admin/training/quiz-template.xlsx" download>Скачать шаблон</a></p>
{#if impErrs.length}
  <div class="alert"><b>Строки, которые не вошли:</b><ul class="trq-errs">{#each impErrs as e}<li>Строка {e.row}: {e.error}</li>{/each}</ul></div>
{/if}
{#if aiOpen}
  <Modal onclose={() => (aiOpen = false)}>
    <h2>Вопросы по тексту урока</h2>
    <p class="muted small">ИИ составит вопросы только по тексту выбранного урока. Они добавятся в конец списка — проверьте каждый перед сохранением.</p>
    {#if !textLessons.length}<p class="trb-warn small">В курсе нет уроков с текстом. Сначала добавьте текст на шаге 3 «Программа».</p>
    {:else}
      <div class="tra-form">
        <label class="f wide">Урок<select bind:value={aiSrc}>{#each textLessons as l}<option value={l.id}>День {l.day} · {l.title_ru}</option>{/each}</select></label>
        <label class="f">Сколько вопросов<select bind:value={aiN}>{#each [3, 5, 8, 10] as n}<option value={n}>{n}</option>{/each}</select></label>
      </div>
    {/if}
    {#if aiErr}<div class="alert">{aiErr}</div>{/if}
    <div class="tra-modal-foot"><button class="btn" onclick={() => (aiOpen = false)}>Отмена</button>
      <button class="btn grad" disabled={aiBusy || !aiSrc} onclick={runAi}>{aiBusy ? 'ИИ думает…' : 'Составить вопросы'}</button></div>
  </Modal>
{/if}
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

          <div class="trq-yt">
            <input bind:value={q.yt} oninput={touch} placeholder="YouTube к вопросу: https://youtu.be/…?t=90 (можно с временем начала)" aria-label="Ссылка YouTube к вопросу" aria-invalid={!!q.yt.trim() && !isYoutube(q.yt)} />
            {#if q.yt.trim() && !isYoutube(q.yt)}<span class="trb-bad">Только ссылка на YouTube</span>{/if}
          </div>

          {@render optsEd(q, q.t, `q${i}`, true)}

          <div class="tra-form">
            <label class="f">Пояснение (RU) — видно после сдачи теста<textarea rows="2" bind:value={q.e_ru} oninput={touch}></textarea></label>
            <label class="f">Пояснение (UZ)<textarea rows="2" bind:value={q.e_uz} oninput={touch}></textarea></label>
            <label class="f wide">При ошибке отправить повторить
              <select bind:value={q.review} onchange={touch}><option value="">— не указывать —</option>
                {#each reviewable as l}<option value={l.id}>День {l.day} · {l.title_ru}</option>{/each}</select></label>
          </div>
          {#each q.alts as v, j (v)}
            <section class="trq-alt" aria-label="Вариант вопроса {j + 2}">
              <div class="trq-qbar"><b class="muted">Вариант вопроса {j + 2} · другими словами</b>
                <button class="tra-icon" title="Убрать вариант вопроса" aria-label="Убрать вариант вопроса {j + 2}" onclick={() => delAlt(q, j)}>✕</button></div>
              <div class="tra-form">
                <label class="f">Текст вопроса (RU)<textarea rows="2" bind:value={v.q_ru} oninput={touch}></textarea></label>
                <label class="f">Текст вопроса (UZ)<textarea rows="2" bind:value={v.q_uz} oninput={touch}></textarea></label>
              </div>
              {@render optsEd(v, q.t, `q${i}a${j}`)}
              <div class="tra-form">
                <label class="f">Пояснение (RU)<textarea rows="2" bind:value={v.e_ru} oninput={touch}></textarea></label>
                <label class="f">Пояснение (UZ)<textarea rows="2" bind:value={v.e_uz} oninput={touch}></textarea></label>
              </div>
            </section>
          {/each}
          <div class="trq-altbar">
            <span class="muted small">{q.alts.length ? `${q.alts.length + 1} варианта этого вопроса · при повторе попадётся другой` : 'Один вариант. Добавьте вариант другими словами — при повторе попадётся он.'}</span>
            {#if q.alts.length < 4}<button class="btn sm" onclick={() => addAlt(q)}>+ Вариант вопроса</button>{/if}
          </div>
          {#if problem(q)}<p class="trb-warn small">Не готов: {problem(q)}.</p>{/if}
        </article>
      {:else}
        <button class="trq-q row" onclick={() => (open = i)} aria-label="Открыть вопрос {i + 1}">
          <b class="muted">{i + 1}</b><span class="trq-qt">{q.q_ru || 'Без текста'}</span>
          {#if q.img}<Icon name="image" inline />{/if}
          {#if problem(q)}<span class="trq-chip bad">не готов</span>{/if}
          {#if q.alts.length}<span class="trq-chip">{q.alts.length + 1} варианта</span>{/if}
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
