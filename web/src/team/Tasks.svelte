<script lang="ts">
  import Icon from '../components/Icon.svelte';
  import PageHelp from '../components/PageHelp.svelte';
  import { api } from '../lib/api';
  import { app } from '../lib/state.svelte';
  import { pt } from './p18n';
  import { fmtDate } from '../lib/format';

  // board — доска внутри «Входящих»: шапку рисует сама страница, после смены статуса она обновляет свой список
  let { board = false, onchange }: { board?: boolean; onchange?: () => void } = $props();
  const T = (ru: string, uz: string) => (app.lang === 'uz' ? uz : ru);
  const PRIO: Record<string, () => string> = { low: () => T('низкий', 'past'), normal: () => T('обычный', 'oddiy'), high: () => T('высокий', 'yuqori'), urgent: () => T('срочный', 'shoshilinch') };
  let items: any[] = $state([]), loading = $state(true), failed = $state(false), err = $state(''), busyId: number | null = $state(null);
  let viewMode = $state<'list' | 'kanban'>('kanban');

  const todo = $derived(items.filter((t) => !t.done_at && (t.status === 'todo' || !t.status)));
  const inProgress = $derived(items.filter((t) => !t.done_at && t.status === 'in_progress'));
  const review = $derived(items.filter((t) => !t.done_at && t.status === 'review'));
  const done = $derived(items.filter((t) => t.done_at || t.status === 'done'));

  async function load() {
    try { items = (await api.get('/api/tasks')).items; } catch { failed = true; } finally { loading = false; }
  }
  load();

  async function setStatus(t: any, status: string) {
    busyId = t.id; err = '';
    try {
      await api.post(`/api/tasks/${t.id}/status`, { status });
      await load(); onchange?.();
    } catch {
      err = pt('t_err');
    } finally {
      busyId = null;
    }
  }

  async function toggle(t: any) {
    busyId = t.id; err = '';
    try { await api.post(`/api/tasks/${t.id}/done`, { done: !t.done_at }); await load(); }
    catch { err = pt('t_err'); } finally { busyId = null; }
  }
</script>

{#if !board}<header class="page-head">
  <div>
    <h1>{pt('t_title')}<PageHelp topic="tasks" /></h1>
    <p class="sub">{pt('t_sub')}</p>
  </div>
  <div class="row" style="gap: 8px;">
    <button class="chip" class:on={viewMode === 'kanban'} onclick={() => (viewMode = 'kanban')}><Icon inline name="grid" /> {T('Канбан-доска', 'Doska')}</button>
    <button class="chip" class:on={viewMode === 'list'} onclick={() => (viewMode = 'list')}><Icon inline name="list" /> {T('Список', 'Ro‘yxat')}</button>
  </div>
</header>{/if}

{#if loading}<p class="muted"><span class="spin"></span></p>
{:else if failed}<p class="alert">{pt('t_load_err')}</p>
{:else}
  {#if err}<p class="alert u-2b583d7">{err}</p>{/if}
  {#if !items.length}
    <section class="card empty"><p class="u-5f296a9"><Icon inline name="spark" /> {pt('t_empty')}</p></section>
  {:else if viewMode === 'kanban'}
    <!-- Канбан-доска в стиле BigTech -->
    <div class="kanban-board">
      <!-- Колонка: К выполнению -->
      <div class="kb-col">
        <div class="kb-col-head">
          <span class="kb-dot dot-todo"></span>
          <h4>{T('К выполнению', 'Bajarilishi kerak')}</h4>
          <span class="aside">{todo.length}</span>
        </div>
        <div class="kb-col-cards">
          {#each todo as t (t.id)}
            <div class="kb-card">
              <div class="kb-card-top">
                <b class="ttl">{t.title}</b>
                <span class="kb-badge badge-{t.priority || 'normal'}">{PRIO[t.priority]?.() ?? t.priority ?? ''}</span>
              </div>
              {#if t.note}<p class="small muted note">{t.note}</p>{/if}
              <div class="meta xs">
                <span class={t.overdue ? 'pill-bad' : 'muted'}>{t.due ? pt('t_due', { d: fmtDate(t.due + 'T12:00:00Z') }) : pt('t_no_due')}</span>
                {#if t.by_name}<span class="muted">{pt('t_by', { n: t.by_name })}</span>{/if}
              </div>
              <div class="kb-card-actions">
                <button class="btn sm" disabled={busyId === t.id} onclick={() => setStatus(t, 'in_progress')}>{T('В работу →', 'Ishga olish →')}</button>
              </div>
            </div>
          {:else}
            <p class="muted small text-center">{T('Нет задач', 'Vazifa yo‘q')}</p>
          {/each}
        </div>
      </div>

      <!-- Колонка: В работе -->
      <div class="kb-col">
        <div class="kb-col-head">
          <span class="kb-dot dot-progress"></span>
          <h4>{T('В работе', 'Ishda')}</h4>
          <span class="aside">{inProgress.length}</span>
        </div>
        <div class="kb-col-cards">
          {#each inProgress as t (t.id)}
            <div class="kb-card in-work">
              <div class="kb-card-top">
                <b class="ttl">{t.title}</b>
                <span class="kb-badge badge-{t.priority || 'normal'}">{PRIO[t.priority]?.() ?? t.priority ?? ''}</span>
              </div>
              {#if t.note}<p class="small muted note">{t.note}</p>{/if}
              <div class="meta xs">
                <span class={t.overdue ? 'pill-bad' : 'muted'}>{t.due ? pt('t_due', { d: fmtDate(t.due + 'T12:00:00Z') }) : pt('t_no_due')}</span>
              </div>
              <div class="kb-card-actions">
                <button class="btn sm" disabled={busyId === t.id} onclick={() => setStatus(t, 'todo')}>{T('← Назад', '← Orqaga')}</button>
                <button class="btn sm" disabled={busyId === t.id} onclick={() => setStatus(t, 'review')}>{T('На проверку →', 'Tekshiruvga →')}</button>
              </div>
            </div>
          {:else}
            <p class="muted small text-center">{T('Нет задач', 'Vazifa yo‘q')}</p>
          {/each}
        </div>
      </div>

      <!-- Колонка: На проверке -->
      <div class="kb-col">
        <div class="kb-col-head">
          <span class="kb-dot dot-review"></span>
          <h4>{T('На проверке', 'Tekshiruvda')}</h4>
          <span class="aside">{review.length}</span>
        </div>
        <div class="kb-col-cards">
          {#each review as t (t.id)}
            <div class="kb-card">
              <div class="kb-card-top">
                <b class="ttl">{t.title}</b>
                <span class="kb-badge badge-{t.priority || 'normal'}">{PRIO[t.priority]?.() ?? t.priority ?? ''}</span>
              </div>
              {#if t.note}<p class="small muted note">{t.note}</p>{/if}
              <div class="meta xs">
                <span class={t.overdue ? 'pill-bad' : 'muted'}>{t.due ? pt('t_due', { d: fmtDate(t.due + 'T12:00:00Z') }) : pt('t_no_due')}</span>
              </div>
              <div class="kb-card-actions">
                <button class="btn sm" disabled={busyId === t.id} onclick={() => setStatus(t, 'in_progress')}>{T('← В работу', '← Ishga')}</button>
                <button class="btn sm grad" disabled={busyId === t.id} onclick={() => setStatus(t, 'done')}>{T('Готово ✓', 'Bajarildi ✓')}</button>
              </div>
            </div>
          {:else}
            <p class="muted small text-center">{T('Нет задач', 'Vazifa yo‘q')}</p>
          {/each}
        </div>
      </div>

      <!-- Колонка: Завершено -->
      <div class="kb-col">
        <div class="kb-col-head">
          <span class="kb-dot dot-done"></span>
          <h4>{T('Завершено', 'Bajarilgan')}</h4>
          <span class="aside">{done.length}</span>
        </div>
        <div class="kb-col-cards">
          {#each done as t (t.id)}
            <div class="kb-card isdone">
              <div class="kb-card-top">
                <b class="ttl">{t.title}</b>
              </div>
              {#if t.note}<p class="small muted note">{t.note}</p>{/if}
              <div class="kb-card-actions">
                <button class="btn sm" disabled={busyId === t.id} onclick={() => setStatus(t, 'todo')}>{T('Вернуть', 'Qaytarish')}</button>
              </div>
            </div>
          {:else}
            <p class="muted small text-center">{T('Нет задач', 'Vazifa yo‘q')}</p>
          {/each}
        </div>
      </div>
    </div>
  {:else}
    <!-- Традиционный списочный вид -->
    <div class="grid cols">
      {#snippet row(t: any)}
        <div class="task" class:isdone={t.done_at}>
          <label class="chk"><input type="checkbox" checked={!!t.done_at} disabled={busyId === t.id} onchange={() => toggle(t)} aria-label={t.title} /></label>
          <div class="body">
            <b class="ttl">{t.title}</b>
            {#if t.note}<p class="small muted note">{t.note}</p>{/if}
            <div class="meta xs">
              <span class={t.overdue ? 'pill-bad' : 'muted'}>{t.due ? pt('t_due', { d: fmtDate(t.due + 'T12:00:00Z') }) : pt('t_no_due')}</span>
              {#if t.overdue}<span class="tagx bad">{pt('t_overdue')}</span>{/if}
              {#if t.from_ai}<span class="tagx ai"><Icon inline name="bot" /> {pt('t_ai')}</span>{/if}
              {#if t.by_name}<span class="muted">{pt('t_by', { n: t.by_name })}</span>{/if}
            </div>
          </div>
        </div>
      {/snippet}
      <section class="card">
        <div class="card-head"><h3>{pt('t_open')}</h3><span class="aside">{todo.length + inProgress.length + review.length}</span></div>
        {#each [...todo, ...inProgress, ...review] as t (t.id)}{@render row(t)}{:else}<p class="muted">{pt('t_empty')}</p>{/each}
      </section>
      {#if done.length}
        <section class="card">
          <div class="card-head"><h3>{pt('t_done')}</h3><span class="aside">{done.length}</span></div>
          {#each done as t (t.id)}{@render row(t)}{/each}
        </section>
      {/if}
    </div>
  {/if}
{/if}

<style>
  .kanban-board {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
    gap: 16px;
    align-items: flex-start;
    overflow-x: auto;
    padding-bottom: 16px;
  }
  .kb-col {
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 16px;
    padding: 14px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .kb-col-head {
    display: flex;
    align-items: center;
    gap: 8px;
    padding-bottom: 8px;
    border-bottom: 1px solid var(--border);
  }
  .kb-col-head h4 { font-size: 14px; font-weight: 700; flex: 1; }
  .kb-dot { width: 8px; height: 8px; border-radius: 50%; }
  .dot-todo { background: #3b82f6; }
  .dot-progress { background: #f59e0b; }
  .dot-review { background: #a855f7; }
  .dot-done { background: #10b981; }

  .kb-col-cards { display: flex; flex-direction: column; gap: 10px; min-height: 120px; }
  .kb-card {
    background: var(--card-2);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    box-shadow: 0 1px 3px rgba(0,0,0,.04);
    transition: transform .15s ease, border-color .15s ease;
  }
  .kb-card:hover { transform: translateY(-2px); border-color: var(--accent); }
  .kb-card.in-work { border-left: 3px solid #f59e0b; }
  .kb-card.isdone { opacity: .7; text-decoration: line-through; }
  .kb-card-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }
  .kb-badge { font-size: 10px; font-weight: 700; text-transform: uppercase; padding: 2px 6px; border-radius: 6px; }
  .badge-urgent { background: rgba(239, 68, 68, .15); color: #ef4444; }
  .badge-high { background: rgba(249, 115, 22, .15); color: #f97316; }
  .badge-normal { background: rgba(59, 130, 246, .12); color: #3b82f6; }
  .badge-low { background: rgba(100, 116, 139, .15); color: #64748b; }
  .kb-card-actions { display: flex; justify-content: flex-end; gap: 6px; margin-top: 4px; padding-top: 6px; border-top: 1px solid color-mix(in srgb, var(--border) 50%, transparent); }

  .cols { grid-template-columns: repeat(auto-fit, minmax(min(100%, 420px), 1fr)); align-items: start; }
  .empty { text-align: center; padding: 48px 20px; }
  .task { display: flex; gap: 12px; align-items: flex-start; padding: 14px 0; border-top: 1px solid var(--border); }
  .task:first-of-type { border-top: 0; }
  .body { min-width: 0; flex: 1; }
  .ttl { overflow-wrap: anywhere; font-size: 14px; }
  .isdone .ttl { text-decoration: line-through; color: var(--muted); font-weight: 500; }
  .note { margin-top: 2px; overflow-wrap: anywhere; white-space: pre-wrap; font-size: 13px; }
  .meta { display: flex; flex-wrap: wrap; gap: 6px 12px; margin-top: 6px; align-items: center; }
  .tagx { padding: 2px 9px; border-radius: 999px; font-weight: 600; }
  .tagx.bad { background: color-mix(in srgb, var(--bad) 14%, transparent); color: var(--bad); }
  .tagx.ai { background: color-mix(in srgb, var(--accent) 14%, transparent); color: var(--accent-ink); }
</style>
