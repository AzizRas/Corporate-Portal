<script lang="ts">
  import { api, ApiError } from '../lib/api';
  import { app } from '../lib/state.svelte';
  import { t } from '../lib/i18n';
  import { monthLong } from '../lib/format';
  import { gt } from './g18n';
  import Modal from '../components/Modal.svelte';

  let data: any = $state(null), open: any = $state(null), answers: Record<string, number> = $state({});
  let fContinue = $state(''), fImprove = $state('');
  let err = $state(''), saving = $state(false);
  const load = async () => (data = await api.get('/api/growth/survey'));
  load();

  const nm = (c: any) => (app.lang === 'uz' ? c.name_uz || c.name_ru : c.name_ru);
  const qs = (c: any) => (app.lang === 'uz' ? c.question_uz || c.question_ru : c.question_ru);
  const comp = (id: string) => data.competencies.find((c: any) => c.id === id);
  const lv = ['lvl1', 'lvl2', 'lvl3', 'lvl4', 'lvl5'] as const;

  const rounds = $derived(data ? [...new Set<number>(data.tasks.map((x: any) => x.round))].sort() : []);
  const total = $derived(data ? data.tasks.length : 0);
  const done = $derived(data ? data.tasks.filter((x: any) => x.done).length : 0);
  const kindOf = (r: number) => data.tasks.find((x: any) => x.round === r)?.kind;

  function start(task: any) { open = task; answers = {}; fContinue = ''; fImprove = ''; err = ''; }
  async function send() {
    saving = true; err = '';
    try {
      await api.post('/api/growth/survey', {
        round: open.round,
        target_id: open.target.id,
        answers,
        feedback_continue: fContinue.trim() || undefined,
        feedback_improve: fImprove.trim() || undefined,
      });
      open = null;
      await load();
    }
    catch (e) { err = e instanceof ApiError && e.code === 'already' ? gt('sv_already') : gt('sv_err'); }
    finally { saving = false; }
  }
  const ready = $derived(open ? open.comps.every((c: string) => answers[c] >= 1) : false);
</script>

{#if !data}<span class="spin"></span>{:else}
  <div class="card hl u-49f14f8">
    <div class="card-head"><h3>{gt('sv_title')} · {monthLong(data.period)}</h3><span class="aside">{done} / {total}</span></div>
    <div class="g-prog"><i style:width={`${total ? (done / total) * 100 : 0}%`}></i></div>
    <p class="muted small u-56f4356">{gt('sv_hint')}</p>
  </div>

  <div class="g-grid">
    {#each rounds as r}
      <section class="card">
        <div class="card-head"><h3>{kindOf(r) === 'full' ? gt('sv_full') : `${gt('sv_short')} ${r}`}</h3>
          <span class="aside">{data.tasks.filter((x: any) => x.round === r && x.done).length} / {data.tasks.filter((x: any) => x.round === r).length}</span></div>
        <p class="muted xs u-4e420af">{data.tasks.find((x: any) => x.round === r).comps.map((c: string) => nm(comp(c))).join(' · ')}</p>
        <div>
          {#each data.tasks.filter((x: any) => x.round === r) as task}
            <div class="g-task">
              <div class="who">{task.type === 'self' ? gt('sv_self') : task.target.name}<small>{gt('sv_t_' + task.type)}{task.target.position ? ` · ${task.target.position}` : ''}</small></div>
              {#if task.done}<span class="pill-ok small">✓ {gt('sv_done')}</span>
              {:else}<button class="btn sm grad" onclick={() => start(task)}>{gt('sv_go')}</button>{/if}
            </div>
          {/each}
        </div>
      </section>
    {/each}
  </div>
{/if}

{#if open}
  <Modal onclose={() => (open = null)}>
    <h2>{open.type === 'self' ? gt('sv_self_h') : `${open.target.name}`}</h2>
    <p class="muted small u-da12f28">{gt('sv_t_' + open.type)}{open.type !== 'self' ? ` · ${gt('sv_anon')}` : ''}</p>
    {#each open.comps as cid}
      {@const c = comp(cid)}
      <div class="g-q">{nm(c)}<small>{qs(c)}</small></div>
      <div class="g-lv">
        {#each [1, 2, 3, 4, 5] as n}<button class:on={answers[cid] === n} onclick={() => (answers[cid] = n)}><b>{n}</b>{t(lv[n - 1])}</button>{/each}
      </div>
    {/each}
    <div style="margin-top: 16px;">
      <label class="small muted" style="display: block; margin-bottom: 4px;">{app.lang === 'uz' ? 'Nimalarni davom ettirish kerak (kuchli tomonlar):' : 'Что стоит продолжать делать (сильные стороны):'}</label>
      <textarea bind:value={fContinue} rows="2" style="width: 100%; border: 1px solid var(--border, #ccc); border-radius: 8px; padding: 8px; font-size: 13px; box-sizing: border-box; background: var(--bg-card, #fff); color: inherit;" placeholder={app.lang === 'uz' ? 'Ijobiy odatlar va yutuqlar...' : 'Позитивные привычки, в чём коллега особенно хорош...'}></textarea>
    </div>
    <div style="margin-top: 10px; margin-bottom: 16px;">
      <label class="small muted" style="display: block; margin-bottom: 4px;">{app.lang === 'uz' ? 'Nimalarni yaxshilash yoki boshlash kerak (o‘sish zonasi):' : 'Что стоит улучшить или начать делать (зона роста):'}</label>
      <textarea bind:value={fImprove} rows="2" style="width: 100%; border: 1px solid var(--border, #ccc); border-radius: 8px; padding: 8px; font-size: 13px; box-sizing: border-box; background: var(--bg-card, #fff); color: inherit;" placeholder={app.lang === 'uz' ? 'Rivojlanish uchun takliflar...' : 'Конкретные советы для профессионального роста...'}></textarea>
    </div>
    {#if err}<div class="alert u-761d3ad">{err}</div>{/if}
    <div class="row u-455f8cc">
      <button class="btn" onclick={() => (open = null)}>{t('cancel')}</button>
      <button class="btn grad" disabled={!ready || saving} onclick={send}>{t('send')}</button>
    </div>
  </Modal>
{/if}
