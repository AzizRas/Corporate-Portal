<script lang="ts">
  // Заглушка на время загрузки: серые полосы вместо пустого места или крутилки. lines — число строк, card — как карточка, rows — как таблица,
  // chats — как список чатов (кружок и две строки), bubbles — как переписка (пузыри слева и справа).
  let { lines = 3, card = false, rows = 0, chats = 0, bubbles = 0 }: { lines?: number; card?: boolean; rows?: number; chats?: number; bubbles?: number } = $props();
</script>

<div class="sk" class:card aria-busy="true" aria-live="polite" role="status">
  <span class="sr-only">…</span>
  {#if chats}
    {#each Array(chats) as _, i}<div class="sk-chat"><i class="sk-b sk-ava"></i><span><i class="sk-b" style:width={`${38 + ((i * 23) % 35)}%`}></i><i class="sk-b sk-sm" style:width={`${55 + ((i * 31) % 35)}%`}></i></span></div>{/each}
  {:else if bubbles}
    {#each Array(bubbles) as _, i}<i class="sk-b sk-bub" class:me={i % 3 === 2} style:width={`${30 + ((i * 29) % 35)}%`} style:height={`${i % 2 ? 34 : 52}px`}></i>{/each}
  {:else if rows}
    {#each Array(rows) as _, i}<div class="sk-row"><i class="sk-b" style:width="22%"></i><i class="sk-b" style:width={`${50 + ((i * 17) % 30)}%`}></i><i class="sk-b" style:width="12%"></i></div>{/each}
  {:else}
    {#each Array(lines) as _, i}<i class="sk-b" style:width={i === lines - 1 && lines > 1 ? '60%' : '100%'}></i>{/each}
  {/if}
</div>

<style>
  .sk { display: flex; flex-direction: column; gap: 10px; padding: 2px 0; }
  .sk.card { padding: 18px 20px; border: 1px solid var(--border); border-radius: 18px; background: var(--card); }
  .sk-b { display: block; height: 14px; border-radius: 6px; background: linear-gradient(90deg, var(--track) 25%, color-mix(in srgb, var(--track) 55%, var(--text) 8%) 50%, var(--track) 75%); background-size: 200% 100%; animation: sk 1.3s ease-in-out infinite; }
  .sk-row { display: flex; gap: 14px; align-items: center; }
  .sk-chat { display: flex; gap: 12px; align-items: center; padding: 6px 10px; }
  .sk-chat > span { flex: 1; display: flex; flex-direction: column; gap: 8px; }
  .sk-ava { width: 48px; height: 48px; border-radius: 50%; flex: none; }
  .sk-sm { height: 11px; }
  .sk-bub { border-radius: 16px 16px 16px 6px; margin: 4px 12px; }
  .sk-bub.me { align-self: flex-end; border-radius: 16px 16px 6px 16px; }
  .sk-row .sk-b:nth-child(2) { flex: 1; }
  @keyframes sk { from { background-position: 200% 0; } to { background-position: -200% 0; } }
  @media (prefers-reduced-motion: reduce) { .sk-b { animation: none; } }
  .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
</style>
