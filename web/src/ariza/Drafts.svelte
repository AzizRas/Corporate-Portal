<script lang="ts">
  // «Запросы в работе»: обращения DCRM, которые ещё не стали заявками. Только просмотр; отбор и поиск — на сервере.
  import { untrack } from 'svelte';
  import { api } from '../lib/api';
  import { fmtDateTime } from '../lib/format';
  import ErrorState from '../components/ErrorState.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import WideScroll from '../components/WideScroll.svelte';
  import { esc } from '../lib/esc';
  import Copy from './Copy.svelte';
  import { dmy, errText, many, t } from './core.svelte';
  import { enter } from './motion';

  type Row = { id: string; createdAt: string; clientType: string; group: string; brand: string; model: string; kind: string; status: string; amoProfile: string; amoLead: string; registered: string | null; sold: string | null; converted: boolean; requestId: string | null; closedAt: string | null; cancelled: boolean; description: string; cancelReason: string; comments: { at: string | null; by: string; text: string }[]; client: { name: string; code: string; phones: string[]; address: string } | null };
  type Data = { statuses: string[]; groups: string[]; brands: string[]; total: number; page: number; pages: number; rows: Row[]; canImport: boolean; sync: { on: boolean; at: string | null; error: { ru: string; uz: string } | null } };
  let d: Data | null = $state(null), error: unknown = $state(null), msg = $state(''), done = $state(''), busy = $state(false), seq = 0;
  /** focus — номер, с которым пришли из общего поиска. */
  let { focus = '' }: { focus?: string } = $props();
  let f = $state({ q: untrack(() => focus), group: '', brand: '', status: '', converted: '', cancelled: '' }), page = $state(0);
  const HEAD = $derived(['ID', t('Дата', 'Sana'), t('Клиент', 'Mijoz'), t('Телефон клиента', 'Mijoz telefon raqami'), t('Тип клиента', 'Mijoz turi'), t('Адрес', 'Manzil'), t('Группа', 'Guruh'), t('Бренд', 'Brend'), t('Модель', 'Model'), t('Дата продажи', 'Sotish sanasi'), t('Тип услуги', 'Xizmat turi'), t('Подробности', 'Batafsil'), t('Статус', 'Holat'), t('Конвертация', 'Konvertatsiya'), t('Отмена', 'Bekor qilish'), 'amoCRM', t('Комментарии', 'Izohlar')]);
  const HIDDEN = $derived(d?.canImport ? t('Ещё не получено заново из DCRM', 'DCRM’dan qayta olinmagan') : t('В копии данных клиента нет', 'Nusxada mijoz ma’lumoti yo‘q'));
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

  // «На весь экран»: меню и шапка скрыты, таблица занимает окно; выбор помнит браузер. Столбцы — всегда как в DCRM.
  let wide = $state(false);
  try { wide = localStorage.getItem('ariza-drafts-wide') === '1'; } catch { /* приватный режим */ }
  function setWide(on: boolean) { wide = on; try { localStorage.setItem('ariza-drafts-wide', on ? '1' : '0'); } catch { /* приватный режим */ } }
  // на телефоне таблица и так во всю ширину: вид работает только на большом экране
  let big = $state(matchMedia('(min-width: 881px)').matches);
  $effect(() => { const m = matchMedia('(min-width: 881px)'), on = () => (big = m.matches); m.addEventListener('change', on); return () => m.removeEventListener('change', on); });
  const full = $derived(wide && big);
  const escFull = (node: HTMLElement) => esc(node, () => setWide(false));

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
{#snippet lines(parts: (string | null | undefined | false)[])}{@const list = parts.filter(Boolean)}<div>{#each list as p, i (i)}{#if i}<span class="az-sub">{p}</span>{:else}{p}{/if}{:else}<span class="muted">—</span>{/each}</div>{/snippet}

{#if error}<ErrorState {error} retry={load} />
{:else if !d}<Skeleton card rows={8} />
{:else}
  {#if d.sync.on && d.canImport && d.sync.error}<div class="alert mb-4" role="alert">{t(`Не обновлено из DCRM: ${d.sync.error.ru}`, `DCRM’dan yangilanmadi: ${d.sync.error.uz}`)}</div>{/if}
  <section class="card stack" class:az-full={full} use:enter>
    <div class="az-bar">
      <input type="search" bind:value={f.q} oninput={() => refilter(300)} maxlength="200" placeholder={t('ID, клиент, телефон, адрес…', 'ID, mijoz, telefon, manzil…')} aria-label={t('Поиск', 'Qidirish')} />
      {@render pick('group', t('Все группы', 'Barcha guruhlar'), d.groups)}
      {@render pick('brand', t('Все бренды', 'Barcha brendlar'), d.brands)}
      {@render pick('status', t('Все статусы', 'Barcha holatlar'), d.statuses)}
      <select bind:value={f.converted} onchange={() => refilter()} aria-label={t('Конвертация', 'Konvertatsiya')}><option value="">{t('Конвертация: все', 'Konvertatsiya: hammasi')}</option><option value="yes">{t('Конвертирован', 'Konvertatsiya qilingan')}</option><option value="no">{t('Не конвертирован', 'Konvertatsiya qilinmagan')}</option></select>
      <select bind:value={f.cancelled} onchange={() => refilter()} aria-label={t('Отмена', 'Bekor qilish')}><option value="">{t('Отмена: все', 'Bekor qilish: hammasi')}</option><option value="yes">{t('Отменён', 'Bekor qilingan')}</option><option value="no">{t('Не отменён', 'Bekor qilinmagan')}</option></select>
      <label class="btn az-pick" class:off={!d.canImport} title={d.canImport ? '' : t('Загрузка откроется после последней копии дашборда', 'Yuklash dashboarddan yakuniy ko‘chirishdan keyin ochiladi')}>{busy ? t('Загружаем…', 'Yuklanmoqda…') : t('Загрузить файл', 'Fayl yuklash')}<input type="file" class="sr" accept=".xlsx,.ods" disabled={busy || !d.canImport} onchange={send} /></label>
    </div>
    {#if msg}<p class="alert" role="alert">{msg}</p>{/if}{#if done}<p class="alert info" role="status">{done}</p>{/if}
    <div class="az-bar"><b>{many(d.total, 'запрос', 'запроса', 'запросов', 'ta so‘rov')}</b>
      {#if big}<button class="btn sm az-end" aria-pressed={full} onclick={() => setWide(!full)}>{full ? t('Свернуть (Esc)', 'Kichraytirish (Esc)') : t('На весь экран', 'Keng ko‘rinish')}</button>{/if}
      {#if full}<span hidden use:escFull></span>{/if}
    </div>
    <WideScroll label={t('Запросы в работе', 'Jarayondagi so‘rovlar')} {full}><table class="table az-drafts">
      <thead><tr>{#each HEAD as h (h)}<th>{h}</th>{/each}</tr></thead>
      <tbody>{#each d.rows as r (r.id)}<tr>
        <td><b>{r.id}</b></td><td>{fmtDateTime(r.createdAt)}</td>
        {#if r.client}<td class="w">{@render lines([r.client.name, r.client.code])}</td><td>{@render lines([...new Set(r.client.phones)])}</td>{:else}<td class="w muted">{HIDDEN}</td><td class="muted">{HIDDEN}</td>{/if}
        <td>{@render lines([r.clientType])}</td>
        {#if r.client}<td class="w">{@render lines([r.client.address])}</td>{:else}<td class="w muted">{HIDDEN}</td>{/if}
        <td>{@render lines([r.group])}</td><td>{@render lines([r.brand])}</td><td>{@render lines([r.model])}</td>
        <td>{@render lines([r.sold && dmy(r.sold), r.registered && t(`Зарегистрирован ${dmy(r.registered)}`, `Ro‘yxatdan o‘tgan ${dmy(r.registered)}`)])}</td>
        <td>{@render lines([r.kind])}</td><td class="w">{@render lines([r.description])}</td><td>{@render lines([r.status])}</td>
        <td><div>{r.converted ? t('Конвертирован', 'Konvertatsiya qilingan') : t('Не конвертирован', 'Konvertatsiya qilinmagan')}{#if r.requestId}<span class="az-sub">{t('Заявка', 'Ariza')} <Copy text={r.requestId} /></span>{/if}{#if r.closedAt}<span class="az-sub">{fmtDateTime(r.closedAt)}</span>{/if}</div></td>
        <td>{@render lines([r.cancelled ? t('Отменён', 'Bekor qilingan') : t('Не отменён', 'Bekor qilinmagan'), r.cancelReason])}</td>
        <td>{@render lines([r.amoProfile, r.amoLead])}</td>
        <td class="w"><div>{#each r.comments as c, i (i)}<div>{c.text}{#if c.by || c.at}&nbsp;<span class="muted">— {[c.by, c.at && fmtDateTime(c.at)].filter(Boolean).join(', ')}</span>{/if}</div>{:else}<span class="muted">—</span>{/each}</div></td>
      </tr>{:else}<tr><td colspan={HEAD.length} class="muted">{t('Запросов нет', 'So‘rov yo‘q')}</td></tr>{/each}</tbody>
    </table></WideScroll>
    {#if d.pages > 1}<div class="az-bar"><button class="btn sm" disabled={!d.page} onclick={() => go(page - 1)}>{t('Назад', 'Oldingi')}</button><span>{d.page + 1} / {d.pages}</span><button class="btn sm" disabled={d.page + 1 >= d.pages} onclick={() => go(page + 1)}>{t('Далее', 'Keyingi')}</button></div>{/if}
  </section>
{/if}
