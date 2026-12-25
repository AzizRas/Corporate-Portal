<script lang="ts">
  // Выбор файла Excel: нажать или перетащить.
  import { t } from './core.svelte';
  let { label, hint, busy, onfile }: { label: string; hint: string; busy: boolean; onfile: (f: File) => void } = $props();
  let over = $state(false);
  const take = (f?: File) => { if (f && !busy) onfile(f); };
</script>

<label class="btn az-pick filedrop" class:over ondragover={(e) => { e.preventDefault(); over = true; }} ondragleave={() => (over = false)} ondrop={(e) => { e.preventDefault(); over = false; take(e.dataTransfer?.files[0]); }}>
  <span>{busy ? t('Читаем файл…', 'Fayl o‘qilmoqda…') : label}<small>{hint}</small></span>
  <input type="file" class="sr" accept=".ods,.xlsx" disabled={busy} onchange={(e) => { take(e.currentTarget.files?.[0]); e.currentTarget.value = ''; }} /></label>
