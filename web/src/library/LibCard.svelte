<script lang="ts">
  import Icon from '../components/Icon.svelte';
  import { lt, ln } from './l18n';
  import { parseEmbed } from './embed';
  import { catColor, fmt, ytThumb } from './cat';

  let { it, pts = 0, canEdit = false, onstatus, onplay, onedit, onhide, onquiz, onquizedit }: {
    it: any; pts?: number; canEdit?: boolean; onstatus: (id: number, s: string | null) => void; onplay: (it: any) => void; onedit: (it: any) => void; onhide: (it: any) => void; onquiz: (it: any) => void; onquizedit: (it: any) => void;
  } = $props();
  const ICONS: Record<string, string> = { book: 'library', video: 'video', link: 'link', article: 'news', course: 'training' };
  const e = $derived(parseEmbed(it.url));
  const thumb = $derived(e.type === 'iframe' && e.provider === 'youtube' ? ytThumb(e.src) : '');
  const tags = $derived(String(it.tags || '').split(',').map((x: string) => x.trim()).filter(Boolean).slice(0, 3));
</script>

<article class="card l-card" class:off={!it.active} style:--cc={catColor(it.category)}>
  {#if e.type === 'iframe' || e.type === 'video'}
    <button class="l-thumb" onclick={() => onplay(it)} aria-label={`${lt('watch')}: ${it.title}`}>
      {#if thumb}<img src={thumb} alt="" loading="lazy" />{/if}
      <span class="l-play" aria-hidden="true"><Icon name="video" /></span>
      <span class="l-src">{e.type === 'iframe' ? (e.provider === 'youtube' ? 'YouTube' : 'Vimeo') : 'Video'}</span>
    </button>
  {/if}
  <div class="l-top">
    <div class="l-ic" aria-hidden="true"><Icon name={ICONS[it.kind] ?? 'file'} /></div>
    <div class="l-head">
      <h3>{it.title}</h3>
      <div class="au">{#if it.author}{it.author} · {/if}{#if it.category}<span class="l-cat">{it.category}</span>{/if}</div>
    </div>
    {#if pts > 0}<span class="l-pts" title={lt('st_points')}>+{fmt(pts)}</span>{/if}
  </div>
  {#if it.descr}<p class="ds">{it.descr}</p>{/if}
  <div class="l-tags">
    <span class="l-tag">{lt('k_' + it.kind)}</span>
    {#if it.level}<span class="l-tag">{lt('l_' + it.level)}</span>{/if}
    {#if it.comp_name}<span class="l-tag comp">{lt('develops')}: {ln(it.comp_name)}</span>{/if}
    {#each tags as tg}<span class="l-tag">#{tg}</span>{/each}
    {#if it.has_quiz}<span class="l-tag">{lt('q_has')}</span>{/if}
    {#if !it.active}<span class="l-tag off">{lt('hidden')}</span>{/if}
  </div>
  <div class="l-st" role="group">
    {#each ['wish', 'reading', 'done'] as s}
      <button class:on={it.my?.status === s} class:done={s === 'done'} aria-pressed={it.my?.status === s}
        onclick={() => (s === 'done' && it.has_quiz && it.my?.status !== 'done' ? onquiz(it) : onstatus(it.id, it.my?.status === s ? null : s))}>{s === 'done' && it.has_quiz && it.my?.status !== 'done' ? lt('q_do') : lt('s_' + s)}</button>
    {/each}
  </div>
  <div class="l-act">
    {#if e.type === 'iframe' || e.type === 'video'}<button class="btn sm primary" onclick={() => onplay(it)}>▶ {lt('watch')}</button>
    {:else if e.type === 'link'}<a class="btn sm primary" href={e.href} target="_blank" rel="noopener noreferrer">{lt('open')} · {e.host}</a>
    {:else}<span class="muted xs">{lt('no_link')}</span>{/if}
    <span class="sp"></span>
    {#if canEdit}
      <button class="btn sm" onclick={() => onquizedit(it)}>{lt('q_quiz_btn')}</button>
      <button class="btn sm" onclick={() => onedit(it)}>{lt('edit')}</button>
      <button class="btn sm" onclick={() => onhide(it)}>{it.active ? lt('hide') : lt('show')}</button>
    {/if}
  </div>
</article>
