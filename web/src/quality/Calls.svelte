<script lang="ts">
  // Звонки за период: кого и что проверить. «Следующий» сам берёт оператора, которого проверяли реже.
  import { api } from '../lib/api';
  import { fmtDateTime } from '../lib/format';
  import EmptyState from '../components/EmptyState.svelte';
  import ErrorState from '../components/ErrorState.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import WideScroll from '../components/WideScroll.svelte';
  import { PASS, mmss, num, type Text2 } from './core';
  import { SKIP, callHref, flt, range, t, tx } from './state.svelte';
  type C = { brand: string; uuid: string; ext: string; started: string; talk: number; outbound: boolean; op: string | null; status: 'new' | 'draft' | 'done' | 'skip'; type: number | null; score: number | null; skip_reason: keyof typeof SKIP | null; dispute: boolean; has_text: boolean };
  let d: { calls: C[]; counts: Record<string, number>; operators: { who: string; name: string; calls: number; done: number }[]; size: number; types: Text2[] } | null = $state(null), error: unknown = $state(null), msg = $state(''), busy = $state(false), n = 0;
  const load = () => { const my = ++n; api.get(`/api/quality/calls?${range()}&who=${encodeURIComponent(flt.who)}&status=${flt.status}&page=${flt.page}`).then((r) => { if (my === n) { d = r; error = null; } }).catch((e) => { if (my === n) error = e; }); };
  $effect(load);
  const FILTERS = [['', 'Все', 'Hammasi', 'all'], ['new', 'Не проверены', 'Tekshirilmagan', 'new'], ['draft', 'В работе', 'Tekshirilmoqda', 'draft'], ['done', 'Оценены', 'Baholangan', 'done'], ['skip', 'Не оцениваются', 'Baholanmaydi', 'skip'], ['dispute', 'Возражения', 'E’tirozlar', 'dispute']];
  const ST = { new: ['Не проверен', 'Tekshirilmagan', 'muted'], draft: ['В работе', 'Tekshirilmoqda', 'pill-warn'], done: ['Оценён', 'Baholangan', 'pill-ok'], skip: ['Не оценивается', 'Baholanmaydi', 'muted'] } as const;
  const pages = $derived(d ? Math.max(1, Math.ceil((d.counts[flt.status || 'all'] ?? 0) / d.size)) : 1);
  async function next() {
    busy = true; msg = '';
    try { const c = (await api.get(`/api/quality/next?${range()}&who=${encodeURIComponent(flt.who)}`)).call; if (c) location.hash = callHref(c.brand, c.uuid).slice(1); else msg = t('За этот период непроверенных звонков не осталось.', 'Bu davrda tekshirilmagan qo‘ng‘iroq qolmadi.'); }
    catch { msg = t('Не получилось. Попробуйте ещё раз.', 'Bajarib bo‘lmadi. Qayta urinib ko‘ring.'); } finally { busy = false; }
  }
</script>

<div class="stack">
  <section class="card stack">
    <div class="tools"><label>{t('С', 'Dan')} <input type="date" bind:value={flt.from} max={flt.to} onchange={() => (flt.page = 1)} /></label><label>{t('по', 'gacha')} <input type="date" bind:value={flt.to} min={flt.from} onchange={() => (flt.page = 1)} /></label>
      <select bind:value={flt.who} onchange={() => (flt.page = 1)} aria-label={t('Оператор', 'Operator')}><option value="">{t('Все операторы', 'Barcha operatorlar')}</option>{#each d?.operators ?? [] as o (o.who)}<option value={o.who}>{o.name} ({o.done}/{o.calls})</option>{/each}</select>
      <button class="btn grad next" disabled={busy} onclick={next}>{t('Оценить следующий', 'Navbatdagini baholash')}</button></div>
    <div class="row wrap">{#each FILTERS as f}<button class="chip" class:on={flt.status === f[0]} aria-pressed={flt.status === f[0]} onclick={() => { flt.status = f[0]; flt.page = 1; }}>{t(f[1], f[2])} {d?.counts[f[3]] ?? ''}</button>{/each}</div>
    {#if msg}<p class="alert info" role="status">{msg}</p>{/if}
  </section>
  {#if error}<ErrorState {error} retry={load} />
  {:else if !d}<Skeleton card rows={8} />
  {:else if !d.calls.length}<section class="card"><EmptyState title={t('Звонков нет', 'Qo‘ng‘iroq yo‘q')} hint={t('Измените период или фильтр.', 'Davr yoki filtrni o‘zgartiring.')} /></section>
  {:else}
    <section class="card"><WideScroll><table class="table">
      <thead><tr><th>{t('Время', 'Vaqt')}</th><th>{t('Оператор', 'Operator')}</th><th>{t('Вид обращения', 'Murojaat turi')}</th><th>{t('Длительность', 'Davomiyligi')}</th><th>{t('Состояние', 'Holat')}</th><th>{t('Балл', 'Ball')}</th><th></th></tr></thead>
      <tbody>{#each d.calls as c (c.brand + c.uuid)}<tr>
        <td><div>{fmtDateTime(c.started)}<div class="muted xs">{c.brand}, {c.outbound ? t('исходящий', 'chiquvchi') : t('входящий', 'kiruvchi')}</div></div></td>
        <td><b>{c.op ?? (c.ext ? `${t('Номер', 'Raqam')} ${c.ext}` : '—')}</b></td><td>{c.type === null ? '—' : tx(d.types[c.type])}</td><td>{mmss(c.talk)}</td>
        <td><div><b class={ST[c.status][2]}>{t(ST[c.status][0], ST[c.status][1])}</b>{#if c.dispute}<div class="pill-warn xs">{t('Есть возражение', 'E’tiroz bor')}</div>{:else if c.skip_reason}<div class="muted xs">{t(...(SKIP[c.skip_reason] as unknown as [string, string]))}</div>{:else if c.status === 'new' && c.has_text}<div class="muted xs">{t('Текст готов', 'Matn tayyor')}</div>{/if}</div></td>
        <td>{#if c.score !== null}<b class={c.score >= PASS ? 'pill-ok' : 'pill-bad'}>{num(c.score)}</b>{/if}</td>
        <td><a class="btn sm" href={callHref(c.brand, c.uuid)}>{t('Открыть', 'Ochish')}</a></td></tr>{/each}</tbody>
    </table></WideScroll>
      {#if pages > 1}<div class="row pg"><button class="btn sm" disabled={flt.page <= 1} onclick={() => flt.page--}>{t('Назад', 'Oldingi')}</button><span class="muted small">{flt.page} / {pages}</span><button class="btn sm" disabled={flt.page >= pages} onclick={() => flt.page++}>{t('Дальше', 'Keyingi')}</button></div>{/if}</section>
  {/if}
</div>

<style>
  .tools { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; } .tools label { display: flex; align-items: center; gap: 6px; } .tools input, .tools select { width: auto; max-width: 100%; } .next { margin-left: auto; }
  .pg { justify-content: center; margin-top: 14px; }
</style>
