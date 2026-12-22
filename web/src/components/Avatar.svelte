<script lang="ts">
  import Icon from './Icon.svelte';
  import { isDeletedName, personName } from '../lib/deleted';
  import { initials } from '../lib/format';
  // u — любой объект с id и name; avatar_v > 0 означает, что загружено фото; bday — сегодня день рождения
  let { u, size = 40, ring = false }: { u: { id: number; name: string; avatar_v?: number; bday?: boolean }; size?: number; ring?: boolean } = $props();
  // удалённый сотрудник — серый круг с призраком, как в Telegram
  const gone = $derived(isDeletedName(u.name));
</script>

<span class="av" class:ring class:gone style:width="{size}px" style:height="{size}px" style:font-size="{Math.round(size * 0.36)}px" title={personName(u.name)}>
  {#if gone}<i class="gh" style:font-size={`${Math.round(size * 0.56)}px`} aria-hidden="true"><Icon inline name="ghost" /></i>{:else if u.avatar_v}<img src="/api/avatar/{u.id}?v={u.avatar_v}" alt={u.name} loading="lazy" />{:else}{initials(u.name)}{/if}
  {#if u.bday}<i class="cake" style:font-size={`${Math.max(12, Math.round(size * 0.42))}px`} aria-hidden="true"><Icon inline name="cake" /></i>{/if}
</span>

<style>
  .av { position: relative; display: inline-grid; place-items: center; flex: none; border-radius: 50%; color: #fff; font-weight: 700;
    background: radial-gradient(circle at 30% 30%, #f8b4a6, #c4604f); }
  .av img { width: 100%; height: 100%; border-radius: 50%; object-fit: cover; display: block; }
  .av.gone { background: linear-gradient(160deg, #a9b2bd, #7d8794); }
  .gh { font-style: normal; line-height: 1; display: grid; place-items: center; }
  .ring { box-shadow: 0 0 0 2px var(--card), 0 0 0 4px var(--accent); }
  .cake { position: absolute; right: -4px; bottom: -4px; font-style: normal; line-height: 1; filter: drop-shadow(0 1px 2px rgba(0,0,0,.35)); }
</style>
