<script lang="ts">
  // Имя сотрудника: нажатие открывает его профиль. Без onuser и у бывших сотрудников (known) — просто текст.
  let { id = null, name, onuser, known = () => true }: { id?: number | null; name: string; onuser?: (id: number) => void; known?: (id: number) => boolean } = $props();
</script>

{#if onuser && id && known(id)}<button type="button" class="az-link" onclick={() => onuser(id)}>{name}</button>{:else}{name}{/if}
