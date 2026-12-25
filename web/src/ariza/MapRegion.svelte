<script lang="ts">
  // Карточка региона на карте: место, скорость, что сказать клиенту, филиалы и бренды.
  import { fmt, PERIOD, QUIET, ranked, share, type Region } from './map-core';
  import { addDays, dmy, place, t } from './core.svelte';
  let { region: s, regions, cells, brands, terms, today, lead, onlist }: { region: Region; regions: Region[]; cells: any[]; brands: any[]; terms: any[]; today: string; lead: boolean; onlist: (f: { late?: boolean; p0?: boolean }) => void } = $props();

  const quiet = $derived(QUIET.includes(s.name)), peers = $derived(ranked(regions.filter((r) => QUIET.includes(r.name) === quiet))), seat = $derived(peers.findIndex((r) => r.id === s.id) + 1);
  const term = $derived(terms.find((x) => x.region_id === s.id && x.filial === null));
  const weekday = (d: string) => { const n = new Date(`${d}T00:00:00Z`).getUTCDay(); return t(['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'][n], ['yakshanba', 'dushanba', 'seshanba', 'chorshanba', 'payshanba', 'juma', 'shanba'][n]); };
  const group = (key: 'filial' | 'brand_id') => {
    const m = new Map<any, { open: number; overdue: number }>();
    for (const c of cells) if (c.region_id === s.id) { const g = m.get(c[key]) ?? { open: 0, overdue: 0 }; g.open += c.open; g.overdue += c.overdue; m.set(c[key], g); }
    return [...m].filter(([, g]) => g.open).sort((a, b) => b[1].open - a[1].open);
  };
  const days = (filial: string) => { const x = terms.find((r) => r.region_id === s.id && r.filial === filial); return x ? `${x.days} ${t('дн.', 'kun')}` : '—'; };
  const until = $derived(term ? addDays(today, term.days) : '');
</script>

{#snippet table(title: string, rows: [any, { open: number; overdue: number }][], name: (k: any) => string, withTerm: boolean)}
  <div class="scroll-x"><table class="table"><thead><tr><th>{title}</th><th class="n">{t('Открыто', 'Ochiq')}</th><th class="n">{t('Просрочено', 'Kechikkan')}</th>{#if withTerm}<th class="n">{t('Срок', 'Muddat')}</th>{/if}</tr></thead>
    <tbody>{#each rows as [k, g] (k)}<tr><td>{name(k)}</td><td class="n">{g.open}</td><td class="n">{g.overdue}</td>{#if withTerm}<td class="n">{days(k)}</td>{/if}</tr>{:else}<tr><td colspan="4" class="muted">{t('Открытых заявок нет', 'Ochiq ariza yo‘q')}</td></tr>{/each}</tbody></table></div>
{/snippet}

<div class="stack">
  <div><h2>{place(s.name)}</h2><p class="muted">{s.manager || t('Менеджер не назначен', 'Menejer biriktirilmagan')}{#if seat}{' · '}{quiet ? t(`${seat}-е место из ${peers.length} регионов с малым числом заявок`, `${peers.length} ta kam arizali hududdan ${seat}-o‘rin`) : t(`${seat}-е место из ${peers.length} регионов`, `${peers.length} ta hududdan ${seat}-o‘rin`)}{/if}</p></div>
  <dl class="az-figures"><div><dt>{t('Открыто', 'Ochiq')}</dt><dd>{s.open}</dd></div><div><dt>{t('Просрочено', 'Muddati o‘tgan')}</dt><dd class="worse">{s.overdue}</dd></div><div><dt>P0</dt><dd>{s.p0}</dd></div></dl>
  <p>{t('Половина заявок закрывается за', 'Arizalarning yarmi')} <b>{s.days === null ? '—' : fmt(s.days)} {t('дн.', 'kunda')}</b>{t('', ' yopiladi')} · {t('в день закрывают', 'kuniga yopiladi')}: {fmt(s.done / PERIOD)} · {t('за 3 дня', '3 kunda')}: {share(s)}% ({s.fast} / {s.n})</p>
  <p class="muted">{t('Из 100 заявок просрочено', 'Har 100 arizaga muddati o‘tgani')}: <b>{fmt(s.total ? (100 * s.overdue) / s.total : 0)}</b> · {t('среднее опоздание, дней', 'o‘rtacha kechikish, kun')}: {Math.round(s.overdue ? s.late_days / s.overdue : 0)} · {t('всего пришло', 'jami kelgan')}: {fmt(s.total)}</p>
  <div class="promise">{#if term}<b>{t('Скажите клиенту, который обратился сегодня', 'Bugun murojaat qilgan mijozga ayting')}</b><p class="term">{t('примерно', 'taxminan')} {dmy(until)}, {weekday(until)}</p>
      <p>{term.days ? t(`через ${term.days} дн.`, `${term.days} kun ichida`) : t('в тот же день', 'shu kuni')}</p><p class="muted">{t('Медиана: половина прежних заявок закрыта за этот срок.', 'Mediana: oldingi arizalarning yarmi shu muddatda yopilgan.')}</p>
    {:else}<b>{t('Срок закрытия', 'Yopilish muddati')}</b><p class="muted">{t('Недостаточно данных для расчёта.', 'Hisoblash uchun ma’lumot yetarli emas.')}</p>{/if}</div>
  {#if lead}<div class="row wrap">
    {#if s.open}<button class="btn sm" onclick={() => onlist({})}>{t('Открытые заявки', 'Ochiq arizalar')} ({s.open})</button>{/if}
    {#if s.overdue}<button class="btn sm" onclick={() => onlist({ late: true })}>{t('Просроченные', 'Kechikkan')} ({s.overdue})</button>{/if}
    {#if s.p0}<button class="btn sm" onclick={() => onlist({ p0: true })}>P0 ({s.p0})</button>{/if}</div>{/if}
  {@render table(t('Филиал', 'Filial'), group('filial'), (k) => k, true)}
  {@render table(t('Бренд', 'Brend'), group('brand_id'), (k) => brands.find((b) => b.id === k)?.name ?? t('в архиве', 'arxivdagi'), false)}
</div>
