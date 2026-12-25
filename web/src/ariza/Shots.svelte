<script lang="ts">
  // Фото запчастей: открываются здесь же, соседние листаются.
  import { t } from './core.svelte';
  let { urls, small = false }: { urls: string[]; small?: boolean } = $props();
  let at = $state(-1), box: HTMLElement | undefined = $state();
  const step = (n: number) => (at = (at + n + urls.length) % urls.length);
  $effect(() => { if (at >= 0) box?.querySelector('button')?.focus(); });
  function key(e: KeyboardEvent) {
    if (at < 0) return;
    if (e.key === 'Escape') { e.stopImmediatePropagation(); e.preventDefault(); at = -1; } else if (e.key === 'ArrowLeft') step(-1); else if (e.key === 'ArrowRight') step(1);
  }
  // просмотр кладём в body: внутри прокручиваемой таблицы он бы обрезался
  const top = (n: HTMLElement) => { document.body.append(n); return { destroy: () => n.remove() }; };
</script>
<svelte:window onkeydowncapture={key} />
<span class="az-shots" class:small>{#each urls as u, i (u)}<a class="az-shot" href={u} target="_blank" rel="noopener" onclick={(e) => { if (e.ctrlKey || e.metaKey) return; e.preventDefault(); e.stopPropagation(); at = i; }}><img src={u} alt={t('Фото запчасти', 'Zapchast rasmi')} loading="lazy" /></a>{/each}</span>
{#if at >= 0}<div class="az-view" use:top bind:this={box} role="dialog" aria-modal="true" aria-label={t('Фото', 'Rasm')} tabindex="-1">
  <button type="button" class="x" onclick={() => (at = -1)} aria-label={t('Закрыть', 'Yopish')}>×</button>
  {#if urls.length > 1}<button type="button" class="l" onclick={() => step(-1)} aria-label={t('Предыдущее фото', 'Oldingi rasm')}>‹</button><button type="button" class="r" onclick={() => step(1)} aria-label={t('Следующее фото', 'Keyingi rasm')}>›</button><span>{at + 1} / {urls.length}</span>{/if}
  <img src={urls[at]} alt={t('Фото запчасти', 'Zapchast rasmi')} /></div>{/if}
