<script lang="ts">
  // Критерии и баллы. Менять баллы может администратор; суммы частей постоянны: 30 и 70.
  import { api } from '../lib/api';
  import { app } from '../lib/state.svelte';
  import ErrorState from '../components/ErrorState.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import type { Criteria } from './core';
  import { t, tx } from './state.svelte';
  const admin = $derived(!!app.user?.roles.includes('admin'));
  let d: Criteria | null = $state(null), error: unknown = $state(null), pick = $state(-1), msg = $state(''), ok = $state(false), busy = $state(false);
  const load = () => api.get('/api/quality/criteria').then((r) => { d = r; error = null; }).catch((e) => (error = e));
  load();
  const list = $derived(d ? (pick < 0 ? d.common : d.types[pick].list) : []), need = $derived(pick < 0 ? 30 : 70);
  const sum = (l: { max: number }[]) => l.reduce((a, c) => a + (Number(c.max) || 0), 0);
  const wrong = $derived(d ? [d.common, ...d.types.map((x) => x.list)].findIndex((l, i) => sum(l) !== (i ? 70 : 30) || l.some((c) => !Number.isInteger(c.max) || c.max < 1)) - 1 : -2);
  async function save() {
    busy = true; msg = '';
    try { d = await api.put('/api/quality/criteria', { common: d!.common.map((c) => c.max), types: d!.types.map((x) => x.list.map((c) => c.max)) }); ok = true; msg = t('Сохранено. Новые баллы действуют на следующие оценки, прежние не меняются.', 'Saqlandi. Yangi ballar keyingi baholashlarga ta’sir qiladi, eski baholar o‘zgarmaydi.'); }
    catch { ok = false; msg = t('Не сохранилось. Попробуйте ещё раз.', 'Saqlanmadi. Qayta urinib ko‘ring.'); } finally { busy = false; }
  }
</script>

{#if error}<ErrorState {error} retry={load} />
{:else if !d}<Skeleton card rows={6} />
{:else}<section class="card stack">
  <div class="tools"><select bind:value={pick} aria-label={t('Группа критериев', 'Mezonlar guruhi')}><option value={-1}>{t('Общие критерии', 'Umumiy mezonlar')}</option>{#each d.types as x, i}<option value={i}>{i + 1}. {tx(x.name)}</option>{/each}</select><b class={sum(list) === need ? 'pill-ok' : 'pill-bad'}>{t('Всего', 'Jami')} {sum(list)} / {need}</b>
    {#if admin}<button class="btn grad save" disabled={busy || wrong !== -2} onclick={save}>{t('Сохранить', 'Saqlash')}</button>{/if}</div>
  {#if wrong !== -2 && wrong !== pick}<p class="alert">{t('Не сходится сумма:', 'Yig‘indi to‘g‘ri kelmayapti:')} {wrong < 0 ? t('Общие критерии', 'Umumiy mezonlar') : tx(d.types[wrong].name)}</p>{/if}
  {#if msg}<p class="alert" class:ok role="status">{msg}</p>{/if}
  {#each list as c, i (pick + '-' + i)}<div class="ln"><div><b>{tx(c.name)}</b><p class="muted small">{tx(c.say)}</p></div>{#if admin}<input type="number" min="1" max={need} bind:value={c.max} aria-label="{tx(c.name)}: {t('балл', 'ball')}" />{:else}<b>{c.max}</b>{/if}</div>{/each}
  {#if pick >= 0 && d.types[pick].zero}<p class="pill-bad">{t('0 баллов за эту часть', 'Bu qism uchun 0 ball')}: {tx(d.types[pick].zero!)}</p>{/if}
</section>{/if}

<style>
  .tools { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; } .tools select { width: auto; max-width: 100%; } .save { margin-left: auto; }
  .ln { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding-top: 12px; border-top: 1px solid var(--border); } .ln input { flex: none; width: 84px; }
</style>
