<script lang="ts">
  // Аватар чата: фото группы или канала, иначе буквы на цветном фоне; «Избранное» — закладка; общие каналы — значок.
  import { app } from '../lib/state.svelte';
  import { initials } from '../lib/format';
  import Avatar from '../components/Avatar.svelte';
  import Icon from '../components/Icon.svelte';
  let { chan, size = 46 }: { chan: any; size?: number } = $props();
  const label = $derived((app.lang === 'uz' ? chan.name_uz : chan.name_ru) || chan.name_ru || chan.name || '');
  const hue = $derived((String(chan.id).length * 47 + label.length * 13) % 360);
</script>

{#if chan.kind === 'dm' && chan.peer}<Avatar u={{ id: chan.peer.id, name: chan.peer.name ?? label, avatar_v: chan.peer.avatar_v }} {size} />
{:else}
  <span class="ca" class:saved={chan.kind === 'saved'} class:chan={['company', 'dept', 'ext', 'region'].includes(chan.kind)} style:--s="{size}px" style:--h={hue}>
    {#if chan.kind === 'saved'}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h12v18l-6-4-6 4z" /></svg>
    {:else if (chan.kind === 'group' || chan.kind === 'channel') && chan.photo_v}<img src="/api/chat/{encodeURIComponent(chan.id)}/photo?v={chan.photo_v}" alt="" />
    {:else if chan.kind === 'group' || chan.kind === 'channel'}{initials(label)}
    {:else}<Icon name={chan.kind === 'company' ? 'megaphone' : chan.kind === 'ext' ? 'link' : chan.kind === 'region' ? 'users' : 'building'} inline />{/if}
  </span>
{/if}

<style>
  .ca { width: var(--s); height: var(--s); flex: none; border-radius: 50%; display: grid; grid-template: 100% / 100%; place-items: center; overflow: hidden; color: #fff; font-weight: 700; font-size: calc(var(--s) * .36);
    background: linear-gradient(160deg, hsl(var(--h, 210) 70% 62%), hsl(var(--h, 210) 60% 48%)); }
  .ca.chan { background: var(--grad); font-size: calc(var(--s) * .44); }
  .ca.saved { background: linear-gradient(160deg, #4fb3ff, #2a84e0); }
  .ca svg { width: 48%; height: 48%; fill: #fff; }
  .ca img { width: 100%; height: 100%; object-fit: cover; }
</style>
