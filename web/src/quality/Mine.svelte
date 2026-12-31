<script lang="ts">
  // Оператор: свои оценённые звонки, за что сняты баллы и переход к этому месту записи.
  import { api } from '../lib/api';
  import { fmtDateTime } from '../lib/format';
  import EmptyState from '../components/EmptyState.svelte';
  import ErrorState from '../components/ErrorState.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import { PASS, mmss, num, type Fault, type Text2 } from './core';
  import { callHref, day, t, tx } from './state.svelte';
  type C = { brand: string; uuid: string; started: string; score: number; typeName: Text2; faults: Fault[]; disputes: { k: string; status: string }[] };
  const now = day(0).slice(0, 7);
  let month = $state(now), d: C[] | null = $state(null), error: unknown = $state(null), n = 0;
  const load = () => { const my = ++n, last = new Date(Number(month.slice(0, 4)), Number(month.slice(5)), 0).getDate(); api.get(`/api/quality/mine?from=${month}-01&to=${month}-${last}`).then((r) => { if (my === n) { d = r.calls; error = null; } }).catch((e) => { if (my === n) error = e; }); };
  $effect(load);
  const avg = $derived(d?.length ? d.reduce((a, c) => a + c.score, 0) / d.length : null);
</script>

<div class="stack">
  <section class="card head"><div><p class="muted">{t('Средний балл за месяц', 'Oylik o‘rtacha ball')}</p><b class="big">{avg === null ? '—' : num(avg)}</b><p class="muted small">{t('Оценено звонков', 'Baholangan qo‘ng‘iroqlar')}: {d?.length ?? '…'}</p></div><input type="month" bind:value={month} max={now} required aria-label={t('Месяц', 'Oy')} /></section>
  {#if error}<ErrorState {error} retry={load} />
  {:else if !d}<Skeleton card rows={5} />
  {:else}{#each d as c (c.brand + c.uuid)}
    <section class="card stack"><div class="head"><div><h2>{tx(c.typeName)}</h2><p class="muted small">{c.brand}, {fmtDateTime(c.started)}</p></div><b class="score {c.score >= PASS ? 'pill-ok' : 'pill-bad'}">{num(c.score)}</b></div>
      {#each c.faults as f (f.k)}{@const x = c.disputes.find((q) => q.k === f.k)}<div class="f"><div><b>{f.k === 'z' ? `${t('Грубая ошибка', 'Jiddiy xato')}: ` : ''}{tx(f.name)}</b> <span class="pill-bad">−{num(f.lost)}</span>{#if f.c}<p class="muted">{f.c}</p>{/if}{#if x}<p class="muted small">{x.status === 'open' ? t('Возражение отправлено', 'E’tiroz yuborildi') : x.status === 'rejected' ? t('Возражение отклонено', 'E’tiroz rad etildi') : ''}</p>{/if}</div><a class="btn sm" href={callHref(c.brand, c.uuid, f.t)}>▶ {mmss(f.t)}</a></div>
      {:else}<p>{t('Ошибок нет.', 'Xato topilmadi.')}</p>{/each}
      <div><a class="btn sm" href={callHref(c.brand, c.uuid)}>{t('Весь разговор', 'To‘liq suhbat')}</a></div></section>
  {:else}<section class="card"><EmptyState title={t('Оценок пока нет', 'Hozircha baho yo‘q')} hint={t('Когда контролёр оценит ваш звонок, он появится здесь.', 'Nazoratchi qo‘ng‘irog‘ingizni baholasa, shu yerda chiqadi.')} /></section>{/each}{/if}
</div>

<style>
  .head { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 12px; } .head input { width: auto; }
  .big { font-size: 40px; line-height: 1.2; } .score { font-size: 24px; }
  .f { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding-top: 12px; border-top: 1px solid var(--border); } .f a { flex: none; }
</style>
