<script lang="ts">
  import { api } from '../lib/api';
  import { app } from '../lib/state.svelte';
  import ErrorState from '../components/ErrorState.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import { bt, btErr } from './b18n';
  let d: any = $state(null), err: unknown = $state(null), find = $state(''), msg = $state(''), busy = $state(false);
  const load = () => api.get('/api/breaks/settings').then((r) => { d = r; err = null; }).catch((e) => (err = e));
  load();
  const s = $derived(d?.settings);
  const name = (id: number) => d.staff.find((x: any) => x.id === id)?.name ?? '#' + id;
  const found = $derived(find.trim() && d ? d.staff.filter((x: any) => !s.controllers.includes(x.id) && x.name.toLowerCase().includes(find.trim().toLowerCase())).slice(0, 8) : []);
  async function addOffice() { msg = ''; try { d.office_ips = (await api.post('/api/breaks/settings/office')).ips; } catch (x) { msg = btErr(x); } }
  async function save(e: Event) {
    e.preventDefault(); busy = true; msg = '';
    try { d.settings = (await api.put('/api/breaks/settings', s)).settings; msg = bt('saved'); } catch (x) { msg = btErr(x); }
    busy = false;
  }
</script>

<section class="card">
  {#if err}<ErrorState error={err} retry={load} />
  {:else if !d}<Skeleton rows={6} />
  {:else}
    <form onsubmit={save}>
      <label>{bt('sLunch')}<input type="number" min="5" max="240" required bind:value={s.lunch} /></label>
      <label>{bt('sRest')}<input type="number" min="5" max="240" required bind:value={s.rest} /></label>
      <label>{bt('sOut1')}<input type="number" min="1" max="50" required bind:value={s.max_out[1]} /></label>
      <label>{bt('sOut2')}<input type="number" min="1" max="50" required bind:value={s.max_out[2]} /></label>
      <label class="ch"><input type="checkbox" bind:checked={s.head_limited} />{bt('sHead')}</label>
      <label class="ch"><input type="checkbox" bind:checked={s.office_only} />{bt('sOffice')}</label>
      <div class="who"><span>{bt('sOfficeIps')}: <b>{d.office_ips.join(', ') || bt('sOfficeNone')}</b></span>{#if !d.office_ips.includes(d.my_ip)}<button type="button" class="btn sm" onclick={addOffice}>{bt('sOfficeAdd')} ({d.my_ip})</button>{/if}</div>
      <fieldset>
        <legend>{bt('sCtl')}</legend>
        {#each s.controllers as id (id)}<div class="who"><span>{name(id)}</span><button type="button" class="btn sm" onclick={() => (s.controllers = s.controllers.filter((x: number) => x !== id))}>{bt('remove')}</button></div>{/each}
        <input type="search" placeholder={bt('sCtlAdd')} aria-label={bt('sCtlAdd')} bind:value={find} />
        {#each found as x (x.id)}<button type="button" class="add" onclick={() => { s.controllers = [...s.controllers, x.id]; find = ''; }}>{x.name}<span class="muted small">{x.position}</span></button>{/each}
      </fieldset>
      <fieldset>
        <legend>{bt('sDepts')}</legend>
        {#each d.depts as x (x.id)}<label class="ch"><input type="checkbox" value={x.id} bind:group={s.depts} />{app.lang === 'uz' ? x.name_uz : x.name_ru}</label>{/each}
        <p class="muted small">{bt('sDeptsHint')}</p>
      </fieldset>
      <div class="end"><button class="btn grad" disabled={busy}>{bt('save')}</button><span role="status">{msg}</span></div>
    </form>
  {/if}
</section>

<style>
  form { display: grid; gap: 14px; max-width: 560px; }
  label { display: flex; justify-content: space-between; align-items: center; gap: 14px; }
  input[type='number'] { width: 96px; }
  .ch { justify-content: flex-start; min-height: 36px; } .ch input { width: 18px; height: 18px; flex: none; }
  fieldset { border: 1px solid var(--border); border-radius: 14px; padding: 10px 16px 14px; margin: 0; }
  legend { font-weight: 700; padding: 0 6px; }
  fieldset input[type='search'] { width: 100%; }
  .who { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 6px 0; }
  .add { display: flex; justify-content: space-between; gap: 10px; width: 100%; padding: 10px 6px; border: 0; border-top: 1px solid var(--border); background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
  .end { display: flex; align-items: center; gap: 14px; }
</style>
