<script lang="ts">
  // Нужно ли показать новогоднее поздравление (решает сервер). Само окно с салютом загружается, только когда его пора показать.
  import { api } from '../lib/api';
  import { app } from '../lib/state.svelte';

  let on = $state(false), asked = '';
  async function ask() {
    const day = new Date().toDateString();
    if (on || asked === day || document.hidden || !app.user || app.user.on_break) return;
    asked = day;
    try { on = !!(await api.get('/api/me/greeting')).key; } catch { asked = ''; }
  }
  // во время перерыва портал закрыт (423): спросим, когда человек вернётся; вкладку, открытую с прошлого года, — когда к ней вернутся
  $effect(() => { if (app.user && !app.user.on_break) void ask(); });
</script>

<svelte:window onfocus={ask} />
<svelte:document onvisibilitychange={ask} />

{#if on}{#await import('./NewYear.svelte') then m}<m.default done={() => (on = false)} />{/await}{/if}
