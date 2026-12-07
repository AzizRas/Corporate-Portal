<script lang="ts">
  import Icon from '../components/Icon.svelte';
  import { api } from '../lib/api';
  import { tt } from './tr18n';
  import { T, loadMe } from './store.svelte';
  import Face from './Face.svelte';

  // Пульс-опрос стажёра (макет 10): 3 вопроса по шкале из пяти смайликов, комментарий по желанию, потом «Спасибо» и значок.
  const me = $derived(T.me);
  const day = $derived(me?.pulse?.due ?? null);
  const QS = ['pulse_q1', 'pulse_q2', 'pulse_q3'];
  const DAYS = [3, 7, 30];
  let step = $state(0), ans = $state<(number | null)[]>([null, null, null]), comment = $state(''), busy = $state(false), err = $state(''), sentDay = $state<number | null>(null);
  const cur = $derived(ans[step]);
  const nextDay = $derived(sentDay ? DAYS.find((d) => d > sentDay!) ?? null : null);

  async function next() {
    if (!cur || busy) return;
    if (step < 2) { step += 1; return; }
    busy = true; err = '';
    try {
      await api.post('/api/training/pulse', { day, answers: ans, comment });
      sentDay = day; await loadMe(true);
    } catch { err = tt('error'); } finally { busy = false; }
  }
</script>

<a class="tr-back" href="#/training"><Icon name="back" inline /> {tt('back_plan')}</a>

<div class="tr-pulse">
  {#if sentDay}
    <section class="tr-pulse-done">
      <span class="tr-badge-i xl tr-bc-r" aria-hidden="true"><Icon name="heart" /></span>
      <h2>{tt('pulse_thx')}</h2>
      <p class="muted">{tt('pulse_thx_t')}{#if nextDay}{' '}{tt('pulse_next', { n: nextDay })}{/if}</p>
      <a class="btn" href="#/training">{tt('back_plan')}</a>
    </section>
  {:else if !day}
    <p class="muted">{tt('pulse_none')}</p>
  {:else}
    <div class="tr-pulse-top">
      <span class="muted small">{tt('pulse_of', { n: day })}</span>
      <div class="tr-segs" aria-hidden="true">{#each QS as _, i}<i class:cur={i <= step}></i>{/each}</div>
    </div>
    <h2 class="tr-pulse-q" id="pq">{tt(QS[step])}</h2>
    <div class="tr-faces" role="radiogroup" aria-labelledby="pq">
      {#each [1, 2, 3, 4, 5] as n}
        <button type="button" role="radio" aria-checked={cur === n} aria-label={tt(`pulse_f${n}`)} title={tt(`pulse_f${n}`)}
          class="tr-facebtn f{n}" class:on={cur === n} onclick={() => (ans[step] = n)}><Face n={n as 1 | 2 | 3 | 4 | 5} /></button>
      {/each}
    </div>
    <div class="tr-faces-lab muted small"><span>{tt('pulse_lo')}</span><span>{cur ? tt(`pulse_f${cur}`) : ''}</span><span>{tt('pulse_hi')}</span></div>
    {#if step === 2}
      <label class="f">{tt('pulse_c')}<textarea rows="3" bind:value={comment} maxlength="1000"></textarea></label>
    {/if}
    <p class="tr-priv muted small"><Icon name="lock" inline /> {tt('pulse_priv')}</p>
    {#if err}<div class="alert">{err}</div>{/if}
    <div class="tr-pulse-foot">
      {#if step > 0}<button class="btn" onclick={() => (step -= 1)}>{tt('prev')}</button>{/if}
      <button class="btn grad" disabled={!cur || busy} onclick={next}>{step < 2 ? tt('next') : tt('pulse_send')}</button>
    </div>
  {/if}
</div>
