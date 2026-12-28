<script lang="ts">
  // Квадратик с фото: в цитате, над полем ввода и в закреплённом. Скрытое под спойлер — только размытая копия, сам снимок не запрашиваем.
  import { hid } from './spoil.svelte';
  import { miniBg } from './media-kind';
  let { file }: { file: any } = $props();
</script>

{#if hid(file)}<span class="ch-th hidden-pic" style={miniBg(file)}></span>
{:else}<span class="ch-th"><img src="/api/chat/file/{file.id}?s=s" alt="" loading="lazy" /></span>{/if}
