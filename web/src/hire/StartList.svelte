<script lang="ts">
  // «Выход на работу»: сверху те, с кем ещё нужно что-то сделать (по дате выхода), оформленные — свёрнутым списком
  import { app } from '../lib/state.svelte';
  import { fmtDate } from '../lib/format';
  import { fmtDT } from './store.svelte';

  let { data, hr, admin, busy, label, onshow, ononboard }: {
    data: any; hr: boolean; admin: boolean; busy: boolean; label: (step: string) => string;
    onshow: (kind: string, p: any) => void; ononboard: (pipelineId: number) => void;
  } = $props();
  const uz = $derived(app.lang === 'uz');
  const tr = (a: string, b: string) => (uz ? a : b);
  const name = (p: any) => `${p.last_name} ${p.first_name}`.trim();
  /** Days from today to the start date: negative — the day has passed. */
  const left = (p: any) => Math.round((Date.parse(p.start_date) - Date.parse(data.today)) / 864e5);
  const waiting = $derived(data.pipelines.filter((p: any) => ['approved', 'ready'].includes(p.flow_step))
    .sort((a: any, b: any) => String(a.start_date ?? '').localeCompare(String(b.start_date ?? ''))));
  const hired = $derived(data.pipelines.filter((p: any) => p.flow_step === 'hired')
    .sort((a: any, b: any) => String(b.start_date ?? '').localeCompare(String(a.start_date ?? ''))));
  const recent = $derived(hired.filter((p: any) => p.start_date && left(p) >= -30));
  let allHired = $state(false);
  const shown = $derived(allHired ? hired : recent);
  const when = (n: number) => n < 0 ? tr(`${-n} kun kechikdi`, `просрочено на ${-n} дн.`) : n === 0 ? tr('bugun', 'сегодня') : n === 1 ? tr('ertaga', 'завтра') : tr(`${n} kundan keyin`, `через ${n} дн.`);
</script>

{#snippet more(p: any)}
  <details>
    <summary>{tr('Batafsil', 'Подробнее')}</summary>
    {#if hr}<p><a class="btn sm" href={`#/team/hire?tab=candidates&applicant=${p.applicant_id}`}>{tr('Rezyume va AI tahlili', 'Резюме и анализ ИИ')}</a></p>{/if}
    {#if p.phone_summary}<p><b>{tr('Telefon suhbati: ', 'Телефонный разговор: ')}</b>{p.phone_summary}</p>{/if}
    {#if p.approval_summary}<p><b>{tr('HR xulosasi: ', 'Заключение HR: ')}</b>{p.approval_summary}</p>{/if}
    {#if p.decision_reason}<p>{p.decision_reason}</p>{/if}
    {#if p.snapshot}
      {@const result = p.snapshot.review?.result}
      <p>{p.snapshot.profile?.raw_text}</p>
      {#if result}
        <p><b>{tr('AI xulosasi', 'Заключение ИИ')}</b> · {result.score ?? '—'}/100</p>
        <p>{result.summary}</p>
        {#if result.reason}<p>{result.reason}</p>{/if}
        {#each [['strengths', tr('Kuchli tomonlari', 'Сильные стороны')], ['gaps', tr('Yetishmayotgan tajriba', 'Недостающий опыт')], ['risks', tr('E’tibor beriladigan jihatlar', 'На что обратить внимание')]] as section}
          {#if result[section[0]]?.length}<h3>{section[1]}</h3><ul>{#each result[section[0]] as item}<li>{item}</li>{/each}</ul>{/if}
        {/each}
      {/if}
    {/if}
    <h3>{tr('Jarayon tarixi', 'История подбора')}</h3>
    {#each data.history.filter((h: any) => h.pipeline_id === p.id) as h}<p><b>{h.author}</b> · {fmtDT(h.created_at)} · {label(h.step)}<br />{h.note}</p>{/each}
    {#each data.interviews.filter((i: any) => i.pipeline_id === p.id && i.outcome) as i}<p>{fmtDT(i.starts_at)} · {i.outcome}</p>{/each}
  </details>
{/snippet}

<div class="stack">
  {#each waiting as p (p.id)}
    <article class="card stack">
      <div class="head">
        <div>
          <h2>{name(p)}</h2>
          <p class="muted">{p.title}{#if p.phone}{' · '}<a href={`tel:${p.phone}`}>{p.phone}</a>{/if}</p>
        </div>
        {#if p.start_date}
          <div class="date" class:late={left(p) < 0} class:soon={left(p) === 0}>
            <b>{tr('Chiqish', 'Выход')}: {fmtDate(p.start_date)}</b><span>{when(left(p))}</span>
          </div>
        {/if}
      </div>
      {#if p.flow_step === 'approved' || !admin}<p class="muted">{label(p.flow_step)}</p>{/if}
      <div class="actions">
        {#if p.flow_step === 'ready'}
          {#if admin}<button class="btn grad" onclick={() => ononboard(p.id)}>{tr('Xodimni rasmiylashtirish', 'Оформить сотрудника')}</button>{/if}
          {#if hr || admin}
            <button class="btn" disabled={busy} onclick={() => onshow('postpone', p)}>{tr('Sanani ko‘chirish', 'Перенести дату')}</button>
            <button class="btn" disabled={busy} onclick={() => onshow('no_show', p)}>{tr('Ishga chiqmadi', 'Не вышел')}</button>
          {/if}
        {:else if hr && p.vacancy_state === 'open'}
          <button class="btn grad" disabled={busy} onclick={() => onshow('start', p)}>{tr('Ishga chiqish sanasini belgilash', 'Назначить дату выхода')}</button>
        {/if}
      </div>
      {@render more(p)}
    </article>
  {:else}
    <section class="card"><p>{tr('Rasmiylashtirishni kutayotganlar yo‘q.', 'Никто не ждёт оформления.')}</p></section>
  {/each}

  {#if hired.length}
    <section class="card stack">
      <h2>{allHired ? tr('Rasmiylashtirilganlar', 'Оформлены') : tr('So‘nggi 30 kunda rasmiylashtirilganlar', 'Оформлены за 30 дней')} · {shown.length}</h2>
      {#each shown as p (p.id)}
        <div class="done">
          <div class="head">
            <p><b>{name(p)}</b> <span class="muted">· {p.title}{#if p.start_date}{' · '}{fmtDate(p.start_date)}{/if}</span></p>
            {#if p.user_id}<a class="btn sm" href="#/team/{p.user_id}">{tr('Kartochka', 'Карточка')}</a>{/if}
          </div>
          {@render more(p)}
        </div>
      {/each}
      {#if hired.length > recent.length}
        <button class="btn sm all" onclick={() => (allHired = !allHired)}>{allHired ? tr('Faqat so‘nggi 30 kun', 'Только за 30 дней') : `${tr('Hammasini ko‘rsatish', 'Показать всех')} · ${hired.length}`}</button>
      {/if}
    </section>
  {/if}
</div>

<style>
  h2 { font-size: 1.2rem; }
  p { overflow-wrap: anywhere; margin: 0; }
  .head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: .65rem; }
  .date { display: grid; text-align: right; }
  .date.late span { color: var(--bad); font-weight: 650; }
  .date.soon span { color: var(--accent); font-weight: 650; }
  .actions { display: flex; flex-wrap: wrap; gap: .65rem; }
  .actions:empty { display: none; }
  .done { border-top: 1px solid var(--border); padding-top: .8rem; display: grid; gap: .4rem; }
  .all { align-self: flex-start; }
  summary { cursor: pointer; font-weight: 600; }
  details p { white-space: pre-wrap; margin: .5rem 0; }
  @media (max-width: 600px) { .actions .btn { flex: 1 1 100%; } .date { text-align: left; } }
</style>
