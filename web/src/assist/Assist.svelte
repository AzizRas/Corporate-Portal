<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { app, go } from '../lib/state.svelte';
  import { t } from '../lib/i18n';
  import { A, loadAssist, newCall, setClientLang, setScript, brandOf } from './store.svelte';
  import { at, appLabel, groupLabel } from './i18n';
  import Icon from '../components/Icon.svelte';
  import './assist.css';
  import Home from './Home.svelte';
  import Safety from './Safety.svelte';
  import AppView from './AppView.svelte';
  import Tree from './Tree.svelte';
  import Codes from './Codes.svelte';
  import Pages from './Pages.svelte';
  import ScPick from './ScPick.svelte';
  import SearchView from './SearchView.svelte';

  onMount(() => { loadAssist(); });

  // маршрут: #/assist/<вид>/<...>?query
  const route = $derived.by(() => {
    const raw = app.route.split('?')[0].split('/').filter(Boolean).slice(1).map((p) => decodeURIComponent(p.split('#')[0]));
    const query = new URLSearchParams(app.route.split('?')[1] ?? '');
    return { v: raw[0] ?? '', a: raw[1] ?? '', b: raw[2] ?? '', query };
  });
  // любой переход закрывает поиск
  $effect(() => { app.route; untrack(() => { if (A.q && !document.activeElement?.closest?.('.as-search')) A.q = ''; }); });
  $effect(() => { if (route.v === 'sc') A.extras.sc = route.a; });

  let navOpen = $state(false);
  $effect(() => { app.route; navOpen = false; });
  let searchEl: HTMLInputElement | undefined = $state();
  let sv: any = $state();

  const D = $derived(A.data);
  const groups = $derived(D ? [...new Set((D.DATA as any[]).map((d) => d.group))] : []);
  const isOn = (h: string) => app.route.split('?')[0].replace(/\/$/, '') === h;

  // меню: сверху то, что открывают во время звонка; остальное — в свёрнутых группах, раскрыта только текущая
  const MAIN: [string, string, string][] = [['', 'phone', 'new_call'], ['codes', 'search', 'nav_codes'], ['p/sc', 'pin', 'nav_sc'], ['p/scripts', 'chat', 'nav_scripts']];
  const MORE: { h: string; icon: string; items: [string, string][] }[] = [
    { h: 'nav_g_call', icon: 'request', items: [['safety', 'rt_start'], ['flow/status', 'nav_status'], ['flow/repeat', 'nav_repeat'], ['flow/missed', 'nav_missed'], ['flow/hc', 'Happy Call']] },
    { h: 'nav_g_crm', icon: 'pencil', items: [['p/crm', 'nav_crm'], ['p/fields', 'nav_fields'], ['p/close', 'nav_close'], ['p/model', 'nav_model']] },
    { h: 'nav_g_warr', icon: 'checks', items: [['p/warranty', 'nav_warranty'], ['p/exc', 'nav_exc'], ['p/check', 'nav_check'], ['p/refusal', 'nav_refusal'], ['p/shops', 'nav_shops']] },
    { h: 'nav_g_learn', icon: 'training', items: [['p/day1', 'nav_day1'], ['p/errors', 'nav_errors'], ['p/quiz', 'nav_quiz']] },
  ];
  const inTech = $derived(route.v === 'app' || route.v === 'sym');
  const LANGS = [['ru', null, 'Русский'], ['uz', 'lat', 'O‘zbekcha'], ['uz', 'cyr', 'Ўзбекча']] as const;
  const langOn = (l: string, s: string | null) => A.cl === l && (!s || A.script === s);
  const lbl = (k: string) => (k.includes(' ') || /^[A-Z]/.test(k) ? k : at(k));

  function onKey(e: KeyboardEvent) {
    const tag = (document.activeElement as HTMLElement | null)?.tagName ?? '';
    if (e.key === '/' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) { e.preventDefault(); searchEl?.focus(); searchEl?.select(); }
  }
  function searchKey(e: KeyboardEvent) {
    if (e.key === 'Enter') { const h = sv?.first?.(); if (h) { e.preventDefault(); location.hash = h; A.q = ''; searchEl?.blur(); } }
    if (e.key === 'Escape') { A.q = ''; searchEl?.blur(); }
  }
  const brandLine = $derived(D ? (D.BRANDS as any[]).filter((b) => b.line) : []);
  const brandOther = $derived(D ? (D.BRANDS as any[]).filter((b) => !b.line) : []);
</script>

<svelte:window onkeydown={onKey} />

{#if A.status === 'loading' || A.status === 'idle'}
  <div class="u-291ef5a"><span class="spin"></span></div>
{:else if A.status === 'error'}
  <div class="card"><p>{A.error === 'not_loaded' ? at('err_not_loaded') : at('err_load')}</p><button class="btn u-56f4356" onclick={() => loadAssist(true)}>{t('back')}</button></div>
{:else if D}
  <div class="as">
    <div class="as-bar">
      <button class="btn sm as-navbtn" aria-expanded={navOpen} onclick={() => (navOpen = !navOpen)}>☰ {at('sections')}</button>
      <div class="as-search">
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-4-4" /></svg>
        <input bind:this={searchEl} type="search" bind:value={A.q} onkeydown={searchKey} autocomplete="off" placeholder={at('search_ph')} aria-label={at('search')} />
        {#if A.q}<button class="x" aria-label={t('close')} onclick={() => (A.q = '')}>✕</button>{:else}<kbd>/</kbd>{/if}
      </div>
      <div>
        <span class="as-lbl">{at('client_lang')}</span>
        <div class="as-seg" role="group" aria-label={at('client_lang')}>
          {#each LANGS as [l, sc, name]}<button class:on={langOn(l, sc)} aria-pressed={langOn(l, sc)} onclick={() => { setClientLang(l); if (sc) setScript(sc); }}>{name}</button>{/each}
        </div>
      </div>
      <div>
        <span class="as-lbl">{at('brand')}</span>
        <select class="as-sel" bind:value={A.brandId} aria-label={at('brand')}>
          <optgroup label={at('brand_line')}>{#each brandLine as b}<option value={b.id}>{b.n}</option>{/each}</optgroup>
          <optgroup label={at('brand_other')}>{#each brandOther as b}<option value={b.id}>{b.n}</option>{/each}</optgroup>
        </select>
      </div>
      <button class="btn grad u-6d00061" onclick={newCall}>{at('new_call_btn')}</button>
    </div>

    <div class="as-body">
      <nav class="card as-nav" class:open={navOpen} aria-label={at('sections')}>
        {#each MAIN as [h, ic, k]}
          <a href="#/assist{h ? `/${h}` : ''}" class:on={isOn(`/assist${h ? `/${h}` : ''}`) || (h === 'codes' && route.v === 'codes')}><Icon inline name={ic} />{lbl(k)}</a>
        {/each}
        <hr />
        <details open={inTech}>
          <summary><Icon inline name="gear" />{at('nav_g_tech')}</summary>
          <div class="sub">
            {#each groups as gr}
              <h4>{groupLabel(gr)}</h4>
              {#each (D.DATA as any[]).filter((d) => d.group === gr) as d}
                <a href="#/assist/app/{d.id}" class:on={inTech && route.a === d.id} title={d.name}>{appLabel(d)}{#if !d.crm}<span class="nocrm" title={at('no_crm_val')}>∅ CRM</span>{/if}</a>
              {/each}
            {/each}
          </div>
        </details>
        {#each MORE as g}
          <details open={g.items.some(([h]) => isOn(`/assist/${h}`))}>
            <summary><Icon inline name={g.icon} />{at(g.h)}</summary>
            <div class="sub">{#each g.items as [h, k]}<a href="#/assist/{h}" class:on={isOn(`/assist/${h}`)}>{lbl(k)}</a>{/each}</div>
          </details>
        {/each}
      </nav>

      <section class="as-main">
        {#if A.q.trim()}
          <SearchView bind:this={sv} q={A.q} />
        {:else if route.v === ''}<Home />
        {:else if route.v === 'safety'}<Safety />
        {:else if route.v === 'app'}<AppView id={route.a} />
        {:else if route.v === 'sym'}{#key `${route.a}/${route.b}`}<Tree kind="dev" appId={route.a} symId={route.b} />{/key}
        {:else if route.v === 'flow'}{#key route.a}<Tree kind="flow" symId={route.a} />{/key}
        {:else if route.v === 'safe'}{#key route.a}<Tree kind="safe" symId={route.a} fromApp={route.query.get('from')} />{/key}
        {:else if route.v === 'codes'}<Codes tid={route.a === '-' ? '' : route.a} code={route.b === '-' ? '' : route.b} model={route.query.get('m') ?? ''} />
        {:else if route.v === 'p'}{#key route.a}<Pages id={route.a} />{/key}
        {:else if route.v === 'sc'}
          <div class="as-crumbs"><a href="#/assist">{at('new_call')}</a> / {at('nav_sc')}</div>
          <h1 class="as-h1">{at('nav_sc')}</h1>
          <ScPick />
        {:else}<div class="box gap">{at('not_found')} <a href="#/assist">{at('new_call')}</a></div>{/if}
      </section>
    </div>
  </div>
  {#if A.toast}<div class="as-toast" role="status">{A.toast}</div>{/if}
{/if}
