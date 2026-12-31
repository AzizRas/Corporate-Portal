<script lang="ts">
  // Обратный отсчёт, как в Telegram: кольцо убывает, внутри — сколько секунд осталось
  let { ms }: { ms: number } = $props();
  let passed = $state(0);
  const left = $derived(Math.max(1, Math.ceil(ms / 1000) - passed));
  $effect(() => { const t = setInterval(() => passed++, 1000); return () => clearInterval(t); });
</script>

<span class="ring" aria-hidden="true">
  <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" pathLength="100" style:animation-duration="{ms}ms" /></svg>
  <span>{left}</span>
</span>

<style>
  .ring { position: relative; display: inline-grid; place-items: center; width: 26px; height: 26px; font-size: 13px; font-variant-numeric: tabular-nums; }
  svg { position: absolute; inset: 0; transform: rotate(-90deg); }
  circle { fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-dasharray: 100; animation: undo-ring linear forwards; }
  @keyframes undo-ring { to { stroke-dashoffset: 100; } }
</style>
