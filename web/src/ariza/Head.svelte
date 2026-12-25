<script lang="ts">
  // Заголовок страницы и строка «что здесь», как в шапке дашборда.
  let { title, sub = '' }: { title: string; sub?: string } = $props();
</script>

<header class="az-head"><h1>{title}</h1>{#if sub}<p class="muted">{sub}</p>{/if}</header>
