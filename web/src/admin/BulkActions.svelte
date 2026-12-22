<script lang="ts">
  // Действие сразу для выделенных: перевод в другое подразделение или часы смены. Итог показывается здесь же: сколько изменено и сколько пропущено.
  import { api } from '../lib/api';
  import { app } from '../lib/state.svelte';
  import { friendlyError } from '../lib/errors';
  import Modal from '../components/Modal.svelte';
  let { kind, people, places, heads, onclose, ondone }: {
    kind: 'transfer' | 'hours'; people: any[]; places: { id: number; label: string }[]; heads: Set<number>; onclose: () => void; ondone: () => Promise<unknown>;
  } = $props();
  const uz = $derived(app.lang === 'uz');
  const t = (ru: string, z: string) => (uz ? z : ru);
  // список фиксируется при открытии: после перевода человек может уйти из фильтра
  // svelte-ignore state_referenced_locally
  const who = people.map((u) => ({ id: u.id as number, name: u.name as string, node: u.node_id as number | null }));
  let node = $state(''), date = $state(''), from = $state('09:00'), to = $state('19:00');
  let busy = $state(false), err = $state(''), res: null | { changed: number; skipped: number; planned?: string; undo?: any[] } = $state(null), undone = $state(false);
  const there = $derived(kind === 'transfer' && node ? who.filter((u) => u.node === Number(node)).length : 0);
  const leaders = who.filter((u) => heads.has(u.id));
  const ready = $derived(kind === 'transfer' ? !!node && there < who.length : !!from && !!to && from !== to);
  async function run(e: SubmitEvent) {
    e.preventDefault(); if (busy || !ready) return;
    busy = true; err = '';
    const user_ids = who.map((u) => u.id);
    try {
      if (kind === 'transfer') { const r = await api.post('/api/org/transfers/bulk', { user_ids, node_id: Number(node), date: date || undefined }); res = { changed: r.changed, skipped: r.skipped, planned: r.applied ? '' : r.date }; }
      else { const r = await api.post('/api/schedule/bulk-pattern', { user_ids, preset: 'hours', shift_start: from, shift_end: to }); res = { changed: r.changed, skipped: r.skipped, undo: r.undo }; }
      await ondone().catch(() => {});
    } catch (x) { err = friendlyError(x, app.lang); } finally { busy = false; }
  }
  async function undo() {
    if (busy || !res?.undo) return;
    busy = true; err = '';
    try { await api.post('/api/schedule/pattern-restore', { items: res.undo }); undone = true; await ondone().catch(() => {}); }
    catch (x) { err = friendlyError(x, app.lang); } finally { busy = false; }
  }
</script>

<Modal onclose={() => { if (!busy) onclose(); }}>
  <form class="stack" onsubmit={run}>
    <h2>{kind === 'transfer' ? t('Перевести сотрудников', 'Xodimlarni ko‘chirish') : t('Сменить часы работы', 'Ish soatlarini o‘zgartirish')}</h2>
    {#if res}
      <div class="alert ok" role="status">{#if undone}{t('Прежние часы возвращены.', 'Avvalgi soatlar qaytarildi.')}
        {:else}{res.planned ? t(`Перевод запланирован на ${res.planned}`, `Ko‘chirish ${res.planned} sanasiga rejalashtirildi`) : t('Готово', 'Tayyor')}: {res.changed}.{#if res.skipped} {t('Пропущено', 'O‘tkazib yuborildi')}: {res.skipped}.{/if}{/if}</div>
    {:else}
      <p><b>{t('Выбрано', 'Tanlandi')}: {who.length}.</b> <span class="muted">{who.slice(0, 5).map((u) => u.name).join(', ')}{#if who.length > 5}&nbsp;{t(`и ещё ${who.length - 5}`, `va yana ${who.length - 5} kishi`)}{/if}</span></p>
      {#if kind === 'transfer'}
        <label class="f">{t('Куда', 'Qayerga')}<select bind:value={node} required><option value="">—</option>{#each places as p (p.id)}<option value={String(p.id)}>{p.label}</option>{/each}</select></label>
        <label class="f">{t('С даты (пусто — сегодня)', 'Sanadan (bo‘sh — bugun)')}<input type="date" bind:value={date} /></label>
        {#if there}<p class="muted small">{t(`Уже там: ${there} — их перевод не коснётся.`, `Allaqachon o‘sha yerda: ${there} — ular o‘zgarmaydi.`)}</p>{/if}
        {#if leaders.length}<p class="ba-warn small">{t('Возглавляют подразделения', 'Bo‘linma rahbarlari')}: {leaders.map((u) => u.name).join(', ')}. {t('Руководство за ними сохранится.', 'Rahbarligi saqlanib qoladi.')}</p>{/if}
        <p class="muted small">{t('Руководитель сменится по структуре, каждый перевод попадёт в журнал.', 'Rahbar tuzilma bo‘yicha almashadi, har bir ko‘chirish jurnalga yoziladi.')}</p>
      {:else}
        <div class="ba-hours"><label class="f">{t('Смена с', 'Smena boshi')}<input type="time" bind:value={from} required /></label><label class="f">{t('Смена до', 'Smena oxiri')}<input type="time" bind:value={to} required /></label></div>
        <p class="muted small">{t('Меняются только часы: выходные и согласованные дни остаются как есть. Сотрудники получат уведомление.', 'Faqat soatlar o‘zgaradi: dam olish kunlari va kelishilgan kunlar saqlanadi. Xodimlarga bildirishnoma boradi.')}</p>
      {/if}
    {/if}
    {#if err}<div class="alert" role="alert">{err}</div>{/if}
    <div class="row ba-end">
      {#if res}{#if res.undo?.length && !undone}<button type="button" class="btn" disabled={busy} onclick={undo}>{t('Вернуть прежние часы', 'Avvalgi soatlarni qaytarish')}</button>{/if}<button type="button" class="btn grad" disabled={busy} onclick={onclose}>{t('Закрыть', 'Yopish')}</button>
      {:else}<button type="button" class="btn" disabled={busy} onclick={onclose}>{t('Отмена', 'Bekor qilish')}</button><button class="btn grad" disabled={busy || !ready}>{kind === 'transfer' ? t('Перевести', 'Ko‘chirish') : t('Сменить', 'O‘zgartirish')} ({who.length - there})</button>{/if}
    </div>
  </form>
</Modal>

<style>
  .ba-end { justify-content: flex-end; flex-wrap: wrap; } .ba-hours { display: grid; grid-template-columns: 1fr 1fr; gap: var(--sp-3); } .ba-warn { color: var(--warning); }
</style>
