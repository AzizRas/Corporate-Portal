<script lang="ts">
  import { api, download } from '../lib/api';
  import { app } from '../lib/state.svelte';
  import EmptyState from '../components/EmptyState.svelte';
  import ErrorState from '../components/ErrorState.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import WideScroll from '../components/WideScroll.svelte';
  import { PASS, num, type Text2 } from './core';
  import { flt, range, t, tx } from './state.svelte';
  let d: { operators: { name: string; calls: number; done: number; faults: number; avg: number | null }[]; top: { name: Text2; lost: number; n: number }[]; done: number } | null = $state(null), error: unknown = $state(null), n = 0;
  const load = () => { const my = ++n; api.get(`/api/quality/report?${range()}`).then((r) => { if (my === n) { d = r; error = null; } }).catch((e) => { if (my === n) error = e; }); };
  $effect(load);
</script>

<div class="stack">
  <section class="card tools"><label>{t('С', 'Dan')} <input type="date" bind:value={flt.from} max={flt.to} /></label><label>{t('по', 'gacha')} <input type="date" bind:value={flt.to} min={flt.from} /></label>
    <button class="btn grad xl" disabled={!d?.done} onclick={() => download(`/api/quality/report.xlsx?${range()}&lang=${app.lang}`)}>{t('Скачать Excel', 'Excelga yuklab olish')}</button></section>
  {#if error}<ErrorState {error} retry={load} />
  {:else if !d}<Skeleton card rows={6} />
  {:else if !d.done}<section class="card"><EmptyState title={t('За этот период оценок нет', 'Bu davrda baho yo‘q')} hint={t('Оцените звонки или выберите другой период.', 'Qo‘ng‘iroqlarni baholang yoki boshqa davrni tanlang.')} /></section>
  {:else}<div class="two">
    <section class="card"><h2>{t('Операторы', 'Operatorlar')}</h2><WideScroll><table class="table"><thead><tr><th>{t('Оператор', 'Operator')}</th><th>{t('Разговоров', 'Suhbat')}</th><th>{t('Оценено', 'Baholangan')}</th><th>{t('Ошибок', 'Xato')}</th><th>{t('Средний балл', 'O‘rtacha')}</th></tr></thead>
      <tbody>{#each d.operators as o}<tr><td><b>{o.name}</b></td><td>{o.calls}</td><td>{o.done}</td><td>{o.faults}</td><td>{#if o.avg === null}—{:else}<b class={o.avg >= PASS ? 'pill-ok' : 'pill-bad'}>{num(o.avg)}</b>{/if}</td></tr>{/each}</tbody></table></WideScroll></section>
    <section class="card stack"><h2>{t('Где теряют больше всего баллов', 'Eng ko‘p ball yo‘qotilgan mezonlar')}</h2>{#each d.top as x}<div><div class="ln"><span>{tx(x.name)}</span><b>−{num(x.lost)}</b></div><div class="tr"><i style:width="{(x.lost / d.top[0].lost) * 100}%"></i></div></div>{:else}<p>{t('Ошибок нет.', 'Xato topilmadi.')}</p>{/each}</section>
  </div>{/if}
</div>

<style>
  .tools { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; } .tools label { display: flex; align-items: center; gap: 6px; } .tools input { width: auto; } .xl { margin-left: auto; }
  .two { display: grid; grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr); gap: 14px; align-items: start; }
  .ln { display: flex; justify-content: space-between; gap: 12px; } .tr { height: 8px; margin-top: 6px; border-radius: 4px; background: var(--card-2); overflow: hidden; } .tr i { display: block; height: 100%; border-radius: 4px; background: var(--bad); }
  @media (max-width: 980px) { .two { grid-template-columns: minmax(0, 1fr); } }
</style>
