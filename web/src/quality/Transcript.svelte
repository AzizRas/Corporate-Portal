<script lang="ts">
  // Текст звонка идёт вместе с записью: текущее слово выделено, строка держится на виду. Прокрутили сами — следование останавливается до возврата.
  import { latin, mmss, num, phrasesOf, wordAt, type Fault, type Word } from './core';
  import { t, tx } from './state.svelte';
  let { words, status, pos, faults = [], onseek }: { words: Word[] | null; status: string | null; pos: number; faults?: Fault[]; onseek: (at: number) => void } = $props();
  let box: HTMLElement | undefined = $state(), follow = $state(true);
  const list = $derived(words ?? []), phrases = $derived(phrasesOf(list)), cur = $derived(wordAt(list, pos)), line = $derived(Math.max(0, phrases.findIndex((p) => cur < p.to)));
  /** Ошибка показывается у фразы, на которой она отмечена. */
  const at = $derived.by(() => { const m = new Map<number, Fault[]>(); for (const f of faults) { let i = 0; phrases.forEach((p, j) => { if (Math.floor(p.start) <= f.t) i = j; }); m.set(i, [...(m.get(i) ?? []), f]); } return m; });
  $effect(() => {
    if (!follow || !box) return;
    const el = box.children[line] as HTMLElement | undefined;
    if (el) box.scrollTo({ top: el.offsetTop - (box.clientHeight - el.offsetHeight) * 0.4, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  });
  const go = (s: number) => { follow = true; onseek(s); };
</script>

<div class="head"><h2>{t('Текст звонка', 'Suhbat matni')}</h2>{#if !follow}<button class="chip on" onclick={() => (follow = true)}>{t('Вернуться к записи', 'Jonli joyga qaytish')}</button>{/if}</div>
{#if !list.length}
  <p class="muted none">{status === 'done' ? t('В записи не нашлось речи.', 'Yozuvda nutq topilmadi.') : status === 'failed' ? t('Текст получить не удалось. Оценивать можно по записи.', 'Matnni olib bo‘lmadi. Yozuvni eshitib baholash mumkin.') : status ? t('Текст ещё готовится. Оценивать можно по записи.', 'Matn hali tayyorlanmoqda. Yozuvni eshitib baholash mumkin.') : t('Текста нет. Оценивать можно по записи.', 'Matn yo‘q. Yozuvni eshitib baholash mumkin.')}</p>
{:else}
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div class="text" bind:this={box} role="region" tabindex="0" aria-label={t('Текст звонка', 'Suhbat matni')} onwheel={() => (follow = false)} ontouchmove={() => (follow = false)}>
    {#each phrases as p, j (p.from)}
      <div class="ph" class:act={j === line && cur >= 0}>
        <button class="when" aria-label={t(`Слушать с ${mmss(p.start)}`, `${mmss(p.start)} dan eshitish`)} onclick={() => go(p.start)}>{mmss(p.start)}</button>
        <div><p>{#each list.slice(p.from, p.to) as w, i (i)}{@const n = p.from + i}<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions --><span class="w" class:past={n < cur} class:now={n === cur} onclick={() => go(w[1])}>{latin(w[0])}</span>{' '}{/each}</p>
          {#each at.get(j) ?? [] as f (f.k)}<span class="err">−{num(f.lost)} {f.k === 'z' ? t('Грубая ошибка', 'Jiddiy xato') : tx(f.name)}</span>{/each}</div>
      </div>
    {/each}
  </div>
{/if}

<style>
  .head { display: flex; align-items: center; justify-content: space-between; gap: 10px; min-height: 40px; }
  .none { padding: 12px 0; }
  .text { position: relative; max-height: max(260px, calc(100vh - var(--hdr) - var(--pin, 200px) - 110px)); overflow-y: auto; margin: 0 -10px; overscroll-behavior: contain; }
  .ph { display: grid; grid-template-columns: 52px 1fr; gap: 6px; padding: 7px 10px; border-radius: 12px; }
  .ph.act { background: color-mix(in srgb, var(--accent) 8%, var(--card)); }
  .when { align-self: start; padding: 3px 0; border: 0; background: none; color: var(--muted); font: inherit; font-size: 13px; font-variant-numeric: tabular-nums; text-align: left; cursor: pointer; }
  p { line-height: 1.65; }
  .w { border-radius: 5px; cursor: pointer; } .w.past { color: var(--muted); }
  .w.now { background: var(--accent); color: #fff; box-shadow: 0 0 0 3px var(--accent); }
  .err { display: inline-block; margin: 4px 6px 0 0; padding: 3px 9px; border-radius: 999px; background: color-mix(in srgb, var(--bad) 14%, transparent); color: var(--bad); font-size: 13px; font-weight: 600; }
  @media (max-width: 880px) { .text { max-height: 44vh; } }
</style>
