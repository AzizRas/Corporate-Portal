<script lang="ts">
  // Офисные компьютеры, которые превращают звонки в текст: включение, ключи, очередь и ошибки. Программа на компьютере сама приходит за работой.
  import { onDestroy } from 'svelte';
  import { api } from '../lib/api';
  import { live, useLive } from '../lib/live.svelte';
  import { app } from '../lib/state.svelte';
  import { fmtDateTime } from '../lib/format';
  import ErrorState from '../components/ErrorState.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import WideScroll from '../components/WideScroll.svelte';
  import CallRooms from './CallRooms.svelte';
  import type { PlanSeat, Worker } from './call-rooms';
  type D = { on: boolean; brands: number; workers: Worker[]; seats: PlanSeat[]; queue: { queued: number; running: number; seconds: number; oldest: string | null }; today: { n: number; audio: number }; failed: { total: number; rows: { brand: string; uuid: string; started: string; talk: number; error: string }[] } };
  const uz = $derived(app.lang === 'uz'), t = (ru: string, z: string) => (uz ? z : ru);
  let d: D | null = $state(null), error: unknown = $state(null), msg = $state(''), busy = $state(false);
  // состояние приходит по SSE: сервер говорит «изменилось», страница перечитывает. Ответы могут обогнать друг друга — показываем последний запрос
  let seq = 0, at = 0, stale = false, soon: ReturnType<typeof setTimeout> | undefined;
  const load = () => { const n = ++seq; at = Date.now(); stale = false; return api.get('/api/admin/call-workers').then((r) => { if (n === seq) { d = r; error = null; } }).catch((e) => { if (n === seq && !d) error = e; }); };
  load();
  // события идут пачкой (готов один звонок, выдан другой): один запрос на пачку; скрытая вкладка перечитает, когда её откроют
  useLive('call_workers', () => { if (document.hidden) stale = true; else soon ??= setTimeout(() => { soon = undefined; load(); }, 300); });
  const shown = () => { if (!document.hidden && stale) load(); };
  // запас: поток оборван — раз в 15 секунд, работает — раз в минуту
  const timer = setInterval(() => { if (!document.hidden && Date.now() - at >= (live.connected ? 60_000 : 14_000)) load(); }, 15_000);
  onDestroy(() => { clearInterval(timer); clearTimeout(soon); });

  async function act(fn: () => Promise<unknown>) {
    busy = true; msg = '';
    try { await fn(); await load(); } catch { msg = t('Не получилось. Попробуйте ещё раз.', 'Bajarib bo‘lmadi. Qayta urinib ko‘ring.'); } finally { busy = false; }
  }
  const dur = (s: number) => { const m = Math.round(s / 60), h = Math.floor(m / 60); return h ? `${h} ${t('ч', 'soat')} ${m % 60} ${t('мин', 'daq')}` : `${m} ${t('мин', 'daq')}`; };
  const reason = (e: string) => ({ no_recording: t('В АТС нет записи', 'ATSda yozuv yo‘q'), ats: t('АТС не ответила', 'ATS javob bermadi'), lost: t('Компьютер не закончил работу', 'Kompyuter ishni tugatmadi') })[e] ?? e;
</script>

<svelte:document onvisibilitychange={shown} />

{#if error}<ErrorState {error} retry={load} />
{:else if !d}<Skeleton card rows={6} />
{:else}
  <div class="stack">
    <section class="card stack">
      <div class="row wrap cw-head">
        <div class="cw-grow"><h2>{t('Звонки в текст', 'Qo‘ng‘iroqlarni matnga aylantirish')}</h2>
          <p class="muted small">{t('Офисные компьютеры сами берут новые звонки, превращают их в текст и возвращают его сюда. Аудио на них не остаётся.', 'Ofis kompyuterlari yangi qo‘ng‘iroqlarni o‘zi oladi, matnga aylantiradi va shu yerga qaytaradi. Audio ularda qolmaydi.')}</p></div>
        <button class="btn" class:grad={!d.on} disabled={busy || (!d.on && !d.brands)} onclick={() => act(() => api.put('/api/admin/call-workers/settings', { on: !d!.on }))}>{d.on ? t('Приостановить', 'To‘xtatib turish') : t('Включить', 'Yoqish')}</button>
      </div>
      {#if !d.brands}<p class="alert info">{t('К порталу не подключена АТС, поэтому звонков для распознавания нет.', 'Portalga ATS ulanmagan, shuning uchun matnga aylantiriladigan qo‘ng‘iroq yo‘q.')}</p>
      {:else if !d.on}<p class="alert info">{t('Сейчас выключено: новые звонки в очередь не попадают.', 'Hozir o‘chiq: yangi qo‘ng‘iroqlar navbatga tushmaydi.')}</p>{/if}
      {#if msg}<p class="alert" role="alert">{msg}</p>{/if}
      <div class="cw-nums">
        <div><span class="muted small">{t('В очереди', 'Navbatda')}</span><b>{d.queue.queued + d.queue.running}</b><span class="muted xs">{dur(d.queue.seconds)} {t('разговоров', 'suhbat')}</span>{#if d.queue.oldest}<span class="muted xs">{t('самый старый', 'eng eskisi')}: {fmtDateTime(d.queue.oldest)}</span>{/if}</div>
        <div><span class="muted small">{t('Готово сегодня', 'Bugun tayyor')}</span><b>{d.today.n}</b><span class="muted xs">{dur(d.today.audio)} {t('разговоров', 'suhbat')}</span></div>
        <div><span class="muted small">{t('Не получилось', 'Bajarilmadi')}</span><b class:pill-bad={d.failed.total > 0}>{d.failed.total}</b></div>
      </div>
    </section>

    <CallRooms workers={d.workers} seats={d.seats} {busy} {act} />

    {#if d.failed.total}
      <section class="card stack">
        <div class="row wrap cw-head"><h2 class="cw-grow">{t('Не получилось распознать', 'Matnga aylanmadi')}</h2><button class="btn" disabled={busy} onclick={() => act(() => api.post('/api/admin/call-workers/retry', {}))}>{t('Повторить все', 'Hammasini qaytarish')}</button></div>
        <WideScroll><table class="table">
          <thead><tr><th>{t('Звонок', 'Qo‘ng‘iroq')}</th><th>{t('Бренд', 'Brend')}</th><th>{t('Причина', 'Sababi')}</th></tr></thead>
          <tbody>{#each d.failed.rows as f (f.brand + f.uuid)}<tr><td>{fmtDateTime(f.started)}</td><td>{f.brand}</td><td>{reason(f.error)}</td></tr>{/each}</tbody>
        </table></WideScroll>
        {#if d.failed.total > d.failed.rows.length}<p class="muted small">{t('Показаны последние', 'Oxirgilari ko‘rsatilgan')}: {d.failed.rows.length}</p>{/if}
      </section>
    {/if}
  </div>
{/if}

<style>
  .cw-head { justify-content: space-between; align-items: flex-start; }
  .cw-grow { flex: 1 1 260px; min-width: 0; }
  .cw-nums { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 16px; }
  .cw-nums div { display: flex; flex-direction: column; gap: 2px; }
  .cw-nums b { font-size: 30px; font-weight: 600; line-height: 1.2; font-variant-numeric: tabular-nums; }
</style>
