<script lang="ts" module>
  import type { Quick, SortKey } from './rating-core';
  // выбор сохраняется, если уйти из раздела и вернуться
  const s = $state({ quick: 'today' as Quick | '', from: 0, to: 0, team: '', who: 0, sort: 'talked' as SortKey, dir: -1, every: 30 });
  let places = new Map<string, number>();
</script>

<script lang="ts">
  import WideScroll from '../components/WideScroll.svelte';
  // Рейтинг операторов по звонкам колл-центра (OnlinePBX). Место — по числу звонков с разговором.
  import { onDestroy } from 'svelte';
  import { api } from '../lib/api';
  import Icon from '../components/Icon.svelte';
  import { useLive } from '../lib/live.svelte';
  import ErrorState from '../components/ErrorState.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import OperatorsEdit from './OperatorsEdit.svelte';
  import { clock, csvCell, exact, localTime, placeOps, QUICK, sortOps, widen, type OpPlaced, type OpRow } from './rating-core';
  import { errText, role, t } from './core.svelte';
  import { enter } from './motion';

  type Data = { teams: { brand: string; name: string }[]; rows: OpRow[]; missed: Record<string, number>; errors: Record<string, { ru: string; uz: string }> };
  let data: Data | null = $state.raw(null), placed: OpPlaced[] = $state.raw([]), error: unknown = $state(null), msg = $state(''), pop = $state(false), edit = $state(false), stamp = $state('');
  let span: [number, number] = $state.raw([0, 0]), box: HTMLElement | undefined = $state(), from = $state(''), to = $state(''), seq = 0;
  const admin = $derived(role() === 'admin');
  const range = (): [number, number] => (s.quick ? QUICK[s.quick]() : [s.from, s.to]);

  async function load() {
    const mine = ++seq, r = range();
    try {
      const d = await api.get<Data>(`/api/ariza/operators/stats?from=${Math.floor(r[0] / 1000)}&to=${Math.floor(r[1] / 1000)}`);
      if (mine !== seq) return;
      data = d; span = r; error = null; msg = ''; stamp = localTime(Date.now()).slice(11); arrange();
    } catch (e) { if (mine !== seq) return; if (data) msg = errText(e); else error = e; }
  }
  const teamName = (brand: string) => data!.teams.find((x) => x.brand === brand)?.name ?? brand;
  /** Места и сдвиги с прошлого обновления. */
  function arrange() {
    if (!data!.teams.some((x) => x.brand === s.team)) s.team = data!.teams.length === 1 ? data!.teams[0].brand : '';
    const r = placeOps(data!.rows, s.team, teamName, s.quick || `${s.from}-${s.to}`, places);
    placed = r.list; places = r.places;
    if (!placed.some((x) => x.id === s.who)) s.who = 0;
  }
  void load();
  // пока открыто закрепление, таблица сама не меняется: список под рукой не сдвинется
  const auto = () => { if (s.every && !edit && !document.hidden) void load(); };
  useLive('ariza_calls', auto);
  $effect(() => { if (!s.every) return; const timer = setInterval(auto, s.every * 1000); return () => clearInterval(timer); });
  onDestroy(() => { seq++; });

  const rows = $derived(sortOps(placed.filter((r) => !s.who || r.id === s.who), s.sort, s.dir));
  const sum = $derived(rows.reduce((a, r) => ({ talked: a.talked + r.talked, answered: a.answered + r.answered, secs: a.secs + r.secs }), { talked: 0, answered: 0, secs: 0 }));
  const missed = $derived(Object.entries(data?.missed ?? {}).filter(([b]) => !s.team || b === s.team).reduce((n, [, x]) => n + x, 0));
  const num = (n: number) => n.toLocaleString('ru-RU');
  const hours = (x: number) => { const h = Math.floor(x / 3600), m = Math.floor((x % 3600) / 60); return h ? t(`${num(h)} ч ${m} мин`, `${num(h)} soat ${m} daq`) : t(`${m} мин`, `${m} daq`); };
  type Sum = { talked: number; answered: number; secs: number };
  const COLS = $derived<[SortKey, string, (r: Sum) => string][]>([
    ['talked', t('Звонки с разговором', 'Suhbatli qo‘ng‘iroqlar'), (r) => num(r.talked)], ['answered', t('Принятые входящие', 'Javob berilgan kiruvchi'), (r) => num(r.answered)],
    ['secs', t('Общее время разговоров', 'Umumiy suhbat vaqti'), (r) => hours(r.secs)], ['avg', t('Средний разговор', 'O‘rtacha suhbat'), (r) => (r.talked ? clock(r.secs / r.talked) : '—')],
  ]);
  const heads = $derived<[SortKey, string, boolean][]>([['place', t('Место', 'O‘rin'), false], ['name', t('Оператор', 'Operator'), false], ...(s.team ? [] : [['team', t('Команда', 'Jamoa'), false] as [SortKey, string, boolean]]), ...COLS.map(([k, n]) => [k, n, true] as [SortKey, string, boolean])]);
  const QN = $derived<[Quick, string][]>([['today', t('Сегодня', 'Bugun')], ['yesterday', t('Вчера', 'Kecha')], ['hour', t('Последний час', 'Oxirgi 1 soat')], ['d7', t('Последние 7 дней', 'Oxirgi 7 kun')], ['d30', t('Последние 30 дней', 'Oxirgi 30 kun')], ['month', t('Этот месяц', 'Shu oy')], ['prev', t('Прошлый месяц', 'O‘tgan oy')]]);
  const EVERY = $derived<[number, string][]>([[0, t('Не обновлять', 'O‘chiq')], [10, t('10 с', '10 s')], [30, t('30 с', '30 s')], [60, t('1 мин', '1 daq')]]);
  const full = $derived(`${localTime(span[0]).replace('T', ' ')} — ${localTime(span[1]).replace('T', ' ')}`);
  const NO_PBX = $derived(t('Ни одна АТС не подключена: добавьте на сервер переменные ONPBX_<БРЕНД>_DOMAIN и ONPBX_<БРЕНД>_KEY', 'ATS akkaunti ulanmagan: serverga ONPBX_<BREND>_DOMAIN va ONPBX_<BREND>_KEY o‘zgaruvchilarini qo‘shing'));

  const set = (a: number, b: number, quick: Quick | '' = '') => { Object.assign(s, { from: a, to: b, quick }); pop = false; void load(); };
  const shift = (dir: number) => { const [a, b] = range(), len = b - a + 1000; set(a + dir * len, b + dir * len); };
  function open() { pop = !pop; const [a, b] = range(); from = localTime(a).slice(0, 16); to = localTime(b).slice(0, 16); }
  function apply(e: SubmitEvent) {
    e.preventDefault();
    const r = exact(from, to);
    if (r) set(...r); else msg = t('Неверный период: «С» должно быть раньше «По», не больше 400 дней', 'Davr noto‘g‘ri: «Dan» oldin bo‘lsin, ko‘pi bilan 400 kun');
  }
  const sortBy = (k: SortKey) => { s.dir = k === s.sort ? -s.dir : ['name', 'team', 'place'].includes(k) ? 1 : -1; s.sort = k; };
  function csv() {
    const lines = [[t('Место', 'O‘rin'), t('Оператор', 'Operator'), t('Команда', 'Jamoa'), ...COLS.map((c) => c[1])], ...rows.map((r) => [r.place, r.name, r.team, ...COLS.map((c) => c[2](r))])];
    const a = document.createElement('a'), url = URL.createObjectURL(new Blob([`\ufeff${lines.map((l) => l.map(csvCell).join(';')).join('\n')}`], { type: 'text/csv' }));
    a.href = url; a.download = 'operators.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const screen = () => { (document.fullscreenElement ? document.exitFullscreen() : box!.requestFullscreen()).catch(() => {}); };
</script>

<svelte:window onclick={(e) => { if (pop && !(e.target as Element).closest?.('.op-time')) pop = false; }} onkeydown={(e) => { if (e.key === 'Escape') pop = false; }} />

{#if error}<ErrorState {error} retry={load} />
{:else if !data}<Skeleton card rows={6} />
{:else}
  <div class="stack ops" bind:this={box} use:enter>
    <div class="az-bar op-tools">
      {#if admin}<button type="button" class="btn sm" aria-pressed={edit} onclick={() => (edit = !edit)}>{t('Закрепить операторов', 'Operatorlarni biriktirish')}</button>{/if}
      <button type="button" class="btn sm" onclick={csv}>{t('Скачать CSV', 'Yuklab olish (CSV)')}</button>
      <button type="button" class="btn sm" onclick={screen}>{t('Во весь экран', 'To‘liq ekran')}</button>
    </div>
    <div class="az-bar">
      <label class="op-var"><span>{t('команда', 'jamoa')}</span><select bind:value={s.team} onchange={arrange} aria-label={t('Команда', 'Jamoa')}><option value="">{t('Все команды', 'Barcha jamoalar')}</option>{#each data.teams as x (x.brand)}<option value={x.brand}>{x.name}</option>{/each}</select></label>
      <label class="op-var"><span>{t('оператор', 'operator')}</span><select bind:value={s.who} aria-label={t('Оператор', 'Operator')}><option value={0}>{t('Все операторы', 'Barcha operatorlar')}</option>{#each [...placed].sort((a, b) => a.name.localeCompare(b.name)) as r (r.id)}<option value={r.id}>{r.name} · {r.team}</option>{/each}</select></label>
      <div class="op-time">
        <button type="button" class="btn sm" onclick={() => shift(-1)} aria-label={t('Предыдущий период', 'Oldingi davr')} title={t('Предыдущий период', 'Oldingi davr')}>‹</button>
        <button type="button" class="btn sm" onclick={open} aria-expanded={pop} title={full}><Icon name="calendar" inline /> {s.quick ? QN.find(([k]) => k === s.quick)![1] : full}</button>
        <button type="button" class="btn sm" onclick={() => shift(1)} aria-label={t('Следующий период', 'Keyingi davr')} title={t('Следующий период', 'Keyingi davr')}>›</button>
        <button type="button" class="btn sm" onclick={() => set(...widen(range()))} aria-label={t('Расширить период', 'Davrni kengaytirish')} title={t('Расширить период', 'Davrni kengaytirish')}>⊖</button>
        {#if pop}<div class="op-pop card">
          <form onsubmit={apply}><b>{t('Точный период (время Ташкента)', 'Aniq davr (Toshkent vaqti)')}</b>
            <label>{t('С', 'Dan')}<input type="datetime-local" bind:value={from} required /></label><label>{t('По', 'Gacha')}<input type="datetime-local" bind:value={to} required /></label>
            <button class="btn sm">{t('Применить', 'Qo‘llash')}</button></form>
          <ul>{#each QN as [k, name] (k)}<li><button type="button" class:on={s.quick === k} onclick={() => set(0, 0, k)}>{name}</button></li>{/each}</ul>
        </div>{/if}
      </div>
      <button type="button" class="btn sm" onclick={load}>{t('↻ Обновить', '↻ Yangilash')}</button>
      <select bind:value={s.every} aria-label={t('Автообновление', 'Avtomatik yangilash')} title={t('Автообновление', 'Avtomatik yangilash')}>{#each EVERY as [v, n] (v)}<option value={v}>{n}</option>{/each}</select>
    </div>
    {#if msg}<p class="alert" role="alert">{msg}</p>{/if}
    {#if Object.keys(data.errors).length}<p class="alert" role="alert">{Object.entries(data.errors).map(([b, e]) => `${teamName(b)}: ${t(e.ru, e.uz)}`).join(' · ')}</p>{/if}
    {#if edit && admin}<OperatorsEdit noPbx={NO_PBX} onsaved={load} />{/if}
    <section class="card">
      <div class="op-head"><h3>{s.team ? t(`${teamName(s.team)}: рейтинг операторов`, `${teamName(s.team)} jamoasi — operatorlar reytingi`) : t('Все команды: рейтинг операторов', 'Barcha jamoalar — operatorlar reytingi')}</h3>
        <small class="muted">{t(`Без ответа, входящие: ${num(missed)} · обновлено ${stamp}`, `Javobsiz kiruvchi: ${num(missed)} · yangilandi ${stamp}`)}</small></div>
      <WideScroll class="op-table"><table class="table">
        <thead><tr>{#each heads as [k, name, n] (k)}<th class:n aria-sort={k === s.sort ? (s.dir < 0 ? 'descending' : 'ascending') : undefined}><button type="button" onclick={() => sortBy(k)}>{name}{k === s.sort ? (s.dir < 0 ? ' ↓' : ' ↑') : ''}</button></th>{/each}</tr></thead>
        <tbody>{#each rows as r (r.id)}<tr class:me={r.me}><td>{r.place}{#if r.move}<i class={r.move > 0 ? 'better' : 'worse'}>{r.move > 0 ? '▲' : '▼'}{Math.abs(r.move)}</i>{/if}</td><td>{r.name}{r.me ? t(' (вы)', ' (siz)') : ''}</td>{#if !s.team}<td>{r.team}</td>{/if}{#each COLS as c (c[0])}<td class="n">{c[2](r)}</td>{/each}</tr>
        {:else}<tr><td colspan={heads.length} class="muted none">{data.teams.length ? t('Операторы не закреплены', 'Operator biriktirilmagan') : role() === 'admin' ? NO_PBX : t('За вами не закреплён номер колл-центра. Обратитесь к администратору заявок', 'Sizga call-markaz raqami biriktirilmagan. Adminga murojaat qiling')}</td></tr>{/each}</tbody>
        {#if rows.length}<tfoot><tr><td colspan={s.team ? 2 : 3}>{t(`Всего операторов: ${rows.length}`, `Jami: ${rows.length} operator`)}</td>{#each COLS as c (c[0])}<td class="n">{c[2](sum)}</td>{/each}</tr></tfoot>{/if}
      </table></WideScroll>
    </section>
  </div>
{/if}
