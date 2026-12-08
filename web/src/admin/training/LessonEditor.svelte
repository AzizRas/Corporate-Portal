<script lang="ts" module>
  export const KINDS: [string, string][] = [['read', 'Материал'], ['video', 'Видео'], ['task', 'Задание'], ['quiz', 'Тест'], ['scenario', 'Тренажёр'], ['practice', 'Практика'], ['exam', 'Экзамен']];
  export const AREAS: [string, string][] = [['', '— без области —'], ['product', 'Продукт и гарантия'], ['crm', 'CRM'], ['safety', 'Безопасность'], ['situation', 'Ситуации'], ['uz', 'Узбекские фразы']];
  export const kindName = (k: string) => KINDS.find((x) => x[0] === k)?.[1] ?? k;
  export const critToText = (c: any[]) => (c ?? []).map((x) => `${x.ru} | ${x.uz ?? ''} | ${(x.kw ?? []).join(', ')}`).join('\n');
  export const textToCrit = (t: string) => t.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
    const p = l.split('|').map((s) => s.trim());
    const [ru, uz, kw] = p.length === 2 ? [p[0], '', p[1]] : [p[0], p[1] ?? '', p[2] ?? ''];
    return { ru, uz, kw: kw.split(',').map((s) => s.trim()).filter(Boolean) };
  });
</script>

<script lang="ts">
  // Урок курса: текст, видео, ссылка, вопросы теста и вопросы «своими словами». Шаги 3 «Программа» и 4 «Проверка» конструктора.
  import { api, ApiError } from '../../lib/api';
  import Modal from '../../components/Modal.svelte';
  import BlockEditor, { fromEdit, isYoutube, legacyBlocks, toEdit } from './BlockEditor.svelte';

  let { lesson, day = 1, courseId, onclose, onsaved }: { lesson: any | null; day?: number; courseId: number; onclose: () => void; onsaved: () => void } = $props();
  const lines = (t: string) => t.split('\n').map((s) => s.trim()).filter(Boolean);

  const init = (l: any | null) => l ? {
    id: l.id, day: l.day, blocks: toEdit(l.blocks?.length ? l.blocks : legacyBlocks(l)), kind: l.kind, area: l.area ?? '', title_ru: l.title_ru, title_uz: l.title_uz, body_ru: l.body_ru, body_uz: l.body_uz, video_url: l.video_url, link: l.link, pass_score: l.pass_score, ask: l.ask ?? '', active: l.active,
    quiz: (l.quiz ?? []).map((q: any) => ({ q_ru: q.q_ru, q_uz: q.q_uz ?? '', o_ru: (q.o_ru ?? []).join('\n'), o_uz: (q.o_uz ?? []).join('\n'), a: q.a, e_ru: q.e_ru ?? '', e_uz: q.e_uz ?? '' })),
    open_q: (l.open_q ?? []).map((o: any) => ({ q_ru: o.q_ru, q_uz: o.q_uz ?? '', crit: critToText(o.crit), model_ru: o.model_ru ?? '', model_uz: o.model_uz ?? '' })),
  } : { id: 0, day, blocks: [{ t: 'text', ru: '', uz: '' }], kind: 'read', area: '', title_ru: '', title_uz: '', body_ru: '', body_uz: '', video_url: '', link: '', pass_score: 70, ask: '', active: true, quiz: [], open_q: [] };
  // svelte-ignore state_referenced_locally
  let ed: any = $state(init(lesson));
  let err = $state(''), busy = $state(false);
  const isTest = $derived(ed.kind === 'quiz' || ed.kind === 'exam');

  async function save() {
    if (!ed.title_ru.trim()) { err = 'Укажите название (RU)'; return; }
    for (const q of ed.quiz) if (lines(q.o_ru).length < 2) { err = 'В каждом вопросе нужно минимум 2 варианта (по одному в строке)'; return; }
    if (ed.blocks.some((b: any) => b.t === 'video' && b.url.trim() && !isYoutube(b.url))) { err = 'Видео — только ссылкой на YouTube'; return; }
    if (ed.blocks.some((b: any) => b.t === 'check' && (b.q_ru.trim() || b.o_ru.trim()) && (!b.q_ru.trim() || lines(b.o_ru).length < 2))) { err = '«Проверь себя»: нужен вопрос и минимум 2 варианта'; return; }
    busy = true; err = '';
    const body = {
      day: Number(ed.day), kind: ed.kind, area: ed.area, title_ru: ed.title_ru, title_uz: ed.title_uz, blocks: fromEdit(ed.blocks), link: ed.link.trim(),
      pass_score: Number(ed.pass_score), ask: ed.ask === '' || ed.ask == null ? null : Number(ed.ask), active: ed.active,
      quiz: ed.quiz.map((q: any) => ({ q_ru: q.q_ru, q_uz: q.q_uz, o_ru: lines(q.o_ru), o_uz: lines(q.o_uz), a: Number(q.a), e_ru: q.e_ru, e_uz: q.e_uz })),
      open_q: ed.open_q.map((o: any) => ({ q_ru: o.q_ru, q_uz: o.q_uz, crit: textToCrit(o.crit), model_ru: o.model_ru, model_uz: o.model_uz })),
    };
    try {
      if (ed.id) await api.patch(`/api/admin/training/lessons/${ed.id}`, body); else await api.post(`/api/admin/training/courses/${courseId}/lessons`, body);
      onsaved();
    } catch (e) {
      const c = e instanceof ApiError ? e.code : '';
      err = c === 'link' ? 'Ссылка должна начинаться с #/ (раздел портала) или http(s)://' : c === 'video' ? 'Видео — только ссылкой на YouTube' : c === 'check' ? '«Проверь себя»: нужен вопрос и минимум 2 варианта' : c === 'file' ? 'Файл не найден — загрузите его заново' : c === 'too_many' ? 'Слишком много блоков (до 60)' : c === 'day' ? 'День — число от 1 до 60' : 'Не удалось сохранить';
    } finally { busy = false; }
  }
  const addQ = () => ed.quiz.push({ q_ru: '', q_uz: '', o_ru: '', o_uz: '', a: 0, e_ru: '', e_uz: '' });
  const addOpen = () => ed.open_q.push({ q_ru: '', q_uz: '', crit: '', model_ru: '', model_uz: '' });
</script>

<Modal wide {onclose}>
  <h2>{ed.id ? 'Урок' : 'Новый урок'}</h2>
  <div class="tra-form">
    <label class="f">День<input type="number" min="1" max="60" bind:value={ed.day} /></label>
    <label class="f">Тип<select bind:value={ed.kind}>{#each KINDS as k}<option value={k[0]}>{k[1]}</option>{/each}</select></label>
    <label class="f">Область (для рекомендаций после интервью)<select bind:value={ed.area}>{#each AREAS as a}<option value={a[0]}>{a[1]}</option>{/each}</select></label>
    <label class="chk f u-53cf909"><input type="checkbox" bind:checked={ed.active} /> Показывать сотрудникам</label>
    <label class="f">Название (RU)<input bind:value={ed.title_ru} /></label>
    <label class="f">Название (UZ)<input bind:value={ed.title_uz} /></label>
    <label class="f">Ссылка на материал (#/assist/p/crm или https://…)<input bind:value={ed.link} placeholder="#/assist/p/crm" /></label>
    {#if isTest}
      <label class="f">Проходной балл, %<input type="number" min="1" max="100" bind:value={ed.pass_score} /></label>
      <label class="f">Вопросов в попытке (пусто — по правилу)<input type="number" min="1" max="60" bind:value={ed.ask} placeholder={String(ed.quiz.length || '')} /></label>
    {/if}
  </div>

  <section class="trb-blocks-ed"><BlockEditor bind:blocks={ed.blocks} {courseId} /></section>

  <h3 class="u-f4e719a">Вопросы теста ({ed.quiz.length})</h3>
  <p class="muted xs">Варианты — по одному в строке; сотруднику они показываются в перемешанном порядке. Пояснение видно, когда тест сдан. Для «Теста» и «Экзамена» нужен минимум один вопрос; если вопросов больше, чем в попытке, при пересдаче вопрос с ошибкой заменяется другим.</p>
  {#each ed.quiz as q, i}
    <div class="tra-q">
      <div class="head"><b>Вопрос {i + 1}</b><button class="tra-icon" title="Удалить вопрос" aria-label="Удалить вопрос {i + 1}" onclick={() => ed.quiz.splice(i, 1)}>✕</button></div>
      <div class="tra-form">
        <label class="f">Вопрос (RU)<input bind:value={q.q_ru} /></label>
        <label class="f">Вопрос (UZ)<input bind:value={q.q_uz} /></label>
        <label class="f">Варианты (RU), по строке<textarea rows="4" bind:value={q.o_ru}></textarea></label>
        <label class="f">Варианты (UZ), столько же строк<textarea rows="4" bind:value={q.o_uz}></textarea></label>
        <label class="f">Верный вариант
          <select bind:value={q.a}>{#each lines(q.o_ru) as o, k}<option value={k}>{k + 1}. {o.slice(0, 60)}</option>{/each}</select></label>
        <span></span>
        <label class="f">Пояснение (RU)<textarea rows="3" bind:value={q.e_ru}></textarea></label>
        <label class="f">Пояснение (UZ)<textarea rows="3" bind:value={q.e_uz}></textarea></label>
      </div>
    </div>
  {/each}
  <button class="btn sm" onclick={addQ}>+ Вопрос</button>

  <h3 class="u-66be9e2">Вопросы «своими словами» (для ИИ-проверки и встроенной сверки)</h3>
  <p class="muted xs">Критерии — по строке: «что должно быть (RU) | то же (UZ) | ключевые слова через запятую». Критерий засчитан, если встретилось любое слово (пишите основы слов, регистр и «ё» не важны). Пройдено при ≥ 50% критериев. Без ключа ИИ используются именно эти вопросы.</p>
  {#each ed.open_q as o, i}
    <div class="tra-q">
      <div class="head"><b>Вопрос {i + 1}</b><button class="tra-icon" title="Удалить" aria-label="Удалить вопрос {i + 1}" onclick={() => ed.open_q.splice(i, 1)}>✕</button></div>
      <div class="tra-form">
        <label class="f">Вопрос (RU)<input bind:value={o.q_ru} /></label>
        <label class="f">Вопрос (UZ)<input bind:value={o.q_uz} /></label>
        <label class="f wide">Критерии<textarea rows="4" bind:value={o.crit} placeholder="закрыть кран | gaz kranini yopish | кран, kran"></textarea></label>
        <label class="f">Образцовый ответ (RU)<textarea rows="3" bind:value={o.model_ru}></textarea></label>
        <label class="f">Образцовый ответ (UZ)<textarea rows="3" bind:value={o.model_uz}></textarea></label>
      </div>
    </div>
  {/each}
  <button class="btn sm" onclick={addOpen}>+ Вопрос «своими словами»</button>

  {#if err}<div class="alert u-56f4356">{err}</div>{/if}
  <div class="tra-modal-foot"><button class="btn" onclick={onclose}>Отмена</button><button class="btn grad" disabled={busy} onclick={save}>Сохранить урок</button></div>
</Modal>
