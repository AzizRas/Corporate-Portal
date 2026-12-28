<script lang="ts">
  // Квадратик с фото: в цитате, над полем ввода, в закреплённом и в списке чатов. Скрытое под спойлер остаётся под песком и после открытия в ленте, как в Telegram.
  import { picSrc } from './spoil.svelte';
  import { sand } from './spoiler-fx';
  let { file }: { file: any } = $props();
</script>

<span class="ch-th" class:spoil={file.spoiler} use:sand={!!file.spoiler}><img src={picSrc(file, 's', !!file.spoiler)} alt="" loading="lazy" /></span>
