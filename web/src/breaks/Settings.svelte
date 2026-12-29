<script lang="ts">
  import { api } from '../lib/api';
  import ErrorState from '../components/ErrorState.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import { bt, btErr } from './b18n';
  let d: any = $state(null), err: unknown = $state(null), msg = $state(''), busy = $state(false);
  const load = () => api.get('/api/breaks/settings').then((r) => { d = r; err = null; }).catch((e) => (err = e));
  load();
  const s = $derived(d?.settings);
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
      <label>{bt('sEach')}<input type="number" min="0" max="240" required bind:value={s.each} /></label>
      <label>{bt('sExits')}<input type="number" min="0" max="50" required bind:value={s.max_exits} /></label>
      <label>{bt('sBonus')}<input type="number" min="0" max="240" required bind:value={s.bonus_max} /></label>
      <label>{bt('sMinBonus')}<input type="number" min="0" max="240" required bind:value={s.min_bonus} /></label>
      <label>{bt('sOne')}<input type="number" min="0" max="240" required bind:value={s.max_one} /></label>
      <label>{bt('sMinLunch')}<input type="number" min="0" max={s.lunch} required bind:value={s.min_lunch} /></label>
      <label>{bt('sOut1')}<input type="number" min="1" max="50" required bind:value={s.max_out[1]} /></label>
      <label>{bt('sOut2')}<input type="number" min="1" max="50" required bind:value={s.max_out[2]} /></label>
      <label>{bt('sClear')}<input type="number" min="0" max="240" required bind:value={s.clear_max} /></label>
      <p class="muted small">{bt('sAll')}</p>
      <label class="opt"><input type="checkbox" bind:checked={s.office_only} />{bt('sOffice')}</label>
      <div class="who"><span>{bt('sOfficeIps')}: <b>{d.office_ips.join(', ') || bt('sOfficeNone')}</b></span>{#if !d.office_ips.includes(d.my_ip)}<button type="button" class="btn sm" onclick={addOffice}>{bt('sOfficeAdd')} ({d.my_ip})</button>{/if}</div>
      <fieldset>
        <legend>{bt('sCtl')}</legend>
        {#each d.controllers as x (x.id)}<div class="who"><span><b>{x.name}</b> <span class="muted small">{x.position}</span></span></div>{:else}<p class="muted">{bt('sCtlNone')}</p>{/each}
        <p class="muted small">{bt('sCtlHint')}</p>
        <a class="btn sm" href="#/admin/users">{bt('sCtlOpen')}</a>
      </fieldset>
      <div class="end"><button class="btn grad" disabled={busy}>{bt('save')}</button><span role="status">{msg}</span></div>
    </form>
  {/if}
</section>

<style>
  form { display: grid; gap: 14px; max-width: 560px; }
  label { display: flex; justify-content: space-between; align-items: center; gap: 14px; }
  input[type='number'] { width: 96px; }
  .opt { justify-content: flex-start; min-height: 36px; } .opt input { width: 18px; height: 18px; flex: none; }
  fieldset { border: 1px solid var(--border); border-radius: 14px; padding: 10px 16px 14px; margin: 0; }
  legend { font-weight: 700; padding: 0 6px; }
  .who { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 6px 0; }
  .end { display: flex; align-items: center; gap: 14px; }
  input[type='number'] { flex: none; }
</style>
