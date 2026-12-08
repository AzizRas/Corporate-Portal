<script lang="ts">
  import Icon from '../components/Icon.svelte';
  import { fmtDay } from '../lib/format';
  import { tt, lf, tkind, KIND_SVG } from './tr18n';

  // Дни курса лентой: пройденные подряд с начала — одной свёрнутой строкой, текущий день раскрыт, будущие — компактно (раскрываются по нажатию).
  let { days, cur, nextId = null }: { days: any[]; cur: number; nextId?: number | null } = $props();

  const dm = fmtDay;
  const full = (d: any) => d.lessons.length > 0 && d.lessons.every((l: any) => l.status === 'done');
  // сколько дней с начала пройдены целиком (и это не текущий день)
  const head = $derived.by(() => { let n = 0; for (const d of days) { if (full(d) && d.day !== cur) n++; else break; } return n; });
  const doneDays = $derived(days.slice(0, head));
  const rest = $derived(days.slice(head));
  const avg = $derived.by(() => {
    const s = doneDays.flatMap((d) => d.lessons).filter((l: any) => l.score != null).map((l: any) => l.score);
    return s.length ? Math.round(s.reduce((a: number, b: number) => a + b, 0) / s.length) : null;
  });
  const st = (l: any) => (l.status === 'done' ? 'done' : l.status === 'failed' ? 'fail' : l.status === 'in_progress' ? 'prog' : 'new');
  const stText = (s: string | null) => tt(s === 'done' ? 'st_done' : s === 'failed' ? 'st_failed' : s === 'in_progress' ? 'st_progress' : 'st_new');
  const cnt = (d: any) => d.lessons.filter((l: any) => l.status === 'done').length;
</script>

{#snippet lessons(d: any)}
  {#if d.locked}<p class="muted small trd-lockt"><Icon name="lock" inline /> {tt('day_locked_t', { n: d.day - 1 })}</p>{/if}
  <ul class="trd-ls" class:lk={d.locked}>
    {#each d.lessons as l}
      <li>
        <a class="trd-l {st(l)}" class:nx={l.id === nextId} href={d.locked ? undefined : `#/training/lesson/${l.id}`} aria-disabled={d.locked}>
          <span class="trd-li" aria-hidden="true"><Icon name={l.status === 'done' && !l.added ? 'check' : KIND_SVG[l.kind] ?? 'news'} /></span>
          <span class="trd-lt"><b>{lf(l, 'title')}</b>
            <small>{tkind(l.kind)}{#if l.status === 'done' && l.score != null}{' · '}{l.score}%{/if}{' · '}{l.id === nextId ? tt('next_mark') : l.added ? tt('added_later') : stText(l.status)}</small></span>
          {#if l.id === nextId}<span class="trd-go" aria-hidden="true"><Icon name="chev" /></span>{/if}
        </a>
      </li>
    {/each}
  </ul>
{/snippet}

<div class="trd">
  {#if doneDays.length}
    <details class="trd-day trd-past">
      <summary>
        <span class="trd-n ok" aria-hidden="true"><Icon name="check" /></span>
        <b class="trd-t">{doneDays.length === 1 ? tt('day_done1', { a: doneDays[0].day }) : tt('days_done', { a: doneDays[0].day, b: doneDays[doneDays.length - 1].day })}</b>
        <span class="muted small">{tt('lessons_n', { n: doneDays.reduce((a, d) => a + d.lessons.length, 0) })}{#if avg != null}{' · '}{tt('avg_score', { n: avg })}{/if}</span>
      </summary>
      {#each doneDays as d}
        <div class="trd-sub"><span class="muted small">{tt('day', { n: d.day })}{#if d.date}{' · '}{dm(d.date)}{/if}</span>{@render lessons(d)}</div>
      {/each}
    </details>
  {/if}

  {#each rest as d (d.day)}
    {@const c = cnt(d)}
    {#if d.day === cur}
      <section class="trd-day trd-cur" aria-label={tt('day', { n: d.day })}>
        <header>
          <span class="trd-n now" aria-hidden="true">{d.day}</span>
          <span class="trd-h"><b class="trd-t">{tt('day', { n: d.day })}</b>{#if d.date}<span class="muted small">{dm(d.date)}</span>{/if}</span>
          <span class="muted small">{c}/{d.lessons.length}</span>
        </header>
        <div class="tr-bar sm"><i style:width={`${d.lessons.length ? (c / d.lessons.length) * 100 : 0}%`}></i></div>
        {@render lessons(d)}
      </section>
    {:else}
      <details class="trd-day" class:full={full(d)}>
        <summary>
          <span class="trd-n" class:ok={full(d)} aria-hidden="true">{#if full(d)}<Icon name="check" />{:else if d.locked}<Icon name="lock" />{:else}{d.day}{/if}</span>
          <span class="trd-h"><b class="trd-t">{tt('day', { n: d.day })}</b>{#if d.date}<span class="muted small">{dm(d.date)}</span>{/if}</span>
          <span class="muted small">{c ? `${c}/` : ''}{tt('lessons_n', { n: d.lessons.length })}</span>
        </summary>
        {@render lessons(d)}
      </details>
    {/if}
  {/each}
</div>
