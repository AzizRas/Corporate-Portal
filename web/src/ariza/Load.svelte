<script lang="ts">
  // «Загрузка»: состояние обмена с DCRM, файл с предпросмотром, регионы филиалов, последние загрузки.
  import { api, ApiError } from '../lib/api';
  import { useLive } from '../lib/live.svelte';
  import { fmtDayTime } from '../lib/format';
  import ErrorState from '../components/ErrorState.svelte';
  import EmptyState from '../components/EmptyState.svelte';
  import Icon from '../components/Icon.svelte';
  import Filials from './Filials.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import { dmy, errText, loadState, role, t } from './core.svelte';

  type Row = { day: string; at: string; by: string; total: number; incoming: number; closed: number; written: number; open: number };
  type Info = { canImport: boolean; sync: { on: boolean; at: string | null; error: { ru: string; uz: string } | null }; rows: Row[]; filials: { name: string; regionId: number | null }[]; regions: { id: number; name: string }[] };
  type Report = { baseline: boolean; repeated: number; total: number; added: number; changed: number; incoming: number; closed: number; written: number; open: number; missing: number; p0Open: number; newFilials: string[]; newBrands: string[]; unknownStatuses: Record<string, number> };
  let d: Info | null = $state(null), error: unknown = $state(null);
  let file: File | null = $state(null), report: Report | null = $state(null), busy = $state(false), msg = $state(''), done = $state('');
  let input: HTMLInputElement | undefined = $state();
  const load = () => api.get<Info>('/api/ariza/imports').then((r) => { d = r; error = null; }).catch((e) => { if (!d) error = e; });
  load();
  useLive('ariza', (ev) => { if (ev.type === 'data') void load(); });

  const left = $derived((d?.filials ?? []).filter((f) => !f.regionId));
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
  function take(f?: File) { if (!f || busy) return; file = f; report = null; msg = ''; done = ''; if (input) input.value = ''; void send(false); }
  const FIGURES: { label: () => string; v: (r: Report) => number; flow?: boolean }[] = [
    { label: () => t('Заявок в файле', 'Fayldagi arizalar'), v: (r) => r.total }, { label: () => t('Открыто', 'Ochiq'), v: (r) => r.open }, { label: () => t('Из них P0', 'Shundan P0'), v: (r) => r.p0Open },
    { label: () => t('Поступило', 'Yangi'), v: (r) => r.incoming, flow: true }, { label: () => t('Закрыто', 'Yopilgan'), v: (r) => r.closed, flow: true }, { label: () => 'Списание', v: (r) => r.written, flow: true },
  ];
  const notes = (r: Report) => [
    r.baseline && t('Это первая загрузка: поступившие и закрытые начнут считаться со следующего дня.', 'Bu birinchi yuklash: yangi va yopilganlar ertangi kundan sanaladi.'),
    r.missing && t(`Открытых заявок нет в файле: ${r.missing}. Они останутся в прежнем статусе.`, `Faylda yo‘q ochiq arizalar: ${r.missing}. Ular oldingi holatida qoladi.`),
    r.repeated && t(`Повторов номера в файле: ${r.repeated}. Взята последняя строка.`, `Faylda takrorlangan raqamlar: ${r.repeated}. Oxirgi qatori olindi.`),
    r.newBrands.length && `${t('Новые бренды', 'Yangi brendlar')}: ${r.newBrands.join(', ')}`,
    r.newFilials.length && `${t('Новые филиалы, им нужен регион', 'Yangi filiallar, hudud tanlash kerak')}: ${r.newFilials.join(', ')}`,
    Object.keys(r.unknownStatuses).length && `${t('Незнакомые статусы, считаются открытыми', 'Notanish statuslar, ochiq deb sanaladi')}: ${Object.entries(r.unknownStatuses).map(([s, n]) => `${s} (${n})`).join(', ')}`,
  ].filter(Boolean) as string[];
</script>

{#if error}<ErrorState {error} retry={load} />
{:else if !d}<Skeleton card rows={6} />
{:else}
  <div class="stack">
    {#if !d.canImport}<div class="alert info" role="note">{t('Пока заявки загружаются в дашборд. Здесь загрузка включится после последней копии его данных.', 'Hozircha arizalar dashboardga yuklanadi. Bu yerda yuklash dashboarddan yakuniy ko‘chirishdan keyin yoqiladi.')}</div>{/if}

    <section class="card stack">
      <h2>DCRM</h2>
      {#if !d.sync.on}<p class="muted">{t('Автоматическое обновление не настроено: загружайте файл.', 'Avtomatik yangilash sozlanmagan: fayl yuklang.')}</p>
      {:else if !d.canImport}<p class="muted">{t('Настроено, начнёт работать после последней копии.', 'Sozlangan, yakuniy ko‘chirishdan keyin ishlay boshlaydi.')}</p>
      {:else}
        {#if d.sync.error}<p class="alert" role="alert">{t(d.sync.error.ru, d.sync.error.uz)}</p>{/if}
        <p>{t('Последнее обновление', 'Oxirgi yangilanish')}: <b>{d.sync.at ? fmtDayTime(d.sync.at) : t('ещё не было', 'hali bo‘lmagan')}</b></p>
      {/if}
    </section>

    {#if d.canImport}
      <section class="card stack">
        <ol class="az-stages">{#each [t('Выбор файла', 'Fayl tanlash'), t('Проверка', 'Tekshirish'), t('Подтверждение', 'Tasdiqlash')] as n, i (i)}<li class:now={i + 1 === step} class:done={i + 1 < step}><i>{i + 1 < step ? '✓' : i + 1}</i>{n}</li>{/each}</ol>
        <label class="az-drop" class:over ondragover={(e) => { e.preventDefault(); over = true; }} ondragleave={() => (over = false)} ondrop={(e) => { e.preventDefault(); over = false; take(e.dataTransfer?.files[0]); }}>
          <Icon name="file" /><b>{file ? t('Выбрать другой файл', 'Boshqa fayl tanlash') : t('Перетащите файл сюда', 'Faylni shu yerga sudrab tashlang')}</b><small class="muted">{file ? file.name : t('или нажмите и выберите · .ods, .xlsx', 'yoki bosib tanlang · .ods, .xlsx')}</small>
          <input type="file" class="sr" accept=".xlsx,.ods" disabled={busy} bind:this={input} onchange={(e) => take(e.currentTarget.files?.[0])} /></label>
        <p class="muted small">{t('Сначала покажем, что изменится: до подтверждения ничего не сохраняется. Имя клиента не берётся, телефон хранится только как необратимый код для поиска.', 'Avval nima o‘zgarishi ko‘rsatiladi, tasdiqlamaguningizcha hech narsa saqlanmaydi. Mijoz ismi olinmaydi, telefoni faqat qidiruv uchun qaytarilmas kod bo‘lib saqlanadi.')}</p>
        {#if busy && !report}<p class="muted" role="status">{t('Читаем файл…', 'Fayl o‘qilmoqda…')}</p>{/if}
        {#if msg}<p class="alert" role="alert">{msg}</p>{/if}
        {#if done}<p class="alert ok" role="status">{done}</p>{/if}
        {#if report}
          <dl class="az-figures">{#each FIGURES.filter((f) => !f.flow || !report!.baseline) as f (f.label())}<div><dt>{f.label()}</dt><dd>{f.v(report)}</dd></div>{/each}</dl>
          {#each notes(report) as n (n)}<p class="az-quote">{n}</p>{/each}
          <div class="row wrap"><button class="btn grad" disabled={busy} onclick={() => send(true)}>{busy ? t('Записываем…', 'Yozilmoqda…') : t('Загрузить', 'Yuklash')}</button><button class="btn" disabled={busy} onclick={clear}>{t('Отмена', 'Bekor qilish')}</button></div>
        {/if}
      </section>
    {/if}

    {#if left.length}<Filials filials={left} regions={d.regions} canEdit={d.canImport && role() === 'admin'} saved={load} />{/if}

    <section class="card stack">
      <h2>{t('Последние загрузки', 'Oxirgi yuklashlar')}</h2>
      {#if !d.rows.length}<EmptyState title={t('Загрузок пока нет', 'Hozircha yuklash yo‘q')} hint={t('Они появятся после первой загрузки или переноса.', 'Birinchi yuklash yoki ko‘chirishdan keyin ko‘rinadi.')} />
      {:else}
        <div class="scroll-x"><table class="table az-table">
          <thead><tr><th>{t('День', 'Kun')}</th><th>{t('Кто', 'Kim')}</th><th>{t('Заявок', 'Arizalar')}</th><th>{t('Поступило', 'Yangi')}</th><th>{t('Закрыто', 'Yopilgan')}</th><th>Списание</th><th>{t('Открыто', 'Ochiq')}</th></tr></thead>
          <tbody>{#each d.rows as r (r.at + r.by + r.day)}<tr><td><div>{dmy(r.day)}<span class="az-sub">{fmtDayTime(r.at)}</span></div></td><td>{r.by}</td><td>{r.total}</td><td>{r.incoming}</td><td>{r.closed}</td><td>{r.written}</td><td><b>{r.open}</b></td></tr>{/each}</tbody>
        </table></div>
      {/if}
    </section>
  </div>
{/if}
