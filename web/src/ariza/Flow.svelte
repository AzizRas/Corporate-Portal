<script lang="ts">
  // Поступление заявок: столбец — день, неделя или месяц приёма, цвета — что с этими заявками сейчас.
  import { closedOf, pct, type Bucket, type Point } from './stats-core';
  import { t } from './core.svelte';
  let { points, bucket, average }: { points: Point[]; bucket: Bucket; average: number } = $props();

  const W = 1000, H = 260, LEFT = 40, BOTTOM = 22, HEAD = 20;
  const max = $derived(Math.max(1, ...points.map((p) => p.total))), unit = $derived(10 ** Math.floor(Math.log10(max))), top = $derived(Math.ceil(max / unit) * unit);
  const slot = $derived((W - LEFT) / Math.max(1, points.length)), w = $derived(Math.max(2, Math.min(48, slot - 4))), every = $derived(Math.ceil(points.length / 12));
  const y = (v: number) => H - BOTTOM - (v / top) * (H - BOTTOM - HEAD);
  const months = $derived(t('янв фев мар апр май июн июл авг сен окт ноя дек', 'yan fev mar apr may iyn iyl avg sen okt noy dek').split(' '));
  const label = (iso: string) => { const [, m, d] = iso.split('-'); return bucket === 'month' ? months[Number(m) - 1] : `${d}.${m}`; };
  const parts = (p: Point): [string, string, number][] => [['s3', t('Закрыто', 'Yopilgan'), closedOf(p)], ['s4', 'Списание', p.written], ['s1', t('Открыто, в срок', 'Ochiq, muddatida'), p.open - p.overdue], ['s2', t('Просрочено', 'Muddati o‘tgan'), p.overdue]];
  /** Куски столбца снизу вверх; между ними 2 px, скруглён только верхний. */
  function stack(p: Point, i: number) {
    let sum = 0;
    const list = parts(p).filter(([, , v]) => v), x = LEFT + i * slot + (slot - w) / 2;
    return list.map(([cls, , v], j) => {
      const from = y(sum); sum += v;
      const last = j === list.length - 1, gap = !last && from - y(sum) > 3 ? 2 : 0, at = y(sum) + gap, h = from - at, r = last ? Math.min(3, h, w / 2) : 0;
      return { cls, d: `M${x} ${at + h}V${at + r}q0 ${-r} ${r} ${-r}h${w - 2 * r}q${r} 0 ${r} ${r}V${at + h}z` };
    });
  }
  const say = (p: Point) => `${label(p.at)}: ${t('пришло', 'keldi')} ${p.total}. ${parts(p).map(([, n, v]) => `${n}: ${v}`).join(', ')}`;

  let box: HTMLElement | undefined = $state(), tip: HTMLElement | undefined = $state(), hot = $state(-1), left = $state(0);
  function show(e: Event, i: number) {
    hot = i;
    const col = (e.currentTarget as Element).getBoundingClientRect(), outer = box!.getBoundingClientRect();
    // рядом со столбцом; справа не помещается — слева
    requestAnimationFrame(() => { const right = col.right - outer.left + 8, size = tip?.offsetWidth ?? 0; left = Math.max(0, right + size <= outer.width ? right : col.left - outer.left - size - 8); });
  }
</script>

<div class="chart-box" bind:this={box} role="presentation" onpointerleave={() => (hot = -1)}>
  <div class="scroll-x" onscroll={() => (hot = -1)}><svg class="flow" viewBox="0 0 {W} {H}" role="group" aria-label={t('Поступление заявок', 'Kelib tushgan arizalar')}>
    {#each [0, top / 2, top] as v (v)}<line class="grid" x1={LEFT} x2={W} y1={y(v)} y2={y(v)} /><text x={LEFT - 6} y={y(v) + 4} text-anchor="end">{Math.round(v)}</text>{/each}
    {#each points as p, i (p.at)}
      <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
      <g class="day" tabindex="0" role="img" aria-label={say(p)} onpointerenter={(e) => show(e, i)} onfocus={(e) => show(e, i)} onblur={() => (hot = -1)}>
        <rect class="hit" class:on={hot === i} x={LEFT + i * slot} y="0" width={slot} height={H - BOTTOM} />
        {#each stack(p, i) as s (s.cls)}<path class={s.cls} d={s.d} />{/each}
        {#if i % every === 0}<text x={LEFT + (i + .5) * slot} y={H - 6} text-anchor="middle">{label(p.at)}</text>{/if}</g>
    {/each}
    {#if average}<line class="avg" x1={LEFT} x2={W} y1={y(average)} y2={y(average)} />{/if}
    {#if slot >= 24}{#each points as p, i (p.at)}{#if p.total}<text class="total" x={LEFT + (i + .5) * slot} y={y(p.total) - 5} text-anchor="middle">{p.total}</text>{/if}{/each}{/if}
  </svg></div>
  {#if points[hot]}{@const p = points[hot]}<div class="tip" bind:this={tip} style:left="{left}px"><p><b>{label(p.at)}</b> — {t('пришло', 'keldi')} {p.total}</p><div>{#each parts(p) as [cls, name, v] (cls)}<span><i class={cls}></i>{name}</span><b>{v}</b><small>{pct(v, p.total)}%</small>{/each}</div></div>{/if}
</div>
