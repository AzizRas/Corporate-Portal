<script lang="ts">
  // «Загрузка»: состояние обмена с DCRM, файл с предпросмотром, регионы филиалов, последние загрузки.
  import { api, ApiError } from '../lib/api';
  import { useLive } from '../lib/live.svelte';
  import { fmtDayTime } from '../lib/format';
  import ErrorState from '../components/ErrorState.svelte';
  import EmptyState from '../components/EmptyState.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import { dmy, errText, loadState, role, t } from './core.svelte';

  type Row = { day: string; at: string; by: string; total: number; incoming: number; closed: number; written: number; open: number };
  type Info = { canImport: boolean; sync: { on: boolean; at: string | null; error: { ru: string; uz: string } | null }; rows: Row[]; filials: { name: string; regionId: number | null }[]; regions: { id: number; name: string }[] };
  type Report = { baseline: boolean; repeated: number; total: number; added: number; changed: number; incoming: number; closed: number; written: number; open: number; missing: number; p0Open: number; newFilials: string[]; newBrands: string[]; unknownStatuses: Record<string, number> };
  let d: Info | null = $state(null), error: unknown = $state(null);
  let file: File | null = $state(null), report: Report | null = $state(null), busy = $state(false), msg = $state(''), done = $state(''), all = $state(false), saving = $state(''), filialMsg = $state('');
  let input: HTMLInputElement | undefined = $state();
  const load = () => api.get<Info>('/api/ariza/imports').then((r) => { d = r; error = null; }).catch((e) => { if (!d) error = e; });
  load();
  useLive('ariza', (ev) => { if (ev.type === 'data') void load(); });

  const left = $derived((d?.filials ?? []).filter((f) => !f.regionId)), filials = $derived(all ? d?.filials ?? [] : left);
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
  function choose(e: Event) { file = (e.currentTarget as HTMLInputElement).files?.[0] ?? null; report = null; msg = ''; done = ''; if (input) input.value = ''; if (file) void send(false); }
  async function setRegion(name: string, value: string) {
    if (!value) return;
    saving = name; filialMsg = '';
    try { await api.put('/api/ariza/filials', { name, regionId: Number(value) }); await load(); } catch (e) { filialMsg = errText(e); await load(); } finally { saving = ''; }
  }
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
        <h2>{t('Файл из DCRM', 'DCRM fayli')}</h2>
        <p class="muted">{t('Выгрузка .xlsx или .ods. Сначала покажем, что изменится, — запишется только после подтверждения.', '.xlsx yoki .ods fayl. Avval nima o‘zgarishi ko‘rsatiladi, tasdiqlaganingizdan keyin yoziladi.')}</p>
        <input type="file" accept=".xlsx,.ods" hidden bind:this={input} onchange={choose} />
        <div class="row wrap"><button class="btn" disabled={busy} onclick={() => input?.click()}>{t('Выбрать файл', 'Fayl tanlash')}</button>{#if file}<span class="muted">{file.name}</span>{/if}</div>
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

    {#if d.filials.length}
      <section class="card stack">
        <div class="az-bar"><h2>{t('Филиалы и регионы', 'Filiallar va hududlar')}</h2><button class="chip az-end" class:on={all} aria-pressed={all} onclick={() => (all = !all)}>{t('Показать все', 'Hammasini ko‘rsatish')} · {d.filials.length}</button></div>
        {#if left.length}<p class="alert" role="status">{t(`Без региона: ${left.length}. Заявки этих филиалов не видит ни один региональный менеджер.`, `Hududsiz: ${left.length}. Bu filiallar arizalarini birorta region menejer ko‘rmaydi.`)}</p>
        {:else if !all}<p class="muted">{t('У всех филиалов есть регион.', 'Barcha filiallarga hudud tanlangan.')}</p>{/if}
        {#if filialMsg}<p class="alert" role="alert">{filialMsg}</p>{/if}
        {#if filials.length}
          <div class="scroll-x"><table class="table az-table"><thead><tr><th>{t('Филиал', 'Filial')}</th><th>{t('Регион', 'Hudud')}</th></tr></thead>
            <tbody>{#each filials as f (f.name)}<tr><td>{f.name}</td><td>{#if role() === 'admin' && d.canImport}<select value={String(f.regionId ?? '')} disabled={saving === f.name} aria-label={`${t('Регион филиала', 'Filial hududi')} ${f.name}`} onchange={(e) => setRegion(f.name, e.currentTarget.value)}>{#if !f.regionId}<option value="">{t('Не выбран', 'Tanlanmagan')}</option>{/if}{#each d.regions as r (r.id)}<option value={String(r.id)}>{r.name}</option>{/each}</select>
              {:else}{d.regions.find((r) => r.id === f.regionId)?.name ?? t('Без региона', 'Hududsiz')}{/if}</td></tr>{/each}</tbody></table></div>
        {/if}
      </section>
    {/if}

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
