<script lang="ts">
  // Кружок сотрудника в списках доски: фото, а если его нет — инициалы; рамка показывает состояние (на перерыве, время вышло).
  import { initials } from './core';
  let { p, tone = '', size = 38 }: { p: { user_id?: number; name?: string; avatar_v?: number }; tone?: string; size?: number } = $props();
  let broken = $state(0);
</script>

<span class="f {tone}" style:width="{size}px" style:height="{size}px" style:font-size="{Math.round(size * .34)}px">{#if p.avatar_v && broken !== p.avatar_v}<img src="/api/avatar/{p.user_id}?v={p.avatar_v}" alt="" loading="lazy" onerror={() => (broken = p.avatar_v!)} />{:else}{initials(p.name ?? '')}{/if}</span>

<style>
  .f { flex: none; display: grid; place-items: center; border-radius: 50%; font-weight: 800; background: color-mix(in srgb, var(--accent) 14%, var(--card)); color: var(--accent-ink); }
  img { width: 100%; height: 100%; min-width: 0; min-height: 0; border-radius: 50%; object-fit: cover; }
  .out { background: var(--warn); color: var(--card); box-shadow: 0 0 0 3px var(--warn); } .over { background: var(--bad); color: var(--card); box-shadow: 0 0 0 3px var(--bad); }
</style>
