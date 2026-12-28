<script lang="ts">
  import { api } from '../lib/api';
  import { fmtTime } from '../lib/format';
  import { useLive } from '../lib/live.svelte';
  import ErrorState from '../components/ErrorState.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import { bt, dur, seatNo, type Key } from './b18n';
  let items: any[] | null = $state(null), err: unknown = $state(null);
  const load = () => api.get('/api/breaks/log').then((r) => { items = r.items; err = null; }).catch((e) => (err = e));
  load();
  // несколько отметок подряд — одно чтение
  let wait: ReturnType<typeof setTimeout> | undefined;
  useLive('breaks', () => { wait ??= setTimeout(() => { wait = undefined; void load(); }, 300); });
  $effect(() => () => clearTimeout(wait));
  const day = (s: string) => new Date(s).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' });
  const place = (p: any) => (p ? `${bt(p.room === 1 ? 'room1' : 'room2')}, ${seatNo(p.no)}` : bt('pool'));
  const span = (x: any) => `${bt(x.kind)}${x.note ? ` (${x.note})` : ''} ${fmtTime(x.from)}–${fmtTime(x.to)}`;
  const detail = (l: any) => {
    const m = l.meta;
    if (l.action === 'edit') return `${span(m.was)} → ${span(m.now)}`;
    if (l.action === 'seat' || l.action === 'unseat') return `${place(m.from)} → ${place(m.to)}`;
    if (l.action === 'clear' || l.action === 'unclear') return `${bt(m.pot)}: ${dur(m.sec)}. ${m.reason}`;
    if (m.room) return place(m);
    if (l.action === 'reject' || l.action === 'confirm') return m.at ? fmtTime(m.at) : '';
    return [m.kind && bt(m.kind), m.note, m.at && fmtTime(m.at)].filter(Boolean).join(', ');
  };
</script>

<section class="card">
  {#if err}<ErrorState error={err} retry={load} />
  {:else if !items}<Skeleton rows={6} />
  {:else if !items.length}<p class="muted">{bt('empty')}</p>
  {:else}
    <ul>{#each items as l (l.id)}<li><time>{day(l.at)} {fmtTime(l.at)}</time><span><b>{l.actor ?? bt('system')}</b> {bt(`l_${l.action}` as Key)}{#if l.person} · <b>{l.person}</b>{/if}<br /><span class="muted small">{detail(l)}</span></span></li>{/each}</ul>
  {/if}
</section>

<style>
  ul { list-style: none; margin: 0; padding: 0; }
  li { display: flex; gap: 16px; padding: 10px 0; border-top: 1px solid var(--border); }
  li:first-child { border-top: 0; }
  time { flex: none; width: 92px; color: var(--muted); font-variant-numeric: tabular-nums; }
</style>
