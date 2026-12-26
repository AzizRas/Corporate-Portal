<script lang="ts">
  import WideScroll from '../components/WideScroll.svelte';
  import { api } from '../lib/api';
  import Modal from '../components/Modal.svelte';
  import { app } from '../lib/state.svelte';
  import { hs, isRec, errText, ht, hg, posName } from './store.svelte';

  let stateFilter = $state('open'), items: any[] = $state([]), loading = $state(true), failed = $state(false);
  let creating = $state(false), busy = $state(false), err = $state('');
  let f = $state({ title: '', dept_id: '', node_id: '', position_code: '', quota: 1, description: '', salary_range: '', category: '', opening_reason: '' });

  async function load() {
    loading = true;
    try { items = (await api.get(`/api/hire/vacancies${stateFilter ? `?state=${stateFilter}` : ''}`)).vacancies; failed = false; }
    catch { failed = true; } finally { loading = false; }
  }
  load();
  async function create(e: Event) {
    e.preventDefault(); if (busy) return; busy = true; err = '';
    try {
      const r = await api.post('/api/hire/vacancies', { ...f, dept_id: f.dept_id || null, node_id: f.node_id || null, position_code: f.position_code || null });
      location.hash = `#/hire/v/${r.vacancy.id}`;
    } catch (x) { err = errText(x); } finally { busy = false; }
  }
</script>

<div class="row wrap vacancy-toolbar">
  <label class="f">{ht('hStatusF')}
    <select bind:value={stateFilter} onchange={load}>
      {#each ['open', 'hold', 'closed'] as s}<option value={s}>{hg('hState', s)}</option>{/each}
      <option value="">{ht('hAll')}</option>
    </select>
  </label>
  <span class="toolbar-spacer"></span>
  {#if isRec()}<button class="btn grad" onclick={() => { f = { title: '', dept_id: '', node_id: '', position_code: '', quota: 1, description: '', salary_range: '', category: '', opening_reason: '' }; creating = true; err = ''; }}>{ht('hNewVac')}</button>{/if}
</div>

{#if loading}<p class="muted"><span class="spin"></span></p>
{:else if failed}<p class="alert">{hg('hErr', 'x')}</p>
{:else if !items.length}
  <section class="card"><p class="muted">{ht('hEmptyVac')}</p></section>
{:else}
  <section class="card"><WideScroll><table class="table">
    <thead><tr><th>{ht('hTitle')}</th><th>{ht('hDept')}</th><th>{ht('hCands')}</th><th>{ht('hHired')}</th><th>{ht('hStatus')}</th></tr></thead>
    <tbody>{#each items as v (v.id)}
      <tr class="vacancy-row" tabindex="0" onclick={() => location.hash = `#/hire/v/${v.id}`} onkeydown={(e) => e.key === 'Enter' && (location.hash = `#/hire/v/${v.id}`)}>
        <td><b>{v.title}</b>{#if v.position_code}<div class="muted xs">{posName(v.position_code)}</div>{/if}</td>
        <td>{(() => { const d = hs.meta?.departments.find((x: any) => x.id === v.dept_id); return d ? (app.lang === 'uz' ? d.name_uz : d.name_ru) : '—'; })()}</td>
        <td>{v.active} {ht('hActive')} / {v.total}</td>
        <td>{v.hired} / {v.quota}</td>
        <td><span class="chip sm2" class:warn={v.state === 'hold'}>{hg('hState', v.state)}</span></td>
      </tr>
    {/each}</tbody>
  </table></WideScroll></section>
{/if}

{#if creating}
  <Modal onclose={() => { if (!busy) creating = false; }}>
    <form class="stack" onsubmit={create}>
      <h2>{ht('hNewVac')}</h2>
      <label class="f">{ht('hTitle')} *<input bind:value={f.title} required maxlength="120" /></label>
      <label class="f">{ht('hDept')}<select bind:value={f.dept_id}><option value="">{ht('hNone')}</option>{#each hs.meta?.departments ?? [] as d}<option value={d.id}>{app.lang === 'uz' ? d.name_uz : d.name_ru}</option>{/each}</select></label>
      <label class="f">{app.lang === 'uz' ? 'Tuzilmadagi bo‘linma' : 'Подразделение в структуре'}<select bind:value={f.node_id}><option value="">{ht('hNone')}</option>{#each hs.meta?.nodes ?? [] as n}<option value={n.id}>{n.name}</option>{/each}</select></label>
      <label class="f">{ht('hPosition2')}<select bind:value={f.position_code}><option value="">{ht('hNone')}</option>{#each hs.meta?.positions ?? [] as p}<option value={p.code}>{app.lang === 'uz' ? p.uz : p.ru}</option>{/each}</select></label>
      <label class="f">{app.lang === 'uz' ? 'Maosh' : 'Зарплата'}<input bind:value={f.salary_range} maxlength="200" /></label>
      <label class="f">{app.lang === 'uz' ? 'Vakansiya toifasi' : 'Категория вакансии'}<input bind:value={f.category} maxlength="120" /></label>
      <label class="f">{app.lang === 'uz' ? 'Ochilish sababi' : 'Причина открытия'}<input bind:value={f.opening_reason} maxlength="500" /></label>
      <label class="f">{ht('hQuota')}<input type="number" min="1" bind:value={f.quota} /></label>
      <label class="f">{ht('hDesc')}<textarea bind:value={f.description} maxlength="5000"></textarea></label>
      {#if err}<p class="alert">{err}</p>{/if}
      <div class="row"><button type="button" class="btn" disabled={busy} onclick={() => creating = false}>{ht('hCancel')}</button><button class="btn grad" disabled={busy}>{ht('hCreate')}</button></div>
    </form>
  </Modal>
{/if}

<style>
  .vacancy-toolbar { margin-bottom: 1rem; }
  .vacancy-toolbar .f { min-width: 180px; }
  .toolbar-spacer { flex: 1; }
  .vacancy-row { cursor: pointer; }
  .vacancy-row:hover td, .vacancy-row:focus-visible td { background: color-mix(in srgb, var(--accent) 10%, transparent); outline: none; }
  .sm2 { padding: 4px 10px; font-size: 12px; }
  .warn { color: var(--warn); }
</style>
