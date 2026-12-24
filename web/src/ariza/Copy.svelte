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
