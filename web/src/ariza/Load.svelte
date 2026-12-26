<script lang="ts">
  import WideScroll from '../components/WideScroll.svelte';
  // «Загрузка»: состояние обмена с DCRM, файл с предпросмотром, регионы филиалов, последние загрузки.
  import { api, ApiError } from '../lib/api';
  import { useLive } from '../lib/live.svelte';
  import { fmtDayTime } from '../lib/format';
  import ErrorState from '../components/ErrorState.svelte';
  import Icon from '../components/Icon.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import { errText, loadState, t } from './core.svelte';
  import { enter } from './motion';

  type Row = { day: string; at: string; by: string; total: number; incoming: number; closed: number; written: number; open: number };
  type Info = { canImport: boolean; sync: { on: boolean; at: string | null; error: { ru: string; uz: string } | null }; rows: Row[]; filials: { name: string; regionId: number | null }[]; regions: { id: number; name: string }[] };
  type Report = { baseline: boolean; repeated: number; total: number; added: number; changed: number; incoming: number; closed: number; written: number; open: number; missing: number; p0Open: number; newFilials: string[]; newBrands: string[]; unknownStatuses: Record<string, number> };
  let d: Info | null = $state(null), error: unknown = $state(null);
  let file: File | null = $state(null), report: Report | null = $state(null), busy = $state(false), msg = $state(''), done = $state('');
  let input: HTMLInputElement | undefined = $state();
  const load = () => api.get<Info>('/api/ariza/imports').then((r) => { d = r; error = null; }).catch((e) => { if (!d) error = e; });
  load();
  useLive('ariza', (ev) => { if (ev.type === 'data') void load(); });

  const say = (e: unknown) => (e instanceof ApiError && e.code === 'ariza_import_closed' ? t('Загрузка откроется после последней копии дашборда', 'Yuklash dashboarddan yakuniy ko‘chirishdan keyin ochiladi') : errText(e));
  async function send(apply: boolean) {
    if (!file) return;
    busy = true; msg = ''; done = '';
    try {
      const form = new FormData(); form.append('file', file);
      const r = await api.upload<Report>(`/api/ariza/import${apply ? '?apply=1' : ''}`, form);
      if (!apply) { report = r; return; }
      done = t(`Загружено: заявок ${r.total}, открыто ${r.open}`, `Yuklandi: ${r.total} ta ariza, ochiq ${r.open}`);
      clear(); await Promise.all([load(), loadState()]);
    } catch (e) { report = null; msg = say(e); } finally { busy = false; }
  }
  function clear() { file = null; report = null; if (input) input.value = ''; }
  let over = $state(false);
  const step = $derived(report ? 3 : busy ? 2 : 1);
  function take(f?: File) { if (!f || busy || !d?.canImport) return; file = f; report = null; msg = ''; done = ''; if (input) input.value = ''; void send(false); }
  const size = (n: number) => (n < 1024 * 1024 ? `${Math.ceil(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
  const figures = (r: Report): [string, number, boolean?][] => [
    [t('Заявок в файле', 'Faylda arizalar'), r.total], [t('Встречаются впервые', 'Birinchi marta ko‘rilayotgan'), r.added], [t('Сменили статус', 'Statusi o‘zgargan'), r.changed],
    ...(r.baseline ? [] : [[t('Открыто новых', 'Yangi ochilgan'), r.incoming], [t('Закрыто', 'Yopilgan'), r.closed], ['Списание', r.written]] as [string, number][]),
    [t('Будет открыто', 'Hozir ochiq bo‘ladi'), r.open, true], [t('из них P0', 'shundan P0'), r.p0Open],
    ...(r.repeated ? [[t('Повторяющиеся ID в файле (берутся один раз)', 'Faylda takrorlangan ID (bir marta olinadi)'), r.repeated]] as [string, number][] : []),
    ...(r.missing ? [[t('Открытые заявки, которых нет в файле (не изменятся)', 'Faylda yo‘q ochiq arizalar (o‘zgarmay qoladi)'), r.missing]] as [string, number][] : []),
  ];
  const notes = (r: Report) => ([
    [t('Новые филиалы (привяжите к региону: Настройки)', 'Yangi filial (hududga biriktiring: Sozlamalar)'), r.newFilials.join(', ')], [t('Новый бренд', 'Yangi brend'), r.newBrands.join(', ')],
    [t('Неизвестный статус (считается открытым)', 'Noma’lum status (ochiq deb olinadi)'), Object.entries(r.unknownStatuses).map(([k, v]) => `${k} (${v})`).join(', ')],
  ] as [string, string][]).filter(([, v]) => v);
</script>

{#if error}<ErrorState {error} retry={load} />
{:else if !d}<Skeleton card rows={6} />
{:else}
  <div class="stack" use:enter>
    {#if !d.canImport}<div class="alert info" role="note">{t('Пока заявки загружаются в дашборд. Здесь загрузка включится после последней копии его данных.', 'Hozircha arizalar dashboardga yuklanadi. Bu yerda yuklash dashboarddan yakuniy ko‘chirishdan keyin yoqiladi.')}</div>
    {:else if d.sync.on && d.sync.error}<p class="alert" role="alert">⚠ {t(`Не обновляется из DCRM: ${d.sync.error.ru}`, `DCRM bilan yangilanmayapti: ${d.sync.error.uz}`)}</p>{/if}
    <section class="card stack">
      <ol class="az-stages">{#each [t('Выбор файла', 'Fayl tanlash'), t('Проверка', 'Tekshirish'), t('Подтверждение', 'Tasdiqlash')] as n, i (i)}<li class:now={i + 1 === step} class:done={i + 1 < step}><i>{i + 1 < step ? '✓' : i + 1}</i>{n}</li>{/each}</ol>
      {#if step !== 2}<label class="az-drop" class:over class:off={!d.canImport} ondragover={(e) => { e.preventDefault(); over = d!.canImport; }} ondragleave={() => (over = false)} ondrop={(e) => { e.preventDefault(); over = false; take(e.dataTransfer?.files[0]); }}>
        <Icon name="file" inline /><b>{file ? t('Выбрать другой файл', 'Boshqa fayl tanlash') : t('Перетащите файл сюда', 'Faylni shu yerga sudrab tashlang')}</b><small class="muted">{t('или нажмите для выбора · .ods, .xlsx', 'yoki bosib tanlang · .ods, .xlsx')}</small>
        <input type="file" class="sr" accept=".xlsx,.ods" disabled={busy || !d.canImport} bind:this={input} onchange={(e) => take(e.currentTarget.files?.[0])} /></label>{/if}
      {#if file}<p class="az-chosen" role="status"><b>{file.name}</b> <small class="muted">{size(file.size)}{step === 2 ? t(' · читается…', ' · o‘qilmoqda…') : ''}</small></p>{/if}
      {#if msg}<p class="alert" role="alert">{msg}</p>{/if}{#if done}<p class="alert ok" role="status">{done}</p>{/if}
      <p class="muted small">{t('Сначала будет показано, что изменится; без подтверждения ничего не сохраняется. Имя клиента не считывается, телефон хранится только как необратимый код для поиска.', 'Avval nima o‘zgarishi ko‘rsatiladi, tasdiqlamaguningizcha hech narsa saqlanmaydi. Mijoz ismi olinmaydi, telefoni faqat qidiruv uchun qaytarilmas kod bo‘lib saqlanadi.')}</p>
    </section>
    {#if report}<section class="card stack"><h2>{t('Проверьте и подтвердите', 'Tekshiring va tasdiqlang')}</h2>
      <WideScroll><table class="table az-refs"><tbody>{#each figures(report) as [n, v, strong] (n)}<tr><td>{#if strong}<b>{n}</b>{:else}{n}{/if}</td><td class="n">{#if strong}<b>{v}</b>{:else}{v}{/if}</td></tr>{/each}</tbody></table></WideScroll>
      {#each notes(report) as [n, list] (n)}<p class="az-late"><b>{n}:</b> {list}</p>{/each}
      <div class="row wrap"><button class="btn grad" disabled={busy} onclick={() => send(true)}>{busy ? t('Сохранение…', 'Saqlanmoqda…') : t('Подтвердить', 'Tasdiqlash')}</button><button class="btn" disabled={busy} onclick={clear}>{t('Отмена', 'Bekor qilish')}</button></div></section>{/if}
    <section class="card stack"><h2>{t('Последние загрузки', 'Oxirgi yuklashlar')}</h2>
      <WideScroll><table class="table az-refs"><thead><tr><th>{t('Время', 'Vaqt')}</th><th>{t('Кто', 'Kim')}</th><th class="n">{t('В файле', 'Faylda')}</th><th class="n">{t('Новые', 'Yangi')}</th><th class="n">{t('Закрыто', 'Yopilgan')}</th><th class="n">Списание</th><th class="n">{t('Открыто', 'Ochiq')}</th></tr></thead>
        <tbody>{#each d.rows as r (r.at + r.by + r.day)}<tr><td>{fmtDayTime(r.at)}</td><td>{r.by}</td><td class="n">{r.total}</td><td class="n">{r.incoming}</td><td class="n">{r.closed}</td><td class="n">{r.written}</td><td class="n">{r.open}</td></tr>{:else}<tr><td colspan="7" class="muted">{t('Загрузок ещё не было', 'Hali yuklanmagan')}</td></tr>{/each}</tbody></table></WideScroll></section>
  </div>
{/if}
