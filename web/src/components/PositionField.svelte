<script lang="ts">
  // Должность: название выбирается из принятых (справочник и те, что в ходу), код подставляется сам. «Другая…» — вписать своё, с подсказкой про опечатку.
  import { app } from '../lib/state.svelte';
  import { posKey, positionIndex, type PosCode, type PosName } from '../lib/positions';
  let { name = $bindable(), code = $bindable(), names, catalog, required = false }: { name: string; code: string; names: PosName[]; catalog: PosCode[]; required?: boolean } = $props();
  const uz = $derived(app.lang === 'uz');
  const t = (ru: string, z: string) => (uz ? z : ru);
  const idx = $derived(positionIndex(names, catalog));
  const known = $derived(idx.options.find((o) => o === name));
  let own = $state(false);
  const other = $derived(own || (!!posKey(name) && !known));
  const hint = $derived(other ? idx.suggest(name) ?? (idx.options.find((o) => posKey(o) === posKey(name)) || null) : null);
  function set(v: string) { own = false; name = v; const c = idx.code(v); if (c) code = c; }
  function pick(e: Event) { const v = (e.currentTarget as HTMLSelectElement).value; if (v === '__other') { own = true; name = ''; } else set(v); }
</script>

<label class="f">{t('Должность', 'Lavozim')}
  <select value={other ? '__other' : name ?? ''} onchange={pick} {required}>
    <option value="">—</option>{#each idx.options as o (o)}<option value={o}>{o}</option>{/each}<option value={'__other'}>{t('Другая…', 'Boshqa…')}</option>
  </select>
  {#if other}<input bind:value={name} oninput={() => (code = idx.code(name) ?? code)} maxlength="120" {required} aria-label={t('Название должности', 'Lavozim nomi')} placeholder={t('Название должности', 'Lavozim nomi')} />{/if}
  {#if hint}<button type="button" class="pf-hint" onclick={() => set(hint)}>{t('Похоже на', 'O‘xshashi')} «{hint}» — {t('выбрать', 'tanlash')}</button>{/if}</label>
<label class="f">{t('Ступень (для оценки и роста)', 'Daraja (baholash va o‘sish uchun)')}<select bind:value={code}>{#each catalog as p (p.code)}<option value={p.code}>{uz ? p.uz : p.ru}</option>{/each}</select></label>

<style>
  .pf-hint { border: 0; background: none; padding: 0; text-align: left; font: inherit; font-size: var(--fs-1); color: var(--accent-ink, var(--accent)); text-decoration: underline; cursor: pointer; }
</style>
