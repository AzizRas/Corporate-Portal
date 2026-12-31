<script lang="ts">
  // Офисные компьютеры, которые превращают звонки в текст: включение, ключи, очередь и ошибки. Программа на компьютере сама приходит за работой.
  import { onDestroy } from 'svelte';
  import { api } from '../lib/api';
  import { app } from '../lib/state.svelte';
  import { fmtDateTime } from '../lib/format';
  import { confirmBox, promptBox } from '../lib/dialog.svelte';
  import EmptyState from '../components/EmptyState.svelte';
  import ErrorState from '../components/ErrorState.svelte';
  import Icon from '../components/Icon.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import WideScroll from '../components/WideScroll.svelte';
  type W = { id: number; name: string; version: string; seen_at: string | null; online: boolean; working: boolean; done_today: number; audio_today: number; work_today: number };
  type D = { on: boolean; brands: number; workers: W[]; queue: { queued: number; running: number; seconds: number; oldest: string | null }; today: { n: number; audio: number }; failed: { total: number; rows: { brand: string; uuid: string; started: string; talk: number; error: string }[] } };
  const uz = $derived(app.lang === 'uz'), t = (ru: string, z: string) => (uz ? z : ru);
  let d: D | null = $state(null), error: unknown = $state(null), msg = $state(''), busy = $state(false), fresh: { name: string; key: string } | null = $state(null), copied = $state(false);
  const load = () => api.get('/api/admin/call-workers').then((r) => { d = r; error = null; }).catch((e) => { if (!d) error = e; });
  load();
  const timer = setInterval(() => { if (!document.hidden) load(); }, 15_000);
  onDestroy(() => clearInterval(timer));

  async function act(fn: () => Promise<unknown>) {
    busy = true; msg = '';
    try { await fn(); await load(); } catch { msg = t('Не получилось. Попробуйте ещё раз.', 'Bajarib bo‘lmadi. Qayta urinib ko‘ring.'); } finally { busy = false; }
  }
  // код для программы: адрес портала и ключ вместе, чтобы вставлять одну строку
  async function add() {
    const name = (await promptBox(t('Как назвать компьютер? Например: «Офис, 2-й этаж».', 'Kompyuterni qanday nomlaymiz? Masalan: «Ofis, 2-qavat».'), { title: t('Новый компьютер', 'Yangi kompyuter'), ok: t('Получить код', 'Kod olish') }))?.trim();
    if (name) await act(async () => { fresh = { name, key: `${location.origin}#${(await api.post('/api/admin/call-workers', { name })).key}` }; copied = false; });
  }
  async function revoke(w: W) {
    if (await confirmBox(t(`Отключить «${w.name}»? Его код перестанет работать, незаконченный звонок достанется другому компьютеру.`, `«${w.name}» uzilsinmi? Uning kodi ishlamay qoladi, tugamagan qo‘ng‘iroq boshqa kompyuterga o‘tadi.`), { ok: t('Отключить', 'Uzish'), danger: true }))
      await act(() => api.del(`/api/admin/call-workers/${w.id}`));
  }
  const copy = () => navigator.clipboard.writeText(fresh!.key).then(() => (copied = true)).catch(() => {});
  const dur = (s: number) => { const m = Math.round(s / 60), h = Math.floor(m / 60); return h ? `${h} ${t('ч', 'soat')} ${m % 60} ${t('мин', 'daq')}` : `${m} ${t('мин', 'daq')}`; };
  const stateOf = (w: W) => w.working && w.online ? { c: 'pill-ok', s: t('Работает', 'Ishlayapti') } : w.online ? { c: 'pill-ok', s: t('На связи, ждёт звонков', 'Aloqada, qo‘ng‘iroq kutyapti') }
    : w.seen_at ? { c: 'muted', s: t('Нет связи: спит или выключен', 'Aloqa yo‘q: uyquda yoki o‘chiq') } : { c: 'pill-warn', s: t('Программа ещё не подключалась', 'Dastur hali ulanmagan') };
  const reason = (e: string) => ({ no_recording: t('В АТС нет записи', 'ATSda yozuv yo‘q'), ats: t('АТС не ответила', 'ATS javob bermadi'), lost: t('Компьютер не закончил работу', 'Kompyuter ishni tugatmadi') })[e] ?? e;
</script>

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

    <section class="card stack">
      <div class="row wrap cw-head"><h2 class="cw-grow">{t('Компьютеры', 'Kompyuterlar')}</h2><a class="btn" href="#/quality">{t('Оценка звонков', 'Qo‘ng‘iroqlarni baholash')}</a><button class="btn grad" disabled={busy} onclick={add}>{t('Добавить компьютер', 'Kompyuter qo‘shish')}</button></div>
      {#if fresh}
        <div class="alert info stack" role="status">
          <b>{t(`Код для «${fresh.name}»`, `«${fresh.name}» uchun kod`)}</b>
          <code class="cw-key">{fresh.key}</code>
          <span>{t('Вставьте его при установке VoiceWorker. Больше он не покажется: потеряете — отключите компьютер и добавьте заново.', 'Uni VoiceWorker’ni o‘rnatishda kiriting. Kod boshqa ko‘rsatilmaydi: yo‘qolsa, kompyuterni uzib, qaytadan qo‘shing.')}</span>
          <div class="row wrap"><button class="btn sm grad" onclick={copy}><Icon name="copy" inline /> {copied ? t('Скопировано', 'Nusxalandi') : t('Скопировать', 'Nusxalash')}</button><button class="btn sm" onclick={() => (fresh = null)}>{t('Готово', 'Tayyor')}</button></div>
        </div>
      {/if}
      {#if !d.workers.length}<EmptyState title={t('Компьютеров пока нет', 'Hozircha kompyuter yo‘q')} hint={t('Добавьте компьютер и введите его код в программе VoiceWorker.', 'Kompyuter qo‘shing va kodini VoiceWorker dasturiga kiriting.')} />
      {:else}
        <WideScroll><table class="table">
          <thead><tr><th>{t('Компьютер', 'Kompyuter')}</th><th>{t('Состояние', 'Holati')}</th><th>{t('Сегодня', 'Bugun')}</th><th></th></tr></thead>
          <tbody>{#each d.workers as w (w.id)}{@const s = stateOf(w)}<tr>
            <td><div><b>{w.name}</b>{#if w.version}<div class="muted xs">VoiceWorker {w.version}</div>{/if}</div></td>
            <td><div><b class={s.c}>{s.s}</b>{#if w.seen_at && !w.online}<div class="muted xs">{t('был на связи', 'oxirgi aloqa')}: {fmtDateTime(w.seen_at)}</div>{/if}</div></td>
            <td><div>{w.done_today} {t('зв.', 'ta')}{#if w.work_today > 0}<div class="muted xs">{dur(w.audio_today)}, {t(`в ${Math.round(w.audio_today / w.work_today)} раз быстрее речи`, `nutqdan ${Math.round(w.audio_today / w.work_today)} barobar tez`)}</div>{/if}</div></td>
            <td><button class="btn sm danger" disabled={busy} onclick={() => revoke(w)}>{t('Отключить', 'Uzish')}</button></td>
          </tr>{/each}</tbody>
        </table></WideScroll>
      {/if}
    </section>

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
  .cw-key { overflow-wrap: anywhere; user-select: all; font-size: 14px; }
</style>
