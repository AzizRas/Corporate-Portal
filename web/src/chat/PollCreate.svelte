<script lang="ts">
  // Новый опрос: вопрос, 2–10 вариантов, анонимный или открытый, несколько ответов, викторина с правильным ответом.
  import { wt } from '../lib/w18n';
  import Icon from '../components/Icon.svelte';
  let { onclose, onsend }: { onclose: () => void; onsend: (p: { question: string; options: string[]; anonymous: boolean; multiple: boolean; correct: number | null }) => Promise<boolean> } = $props();
  let question = $state(''), options: string[] = $state(['', '']), anonymous = $state(true), multiple = $state(false), quiz = $state(false), correct = $state(0), busy = $state(false);
  const clean = $derived(options.map((o) => o.trim()).filter(Boolean));
  const ok = $derived(!!question.trim() && clean.length >= 2 && new Set(clean).size === clean.length && (!quiz || !!options[correct]?.trim()));
  function onOpt(i: number) { if (i === options.length - 1 && options[i].trim() && options.length < 10) options = [...options, '']; }
  function drop(i: number) { options = options.filter((_, k) => k !== i); if (options.length < 2) options = [...options, '']; if (correct >= options.length) correct = 0; }
  async function send() {
    if (!ok || busy) return;
    busy = true;
    // номер правильного — среди непустых вариантов
    const idx = quiz ? options.slice(0, correct).filter((o) => o.trim()).length : null;
    if (await onsend({ question: question.trim(), options: clean, anonymous, multiple: !quiz && multiple, correct: idx })) onclose();
    busy = false;
  }
</script>

<svelte:window onkeydown={(e) => { if (e.key === 'Escape') onclose(); }} />
<div class="pc-back" role="presentation" onclick={(e) => { if (e.target === e.currentTarget) onclose(); }}>
  <div class="pc" role="dialog" aria-modal="true" aria-label={wt('ch_poll_new')}>
    <header><h3>{wt('ch_poll_new')}</h3><button type="button" class="ch-ib" aria-label={wt('ch_close')} onclick={onclose}><Icon name="close" /></button></header>
    <label class="f">{wt('ch_poll_question')}<input bind:value={question} maxlength="300" placeholder={wt('ch_poll_question_ph')} /></label>
    <h4>{wt('ch_poll_options')}</h4>
    {#each options as _, i}
      <div class="pc-opt">
        {#if quiz}<input type="radio" name="pc-correct" checked={correct === i} onchange={() => (correct = i)} aria-label={wt('ch_poll_correct')} />{/if}
        <input bind:value={options[i]} maxlength="100" placeholder={wt('ch_poll_option_ph')} oninput={() => onOpt(i)} />
        {#if options.length > 2}<button type="button" class="ch-ib" aria-label={wt('ch_delete')} onclick={() => drop(i)}><Icon name="close" /></button>{/if}
      </div>
    {/each}
    <h4>{wt('ch_poll_settings')}</h4>
    <label class="pc-chk"><input type="checkbox" bind:checked={anonymous} />{wt('ch_poll_anon')}</label>
    <label class="pc-chk"><input type="checkbox" bind:checked={multiple} disabled={quiz} />{wt('ch_poll_multi')}</label>
    <label class="pc-chk"><input type="checkbox" bind:checked={quiz} />{wt('ch_poll_quiz_mode')}</label>
    {#if quiz}<p class="pc-hint">{wt('ch_poll_quiz_hint')}</p>{/if}
    <div class="pc-acts"><button type="button" class="btn sm" onclick={onclose}>{wt('ch_back')}</button><button type="button" class="btn sm grad" disabled={!ok || busy} onclick={send}>{wt('ch_poll_create')}</button></div>
  </div>
</div>

<style>
  .pc-back { position: fixed; inset: 0; z-index: 90; background: rgba(0,0,0,.45); display: grid; place-items: center; padding: 16px; }
  .pc { width: min(420px, 100%); max-height: 92vh; overflow-y: auto; background: var(--card); color: var(--text); border: 1px solid var(--border); border-radius: 16px; padding: 14px 18px 16px; display: flex; flex-direction: column; gap: 8px; box-shadow: 0 20px 50px rgba(0,0,0,.4); }
  header { display: flex; align-items: center; }
  header h3 { flex: 1; margin: 0; font-size: 17px; }
  h4 { margin: 6px 0 0; font-size: 12.5px; color: var(--muted); font-weight: 600; }
  .pc-opt { display: flex; align-items: center; gap: 8px; }
  .pc-opt input:not([type=radio]) { flex: 1; min-width: 0; }
  .pc-opt input[type=radio] { width: 18px; height: 18px; accent-color: var(--good); }
  .pc-chk { display: flex; align-items: center; gap: 10px; font-size: 14px; cursor: pointer; }
  .pc-chk input { width: 17px; height: 17px; accent-color: var(--accent); }
  .pc-hint { margin: 0; font-size: 12.5px; color: var(--muted); }
  .pc-acts { display: flex; justify-content: flex-end; gap: 8px; margin-top: 6px; }
</style>
