<script lang="ts">
  // Конструктор мини-теста: вручную или черновик от ИИ (его нужно проверить и сохранить самому).
  import { api } from '../lib/api';
  import Modal from '../components/Modal.svelte';
  import { lt } from './l18n';

  let { item, onclose, onsaved }: { item: any; onclose: () => void; onsaved: (has: boolean) => void } = $props();
  type Q = { q_ru: string; q_uz: string; o_ru: string[]; o_uz: string[]; a: number };
  let qs: Q[] = $state([]), err = $state(''), busy = $state(false), ai = $state(false), draft = $state(false);
  const blank = (): Q => ({ q_ru: '', q_uz: '', o_ru: ['', ''], o_uz: ['', ''], a: 0 });

  api.get(`/api/library/${item.id}/quiz/edit`).then((r: any) => { qs = r.questions; if (!qs.length) qs = [blank(), blank(), blank()]; }).catch(() => (err = lt('err')));

  async function generate() {
    ai = true; err = '';
    try { const r = await api.post(`/api/library/${item.id}/quiz/generate`, { count: 5 }); qs = r.questions; draft = true; }
    catch (e: any) { err = e?.status === 503 ? lt('q_ai_off') : lt('q_ai_bad'); }
    ai = false;
  }
  function addOpt(q: Q) { if (q.o_ru.length < 5) { q.o_ru.push(''); q.o_uz.push(''); } }
  function delOpt(q: Q, j: number) { if (q.o_ru.length > 2) { q.o_ru.splice(j, 1); q.o_uz.splice(j, 1); if (q.a >= q.o_ru.length) q.a = 0; else if (q.a > j) q.a--; } }
  async function save(list: Q[]) {
    busy = true; err = '';
    try { await api.put(`/api/library/${item.id}/quiz`, { questions: list }); onsaved(list.length > 0); }
    catch { err = lt('q_bad'); }
    busy = false;
  }
</script>

<Modal wide {onclose}>
  <h2 class="l-sec">{lt('q_edit')}</h2>
  <p class="muted small">{item.title}</p>
  {#if draft}<div class="alert">{lt('q_draft')}</div>{/if}
  {#if err}<div class="alert">{err}</div>{/if}
  {#each qs as q, i}
    <fieldset class="l-q">
      <legend>{i + 1}</legend>
      <input class="l-in" placeholder={lt('q_q_ru')} bind:value={q.q_ru} maxlength="300" />
      <input class="l-in" placeholder={lt('q_q_uz')} bind:value={q.q_uz} maxlength="300" />
      {#each q.o_ru as _o, j}
        <div class="l-orow">
          <input type="radio" name={`c${i}`} checked={q.a === j} onchange={() => (q.a = j)} aria-label={lt('q_correct')} />
          <input class="l-in" placeholder={`${lt('q_opt')} ${j + 1} (RU)`} bind:value={q.o_ru[j]} maxlength="200" />
          <input class="l-in" placeholder="UZ" bind:value={q.o_uz[j]} maxlength="200" />
          <button class="btn sm" disabled={q.o_ru.length <= 2} onclick={() => delOpt(q, j)} aria-label={lt('q_del_opt')}>−</button>
        </div>
      {/each}
      <div class="row"><button class="btn sm" disabled={q.o_ru.length >= 5} onclick={() => addOpt(q)}>＋ {lt('q_opt')}</button><button class="btn sm" onclick={() => qs.splice(i, 1)}>{lt('q_del')}</button></div>
    </fieldset>
  {/each}
  <div class="row">
    <button class="btn" disabled={qs.length >= 10} onclick={() => qs.push(blank())}>＋ {lt('q_add')}</button>
    <button class="btn" disabled={ai} onclick={generate}>{ai ? '…' : lt('q_ai')}</button>
  </div>
  <div class="row">
    <button class="btn primary" disabled={busy} onclick={() => save(qs)}>{lt('f_save')}</button>
    <button class="btn" disabled={busy} onclick={() => save([])}>{lt('q_remove')}</button>
    <button class="btn" onclick={onclose}>{lt('f_cancel')}</button>
  </div>
</Modal>
