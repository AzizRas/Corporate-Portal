<script lang="ts">
  // Сама карта (SVG). Вид — как в дашборде заявок: свечение, бегущие по границе огни, маячки у худших, для «Открытых» и «Отчёта 2026» — рельеф. Стили — map.css.
  import { onDestroy, untrack } from 'svelte';
  import ground from '../assets/uz-relief.webp';
  import { NEIGHBORS, SEA, SHAPES, SIZE } from './uz-shapes';
  import { outline } from './uz-outline';
  import { fmt, LATE_HOURS, PERIOD, step, tendency, text, value, type Metric, type Row } from './map-core';
  import { place, t } from './core.svelte';

  let { rows, metric, selected, onpick, onarrive }: { rows: Row[]; metric: Metric; selected: number | null; onpick: (id: number) => void; onarrive: (id: number) => void } = $props();

  // metric не меняется за жизнь компонента: родитель пересоздаёт карту при смене показателя
  const m = untrack(() => metric), split = m === 'open', relief = split || m === 'year', fx = m !== 'parts';
  const HOME = relief ? [-50, -105, SIZE[0] + 120, SIZE[1] + 179] : [-10, -105, SIZE[0] + 40, SIZE[1] + 120];
  /** Город Ташкент на карте слишком мал: его увеличенное окно стоит здесь. */
  const CITY = { x: 700, y: -42, r: 50, name: 'Toshkent shahri' };
  const NUDGE: Record<string, number[]> = { Namangan: [6, -38], Andijon: [14, 14], 'Farg‘ona': [-8, 30], 'Toshkent viloyati': [-2, -52], Sirdaryo: [0, -12], Jizzax: [-12, 12] };
  /** Подпись из двух чисел шире: сдвиг, чтобы соседние не накладывались. */
  const WIDER: Record<string, number[]> = split ? { Jizzax: [-2, -2], Samarqand: [-20, 18], Sirdaryo: [12, -26], Namangan: [0, -8], Andijon: [-8, -2], 'Farg‘ona': [-14, 12], 'Toshkent viloyati': [-14, -10] } : {};
  const city = SHAPES.find((s) => s.name === CITY.name)!, [bx, by, bw, bh] = city.box, k = (CITY.r * 1.5) / Math.max(bw, bh);
  const shift = `translate(${CITY.x - (bx + bw / 2) * k} ${CITY.y - (by + bh / 2) * k}) scale(${k})`;
  const spot = (s: (typeof SHAPES)[number]) => { const [a, b] = NUDGE[s.name] ?? [0, 0], [c, d] = WIDER[s.name] ?? [0, 0]; return [s.at[0] + a + c, s.at[1] + b + d - 6]; };
  const UZ = SHAPES.map((s) => s.d).join('');
  const rings = outline(), COMETS = 8, LAP = 40, TAIL = [0.06, 0.042, 0.026, 0.012], gap = 1 / COMETS;

  const byName = $derived(new Map(rows.map((r) => [r.name, r])));
  const max = $derived(Math.max(0, ...rows.map((r) => value(r, m) ?? 0)));
  const shade = (s?: Row) => { const v = s && value(s, m); return v == null ? 'none' : `q${step(v, max, m)}`; };
  const worst = $derived(!fx ? [] : rows.map((r) => ({ r, v: (split ? r.overdue : value(r, m)) ?? 0 })).filter((x) => x.v > 0 && SHAPES.some((s) => s.name === x.r.name))
    .sort((a, b) => (a.v === b.v ? 0 : b.v - a.v)).slice(0, 3).map(({ r }) => { if (r.name === CITY.name) return [CITY.x, CITY.y - 22]; const s = SHAPES.find((x) => x.name === r.name)!, [a, b] = NUDGE[s.name] ?? [0, 0]; return [s.at[0] + a, s.at[1] + b - 28]; }));

  function hint(s: Row | undefined, name: string) {
    const n = place(name);
    if (!s) return `${n}: ${t('нет данных', 'ma’lumot yo‘q')}`;
    if (split) return t(`${n}: всего ${s.open}, в срок ${s.open - s.overdue}, просрочено ${s.overdue}`, `${n}: jami ${s.open}, ochiq ${s.open - s.overdue}, kechikkan ${s.overdue}`);
    if (m === 'year') return t(`${n}: заявок ${fmt(s.open)}, P0 ${fmt(s.p0)}`, `${n}: ${fmt(s.open)} ta ariza, P0 ${fmt(s.p0)}`);
    if (m === 'parts') return t(`${n}: запчастей ${s.open} шт., заявок ${s.requests}`, `${n}: ${s.open} dona zapchast, ${s.requests} ta arizaga`);
    if (m === 'etas') return t(`${n}: ждут ответа ${s.etas}, из них дольше ${LATE_HOURS} часов ${s.late}, срочных ${s.urgent}`, `${n}: ${s.etas} ta so‘rov javob kutmoqda, ${s.late} tasi ${LATE_HOURS} soatdan oshgan, ${s.urgent} tasi juda zarur`);
    return t(`${n}: открыто ${s.open}, просрочено ${s.overdue}, P0 ${s.p0}`, `${n}: ${s.open} ochiq, ${s.overdue} muddati o‘tgan, P0 ${s.p0}`)
      + (m === 'days' && tendency(s) ? t(` · ${PERIOD} дней назад: ${fmt(s.before!)} дн.`, ` · ${PERIOD} kun oldin: ${fmt(s.before!)} kun`) : '');
  }
  function more(s: Row) {
    if (split) return t(`Всего заявок: ${fmt(s.open)}`, `Jami: ${fmt(s.open)} ta ariza`);
    if (m === 'year') return `P0 ${fmt(s.p0)}`;
    if (m === 'parts') return t(`заявок: ${s.requests}`, `${s.requests} ta ariza`);
    if (m === 'etas') return s.late ? t(`${s.late} просрочено`, `${s.late} kechikkan`) : s.urgent ? t(`${s.urgent} срочных`, `${s.urgent} zarur`) : t('ждут', 'kutmoqda');
    return t(`${s.open} открыто · ${s.overdue} просрочено`, `${s.open} ochiq · ${s.overdue} kechikkan`);
  }

  let el: SVGSVGElement | undefined = $state(), frame = 0;
  const set = (box: number[]) => { el!.setAttribute('viewBox', box.join(' ')); el!.style.setProperty('--z', String(box[2] / HOME[2])); };
  /** Плавное приближение к региону; null — вся страна. */
  $effect(() => {
    const id = selected;
    if (!el) return;
    untrack(() => {
      const shape = SHAPES.find((s) => s.name === rows.find((r) => r.id === id)?.name);
      let to = HOME;
      if (shape) {
        const [x, y, w, h] = shape.box, ratio = HOME[2] / HOME[3], width = Math.max(w * 1.6, h * 1.6 * ratio, HOME[2] / 3.4);
        to = [x + w / 2 - width / 2, y + h / 2 - width / ratio / 2, width, width / ratio];
      }
      cancelAnimationFrame(frame);
      const done = () => { if (id !== null) onarrive(id); };
      const from = el!.getAttribute('viewBox')!.split(' ').map(Number);
      if (from.every((v, i) => Math.abs(v - to[i]) < 0.01)) return done();
      if (matchMedia('(prefers-reduced-motion: reduce)').matches || document.hidden) { set(to); return done(); }
      let start = 0;
      const tick = (now: number) => {
        start ||= now;
        const p = Math.min(1, (now - start) / 900), e = p < 0.5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2;
        set(from.map((v, i) => v + (to[i] - v) * e));
        if (p < 1) frame = requestAnimationFrame(tick); else done();
      };
      frame = requestAnimationFrame(tick);
    });
  });
  onDestroy(() => cancelAnimationFrame(frame));
  const zoomed = $derived(selected !== null && rows.some((r) => r.id === selected && byName.has(r.name) && SHAPES.some((s) => s.name === r.name)));
</script>

{#snippet area(s: (typeof SHAPES)[number], transform?: string)}
  {@const r = byName.get(s.name)}
  {#if r}
    <path class="area {shade(r)}" class:on={r.id === selected} d={s.d} {transform} data-region={r.id} role="button" tabindex="0" aria-label={hint(r, s.name)} onclick={() => onpick(r.id)} onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onpick(r.id); } }}><title>{hint(r, s.name)}</title></path>
  {:else}<path class="area none" d={s.d} {transform} role="img" aria-label={hint(undefined, s.name)}><title>{hint(undefined, s.name)}</title></path>{/if}
{/snippet}
{#snippet label(s: (typeof SHAPES)[number], x: number, y: number)}
  {@const r = byName.get(s.name)}
  <text class="lbl" class:on={!!r && r.id === selected && s !== city} {x} {y} text-anchor="middle" data-spot={s.name}><tspan class="name" {x}>{place(s.short)}</tspan><tspan class="v" {x} dy="1.15em">{#if split}{#if r?.open}<tspan class="ok">{fmt(r.open - r.overdue)}</tspan><tspan class="bar">{' | '}</tspan><tspan class="late">{fmt(r.overdue)}</tspan>{:else}—{/if}{:else}{text(r, m)}{#if r && m === 'days' && tendency(r)}<tspan class={tendency(r) > 0 ? 'worse' : 'better'} dx=".15em">{tendency(r) > 0 ? '▲' : '▼'}</tspan>{/if}{/if}</tspan>{#if r}<tspan class="more" {x} dy="1.3em">{more(r)}</tspan>{/if}</text>
{/snippet}
{#snippet photo(id: string, d: string)}
  <clipPath {id}><path {d} /></clipPath><g clip-path="url(#{id})"><image href={ground} x="-699.5" y="-653" width="2449" height="2015" preserveAspectRatio="none" /><path class="shade" {d} /></g>
{/snippet}

<div class:mapframe={relief}>
  <svg bind:this={el} id="uzmap" class:relief class:zoomed viewBox={HOME.join(' ')} role="group" aria-label={t('Карта Узбекистана', 'O‘zbekiston xaritasi')}>
    {#if relief}
      <g class="geo" aria-hidden="true"><rect class="paper" x="-900" y="-800" width="2900" height="2300" /><g class="land"><image href={ground} x="-699.5" y="-653" width="2449" height="2015" preserveAspectRatio="none" /></g>
        <g class="borders">{#each NEIGHBORS as n (n.name)}<path d={n.d} />{/each}</g>
        <g class="countries">{#each NEIGHBORS as n (n.name)}<text x={n.at[0]} y={n.at[1]} text-anchor="middle">{place(n.name)}</text>{/each}<text class="sea" x={SEA.at[0]} y={SEA.at[1]} text-anchor="middle">{place(SEA.name)}</text></g>
        <path class="lift" d={UZ} /><path class="edge" d={UZ} />{@render photo('uzclip', UZ)}</g>
    {/if}
    {#each SHAPES as s (s.name)}{@render area(s)}{/each}
    {#if fx}{#each SHAPES as s (s.name)}{#if s !== city}<path class="draw" d={s.d} pathLength="1" aria-hidden="true" />{/if}{/each}{/if}
    <path id="rimring" class="rimring" d={rings[0]} pathLength="1" aria-hidden="true" />
    <g class="rimdots" aria-hidden="true">
      {#each TAIL as long, i (i)}<path class="tail t{i}" d={rings[0]} pathLength="1" stroke-dasharray="{long} {gap - long}"><animate attributeName="stroke-dashoffset" from={long} to={long - gap} dur="{LAP / COMETS}s" repeatCount="indefinite" /></path>{/each}
      {#each { length: COMETS } as _, i (i)}<circle r="3"><animateMotion dur="{LAP}s" begin="-{(i * LAP) / COMETS}s" repeatCount="indefinite"><mpath href="#rimring" /></animateMotion></circle>{/each}
    </g>
    <g class="inset"><line x1={bx + bw / 2} y1={by + bh / 2} x2={CITY.x} y2={CITY.y} /><circle cx={CITY.x} cy={CITY.y} r={CITY.r} />
      {#if relief}<g class="geo" transform={shift} aria-hidden="true">{@render photo('cityclip', city.d)}</g>{/if}
      {@render area(city, shift)}{@render label(city, CITY.x - CITY.r - 62, CITY.y - 6)}</g>
    {#if fx}<g class="fx" aria-hidden="true">{#each worst as [x, y] (`${x}|${y}`)}<circle class="ring" cx={x} cy={y} /><circle class="dot" cx={x} cy={y} />{/each}</g>{/if}
    {#each SHAPES as s (s.name)}{#if s !== city}{@const p = spot(s)}{@render label(s, p[0], p[1])}{/if}{/each}
  </svg>
</div>
