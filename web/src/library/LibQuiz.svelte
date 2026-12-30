<script lang="ts">
  // Мини-тест к материалу: прохождение даёт «Изучено». Верные ответы сервер не раскрывает.
  import { api } from '../lib/api';
  import Modal from '../components/Modal.svelte';
  import { app } from '../lib/state.svelte';
  import { lt } from './l18n';

  let { item, onclose, ondone }: { item: any; onclose: () => void; ondone: (r: any) => void } = $props();
  let qz: any = $state(null), err = $state(''), busy = $state(false), res: any = $state(null);
  let ans: number[] = $state([]);
  const uz = $derived(app.lang === 'uz');

  api.get(`/api/library/${item.id}/quiz`).then((r: any) => { qz = r; ans = r.questions.map(() => -1); }).catch(() => (err = lt('err')));

  // пока тест не сдан, окно «Спросить ИИ» скрыто
  $effect(() => { if (res?.passed) return; app.noAi = true; return () => { app.noAi = false; }; });

  const ready = $derived(qz && ans.every((x) => x >= 0));
  async function submit() {
    busy = true; err = '';
    try {
      res = await api.post(`/api/library/${item.id}/quiz/submit`, { answers: ans });
      if (res.passed) ondone(res);
      else ans = qz.questions.map(() => -1);
    } catch (e: any) { err = e?.status === 429 ? lt('q_limit') : lt('err'); }
    busy = false;
  }
</script>

<Modal wide {onclose}>
  <h2 class="l-sec">{lt('q_title')}</h2>
  <p class="muted small">{item.title}</p>
  {#if err}<div class="alert">{err}</div>{/if}
  {#if res?.passed}
    <p class="l-qres ok">{lt('q_pass', { s: res.score, t: res.total })}</p>
    <div class="row"><button class="btn primary" onclick={onclose}>{lt('close')}</button></div>
  {:else if qz}
    {#if res}<p class="l-qres bad">{lt('q_fail', { s: res.score, t: res.total, p: res.pass })} {res.tries_left > 0 ? lt('q_left', { n: res.tries_left }) : lt('q_limit')}</p>{/if}
    {#if !(res && res.tries_left === 0)}
      <p class="muted small">{lt('q_rule', { p: qz.pass, t: qz.questions.length })}</p>
      {#each qz.questions as x, i}
        <fieldset class="l-q">
          <legend>{i + 1}. {uz ? x.q_uz : x.q_ru}</legend>
          {#each uz ? x.o_uz : x.o_ru as o, j}
            <label class="l-opt"><input type="radio" name={`q${i}`} checked={ans[i] === j} onchange={() => (ans[i] = j)} />{o}</label>
          {/each}
        </fieldset>
      {/each}
      <div class="row"><button class="btn primary" disabled={!ready || busy} onclick={submit}>{lt('q_send')}</button><button class="btn" onclick={onclose}>{lt('f_cancel')}</button></div>
    {:else}<div class="row"><button class="btn" onclick={onclose}>{lt('close')}</button></div>{/if}
  {:else if !err}<span class="spin"></span>{/if}
</Modal>
