<script lang="ts">
  import PageHelp from '../components/PageHelp.svelte';
  import { api } from '../lib/api';
  import { app, has } from '../lib/state.svelte';
  import { pageTitle } from '../lib/nav';
  import { t } from '../lib/i18n';
  import { fmtTime, fmtDate } from '../lib/format';
  import { gt } from '../growth/g18n';
  import { st } from '../lib/s18n';
  import { wt } from '../lib/w18n';
  import Panel from '../team/Panel.svelte';
  import Members from '../team/Members.svelte';
  import Member from '../team/Member.svelte';
  import AttBoard from '../team/AttBoard.svelte';
  import Asks from '../team/Asks.svelte';
  import { strip } from '../lib/strip.svelte';

  let { id = null }: { id?: number | null } = $props();
  import Skeleton from '../components/Skeleton.svelte';
  import ErrorState from '../components/ErrorState.svelte';
  import EmptyState from '../components/EmptyState.svelte';

  let path: any[] = $state([]), threshold = $state(0), marks: any[] = $state([]);
  let pathLoaded = $state(false), marksLoaded = $state(false), pathErr: unknown = $state(null), marksErr: unknown = $state(null);
  const load = () => { marksErr = null; return api.get('/api/attendance/team').then((r) => (marks = r.items)).catch((e) => (marksErr = e)).finally(() => (marksLoaded = true)); };
  const loadPath = () => { pathErr = null; return api.get('/api/path/team').then((r) => { path = r.items; threshold = r.threshold ?? 0; }).catch((e) => (pathErr = e)).finally(() => (pathLoaded = true)); };
  loadPath();
  load();
  // «+ Поручить» — в полосе с горами наверху; окно открывает список команды, у него уже есть люди
  let give = $state(false);
  $effect(() => { if (id) return; strip.label = wt('tm_give'); strip.run = () => (give = true); return () => (strip.run = null); });
  const T = (ru: string, uz: string) => (app.lang === 'uz' ? uz : ru);
  const top = $derived([...path].sort((a, b) => b.readiness - a.readiness));
  let allReady = $state(false);
  async function decide(id: number, approve: boolean) { await api.post(`/api/attendance/${id}/decide`, { approve }); await load(); }
</script>

{#if id}<Member {id} />{:else}
<header class="page-head tm-top"><h1>{pageTitle(app.route, t('nav_team'))}<PageHelp topic="panel_team" /></h1></header>
<div class="tm-two">
  <Members bind:give />
  <div class="tm-col">
    <Asks onchange={load} />
    <section class="card">
      <div class="pk-ct"><h2>{t('path_ready')}</h2><a class="pk-lnk" href="#/growth/reserve">{gt('tab_reserve')} →</a></div>
      {#if pathErr}<ErrorState error={pathErr} retry={loadPath} />
      {:else if !pathLoaded}<Skeleton rows={4} />
      {:else if !path.length}<EmptyState title={wt('tm_path_empty')} hint={wt('tm_path_hint')} />
      {:else}
        {#each allReady ? top : top.slice(0, 4) as p (p.id)}<a class="tm-lvl" href="#/growth/person/{p.id}" title={p.target}><b>{p.name}</b><span><b>{p.readiness}%</b>{#if p.delta}&nbsp;<small class={p.delta > 0 ? 'pill-ok' : 'pill-bad'}>{p.delta > 0 ? '+' : ''}{p.delta}</small>{/if}</span><span class="pk-prog"><i style:width={`${p.readiness}%`}></i>{#if threshold}<u style:left={`${threshold}%`}></u>{/if}</span></a>{/each}
        <div class="tm-lvl-f">{#if threshold}<small class="muted">{t('path_threshold')} {threshold}%</small>{/if}{#if top.length > 4}<button type="button" class="pk-lnk" onclick={() => (allReady = !allReady)}>{allReady ? T('Свернуть', 'Yig‘ish') : T(`Все ${top.length}`, `Hammasi: ${top.length}`)}</button>{/if}</div>
      {/if}
    </section>
  </div>
</div>
<Panel />
<AttBoard />
<div class="tm-marks">
  <section class="card">
    <div class="card-head"><h3>{t('att_team')}</h3><span class="aside">{t('att_today')}</span></div>
    {#if marksErr}<ErrorState error={marksErr} retry={load} />
    {:else if !marksLoaded}<Skeleton rows={4} />
    {:else if !marks.length}<EmptyState title={t('att_no_marks')} />
    {:else}<div class="list">
      {#each marks.slice(0, 40) as m}
        <div class="u-0486f78"><span><b>{m.name}</b> · {m.kind === 'in' ? t('att_in') : t('att_out')} {fmtTime(m.at)}
          {#if m.reason}<br /><span class="muted xs">«{m.reason}»</span>{/if}
          {#if m.has_photo}<br /><img class="u-f2904c2" src="/api/attendance/{m.id}/photo" alt="" />{/if}</span>
          {#if m.status === 'pending'}<span class="row"><button class="btn sm grad" onclick={() => decide(m.id, true)}>{t('att_approve')}</button><button class="btn sm" onclick={() => decide(m.id, false)}>{t('att_reject')}</button></span>
          {:else if m.status !== 'ok'}<span class="chip">{m.status}</span>{/if}</div>
      {/each}
    </div>{/if}
  </section>
</div>
{/if}
