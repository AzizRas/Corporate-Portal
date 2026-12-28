<script lang="ts">
  import type { Snippet } from 'svelte';
  import { onMount } from 'svelte';
  import { api } from '../lib/api';
  import { app, logout, go, can, toggleTheme } from '../lib/state.svelte';
  import { st } from '../lib/s18n-core';
  import { t } from '../lib/i18n-core';
  import { wt } from '../lib/w18n-core';
  import { enhanceTables } from '../lib/table-cards';
  import { notif, startNotify } from '../lib/notify.svelte';
  import { ITEMS, activeItem, landing, navHubs, persona, adminHubs, adminHome, canManage, hubLabel, mobileTabDefs, ADMIN_SHARED } from '../lib/nav';
  import { ARIZA_GROUPS, hubOfActive, activeTab } from '../lib/nav-core';
  import HubTabs from './HubTabs.svelte';
  import Search, { openSearch } from './Search.svelte';
  import Dialogs from './Dialogs.svelte';
  import Icon from './Icon.svelte';
  import LangSwitch from './LangSwitch.svelte';
  import Avatar from './Avatar.svelte';
  import Logo from './Logo.svelte';
  import NotifyBell from './NotifyBell.svelte';
  import CheckIn from './CheckIn.svelte';

  let { children }: { children: Snippet } = $props();
  const head = $derived(app.route.split('?')[0].split('/').filter(Boolean)[0] ?? '');
  const key = $derived(head === '' ? landing() : head);

  let collapsed = $state(false);
  try { collapsed = localStorage.getItem('side-collapsed') === '1'; } catch { /* приватный режим */ }
  const toggle = () => { collapsed = !collapsed; try { localStorage.setItem('side-collapsed', collapsed ? '1' : '0'); } catch { /* */ } };
  // таблицы на телефоне превращаются в карточки (подписи колонок ставятся автоматически, см. lib/table-cards.ts)
  onMount(() => {
    const main = document.querySelector('main.main');
    if (!main) return;
    let t: ReturnType<typeof setTimeout>;
    const run = () => { clearTimeout(t); t = setTimeout(() => enhanceTables(main), 60); };
    const mo = new MutationObserver(run);
    mo.observe(main, { childList: true, subtree: true });
    run();
    return () => { mo.disconnect(); clearTimeout(t); };
  });
  // Тур, учёт посещений и «отдохни» не нужны для первого экрана: их код грузится отдельно, когда браузер освободится после показа страницы.
  const tourMod = () => import('../lib/tour.svelte');
  let Tour: any = $state(null), Wellness: any = $state(null), AssistChat: any = $state(null), Toasts: any = $state(null);
  onMount(() => {
    startNotify();
    void import('./Toasts.svelte').then((m) => (Toasts = m.default)).catch(() => {});
    const t = setTimeout(() => {
      void tourMod().then((m) => { void m.maybeAutoStart(); m.visit(app.route); });
      void import('./Tour.svelte').then((m) => (Tour = m.default));
      void import('./AssistChat.svelte').then((m) => (AssistChat = m.default));
      void import('../wellness/Wellness.svelte').then((m) => (Wellness = m.default));
    }, 1400);
    return () => clearTimeout(t);
  });
  onMount(() => {
    let last = 0;
    const markActivity = () => {
      if (document.hidden || Date.now() - last < 60_000) return;
      last = Date.now();
      void api.post('/api/me/presence').catch(() => {});
    };
    const events = ['pointerdown', 'keydown', 'visibilitychange'] as const;
    events.forEach((event) => document.addEventListener(event, markActivity));
    markActivity();
    return () => events.forEach((event) => document.removeEventListener(event, markActivity));
  });
  // посещённые разделы — для чек-листа «Первые шаги» и статистики
  $effect(() => { const r = app.route; if (app.user && Tour) void tourMod().then((m) => m.visit(r)); });

  // Режим «Управление»: первый сегмент адреса admin или hire. У человека без нужных ролей колонка остаётся обычной — страницу закроет роутер («Нет доступа»).
  // «Чаты» и «Моя команда» есть и в колонке «Управления»: пришли туда из «Управления» — колонка и цвет режима остаются, пока не ушли в другой раздел портала.
  let stayAdmin = $state((() => { try { return sessionStorage.getItem('admin-stay') === '1'; } catch { return false; } })());
  $effect(() => {
    const v = ['admin', 'hire'].includes(head) ? true : ADMIN_SHARED.includes(head) ? stayAdmin : false;
    if (v !== stayAdmin) stayAdmin = v;
    try { sessionStorage.setItem('admin-stay', v ? '1' : '0'); } catch { /* приватный режим */ }
  });
  const adminMode = $derived(canManage() && (['admin', 'hire'].includes(head) || (stayAdmin && ADMIN_SHARED.includes(head))));
  const hubs = $derived(adminMode ? adminHubs() : navHubs());
  const active = $derived(activeItem(app.route));
  const curHub = $derived(hubOfActive(hubs, active));
  const curItem = $derived(ITEMS.find((i) => i.id === active));   // последняя «крошка» верхней панели
  const dark = $derived(app.theme === 'dark' || (app.theme === 'system' && document.documentElement.dataset.theme === 'dark'));
  // «Быстрый доступ»: то, что открывают весь день, — без захода в раздел
  const quick = $derived.by(() => { const seen = new Set(hubs.flatMap((h) => h.items.map((i) => i.id))); return ITEMS.filter((i) => ['assist', 'kb', 'pay'].includes(i.id) && seen.has(i.id)); });
  // оператору колл-центра помощник нужен на каждом звонке — он стоит первым пунктом меню, а не в «Быстром доступе»
  const pinned = $derived(!adminMode && app.user?.dept_code === 'call' && ['operator', 'newbie'].includes(persona()) ? quick.find((i) => i.id === 'assist') : undefined);
  const quickOn = $derived(!adminMode && quick.some((i) => i.id === active));   // открыт пункт «Быстрого доступа» — раздел сверху второй раз не подсвечиваем
  let list: HTMLElement | undefined = $state(), below = $state(false);
  // пункт, открытый в длинном меню «Заявок клиентов», всегда виден
  $effect(() => { void active; const el = list?.querySelector('.nv-sub a.on'); if (el) requestAnimationFrame(() => el.scrollIntoView({ block: 'nearest' })); });
  const measure = () => { below = !!list && list.scrollHeight - list.clientHeight - list.scrollTop > 8; };
  $effect(() => {
    if (!list) return;
    const ro = new ResizeObserver(measure); ro.observe(list); for (const c of list.children) ro.observe(c);
    return () => ro.disconnect();
  });
  const hubBadge = (h: { items: { badge?: number }[] }) => h.items.reduce((n, i) => n + (i.badge ?? 0), 0);
  const manageHref = $derived(adminHome());
  const onProfile = $derived(active === 'profile' || active === 'settings');

  // нижняя панель телефона зависит от персоны: четыре вкладки и «Ещё» (у внешних — сколько есть); всё, чего нет в панели, лежит в «Ещё»
  const tabs = $derived(mobileTabDefs());
  const tabOn = $derived(activeTab(tabs.map((tb) => tb.id), active));
</script>

<div class="shell" class:app--admin={adminMode} class:sub-nav={curHub?.id === 'ariza'}>
  <aside class="side" class:collapsed>
    <div class="side-top">
      <div class="logo"><Logo /><span class="lbl">Qadam</span></div>
      <button class="collapse" onclick={toggle} aria-label={collapsed ? st('n_expand') : st('n_collapse')} title={collapsed ? st('n_expand') : st('n_collapse')}>
        <svg viewBox="0 0 24 24" style:transform="rotate({collapsed ? 0 : 180}deg)"><path d="M9 6l6 6-6 6" /></svg>
      </button>
    </div>
    {#if adminMode}<div class="am-mode" title={wt('am_enter')}><Icon name="lock" /><span class="lbl">{wt('am_enter')}</span></div>{/if}
    <div class="side-list" bind:this={list} onscroll={measure}>
    <nav class="nvs" aria-label="menu">
      {#if pinned}<a class="nv pin" class:on={active === pinned.id} href={'#' + pinned.href} title={collapsed ? pinned.label() : undefined} aria-current={active === pinned.id ? 'page' : undefined}><i><Icon name={pinned.icon} /></i><span class="lbl">{pinned.label()}</span></a>{/if}
      <!-- в обычном режиме 7 разделов, в режиме «Управление» — его группы; внутри раздела вкладки наверху страницы -->
      {#each hubs as h (h.id)}
        {@const first = h.items[0]}
        <a class="nv" class:on={curHub?.id === h.id && !quickOn} href={'#' + first.href} data-tour={'nav-hub-' + h.id} title={collapsed ? hubLabel(h.id) : undefined} aria-current={curHub?.id === h.id ? 'page' : undefined}>
          <i><Icon name={h.icon} /></i><span class="lbl">{hubLabel(h.id)}</span>
          {#if hubBadge(h)}<em>{hubBadge(h) > 99 ? '99+' : hubBadge(h)}</em>{/if}
        </a>
        {#if h.id === 'ariza' && !collapsed && curHub?.id === h.id}
          <!-- «Заявки клиентов» — отдельный рабочий инструмент: подпункты по группам, как в прежнем дашборде -->
          <div class="nv-sub">{#each ARIZA_GROUPS as [g, ids] (g)}{@const part = h.items.filter((i) => ids.includes(i.id))}{#if part.length}<p>{wt(g)}</p>{#each part as i (i.id)}<a href={'#' + i.href} class:on={active === i.id} aria-current={active === i.id ? 'page' : undefined}><Icon inline name={i.icon} />{i.label}{#if i.badge}<em>{i.badge > 99 ? '99+' : i.badge}</em>{/if}</a>{/each}{/if}{/each}</div>
        {/if}
        {#if adminMode && !collapsed && h.id.startsWith('m_') && curHub?.id === h.id}
          <div class="nv-sub">{#each h.items as i (i.id)}<a href={'#' + i.href} class:on={active === i.id} aria-current={active === i.id ? 'page' : undefined}>{i.label}{#if i.badge}<em>{i.badge}</em>{/if}</a>{/each}</div>
        {/if}
      {/each}
    </nav>
    {#if !adminMode && quick.length}
      <nav class="nvs quick" aria-label={wt('ut_quick')}>
        <p class="lbl">{wt('ut_quick')}</p>
        {#each quick.filter((i) => i !== pinned) as i (i.id)}<a class="nv" class:on={active === i.id} href={'#' + i.href} title={collapsed ? i.label() : undefined}><i><Icon name={i.icon} /></i><span class="lbl">{i.label()}</span></a>{/each}
      </nav>
    {/if}
    </div>
    <!-- меню длиннее экрана: стрелка с затенением показывает, что ниже есть ещё пункты -->
    {#if below}<button class="side-below" aria-label={wt('ut_below')} title={wt('ut_below')} onclick={() => list?.scrollBy({ top: list.clientHeight * .7, behavior: 'smooth' })}><Icon name="arrow-down" /></button>{/if}
    <div class="side-foot">
      {#if adminMode}
        <a class="nv am-back" href="#/home" title={collapsed ? wt('am_back') : undefined}><i><Icon name="back" /></i><span class="lbl">{wt('am_back')}</span></a>
      {/if}
      {#if !adminMode && manageHref && canManage()}
        <a class="nv am-enter" href={'#' + manageHref} data-tour="am-enter" title={collapsed ? wt('am_enter') : undefined}><i><Icon name="gear" /></i><span class="lbl">{wt('am_enter')}</span></a>
      {/if}
      <a class="me-card" class:on={onProfile} href="#/profile" data-tour="me-card" title={app.user!.name} aria-current={onProfile ? 'page' : undefined}>
        <Avatar u={{ ...app.user!, bday: false }} size={44} />
        <div class="lbl me-text">
          <div class="me-name">{app.user!.name.split(' ').slice(0, 2).join(' ')}</div>
          <div class="muted xs clip1">{wt('ut_profile_settings')}</div>
        </div>
      </a>
      <a class="nv" class:on={active === 'help'} href="#/help" data-tour="help" aria-label={wt('ut_help')} title={collapsed ? wt('ut_help') : undefined}><i><Icon name="help" /></i><span class="lbl">{wt('ut_help')}</span></a>
      <!-- «Выйти» и язык интерфейса в одном ряду: RU | UZ переключается прямо здесь -->
      <div class="nv-row"><button class="nv" onclick={logout} title={wt('ut_logout')}><i><Icon name="logout" /></i><span class="lbl">{wt('ut_logout')}</span></button><LangSwitch compact={collapsed} /></div>
    </div>
  </aside>

  {#snippet breakBtn()}{#if app.user?.breaks}{#await import('../breaks/Quick.svelte') then m}<m.default />{:catch}{/await}{/if}{/snippet}
  <div class="shell-col">
  <!-- верхняя панель компьютера; на телефоне вместо неё .topbar -->
  <header class="hdr">
    <div class="crumb">
      {#if curHub && curItem && hubLabel(curHub.id) !== curItem.label()}<a href={'#' + curHub.items[0].href}>{hubLabel(curHub.id)}</a><Icon name="chev" /><b>{curItem.label()}</b>
      {:else}<b>{curHub ? hubLabel(curHub.id) : (curItem?.label() ?? '')}</b>{/if}
    </div>
    <div class="hdr-tools">
      <span class="tr-wrap" data-tour="search"><Search /></span>
      {@render breakBtn()}
        <span class="tr-wrap" data-tour="bell"><NotifyBell /></span>
      <button class="tb-btn" aria-label={t('profile_theme')} title={t('profile_theme')} onclick={toggleTheme}><Icon name={dark ? 'sun' : 'moon'} /></button>
    </div>
  </header>
  <main class="main">
    <div class="topbar">
      {#if adminMode}
        <a class="am-back-m" href="#/home">{wt('am_back')}</a>
      {:else}
        <div class="logo sm"><Logo />Qadam</div>
      {/if}
      <div class="row">
        <button class="tb-btn" data-tour="search" aria-label={wt('sr_open')} title="{wt('sr_open')} (Ctrl+K)" onclick={openSearch}><Icon name="search" /></button>
        {@render breakBtn()}
        <span class="tr-wrap" data-tour="bell"><NotifyBell /></span>
        <a class="tb-btn" href="#/help" aria-label={wt('ut_help')} title={wt('ut_help')}><Icon name="help" /></a>
        <a href="#/profile" data-tour="me-card" aria-label={wt('ut_profile_settings')}><Avatar u={{ ...app.user!, bday: false }} size={36} /></a>
      </div>
    </div>
    <!-- на главной «Пришёл» — большая кнопка в шапке страницы, вторая полоска там не нужна -->
    {#if head !== 'chat' && key !== 'home'}<CheckIn />{/if}
    {#if app.user?.breaks && head !== 'chat' && head !== 'breaks'}{#await import('../breaks/BreakBar.svelte') then m}<m.default home={key === 'home'} />{:catch}{/await}{/if}
    <!-- «Главная» и «Входящие» рисуют свою шапку сами; у остальных — заголовок раздела, строка «для кого» и единственный ряд вкладок; у группы режима «Управление» подзаголовка нет; мессенджер занимает всю область и свой заголовок рисует сам -->
    {#if curHub && curHub.id !== 'home' && key !== 'chat' && app.route.split('?')[0] !== '/team/hire'}<HubTabs items={curHub.items} active={active ?? undefined} bare={active === 'assist' || curHub.id === 'ariza'} art={!curHub.id.startsWith('m_')} title={curHub.id.startsWith('m_') && curItem ? curItem.label() : hubLabel(curHub.id)} sub={curHub.id.startsWith('m_') ? '' : wt('hs_' + curHub.id)} />{/if}
    {@render children()}
  </main>
  </div>

  <nav class="tabbar" class:n3={tabs.length === 3} class:n4={tabs.length === 4} class:n2={tabs.length <= 2} aria-label="menu">
    {#each tabs as tb (tb.id)}
      <a href={tb.href} data-tour={'tab-' + tb.id} class:on={tb.id === tabOn} aria-current={tb.id === tabOn ? 'page' : undefined}>
        <i><Icon name={tb.icon} />{#if tb.badge}<em>{tb.badge > 99 ? '99+' : tb.badge}</em>{/if}</i>{tb.label}
      </a>
    {/each}
  </nav>

  {#if Toasts}<Toasts />{/if}
  {#if Wellness}<Wellness />{/if}
  <!-- «Спросить ИИ»: штатным с помощником оператора или базой знаний (HR — по базе), не внешним и не в мессенджере -->
  {#if Tour}<Tour />{/if}
  {#if !app.user!.external && (can('assist') || can('kb')) && head !== 'chat' && !app.route.startsWith('/training/lesson/')}<AssistChat />{/if}
  <Dialogs />
</div>
