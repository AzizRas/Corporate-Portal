<script lang="ts">
  import { esc } from '../lib/esc';
  import type { Snippet } from 'svelte';
  let { onclose, wide = false, children }: { onclose: () => void; wide?: boolean; children: Snippet } = $props();
</script>
<div class="modal-back" role="presentation" onmousedown={(e) => e.target === e.currentTarget && onclose()}>
  <div class="modal" class:wide use:esc={onclose} role="dialog" aria-modal="true">{@render children()}</div>
</div>
