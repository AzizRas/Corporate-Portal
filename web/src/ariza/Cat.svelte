<script lang="ts">
  // Причина запроса срока: цветная точка и название (в дашборде — эмодзи, в портале значки только свои).
  import { catName } from './core.svelte';
  let { c }: { c: string } = $props();
</script>
<i class="az-dot c-{c}" aria-hidden="true"></i>{catName(c)}
