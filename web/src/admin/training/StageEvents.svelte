<script lang="ts">
  // Шаг «Сопровождение» (экран 13 макета): сообщения, встречи 1:1, пульс-опросы и «если отстаёт» — срабатывают сами по плану стажёра.
  import { api, ApiError } from '../../lib/api';
  import { confirmBox } from '../../lib/dialog.svelte';

  let { courseId, ondirty }: { courseId: number; ondirty?: (d: boolean) => void } = $props();

  type Kind = 'msg' | 'meet' | 'pulse' | 'behind';
  type Ev = { id?: number; kind: Kind; day: number; recipients: 'intern' | 'mentor' | 'both'; title_ru: string; title_uz: string; body_ru: string; body_uz: string; minutes: number | null; _k: number };
  const KINDS: { id: Kind; t: string }[] = [{ id: 'msg', t: 'Сообщение' }, { id: 'meet', t: 'Встреча 1:1' }, { id: 'pulse', t: 'Пульс-опрос' }, { id: 'behind', t: 'Если отстаёт' }];
  const WHO: Record<string, string> = { intern: 'стажёру', mentor: 'наставнику', both: 'стажёру и наставнику' };

  let list: Ev[] = $state([]), canEdit = $state(false), loaded = $state(false), busy = $state(false), err = $state(''), msg = $state('');
  let sel: number | null = $state(null), base = $state('');
  let k = 0;
  const snap = () => JSON.stringify(list.map(({ _k, ...e }) => e));
  const dirty = $derived(loaded && snap() !== base);
  $effect(() => { ondirty?.(dirty); });

  async function load() {
    try {
      const r = await api.get(`/api/admin/training/builder/courses/${courseId}/events`);
      list = r.events.map((e: any) => ({ ...e, _k: ++k })); canEdit = r.can_edit; base = snap(); loaded = true;
    } catch { err = 'Не удалось загрузить события'; }
  }
  load();

  const order = (a: Ev, b: Ev) => (a.kind === 'behind' ? 1 : 0) - (b.kind === 'behind' ? 1 : 0) || a.day - b.day;
  const view = $derived([...list].sort(order));
  const cur = $derived(list.find((e) => e._k === sel) ?? null);

  const dayLabel = (e: Ev) => (e.kind === 'behind' ? `отстаёт ${e.day} дн.` : e.day === -1 ? 'за 1 день' : `день ${e.day}`);
  const headOf = (e: Ev) =>
    e.kind === 'msg' ? `Сообщение: «${e.title_ru || '…'}»`
    : e.kind === 'meet' ? `Встреча 1:1 · ${e.title_ru || '…'}${e.minutes ? ` · ${e.minutes} мин` : ''}`
    : e.kind === 'pulse' ? 'Пульс-опрос · 3 вопроса'
    : e.title_ru || 'Если отстаёт: напоминание и сигнал наставнику';
  const subOf = (e: Ev) =>
    e.kind === 'meet' ? `${e.body_ru ? e.body_ru + ' ' : ''}Задача наставнику на этот день, после — заметка.`
    : e.kind === 'pulse' ? 'оценка 1–2 → сразу уведомление наставнику и HR'
    : e.kind === 'behind' ? 'сообщение стажёру; наставнику — задача «поговорить»'
    : e.body_ru;

  function add() {
    const e: Ev = { kind: 'msg', day: 1, recipients: 'intern', title_ru: '', title_uz: '', body_ru: '', body_uz: '', minutes: null, _k: ++k };
    list.push(e); sel = e._k;
  }
  function setKind(e: Ev, kind: Kind) {
    e.kind = kind;
    if (kind === 'meet') { e.minutes ??= 30; e.recipients = e.recipients === 'mentor' ? 'mentor' : 'both'; } else e.minutes = null;
    if (kind === 'pulse') e.recipients = 'intern';
    if (kind === 'behind') { e.recipients = 'both'; e.day = Math.min(Math.max(e.day, 1), 10); }
    if (kind !== 'msg' && e.day < 1) e.day = 1;
  }
  async function del(e: Ev) {
    if (e.id && !(await confirmBox(`Удалить событие «${headOf(e)}»?`))) return;
    list = list.filter((x) => x._k !== e._k); if (sel === e._k) sel = null;
  }
  const problem = (e: Ev) => (e.kind !== 'pulse' && !e.title_ru.trim() ? 'Нужен заголовок' : '');
  async function save() {
    const bad = list.find(problem);
    if (bad) { sel = bad._k; err = problem(bad); return; }
    busy = true; err = '';
    try {
      const r = await api.put(`/api/admin/training/builder/courses/${courseId}/events`, { events: list.map(({ _k, ...e }) => e) });
      list = r.events.map((e: any) => ({ ...e, _k: ++k })); base = snap(); sel = null;
      msg = 'Сопровождение сохранено'; setTimeout(() => (msg = ''), 4000);
    } catch (x) { err = x instanceof ApiError && x.code === 'invalid' ? 'Проверьте дни и заголовки событий' : 'Не удалось сохранить'; }
    finally { busy = false; }
  }

  // «Так увидит стажёр»: пример подстановки
  const fill = (t: string) => t.replace(/\{(имя|ism)\}/g, 'Жасур').replace(/\{(наставник|murabbiy)\}/g, 'Уткир Сатторов').replace(/\{(курс|kurs)\}/g, 'Новый оператор');
  const preview = $derived.by(() => {
    const e = cur ?? view.find((x) => x.recipients !== 'mentor') ?? null;
    if (!e) return null;
    const title = e.kind === 'meet' ? `Сегодня встреча с наставником: ${fill(e.title_ru)}` : e.kind === 'pulse' ? (e.title_ru || 'Пульс-опрос') : fill(e.title_ru);
    const body = e.kind === 'pulse' ? (e.body_ru || 'Три коротких вопроса — 1 минута.') : fill(e.body_ru) + (e.kind === 'meet' && e.minutes ? ` · ${e.minutes} мин` : '');
    return { title, body, btn: e.kind === 'pulse' ? 'Пройти опрос' : 'Открыть план', mentorOnly: e.recipients === 'mentor' };
  });
</script>

<section class="card trb-sec">
  <div class="row wrap trb-between">
    <div><h3>Сообщения, встречи и опросы по этапам</h3>
      <p class="muted small">Срабатывают сами по плану стажёра. Текст можно поменять; дни считаются рабочими.</p></div>
    {#if canEdit}<button class="btn" onclick={add}>+ Добавить событие</button>{/if}
  </div>
  {#if msg}<div class="alert ok">{msg}</div>{/if}
  {#if err}<div class="alert">{err}</div>{/if}

  {#if !loaded}<span class="spin"></span>
  {:else}
    <div class="trs-wrap">
      <div class="trs-list">
        {#each view as e (e._k)}
          <div class="trs-ev k-{e.kind}" class:on={sel === e._k}>
            <button class="trs-row" onclick={() => (sel = sel === e._k ? null : e._k)} aria-expanded={sel === e._k}>
              <span class="trs-dt">{dayLabel(e)}</span>
              <span class="trs-body"><b>{headOf(e)}</b>{#if subOf(e)}<span class="trs-sub">{subOf(e)}</span>{/if}
                <span class="trs-chips">
                  {#if e.kind === 'meet'}<span class="trs-ch meet">встреча</span>{:else if e.kind === 'pulse'}<span class="trs-ch pulse">опрос</span>{:else if e.kind === 'behind'}<span class="trs-ch">условие</span>{/if}
                  <span class="trs-ch">{e.kind === 'meet' ? (e.recipients === 'mentor' ? 'наставнику' : 'наставник + стажёр') : WHO[e.recipients]}</span>
                  {#if e.kind !== 'meet'}<span class="trs-ch">портал</span><span class="trs-ch">Telegram</span>{/if}
                </span></span>
            </button>
            {#if sel === e._k}
              <div class="trs-ed">
                {#if canEdit}
                  <div class="trs-grid">
                    <label class="f">Тип<select value={e.kind} onchange={(x) => setKind(e, (x.currentTarget as HTMLSelectElement).value as Kind)}>{#each KINDS as o}<option value={o.id}>{o.t}</option>{/each}</select></label>
                    {#if e.kind === 'behind'}
                      <label class="f">Отстаёт на, раб. дней<input type="number" min="1" max="10" bind:value={e.day} /></label>
                    {:else}
                      <label class="f">Когда<select bind:value={e.day}>
                        {#if e.kind === 'msg'}<option value={-1}>за 1 день до выхода</option>{/if}
                        {#each Array.from({ length: 90 }, (_, i) => i + 1) as d}<option value={d}>день {d}</option>{/each}</select></label>
                    {/if}
                    {#if e.kind === 'msg'}<label class="f">Кому<select bind:value={e.recipients}><option value="intern">стажёру</option><option value="mentor">наставнику</option><option value="both">обоим</option></select></label>
                    {:else if e.kind === 'meet'}<label class="f">Длительность, мин<input type="number" min="10" max="180" step="5" bind:value={e.minutes} /></label>
                      <label class="f">Кому<select bind:value={e.recipients}><option value="both">наставник + стажёр</option><option value="mentor">только наставнику</option></select></label>
                    {:else if e.kind === 'behind'}<label class="f">Кому<select bind:value={e.recipients}><option value="both">стажёру и наставнику</option><option value="mentor">только наставнику</option></select></label>{/if}
                  </div>
                  <div class="trs-grid two">
                    <label class="f">{e.kind === 'meet' ? 'Тема встречи' : 'Заголовок'} (RU){#if e.kind === 'pulse'} <small class="muted">— по желанию</small>{/if}<input bind:value={e.title_ru} maxlength="160" /></label>
                    <label class="f">{e.kind === 'meet' ? 'Тема встречи' : 'Заголовок'} (UZ)<input bind:value={e.title_uz} maxlength="160" /></label>
                    <label class="f">{e.kind === 'meet' ? 'Повестка' : 'Текст'} (RU)<textarea rows="3" bind:value={e.body_ru} maxlength="1000"></textarea></label>
                    <label class="f">{e.kind === 'meet' ? 'Повестка' : 'Текст'} (UZ)<textarea rows="3" bind:value={e.body_uz} maxlength="1000"></textarea></label>
                  </div>
                  <div class="row wrap trb-between"><small class="muted">Подставятся сами: <code>{'{имя}'}</code>, <code>{'{наставник}'}</code>, <code>{'{курс}'}</code>. Без перевода на UZ стажёр получит текст на русском.</small>
                    <button class="btn danger sm" onclick={() => del(e)}>Удалить</button></div>
                {:else}<p class="muted small">{e.body_ru || '—'}</p>{/if}
              </div>
            {/if}
          </div>
        {:else}<p class="muted">Событий нет. «+ Добавить событие» — например, сообщение накануне выхода или встречу 1:1 в первый день.</p>{/each}
        {#if canEdit}<div class="row trs-save"><button class="btn grad" disabled={busy || !dirty} onclick={save}>{busy ? 'Сохраняю…' : 'Сохранить сопровождение'}</button>
          {#if dirty}<small class="muted">есть несохранённые изменения</small>{/if}</div>{/if}
      </div>

      <aside class="trs-side">
        <b>Так увидит стажёр</b>
        <div class="trs-tg">
          <div class="trs-tg-h"><span class="trs-tg-av" aria-hidden="true">П</span><span><b>Портал · бот</b><small>Telegram</small></span></div>
          {#if preview && !preview.mentorOnly}
            <div class="trs-bubble"><b>{preview.title}</b>{#if preview.body}<br />{preview.body}{/if}<span class="trs-time">09:00</span></div>
            <div class="trs-tg-btns"><span>{preview.btn}</span></div>
          {:else}<div class="trs-bubble muted">Это событие уходит только наставнику.</div>{/if}
        </div>
        <small class="muted">Пример: имя и наставник подставятся из карточки стажёра. Без подписки на бота — только уведомление на портале.</small>
        <section class="trs-note">
          <b>Заметка после встречи</b>
          <span class="muted xs">наставник · в карточке стажёра · видна HR</span>
          <p class="small">После встречи наставник коротко пишет итог и отмечает состояние стажёра.</p>
          <span class="trs-chips"><span class="trs-ch ok">в порядке</span><span class="trs-ch">нужна помощь</span><span class="trs-ch pulse">риск ухода → HR</span></span>
        </section>
      </aside>
    </div>
  {/if}
</section>
