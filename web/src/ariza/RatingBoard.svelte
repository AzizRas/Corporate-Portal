<script lang="ts">
  // Рейтинг региональных менеджеров: место, фото, сдвиг за день и показатели. Только просмотр; открытая доска обновляется сама.
  import { onDestroy } from 'svelte';
  import { api } from '../lib/api';
  import Avatar from '../components/Avatar.svelte';
  import ErrorState from '../components/ErrorState.svelte';
  import EmptyState from '../components/EmptyState.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import { fmt, MIN_REQUESTS, PERIOD, share, WINDOW } from './map-core';
  import { before, board, nameKey, ZONES, type BoardRow } from './rating-core';
  import { dmy, place, t } from './core.svelte';
  import { enter, overtake } from './motion';

  let rows: BoardRow[] | null = $state.raw(null), shown: BoardRow[] = $state.raw([]), old = $state(false), day = $state(''), speed = $state.raw(new Map<string, any>()), kept = $state.raw(new Map<string, { due: number; kept: number; moved: number }>()), error: unknown = $state(null);
  let timer: ReturnType<typeof setTimeout> | undefined, seq = 0, seen = '';
  const still = () => document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches;
  async function load() {
    const mine = ++seq;
    try {
      const d = await api.get('/api/ariza/rating');
      if (mine !== seq) return;
      error = null;
      const text = JSON.stringify(d);
      if (text === seen) return;
      seen = text;
      const next = board(d.now, d.past), first = !rows, was = new Map(first ? next.map((r) => [r.key, r.was]) : rows!.map((r) => [r.key, r.place]));
      rows = next; day = d.now.day; speed = new Map(d.speed.map((x: any) => [nameKey(x.manager), x])); kept = new Map(d.promises.map((x: any) => [nameKey(x.manager), x]));
      clearTimeout(timer);
      const from = before(next, was);
      // сначала прежние места, потом перестановка: при открытии — со вчерашних, дальше — с тех, что были на экране
      if (still() || from.every((r, i) => r.place === i + 1)) { shown = next; old = false; return; }
      shown = from; old = true;
      timer = setTimeout(() => { shown = next; old = false; }, first ? 1300 : 100);
    } catch (e) { if (mine === seq && !rows) error = e; }
  }
  load();
  const poll = setInterval(() => { if (!document.hidden) void load(); }, 60_000);
  onDestroy(() => { seq++; clearInterval(poll); clearTimeout(timer); });

  const hours = (h: number) => (h < 1 ? t('меньше часа', '1 soatdan kam') : h < 48 ? `${Math.round(h)} ${t('ч', 'soat')}` : `${Math.round(h / 24)} ${t('дн.', 'kun')}`);
  const queue = (m: BoardRow): [string, string] => { const avg = m.openDays / PERIOD; return m.open > avg * 1.1 ? ['worse', t('↑ очередь растёт', '↑ navbat o‘syapti')] : m.open < avg * 0.9 ? ['better', t('↓ очередь убывает', '↓ navbat kamayyapti')] : ['', t('стабильно', 'barqaror')]; };
  const moveText = (n: number) => (!n ? t('Место не изменилось', 'O‘rni o‘zgarmadi') : n > 0 ? t(`За день поднялся на мест: ${n}`, `Bir kunda ${n} o‘rin ko‘tarildi`) : t(`За день опустился на мест: ${-n}`, `Bir kunda ${-n} o‘rin tushdi`));
</script>

{#snippet item(name: string, value: string | number, note = '', cls = '')}<div><dt>{name}</dt><dd>{value}{#if note}<small class={cls}>{note}</small>{/if}</dd></div>{/snippet}

{#if error}<ErrorState {error} retry={load} />
{:else if !rows}<Skeleton card rows={6} />
{:else if !rows.length}<section class="card"><EmptyState title={t('Данных для рейтинга мало', 'Reyting uchun ma’lumot yetarli emas')} hint={t(`Нужно, чтобы за менеджером был закреплён регион и за ${PERIOD} дней набралось не меньше ${MIN_REQUESTS} заявок.`, `Menejerga hudud biriktirilgan va ${PERIOD} kunda kamida ${MIN_REQUESTS} ta ariza bo‘lishi kerak.`)} /></section>
{:else}
  <section class="card rt-title">
    <h3>{t('Рейтинг региональных менеджеров', 'Region menejerlar reytingi')}</h3>
    <p>{t(`Обновляется каждый день · на ${dmy(day)} · стрелка — изменение ко вчерашнему дню`, `Har kuni yangilanadi · ${dmy(day)} holati · strelka — kechagiga nisbatan`)}</p>
    <p>{t(`Место — по медиане закрытия: за сколько дней закрыта половина заявок, поступивших за ${WINDOW} дней (открытые тоже учтены). Меньше — быстрее.`, `O‘rin yopilish medianasi bo‘yicha: ${WINDOW} kunda kelgan arizalarning yarmi necha kunda yopilgan (ochiqlari ham hisobda). Kam bo‘lsa — tez.`)}</p>
    <p class="rt-zones"><span class="good">{t(`до ${ZONES.good} дней`, `${ZONES.good} kungacha`)}</span><span class="mid">{t(`${ZONES.good}–${ZONES.mid} дней`, `${ZONES.good}–${ZONES.mid} kun`)}</span><span class="bad">{t(`больше ${ZONES.mid} дней`, `${ZONES.mid} kundan ko‘p`)}</span></p>
  </section>
  <ol class="rt-list" class:old use:enter>
    {#each shown as m, i (m.key)}{@const q = queue(m)}{@const v = speed.get(m.key)}{@const p = kept.get(m.key)}
      <li class="card rt-row {m.zone} {i < 3 ? `top p${i + 1}` : ''}" animate:overtake>
        <span class="place">{i + 1}</span>
        <span class="face">{#if i === 0}<svg class="crown" viewBox="0 0 24 18" aria-hidden="true"><path d="M2 16 0 3l7 5 5-8 5 8 7-5-2 13z" /></svg>{/if}<Avatar zoom u={{ id: m.managerId, name: m.name, avatar_v: m.photo }} size={72} /></span>
        <div class="who"><b>{m.name}</b><small>{m.regions.map(place).join(', ')}</small></div>
        <p class="score"><b>{m.days === null ? '—' : fmt(m.days)}</b><small>{t('дней · медиана', 'kun · mediana')}</small></p>
        <span class="move {m.move > 0 ? 'rise' : m.move < 0 ? 'fall' : ''}" title={moveText(m.move)} role="img" aria-label={moveText(m.move)}>{m.move ? `${m.move > 0 ? '▲' : '▼'} ${Math.abs(m.move)}` : '—'}</span>
        <dl class="figures">
          {@render item(t(`Открыто в среднем, ${PERIOD} дней`, `O‘rtacha ochiq, ${PERIOD} kun`), Math.round(m.openDays / PERIOD))}
          {@render item(t('Закрывает в день', 'Kuniga yopadi'), fmt(m.done / PERIOD))}
          {@render item(t('Открыто', 'Ochiq'), m.open, q[1], q[0])}
          {@render item(t('Просрочено', 'Muddati o‘tgan'), m.overdue, t(`${m.open ? Math.round((100 * m.overdue) / m.open) : 0}% открытых`, `ochiqlarning ${m.open ? Math.round((100 * m.overdue) / m.open) : 0}%`))}
          {@render item(t('Открытых P0', 'P0 ochiq'), m.p0)}
          {@render item(t('Закрыл за 3 дня', '3 kunda yopgani'), `${share(m)}%`, `${m.fast} / ${m.n} · ${t(`поступили 4–${3 + PERIOD} дней назад`, `4–${3 + PERIOD} kun oldin kelgan`)}`)}
          {@render item(t('Ответ на запрос', 'So‘rovga javob'), v ? hours(v.hours) : '—', v ? t(`ответов: ${v.answered}`, `${v.answered} ta javob`) : '')}
          {@render item(t(`Закрыл в обещанный срок, ${WINDOW} дней`, `Va’da kunida yopgani, ${WINDOW} kun`), p?.due ? `${Math.round((100 * p.kept) / p.due)}%` : '—', p?.due ? t(`${p.kept} из ${p.due} обещаний`, `${p.due} va’dadan ${p.kept} tasi`) : '')}
          {@render item(t(`Переносы срока, ${WINDOW} дней`, `Surilgan muddatlar, ${WINDOW} kun`), p?.moved ?? 0)}
        </dl>
      </li>{/each}
  </ol>
{/if}
