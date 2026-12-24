<script lang="ts">
  // «Запросы в работе»: обращения DCRM, которые ещё не стали заявками. Только просмотр; отбор и поиск — на сервере.
  import { api } from '../lib/api';
  import { fmtDateTime } from '../lib/format';
  import ErrorState from '../components/ErrorState.svelte';
  import EmptyState from '../components/EmptyState.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import Copy from './Copy.svelte';
  import { dmy, errText, t } from './core.svelte';

  type Row = { id: string; createdAt: string; clientType: string; group: string; brand: string; model: string; kind: string; status: string; amoProfile: string; amoLead: string; registered: string | null; sold: string | null; converted: boolean; requestId: string | null; closedAt: string | null; cancelled: boolean; description: string; cancelReason: string; comments: { at: string | null; by: string; text: string }[]; client: { name: string; code: string; phones: string[]; address: string } | null };
  type Data = { statuses: string[]; groups: string[]; brands: string[]; total: number; page: number; pages: number; rows: Row[]; canImport: boolean; sync: { on: boolean; at: string | null; error: { ru: string; uz: string } | null } };
  let d: Data | null = $state(null), error: unknown = $state(null), msg = $state(''), done = $state(''), busy = $state(false), seq = 0;
  let f = $state({ q: '', group: '', brand: '', status: '', converted: '', cancelled: '' }), page = $state(0);
  const filtered = $derived(Object.values(f).some(Boolean));
  // ответ на прежний запрос может прийти позже нового: показываем только последний
  async function load() {
    const n = ++seq;
    try { const r = await api.post<Data>('/api/ariza/drafts/list', { ...f, page }); if (n === seq) { d = r; page = r.page; error = null; } }
    catch (e) { if (n === seq && !d) error = e; }
  }
  void load();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const refilter = (wait = 0) => { page = 0; clearTimeout(timer); timer = setTimeout(load, wait); };
  const go = (n: number) => { page = n; void load(); };
  $effect(() => { const i = setInterval(() => { if (!document.hidden) void load(); }, 60_000); return () => { clearInterval(i); clearTimeout(timer); }; });

  async function send(e: Event) {
    const input = e.currentTarget as HTMLInputElement, file = input.files?.[0];
    if (!file) return;
    busy = true; msg = ''; done = '';
    try { const form = new FormData(); form.append('file', file); const r = await api.upload<{ total: number }>('/api/ariza/drafts/import', form); done = t(`Загружено запросов: ${r.total}`, `${r.total} ta so‘rov yuklandi`); await load(); }
    catch (err) { msg = errText(err); } finally { busy = false; input.value = ''; }
  }
</script>

{#snippet pick(key: 'group' | 'brand' | 'status', all: string, list: string[])}
  <select bind:value={f[key]} onchange={() => refilter()} aria-label={all}><option value="">{all}</option>{#each list as v (v)}<option value={v}>{v}</option>{/each}</select>
{/snippet}

{#if error}<ErrorState {error} retry={load} />
{:else if !d}<Skeleton card rows={8} />
{:else}
  {#if d.sync.on && d.canImport && d.sync.error}<div class="alert mb-4" role="alert">{t(`Запросы не обновляются. ${d.sync.error.ru}`, `So‘rovlar yangilanmayapti. ${d.sync.error.uz}`)}</div>{/if}
  <section class="card stack">
    <div class="az-bar">
      <span class="az-count">{d.total}</span>
      <span class="muted">{t('Ещё не заявки: в общий подсчёт не входят', 'Hali ariza emas: umumiy hisobga kirmaydi')}</span>
      {#if d.canImport}<label class="btn sm az-end az-pick">{busy ? t('Загружаем…', 'Yuklanmoqda…') : t('Загрузить файл', 'Fayl yuklash')}<input type="file" class="sr" accept=".xlsx,.ods" disabled={busy} onchange={send} /></label>{/if}
    </div>
    {#if msg}<p class="alert" role="alert">{msg}</p>{/if}{#if done}<p class="alert info" role="status">{done}</p>{/if}
    <div class="az-bar">
      <input type="search" bind:value={f.q} oninput={() => refilter(300)} maxlength="200" placeholder={t('ID, клиент, телефон, адрес', 'ID, mijoz, telefon, manzil')} aria-label={t('Поиск', 'Qidirish')} />
      {@render pick('group', t('Все группы', 'Barcha guruhlar'), d.groups)}
      {@render pick('brand', t('Все бренды', 'Barcha brendlar'), d.brands)}
      {@render pick('status', t('Все статусы', 'Barcha holatlar'), d.statuses)}
      <select bind:value={f.converted} onchange={() => refilter()} aria-label={t('Стал заявкой', 'Arizaga aylangan')}><option value="">{t('Заявка: все', 'Ariza: hammasi')}</option><option value="yes">{t('Стал заявкой', 'Arizaga aylangan')}</option><option value="no">{t('Ещё не заявка', 'Hali ariza emas')}</option></select>
      <select bind:value={f.cancelled} onchange={() => refilter()} aria-label={t('Отмена', 'Bekor qilish')}><option value="">{t('Отмена: все', 'Bekor: hammasi')}</option><option value="yes">{t('Отменён', 'Bekor qilingan')}</option><option value="no">{t('Не отменён', 'Bekor qilinmagan')}</option></select>
    </div>
    {#if !d.rows.length}<EmptyState title={filtered ? t('Ничего не найдено', 'Hech narsa topilmadi') : t('Запросов пока нет', 'Hozircha so‘rov yo‘q')} hint={filtered ? t('Измените фильтры или поиск.', 'Filtr yoki qidiruvni o‘zgartiring.') : ''} />
    {:else}
      <div class="scroll-x"><table class="table az-table az-drafts">
        <thead><tr><th>{t('Запрос', 'So‘rov')}</th><th>{t('Клиент', 'Mijoz')}</th><th>{t('Техника', 'Texnika')}</th><th>{t('Описание', 'Batafsil')}</th><th>{t('Статус', 'Holat')}</th><th>{t('Комментарии', 'Izohlar')}</th></tr></thead>
        <tbody>{#each d.rows as r (r.id)}<tr>
          <td><div><span class="az-id">{r.id}</span><span class="az-sub">{fmtDateTime(r.createdAt)}</span>{#if r.amoProfile || r.amoLead}<span class="az-sub">amoCRM: {[r.amoProfile, r.amoLead].filter(Boolean).join(' · ')}</span>{/if}</div></td>
          <td><div>{#if r.client}{r.client.name || '—'}{#each r.client.phones as p (p)}<span class="az-sub">{p}</span>{/each}<span class="az-sub">{[r.client.address, r.client.code].filter(Boolean).join(' · ')}</span>{:else}<span class="muted">—</span><span class="az-sub">{d.canImport ? t('ещё не пришло из DCRM', 'DCRM’dan hali kelmagan') : t('в копии данных клиента нет', 'nusxada mijoz ma’lumoti yo‘q')}</span>{/if}{#if r.clientType}<span class="az-sub">{r.clientType}</span>{/if}</div></td>
          <td><div>{r.group || '—'}<span class="az-sub">{[r.brand, r.model].filter(Boolean).join(' · ')}</span>{#if r.sold}<span class="az-sub">{t('продан', 'sotilgan')} {dmy(r.sold)}</span>{/if}{#if r.registered}<span class="az-sub">{t('зарегистрирован', 'ro‘yxatdan o‘tgan')} {dmy(r.registered)}</span>{/if}</div></td>
          <td><div>{r.description || '—'}{#if r.kind}<span class="az-sub">{r.kind}</span>{/if}</div></td>
          <td><div>{r.status || '—'}
            {#if r.converted}<span class="az-sub"><span class="az-pill good">{t('Стал заявкой', 'Arizaga aylangan')}</span></span>{#if r.requestId}<span class="az-sub"><Copy text={r.requestId} /></span>{/if}{#if r.closedAt}<span class="az-sub">{fmtDateTime(r.closedAt)}</span>{/if}{/if}
            {#if r.cancelled}<span class="az-sub"><span class="az-pill bad">{t('Отменён', 'Bekor qilingan')}</span></span><span class="az-sub">{r.cancelReason}</span>{/if}</div></td>
          <td><div>{#each r.comments as c, i (i)}<div>{c.text}<span class="az-sub">{[c.by, c.at && fmtDateTime(c.at)].filter(Boolean).join(', ')}</span></div>{:else}<span class="muted">—</span>{/each}</div></td>
        </tr>{/each}</tbody>
      </table></div>
      {#if d.pages > 1}<div class="az-bar"><button class="btn sm" disabled={!d.page} onclick={() => go(page - 1)}>{t('Назад', 'Oldingi')}</button><span>{d.page + 1} / {d.pages}</span><button class="btn sm" disabled={d.page + 1 >= d.pages} onclick={() => go(page + 1)}>{t('Дальше', 'Keyingi')}</button></div>{/if}
    {/if}
  </section>
{/if}
