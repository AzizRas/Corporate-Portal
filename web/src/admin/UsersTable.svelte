<script lang="ts">
  import WideScroll from '../components/WideScroll.svelte';
  // Список «Кадров»: вкладки по статусу, поиск, фильтры, сортировка. Нажатие на строку открывает карточку, остальное — в меню «⋮».
  // Удаления здесь нет намеренно: оно необратимо и живёт в карточке уволенного или служебной записи. Логика — users-list.ts.
  import type { Snippet } from 'svelte';
  import { app } from '../lib/state.svelte';
  import { fmtDate } from '../lib/format';
  import { fitMenu } from '../lib/fit';
  import { roleLabel } from '../lib/w18n';
  import Avatar from '../components/Avatar.svelte';
  import Icon from '../components/Icon.svelte';
  import Segmented from '../components/Segmented.svelte';
  import EmptyState from '../components/EmptyState.svelte';
  import ErrorState from '../components/ErrorState.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import type { Positions } from '../lib/positions';
  import { ISSUES, issuesOf, type Issue, TABS, countTabs, defaultView, filterRows, inTab, positionsOf, readView, sortRows, writeView, type Sort, type Tab } from './users-list';

  export type RowAct = 'edit' | 'transfer' | 'reset' | 'dismiss' | 'restore';
  type Item = { label: string; bad?: boolean; run: () => void };
  let { users, nodes, place, manager, loading, error, retry, canManage, pos, onopen, onact, onbulk, onexport, tools, actions, side }: {
    users: any[]; nodes: any[]; place: (u: any) => string; manager: (id: number | null) => string; loading: boolean; error: unknown; retry: () => void; canManage: boolean; pos: Positions;
    onopen: (u: any) => void; onact: (a: RowAct, u: any) => void;
    onbulk: (kind: 'transfer' | 'hours', people: any[], places: { id: number; label: string }[]) => void; onexport: (ids: number[]) => void; tools: Item[]; actions?: Snippet; side?: Snippet<[any]>;
  } = $props();
  const uz = $derived(app.lang === 'uz');
  const t = (ru: string, z: string) => (uz ? z : ru);

  const fromUrl = () => readView(location.hash.split('?')[1] ?? '');
  let v = $state(fromUrl());
  // вид живёт в адресе; replaceState не создаёт записей в истории на каждую букву поиска
  $effect(() => {
    const qs = writeView(v), next = `#/admin/users${qs ? `?${qs}` : ''}`;
    if (/^#\/admin\/users(\?|$)/.test(location.hash) && location.hash !== next) history.replaceState(history.state, '', next);
  });
  const onhash = () => { if (/^#\/admin\/users(\?|$)/.test(location.hash)) v = fromUrl(); };

  const today = new Date().toLocaleDateString('sv-SE');
  const issues = $derived(new Map<number, Issue[]>(users.map((u) => [u.id, issuesOf(u, today, pos)])));
  const base = $derived(filterRows(users, v, nodes));
  const hit = (u: any, i: '' | 'any' | Issue) => !i || (i === 'any' ? !!issues.get(u.id)!.length : issues.get(u.id)!.includes(i));
  const found = $derived(base.filter((u) => hit(u, v.issue)));
  // числа в списке «Требуют внимания» — по текущей вкладке: сколько строк покажет выбор
  const issueCount = $derived(Object.fromEntries((['any', ...ISSUES] as const).map((i) => [i, base.filter((u) => inTab(u, v.tab) && hit(u, i)).length])) as Record<'any' | Issue, number>);
  const ISSUE: Record<Issue, () => string> = {
    position: () => t('должность', 'lavozim'), place: () => t('нет подразделения', 'bo‘linmasi yo‘q'), manager: () => t('нет руководителя', 'rahbari yo‘q'),
    mentor: () => t('нет наставника', 'murabbiyi yo‘q'), probation: () => t('решить по испытательному', 'sinov muddati qarori'), phone: () => t('нет телефона', 'telefoni yo‘q'),
  };
  const counts = $derived(countTabs(found));
  const total = $derived(countTabs(users));
  const shown = $derived(sortRows(found.filter((u) => inTab(u, v.tab)), v, place));
  const positions = $derived(positionsOf(users));
  const roles = $derived([...new Set<string>(users.flatMap((u) => u.roles))].filter((r) => r !== 'employee').sort((a, b) => roleLabel(a).localeCompare(roleLabel(b), 'ru')));
  const places = $derived(nodes.filter((n) => n.kind !== 'root' && !n.archived).map((n) => ({ id: n.id as number, label: place({ node_id: n.id }) })).sort((a, b) => a.label.localeCompare(b.label, 'ru')));
  const filtered = $derived(!!(v.q.trim() || v.node || v.pos || v.role || v.issue));
  const TAB: Record<Tab, () => string> = {
    active: () => t('Работают', 'Faol'), intern: () => t('Стажёры', 'Stajyorlar'), probation: () => t('Испытательный срок', 'Sinov muddatida'),
    retraining: () => t('Повторное обучение', 'Qayta o‘qishda'), dismissed: () => t('Уволенные', 'Bo‘shatilganlar'), system: () => t('Служебные', 'Xizmat hisoblari'),
  };
  // повторное обучение бывает редко: пустую вкладку не показываем
  const tabs = $derived(TABS.filter((x) => x !== 'retraining' || total.retraining || v.tab === x).map((id) => ({ id, label: loading || error ? TAB[id]() : `${TAB[id]()} ${counts[id]}` })));
  const elsewhere = $derived(filtered ? TABS.filter((x) => x !== v.tab && counts[x]) : []);
  function clear() { v = { ...defaultView(), tab: v.tab, sort: v.sort, desc: v.desc }; }
  function sortBy(s: Sort) { if (v.sort === s) v.desc = !v.desc; else { v.sort = s; v.desc = false; } }
  const aria = (s: Sort) => (v.sort === s ? (v.desc ? 'descending' : 'ascending') : 'none');

  function status(u: any): { text: string; tone: string } {
    if (!u.active) return { text: u.is_system ? t('отключена', 'o‘chirilgan') : t('уволен', 'bo‘shatilgan'), tone: 'bad' };
    if (u.is_system) return { text: t('служебная', 'xizmat hisobi'), tone: '' };
    if (u.employment === 'intern') return { text: t('стажёр', 'stajyor'), tone: 'warn' };
    if (u.employment === 'retraining') return { text: t('повторное обучение', 'qayta o‘qishda'), tone: 'warn' };
    return { text: t('штат', 'shtat'), tone: 'ok' };
  }

  /* ---- выделение: действуют только видимые строки — скрытый фильтром человек под действие не попадёт ---- */
  let sel: Set<number> = $state(new Set());
  const picked = $derived(shown.filter((u) => sel.has(u.id)));
  const working = $derived(v.tab !== 'dismissed' && v.tab !== 'system');
  function pick(id: number, on: boolean) { const s = new Set(sel); if (on) s.add(id); else s.delete(id); sel = s; }
  const pickAll = (on: boolean) => (sel = on ? new Set(shown.map((u) => u.id)) : new Set());
  const allTools = $derived<Item[]>([...(shown.length && !loading && !error ? [{ label: t(`Скачать список в Excel (${shown.length})`, `Ro‘yxatni Excelga yuklash (${shown.length})`), run: () => onexport(shown.map((u) => u.id)) }] : []), ...tools]);

  /* ---- меню: одно на страницу, fixed — иначе его обрезала бы прокрутка таблицы ---- */
  let menu: null | { key: string; top: number; right: number; items: Item[]; from: HTMLElement } = $state(null);
  function toggle(e: MouseEvent, key: string, items: Item[]) {
    e.stopPropagation();
    if (menu?.key === key) { menu = null; return; }
    const from = e.currentTarget as HTMLElement, r = from.getBoundingClientRect();
    menu = { key, top: r.bottom + 4, right: document.documentElement.clientWidth - r.right, items, from };
  }
  function close(back = false) { if (back) menu?.from.focus(); menu = null; }
  function menuKeys(el: HTMLElement) {
    el.showPopover?.();   // верхний слой: плавающая «Спросить ИИ» не закрывает нижние пункты
    const items = () => [...el.querySelectorAll<HTMLElement>('[role=menuitem]')];
    items()[0]?.focus({ preventScroll: true });
    const key = (e: KeyboardEvent) => {
      const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
      if (e.key === 'Tab') close(true);
      if (!step) return;
      e.preventDefault();
      const all = items(), i = all.indexOf(document.activeElement as HTMLElement);
      all[(i + step + all.length) % all.length]?.focus();
    };
    el.addEventListener('keydown', key);
    return { destroy: () => el.removeEventListener('keydown', key) };
  }
  function rowItems(u: any): Item[] {
    const on = (a: RowAct) => () => onact(a, u), self = u.id === app.user?.id;
    const out: Item[] = [{ label: t('Править', 'Tahrirlash'), run: on('edit') }];
    if (u.active && !u.is_system) out.push({ label: t('Перевести…', 'Ko‘chirish…'), run: on('transfer') });
    if (u.active && !self) out.push({ label: t('Сбросить пароль…', 'Parolni tiklash…'), run: on('reset') });
    if (canManage && !u.is_system && !self) out.push(u.active ? { label: t('Уволить…', 'Bo‘shatish…'), bad: true, run: on('dismiss') } : { label: t('Восстановить…', 'Tiklash…'), run: on('restore') });
    return out;
  }
  // строка целиком — цель для мыши; с клавиатуры то же делает кнопка с именем. Выделение текста мышью карточку не открывает
  // широкий экран: карточка выбранного сотрудника стоит справа от списка; уже — открывается окном, как раньше
  const mq = matchMedia('(min-width: 1360px)');
  let wide = $state(mq.matches), curId: number | null = $state(null);
  $effect(() => { const f = () => (wide = mq.matches); mq.addEventListener('change', f); return () => mq.removeEventListener('change', f); });
  const cur = $derived(wide && side ? (shown.find((u) => u.id === curId) ?? shown[0]) : null);
  const open = (u: any) => { if (wide && side) curId = u.id; else onopen(u); };
  function rowClick(e: MouseEvent, u: any) {
    if ((e.target as HTMLElement).closest('button, a, input, label') || getSelection()?.toString()) return;
    open(u);
  }
</script>

<svelte:window onhashchange={onhash} onclick={() => close()} onresize={() => close()} onkeydown={(e) => e.key === 'Escape' && close(true)} />
<svelte:document onscrollcapture={() => close()} />

<div class="ul-tabs"><div class="ul-seg"><Segmented options={tabs} value={v.tab} onchange={(id) => (v.tab = id as Tab)} label={t('Статус сотрудников', 'Xodimlar holati')} /></div>
  {#if !loading && !error && (issueCount.any || v.issue)}
    <select class="ul-issue" class:on={!!v.issue} aria-label={t('Требуют внимания', 'E’tibor kerak')} bind:value={v.issue}>
      <option value="">{v.issue ? t('Все сотрудники', 'Barcha xodimlar') : `${t('Требуют внимания', 'E’tibor kerak')}: ${issueCount.any}`}</option>
      <option value="any">{t('Любая причина', 'Har qanday sabab')} ({issueCount.any})</option>
      {#each ISSUES.filter((i) => issueCount[i] || v.issue === i) as i (i)}<option value={i}>{ISSUE[i]()} ({issueCount[i]})</option>{/each}
    </select>
  {/if}
  <span class="ul-end">
    {#if allTools.length}<button type="button" class="btn ul-dots" aria-label={t('Ещё действия', 'Boshqa amallar')} title={t('Ещё действия', 'Boshqa amallar')} aria-haspopup="menu" aria-expanded={menu?.key === 'tools'} onclick={(e) => toggle(e, 'tools', allTools)}><Icon name="dots-v" /></button>{/if}
    {@render actions?.()}
  </span>
</div>

<div class="ul-two" class:has={!!cur && !error && !loading}>
<div class="card ul-card" class:picking={picked.length > 0}>
<div class="ul-bar">
  <input class="ul-q" type="search" placeholder={t('ФИО, телефон, логин, должность', 'F.I.Sh., telefon, login, lavozim')} aria-label={t('Поиск', 'Qidiruv')} bind:value={v.q} />
  <select aria-label={t('Подразделение', 'Bo‘linma')} bind:value={v.node}><option value={null}>{t('Все подразделения', 'Barcha bo‘linmalar')}</option>{#each places as p (p.id)}<option value={p.id}>{p.label}</option>{/each}</select>
  <select aria-label={t('Должность', 'Lavozim')} bind:value={v.pos}><option value="">{t('Все должности', 'Barcha lavozimlar')}</option>{#each positions as p (p.key)}<option value={p.key}>{p.label}</option>{/each}</select>
  <select aria-label={t('Роль', 'Rol')} bind:value={v.role}><option value="">{t('Все роли', 'Barcha rollar')}</option>{#each roles as r (r)}<option value={r}>{roleLabel(r)}</option>{/each}</select>
  {#if filtered}<button type="button" class="btn sm" onclick={clear}>{t('Сбросить', 'Tozalash')}</button>{/if}
</div>

{#if error}<ErrorState {error} {retry} />
{:else if loading}<Skeleton rows={8} />
{:else if !shown.length}
  <EmptyState title={filtered ? t('Никого не нашли', 'Hech kim topilmadi') : t('Здесь пока никого нет', 'Bu yerda hozircha hech kim yo‘q')}
    hint={elsewhere.length ? t('Есть совпадения на других вкладках.', 'Boshqa bo‘limlarda mos natijalar bor.') : filtered ? t('Проверьте написание или сбросьте фильтры.', 'Yozilishini tekshiring yoki filtrlarni tozalang.') : ''}>
    {#if filtered}<div class="row wrap">{#each elsewhere as x}<button type="button" class="btn sm" onclick={() => (v.tab = x)}>{TAB[x]()} · {counts[x]}</button>{/each}
      <button type="button" class="btn sm" onclick={clear}>{t('Сбросить фильтры', 'Filtrlarni tozalash')}</button></div>{/if}
  </EmptyState>
{:else}
  <WideScroll>
    <table class="table ul">
      <thead><tr>
        <th class="ul-ck"><input type="checkbox" aria-label={t('Выбрать всех в списке', 'Ro‘yxatdagi hammani tanlash')} checked={picked.length === shown.length} indeterminate={picked.length > 0 && picked.length < shown.length} onchange={(e) => pickAll(e.currentTarget.checked)} /></th>
        <!-- имя и должность в одной колонке, сортировать можно по каждому -->
        <th class="ul-two-s" aria-sort={aria(v.sort === 'position' ? 'position' : 'name')}>{#each [['name', t('Сотрудник', 'Xodim')], ['position', t('Должность', 'Lavozim')]] as [s, label]}<button type="button" class:cur={v.sort === s} onclick={() => sortBy(s as Sort)}>{label}</button>{/each}</th>
        <th aria-sort={aria('node')}><button type="button" onclick={() => sortBy('node')}>{t('Подразделение', 'Bo‘linma')}</button></th>
        <th>{t('Статус', 'Holat')}</th>
        <th aria-sort={aria('hired')}><button type="button" onclick={() => sortBy('hired')}>{t('Принят', 'Qabul qilingan')}</button></th>
        <th></th>
      </tr></thead>
      <tbody>
        {#each shown as u (u.id)}
          {@const st = status(u)}
          {@const extra = u.roles.filter((r: string) => r !== 'employee' && r !== 'newbie')}
          <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
          <tr class:on={sel.has(u.id)} class:cur={cur?.id === u.id} onclick={(e) => rowClick(e, u)}>
            <td class="ul-ck"><label><input type="checkbox" aria-label={`${t('Выбрать', 'Tanlash')}: ${u.name}`} checked={sel.has(u.id)} onchange={(e) => pick(u.id, e.currentTarget.checked)} /></label></td>
            <td><button type="button" class="ul-who" onclick={() => open(u)}><Avatar u={{ id: u.id, name: u.name, avatar_v: u.avatar_v }} size={36} />
              <span><b>{u.name}</b><span class="ul-sub"><span class="muted xs">{u.position || u.login}</span>{#each extra as r}<i>{roleLabel(r)}</i>{/each}</span>{#if v.issue}<span class="ul-iss xs">{issues.get(u.id)!.map((i) => ISSUE[i]()).join(', ')}</span>{/if}</span></button></td>
            <td><span class="ul-place">{place(u) || '—'}{#if u.manager_id}<span class="muted xs">{manager(u.manager_id)}</span>{/if}</span></td>
            <td><span class="pk-pill {st.tone}">{st.text}</span></td>
            <td class="ul-date">{u.hired_at ? fmtDate(u.hired_at) : '—'}</td>
            <td class="ul-act"><button type="button" class="ul-dots ul-row-dots" aria-label={`${t('Действия', 'Amallar')}: ${u.name}`} title={t('Действия', 'Amallar')} aria-haspopup="menu" aria-expanded={menu?.key === `u${u.id}`} onclick={(e) => toggle(e, `u${u.id}`, rowItems(u))}><Icon name="dots-v" /></button></td>
          </tr>
        {/each}
      </tbody>
    </table>
  </WideScroll>
{/if}
</div>
{#if cur && side && !error && !loading}{#key cur.id}{@render side(cur)}{/key}{/if}
</div>

{#if picked.length}
  <div class="ul-bulk" role="region" aria-label={t('Действия с выбранными', 'Tanlanganlar bilan amallar')}>
    <b>{t('Выбрано', 'Tanlandi')}: {picked.length}</b>
    {#if working}<button type="button" class="btn sm" onclick={() => onbulk('transfer', picked, places)}>{t('Перевести…', 'Ko‘chirish…')}</button>
      <button type="button" class="btn sm" onclick={() => onbulk('hours', picked, places)}>{t('Сменить часы…', 'Soatlarni o‘zgartirish…')}</button>{/if}
    <button type="button" class="btn sm" onclick={() => onexport(picked.map((u) => u.id))}>Excel</button>
    <button type="button" class="ul-dots ul-row-dots" aria-label={t('Снять выделение', 'Tanlovni bekor qilish')} title={t('Снять выделение', 'Tanlovni bekor qilish')} onclick={() => pickAll(false)}><Icon name="close" /></button>
  </div>
{/if}

{#if menu}
  {#key menu.key}
    <div class="ul-menu" role="menu" tabindex="-1" popover="manual" style:top={`${menu.top}px`} style:right={`${menu.right}px`} use:menuKeys use:fitMenu>
      {#each menu.items as it}<button type="button" role="menuitem" class:bad={it.bad} onclick={() => { close(true); it.run(); }}>{it.label}</button>{/each}
    </div>
  {/key}
{/if}

<style>
  .ul-tabs { display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-2); margin-bottom: var(--sp-3); }
  .ul-seg { min-width: 0; max-width: 100%; }
  .ul-issue { width: auto; max-width: 100%; margin-left: auto; } .ul-issue.on { border-color: var(--warning); }
  .ul-iss { color: var(--warning); }
  .ul-bar { display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-2); padding: 18px 20px; }
  .ul-q { flex: 2 1 190px; width: auto; }
  .ul-bar select { flex: 1 1 120px; width: auto; min-width: 0; text-overflow: ellipsis; }
  .ul-end { display: flex; gap: var(--sp-2); margin-left: auto; }
  .ul-dots { display: inline-grid; place-items: center; padding: 0; min-width: 40px; min-height: 40px; }
  .ul-dots :global(svg) { width: 20px; height: 20px; fill: none; stroke: currentColor; stroke-width: 2.6; stroke-linecap: round; }
  .ul-two { display: grid; grid-template-columns: minmax(0, 1fr); gap: 20px; align-items: start; } .ul-two.has { grid-template-columns: minmax(0, 1fr) 320px; }
  .ul-card { padding: 0; margin-bottom: 80px; overflow: clip; }   /* место под плавающей «Спросить ИИ»: она не закрывает последнюю строку */
  .ul th { padding: 10px 12px; border-block: 1px solid var(--border); background: var(--bg); font-size: 13px; font-weight: 700; }
  .ul td { vertical-align: middle; padding: 10px 12px; font-weight: 600; } .ul :is(th, td):first-child { padding-left: 20px; }
  .ul-two-s button + button::before { content: '·'; margin: 0 6px; color: var(--muted); }
  .ul tbody tr:hover td, .ul tr.cur td { background: var(--nav-on); }
  .ul tbody tr { cursor: pointer; }
  @media (min-width: 1200px) { .ul th:nth-child(2) { width: 40%; } .ul th:nth-child(3) { width: 26%; } }
  .ul-ck { width: 1%; } .ul-ck input { width: 18px; height: 18px; margin: 0; cursor: pointer; accent-color: var(--accent); vertical-align: middle; }
  td.ul-ck label { display: inline-grid; place-items: center; padding: 10px 6px; margin: -10px -6px; cursor: pointer; }   /* промах мимо квадратика не открывает карточку */
  .ul tr.on td { background: color-mix(in srgb, var(--accent) 9%, transparent); }
  .ul-card.picking { margin-bottom: 150px; }
  .ul-bulk { position: fixed; left: 50%; transform: translateX(-50%); bottom: 20px; z-index: 41; display: flex; align-items: center; flex-wrap: wrap; gap: var(--sp-2); padding: var(--sp-2) var(--sp-3); border: 1px solid var(--border); border-radius: var(--r-3); background: var(--card); box-shadow: 0 10px 30px #0006; }
  .ul th button { border: 0; background: none; padding: 0; color: inherit; font: inherit; cursor: pointer; }
  .ul th button:hover, .ul th:is([aria-sort='ascending'], [aria-sort='descending']) button { color: var(--text); }
  .ul th[aria-sort='ascending'] button:is(:only-child, .cur)::after { content: ' ↑'; }
  .ul th[aria-sort='descending'] button:is(:only-child, .cur)::after { content: ' ↓'; }
  .ul-who { display: flex; align-items: center; gap: 10px; border: 0; background: none; padding: 0; color: inherit; font: inherit; text-align: left; cursor: pointer; border-radius: var(--r-2); }
  .ul-who > span { display: flex; flex-direction: column; min-width: 0; }
  .ul-who b { font-weight: 800; }
  .ul tr:hover .ul-who b { color: var(--accent-ink, var(--accent)); }
  .ul-sub { display: flex; flex-wrap: wrap; align-items: center; gap: 2px var(--sp-1); }
  .ul-sub i { font-style: normal; font-size: var(--fs-1); font-weight: 600; padding: 0 var(--sp-2); border-radius: var(--r-1); background: var(--chip); border: 1px solid var(--border); }
  .ul-place { display: flex; flex-direction: column; }
  .ul-date { white-space: nowrap; }
  .ul-act { width: 1%; text-align: right; }
  .ul-row-dots { border: 0; border-radius: var(--r-2); background: none; color: var(--muted); cursor: pointer; }
  .ul-row-dots:hover, .ul-row-dots[aria-expanded='true'] { background: var(--card-2); color: var(--text); }
  .ul-menu { position: fixed; bottom: auto; left: auto; margin: 0; color: var(--text); z-index: 50; min-width: 200px; display: flex; flex-direction: column; padding: var(--sp-1); border: 1px solid var(--border); border-radius: var(--r-2); background: var(--card); box-shadow: 0 10px 30px #0005; }
  .ul-menu button { text-align: left; border: 0; background: none; color: var(--text); font: inherit; font-size: var(--fs-2); padding: var(--sp-2) var(--sp-3); border-radius: var(--r-1); cursor: pointer; }
  .ul-menu button:is(:hover, :focus-visible) { background: var(--card-2); }
  .ul-menu button.bad { color: var(--danger); }
  @media (max-width: 880px) {
    .ul-q { flex-basis: 100%; max-width: none; } .ul-bar select { flex: 1 1 140px; }
    .ul-dots { min-width: var(--tap); min-height: var(--tap); } .ul-menu button { min-height: var(--tap); }
    .ul-bulk { left: 12px; right: 78px; transform: none; bottom: calc(96px + env(safe-area-inset-bottom)); }   /* справа — кнопка «Спросить ИИ», снизу — панель разделов */
    .ul-card.picking { margin-bottom: 240px; }
  }
  /* карточки на телефоне: имя — во всю ширину, без подписи колонки */
  @media (max-width: 640px) { .ul-bar { padding: 0 0 14px; } .ul-card { background: none; border: 0; padding: 0; overflow: visible; box-shadow: none; } .ul td:nth-child(-n+2)::before { display: none; } .ul td:nth-child(-n+2) { justify-content: flex-start; } .ul-ck { float: right; width: auto !important; } .ul tr.on td { background: none; } .ul tr.on { background: color-mix(in srgb, var(--accent) 9%, var(--surface)); border-color: var(--accent); } .ul-act { justify-content: flex-end; } .ul-place { align-items: flex-end; } }
</style>
