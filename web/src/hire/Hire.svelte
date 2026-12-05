<script lang="ts">
  import { hs, loadMeta, isAdm, toast, dismiss, ht } from './store.svelte';
  import { app } from '../lib/state.svelte';
  import { pageTitle } from '../lib/nav';
  import Guided from './Guided.svelte';
  import VacanciesLegacy from './VacanciesLegacy.svelte';
  import Board from './Board.svelte';
  import People from './People.svelte';
  import Applicant from './Applicant.svelte';
  import Requests from './Requests.svelte';
  import Interviews from './Interviews.svelte';
  import Reports from './Reports.svelte';
  import HireCfg from './HireCfg.svelte';

  let { parts }: { parts: string[] } = $props();
  let ready = $state(false), failed = $state(false);
  loadMeta().then((ok) => { failed = !ok; ready = true; });

  // Вкладки найма (вакансии, кандидаты, заявки, собеседования, отчёты, настройки) в режиме «Управление» рисует HubTabs: адреса /hire, /hire/people, /hire/req, /hire/cal, /hire/rep, /hire/cfg
  // и пункты группы «Найм» (nav.ts). Своего ряда вкладок у страницы нет; руководитель без ролей найма открывает её как «Подбор» (/team/hire) с parts=['req'].
  const head = $derived(parts[0] ?? '');
  const standalone = $derived(app.route.split('?')[0] === '/team/hire');
</script>

<!-- заголовок — подпись открытой вкладки («Вакансии», «Кандидаты», у руководителя «Подбор»): название раздела «Найм» уже показывает HubTabs -->
{#if !standalone}<header class="page-head"><div><h1>{pageTitle(app.route, ht('hTitleP'))}</h1><p class="sub">{head==='guided' ? (app.lang==='uz'?'Vakansiyadan xodimni rasmiylashtirishgacha':'От вакансии до оформления сотрудника') : ht('hSubP')}</p></div></header>{/if}

{#if !ready}<p class="muted"><span class="spin"></span></p>
{:else if failed || !hs.meta}<p class="alert">{ht('hNoAccess')}</p>
{:else}
  {#key parts.join('/')}
    {#if head === 'guided'}<Guided />
    {:else if head === 'v' && parts[1]}<Board id={Number(parts[1])} />
    {:else if head === 'people'}<People />
    {:else if head === 'a' && parts[1]}<Applicant id={Number(parts[1])} />
    {:else if head === 'req'}<Requests />
    {:else if head === 'cal'}<Interviews />
    {:else if head === 'rep'}<Reports />
    {:else if head === 'cfg' && isAdm()}<HireCfg />
    {:else}<VacanciesLegacy />{/if}
  {/key}
{/if}

<div class="toasts hire-toasts" role="status" aria-live="polite">
  {#each hs.toasts as t (t.id)}
    {#if t.actions?.length}
      <div class="toast acts">{t.text}<span class="ta">{#each t.actions as a}<button type="button" class="btn sm" onclick={() => { dismiss(t.id); a.run(); }}>{a.label}</button>{/each}</span>
        <button type="button" class="tx" aria-label={app.lang === 'uz' ? 'Yopish' : 'Закрыть'} title={app.lang === 'uz' ? 'Yopish' : 'Закрыть'} onclick={() => dismiss(t.id)}>×</button></div>
    {:else}<button type="button" class="toast" class:bad={t.bad} onclick={() => dismiss(t.id)}>{t.text}</button>{/if}
  {/each}
</div>

<style>
  .toast { background: var(--card); border: 1px solid var(--border); color: var(--text); font: inherit; }
  .toast.bad { color: var(--bad); border-color: var(--bad); }
  /* above the vacancy overlay (.hf-vacancy-backdrop, 1800), below notifications and search */
  .hire-toasts { z-index: 1900; }
  .toast.acts { cursor: default; gap: 10px; }
  .ta { display: flex; gap: 8px; flex-wrap: wrap; }
  .toast.acts { position: relative; padding-right: 36px; }
  .tx { position: absolute; top: 6px; right: 6px; width: 26px; height: 26px; border: 0; border-radius: 7px; background: none; color: var(--muted); font-size: 18px; line-height: 1; cursor: pointer; }
  .tx:hover { background: var(--card-2); color: var(--text); }
</style>
