<script lang="ts" module>
  // одна загрузка на адрес за сессию: превью одной ссылки в разных сообщениях не запрашивается повторно
  const cache = new Map<string, Promise<any>>();
</script>
<script lang="ts">
  import { api } from '../lib/api';
  let { url }: { url: string } = $props();
  let p: any = $state(null);
  $effect(() => {
    const u = url;
    if (!cache.has(u)) cache.set(u, api.get(`/api/chat/link-preview?url=${encodeURIComponent(u)}`).then((r) => r.preview ?? null).catch(() => null));
    let alive = true;
    void cache.get(u)!.then((v) => { if (alive) p = v; });
    return () => { alive = false; };
  });
</script>

{#if p}
  <a class="lp" href={url} target="_blank" rel="noopener noreferrer">
    <span class="lp-text">
      <b class="lp-site">{p.site}</b>
      {#if p.title}<span class="lp-title">{p.title}</span>{/if}
      {#if p.description}<span class="lp-desc">{p.description}</span>{/if}
    </span>
    {#if p.image}<img src={p.image} alt="" loading="lazy" referrerpolicy="no-referrer" onerror={(e) => ((e.currentTarget as HTMLImageElement).style.display = 'none')} />{/if}
  </a>
{/if}

<style>
  .lp { display: flex; gap: 10px; margin-top: 6px; padding: 6px 10px; border-left: 3px solid var(--accent); border-radius: 4px 8px 8px 4px; background: color-mix(in srgb, var(--accent) 9%, transparent); color: inherit; text-decoration: none; max-width: 420px; }
  .lp:hover { background: color-mix(in srgb, var(--accent) 14%, transparent); text-decoration: none; }
  .lp-text { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; font-size: 13px; }
  .lp-site { color: var(--accent-ink, var(--accent)); font-size: 12.5px; }
  .lp-title { font-weight: 600; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; }
  .lp-desc { color: var(--muted); overflow: hidden; display: -webkit-box; -webkit-line-clamp: 3; line-clamp: 3; -webkit-box-orient: vertical; }
  img { flex: none; width: 64px; height: 64px; object-fit: cover; border-radius: 6px; align-self: center; }
</style>
