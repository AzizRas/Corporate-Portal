<script lang="ts">
  // Нажатие копирует текст. Без label показывает сам текст (номер заявки), с label — обычная кнопка.
  import Icon from '../components/Icon.svelte';
  import { t } from './core.svelte';
  let { text, label = '', title = '' }: { text: string; label?: string; title?: string } = $props();
  let result = $state(''), timer: ReturnType<typeof setTimeout> | undefined;
  async function copy(e: MouseEvent) {
    e.stopPropagation();
    let ok = true;
    try { await navigator.clipboard.writeText(text); }
    catch {
      // без https буфера нет: запасной способ. Поле кладём рядом с кнопкой: в окне фокус наружу не выпускают
      const area = Object.assign(document.createElement('textarea'), { value: text }), host = (e.target as HTMLElement).closest('dialog,[role=dialog]') ?? document.body;
      area.style.cssText = 'position:fixed;opacity:0'; host.append(area); area.select(); ok = document.execCommand('copy'); area.remove();
    }
    result = ok ? 'ok' : 'bad'; clearTimeout(timer); timer = setTimeout(() => (result = ''), 1400);
  }
  const said = $derived(result === 'ok' ? t('Скопировано', 'Nusxalandi') : result ? t('Не скопировалось', 'Nusxalab bo‘lmadi') : '');
</script>

<button type="button" class={label ? 'btn sm' : 'az-copy'} class:ok={result === 'ok'} disabled={!text} title={title || t('Скопировать номер заявки', 'Ariza raqamini nusxalash')} aria-label={label ? undefined : `${title || t('Скопировать номер заявки', 'Ariza raqamini nusxalash')} ${text}`} onclick={copy}>
  {#if label}{said || label}{:else}<b>{text}</b><Icon name={result === 'ok' ? 'check' : 'copy'} inline />{/if}</button><span class="sr" role="status">{said}</span>

<style>
  /* глобальные имена: таблицы заявок уточняют эти размеры в ariza.css, а карточка стоит и в чате, где ariza.css нет */
  :global(.az-copy) { display: inline-flex; align-items: center; gap: 6px; padding: 2px 9px; border: 1px solid var(--border); border-radius: var(--r-2); background: var(--surface-2); color: var(--text); font: inherit; font-variant-numeric: tabular-nums; cursor: pointer; white-space: nowrap; }
  :global(.az-copy:hover) ,:global(.az-copy.ok) { border-color: var(--accent); }
  :global(.az-copy svg) { width: 14px; height: 14px; flex: none; color: var(--accent); }
  :global(.az-copy.ok svg) { color: var(--success); }
</style>
