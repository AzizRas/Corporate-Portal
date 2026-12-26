<script lang="ts">
  import WideScroll from '../components/WideScroll.svelte';
  // Урок из блоков (макет «Урок»): текст, заголовок, фото, YouTube, файл, «Важно», «Проверь себя».
  // Один и тот же показ — у сотрудника и в предпросмотре редактора (lang задаёт язык предпросмотра).
  import { md } from '../lib/md';
  import { app } from '../lib/state.svelte';
  import Video from './Video.svelte';
  import { tt } from './tr18n';

  let { blocks, lang }: { blocks: any[]; lang?: 'ru' | 'uz' } = $props();
  const L = $derived(lang ?? (app.lang === 'uz' ? 'uz' : 'ru'));
  const pick = (ru: string, uz: string) => (L === 'uz' && uz ? uz : ru) || '';
  const sizeL = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} МБ` : `${Math.max(1, Math.round(n / 1024))} КБ`);
  const extL = (name: string) => (name.match(/\.([a-z0-9]+)$/i)?.[1] ?? '').toUpperCase();

  // «Проверь себя»: выбор по каждому блоку, на оценку не влияет и на сервер не уходит
  let chosen: Record<number, number> = $state({});
</script>

<div class="tr-blocks">
  {#each blocks as b, i (i)}
    {#if b.t === 'h'}
      <h2 class="tr-bh">{pick(b.ru, b.uz)}</h2>
    {:else if b.t === 'text'}
      <div class="md tr-btext">{@html md(pick(b.ru, b.uz))}</div>
    {:else if b.t === 'img'}
      <figure class="tr-bimg">
        {#if b.missing}<div class="tr-bmiss">{tt('blk_missing')}</div>
        {:else}<img src={b.src} alt={pick(b.cap_ru, b.cap_uz) || b.name || ''} loading="lazy" />{/if}
        {#if pick(b.cap_ru, b.cap_uz)}<figcaption>{pick(b.cap_ru, b.cap_uz)}</figcaption>{/if}
      </figure>
    {:else if b.t === 'video'}
      <figure class="tr-bvid">
        <Video url={b.url} />
        <figcaption>{pick(b.cap_ru, b.cap_uz) || tt('blk_yt')}</figcaption>
      </figure>
    {:else if b.t === 'vfile'}
      <figure class="tr-bvid">
        {#if b.missing}<div class="tr-bmiss">{tt('blk_missing')}</div>
        {:else}
          <!-- svelte-ignore a11y_media_has_caption -->
          <video class="tr-video-file" controls preload="metadata" playsinline src={b.src}></video>
        {/if}
        {#if pick(b.cap_ru, b.cap_uz)}<figcaption>{pick(b.cap_ru, b.cap_uz)}</figcaption>{/if}
      </figure>
    {:else if b.t === 'table'}
      <figure class="tr-btbl">
        <WideScroll class="tr-btbl-w" label={pick(b.cap_ru, b.cap_uz) || tt('blk_table')}>
          <table>
            <thead><tr>{#each b.ru[0] as c, j}<th scope="col">{L === 'uz' && b.uz?.[0]?.[j] ? b.uz[0][j] : c}</th>{/each}</tr></thead>
            <tbody>{#each b.ru.slice(1) as row, i}<tr>{#each row as c, j}<td>{L === 'uz' && b.uz?.[i + 1]?.[j] ? b.uz[i + 1][j] : c}</td>{/each}</tr>{/each}</tbody>
          </table>
        </WideScroll>
        {#if pick(b.cap_ru, b.cap_uz)}<figcaption>{pick(b.cap_ru, b.cap_uz)}</figcaption>{/if}
      </figure>
    {:else if b.t === 'file'}
      {#if b.missing}<div class="tr-bmiss">{tt('blk_missing')}</div>
      {:else}
        <a class="tr-bfile" href={b.src} download={b.name}>
          <span class="tr-bfile-ic" aria-hidden="true"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3h8l4 4v14H6zM14 3v4h4"></path></svg></span>
          <span class="tr-bfile-m"><b>{b.name}</b><small>{extL(b.name)} · {sizeL(b.size)}</small></span>
          <span class="tr-bfile-dl" aria-hidden="true"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"></path></svg></span>
        </a>
      {/if}
    {:else if b.t === 'note'}
      <div class="tr-bnote" role="note">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l10 18H2zM12 10v5M12 18h.01"></path></svg>
        <div><b>{tt('blk_important')}</b><span>{pick(b.ru, b.uz)}</span></div>
      </div>
    {:else if b.t === 'check'}
      {@const opts = L === 'uz' ? b.o_ru.map((o: string, k: number) => b.o_uz?.[k] || o) : b.o_ru}
      <section class="tr-bcheck" aria-label={tt('blk_check')}>
        <span class="tr-bcheck-k">{tt('blk_check')} · {tt('blk_no_score')}</span>
        <b class="tr-bcheck-q">{pick(b.q_ru, b.q_uz)}</b>
        <div class="tr-bcheck-o">
          {#each opts as o, k}
            <button type="button" class="tr-bopt" class:ok={chosen[i] === k && k === b.a} class:bad={chosen[i] === k && k !== b.a}
              aria-pressed={chosen[i] === k} disabled={chosen[i] !== undefined} onclick={() => (chosen[i] = k)}>{o}</button>
          {/each}
        </div>
        {#if chosen[i] !== undefined}
          <div class="tr-bcheck-r" class:ok={chosen[i] === b.a} role="status">
            <b>{chosen[i] === b.a ? tt('blk_right') : tt('blk_wrong')}</b>
            {#if chosen[i] === b.a && pick(b.e_ru, b.e_uz)}<span>{pick(b.e_ru, b.e_uz)}</span>{/if}
            {#if chosen[i] !== b.a}<button type="button" class="btn sm" onclick={() => delete chosen[i]}>{tt('blk_again')}</button>{/if}
          </div>
        {/if}
      </section>
    {/if}
  {/each}
</div>
