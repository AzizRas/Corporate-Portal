<script lang="ts">
  import { dtf } from '../lib/dtf';
  import WideScroll from '../components/WideScroll.svelte';
  // История изменений в заявках: загрузки, запчасти, запросы срока, настройки. Записи дашборда и портала — вместе.
  import { api } from '../lib/api';
  import ErrorState from '../components/ErrorState.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import Copy from './Copy.svelte';
  import { addDays, dmy, errText, t } from './core.svelte';
  import { enter } from './motion';
  type Rec = { id: number; at: string; by: string; action: string; details: string };
  let rows: Rec[] = $state.raw([]), meta: { total: number; users: string[]; actions: string[]; today: string } | null = $state.raw(null), error: unknown = $state(null), msg = $state(''), busy = $state(false), seq = 0;
  let f = $state({ q: '', from: '', to: '', user: '', action: '' });
  /** more — продолжение списка. Поздний ответ не затирает новый. */
  async function load(more = false) {
    const mine = ++seq; busy = true;
    try {
      const d = await api.get(`/api/ariza/audit?${new URLSearchParams({ ...f, ...(more && rows.length ? { before: String(rows[rows.length - 1].id) } : {}) })}`);
      if (mine !== seq) return;
      rows = more ? [...rows, ...d.rows] : d.rows; meta = d; error = null; msg = '';
    } catch (e) { if (mine !== seq) return; if (meta) msg = errText(e); else error = e; } finally { if (mine === seq) busy = false; }
  }
  void load();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const typed = () => { clearTimeout(timer); timer = setTimeout(load, 300); };
  $effect(() => () => clearTimeout(timer));
  const back = (n: number) => (n ? addDays(meta!.today, 1 - n) : ''), pick = (n: number) => { f.from = back(n); f.to = n ? meta!.today : ''; void load(); };
  const RANGES = $derived<[number, string][]>([[0, t('Всё время', 'Hammasi')], [1, t('Сегодня', 'Bugun')], [7, t('7 дней', '7 kun')], [30, t('30 дней', '30 kun')]]);
  const RU: Record<string, string> = { 'Fayl yuklandi': 'Загружен файл', 'DCRM bilan yangilandi': 'Обновлено из DCRM', Zapchast: 'Запчасть', Menejer: 'Менеджер', Sozlama: 'Настройка', 'Hisobot 2026': 'Отчёт 2026', 'Muddat so‘rovi': 'Запрос срока', 'Rahbar xaritasi': 'Карта руководителя', Reyting: 'Рейтинг' };
  const TONE: Record<string, string> = { 'Fayl yuklandi': 'a1', 'DCRM bilan yangilandi': 'a1', Zapchast: 'warn', Menejer: 'p0', Sozlama: 'a4', 'Hisobot 2026': 'good' };
  const act = (a: string) => t(RU[a] ?? a, a);
  const dayOf = (at: string) => dtf('en-CA', { timeZone: 'Asia/Tashkent' }).format(new Date(at)), clock = (at: string) => new Date(at).toLocaleTimeString('ru-RU', { timeZone: 'Asia/Tashkent' });
  /** Записи о заявке начинаются с её номера: номер копируется. */
  const split = (d: string): [string, string] => { const m = /^Ariza (\d+)/.exec(d); return m ? [m[1], d.slice(m[0].length)] : ['', d]; };
</script>

{#if error}<ErrorState {error} retry={() => load()} />
{:else if !meta}<Skeleton card rows={8} />
{:else}
  <section class="card stack" use:enter>
    <div class="az-bar">
      <input type="search" maxlength="100" bind:value={f.q} oninput={typed} placeholder={t('Текст или ID заявки', 'Matn yoki ariza ID')} aria-label={t('Текст или ID заявки', 'Matn yoki ariza ID')} />
      {#each RANGES as [n, name] (n)}{@const on = f.from === back(n) && f.to === (n ? meta.today : '')}<button class="chip" class:on aria-pressed={on} onclick={() => pick(n)}>{name}</button>{/each}
      <label class="row">{t('С', 'Dan')} <input type="date" data-range="from" data-past bind:value={f.from} onchange={() => load()} /></label><label class="row">{t('По', 'Gacha')} <input type="date" data-range="to" data-past bind:value={f.to} onchange={() => load()} /></label>
      <select bind:value={f.user} onchange={() => load()} aria-label={t('Сотрудник', 'Xodim')}><option value="">{t('Все пользователи', 'Barcha foydalanuvchilar')}</option>{#each meta.users as u (u)}<option>{u}</option>{/each}</select>
      <select bind:value={f.action} onchange={() => load()} aria-label={t('Действие', 'Amal')}><option value="">{t('Все действия', 'Barcha amallar')}</option>{#each meta.actions as a (a)}<option value={a}>{act(a)}</option>{/each}</select>
      {#if Object.values(f).some(Boolean)}<button class="btn sm" onclick={() => { f = { q: '', from: '', to: '', user: '', action: '' }; void load(); }}>{t('Сбросить', 'Tozalash')}</button>{/if}
    </div>
    {#if msg}<p class="alert" role="alert">{msg}</p>{/if}
    <p><b>{t(`Записей: ${meta.total}`, `${meta.total} ta yozuv`)}{rows.length < meta.total ? t(` · показано ${rows.length}`, ` · ${rows.length} tasi ko‘rsatildi`) : ''}</b></p>
    <WideScroll><table class="table az-hist"><thead><tr><th>{t('Время', 'Vaqt')}</th><th>{t('Кто', 'Kim')}</th><th>{t('Действие', 'Amal')}</th><th>{t('Подробности', 'Tafsilot')}</th></tr></thead>
      <tbody>{#each rows as r, i (r.id)}{@const d = dayOf(r.at)}{@const [id, rest] = split(r.details)}
        {#if !i || dayOf(rows[i - 1].at) !== d}<tr><th colspan="4">{dmy(d)}{d === meta.today ? t(' · сегодня', ' · bugun') : ''}</th></tr>{/if}
        <tr><td>{clock(r.at)}</td><td><b>{r.by}</b></td><td><span class="az-pill {TONE[r.action] ?? ''}">{act(r.action)}</span></td><td class="az-wrap">{#if id}{t('Заявка', 'Ariza')} <Copy text={id} />{/if}{rest}</td></tr>
      {:else}<tr><td colspan="4" class="muted">{t('Ничего не найдено', 'Hech narsa topilmadi')}</td></tr>{/each}</tbody></table></WideScroll>
    {#if rows.length < meta.total}<div><button class="btn" disabled={busy} onclick={() => load(true)}>{t('Показать ещё', 'Yana ko‘rsatish')}</button></div>{/if}
  </section>
{/if}
