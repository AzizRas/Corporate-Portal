<script lang="ts">
  // Заявки по месяцам: столбцы и линия среднего по полным месяцам. Оформление — stats.css.
  import './stats.css';
  import { fmt } from './map-core';
  import { months, total, type YearRow } from './year-core';
  import { t } from './core.svelte';
  let { rows, from, to }: { rows: YearRow[]; from: string; to: string } = $props();

  const W = 1000, H = 260, LEFT = 40, BOTTOM = 22, HEAD = 20;
  const d = $derived(months(rows, from, to)), all = $derived(total(rows)), max = $derived(Math.max(1, ...d.points.map((p) => p.n))), unit = $derived(10 ** Math.floor(Math.log10(max))), top = $derived(Math.ceil(max / unit) * unit);
  const slot = $derived((W - LEFT) / d.points.length), w = $derived(Math.max(2, Math.min(48, slot - 10)));
  const y = (v: number) => H - BOTTOM - (v / top) * (H - BOTTOM - HEAD);
  const names = $derived(t('янв фев мар апр май июн июл авг сен окт ноя дек', 'yan fev mar apr may iyn iyl avg sen okt noy dek').split(' '));
  const name = (at: string) => names[Number(at.slice(5)) - 1];
  const bar = (n: number, i: number) => { const x = LEFT + i * slot + (slot - w) / 2, h = y(0) - y(n), r = Math.min(3, h, w / 2); return `M${x} ${y(0)}V${y(n) + r}q0 ${-r} ${r} ${-r}h${w - 2 * r}q${r} 0 ${r} ${r}V${y(0)}z`; };
  const say = (p: { at: string; n: number }) => `${name(p.at)} ${p.at.slice(0, 4)}: ${t('пришло', 'keldi')} ${fmt(p.n)}`;

  let box: HTMLElement | undefined = $state(), tip: HTMLElement | undefined = $state(), hot = $state(-1), left = $state(0);
  function show(e: Event, i: number) {
    hot = i;
    const col = (e.currentTarget as Element).getBoundingClientRect(), outer = box!.getBoundingClientRect();
    requestAnimationFrame(() => { const right = col.right - outer.left + 8, size = tip?.offsetWidth ?? 0; left = Math.max(0, right + size <= outer.width ? right : col.left - outer.left - size - 8); });
  }
</script>

<div class="azs"><div class="chart-box" bind:this={box} role="presentation" onpointerleave={() => (hot = -1)}>
  <div class="scroll-x" onscroll={() => (hot = -1)}><svg class="flow" viewBox="0 0 {W} {H}" role="group" aria-label={t('Заявки по месяцам', 'Oylar bo‘yicha kelgan arizalar')}>
    {#each [0, top / 2, top] as v (v)}<line class="grid" x1={LEFT} x2={W} y1={y(v)} y2={y(v)} /><text x={LEFT - 6} y={y(v) + 4} text-anchor="end">{Math.round(v)}</text>{/each}
    {#each d.points as p, i (p.at)}
      <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
      <g class="day" tabindex="0" role="img" aria-label={say(p)} onpointerenter={(e) => show(e, i)} onfocus={(e) => show(e, i)} onblur={() => (hot = -1)}>
        <rect class="hit" class:on={hot === i} x={LEFT + i * slot} y="0" width={slot} height={H - BOTTOM} />{#if p.n}<path class="month" d={bar(p.n, i)} />{/if}
        <text x={LEFT + (i + .5) * slot} y={H - 6} text-anchor="middle">{name(p.at)} {p.at.slice(2, 4)}</text></g>
    {/each}
    {#if d.average}<line class="avg" x1={LEFT} x2={W} y1={y(d.average)} y2={y(d.average)} />{/if}
    {#each d.points as p, i (p.at)}{#if p.n}<text class="total" x={LEFT + (i + .5) * slot} y={y(p.n) - 5} text-anchor="middle">{fmt(p.n)}</text>{/if}{/each}
  </svg></div>
  {#if d.points[hot]}{@const p = d.points[hot]}<div class="tip" bind:this={tip} style:left="{left}px"><p><b>{name(p.at)} {p.at.slice(0, 4)}</b> — {t('пришло', 'keldi')} {fmt(p.n)}</p><small>{Math.round((100 * p.n) / all)}% {t('всех заявок', 'jami arizalardan')}</small></div>{/if}
</div>
{#if d.average}<p class="legend"><span><i class="dash"></i>{t(`в среднем ${fmt(d.average)} в месяц`, `o‘rtacha kelish: oyiga ${fmt(d.average)} ta`)}</span><small>{t('по полным месяцам', 'to‘liq oylar bo‘yicha')}</small></p>{/if}</div>
