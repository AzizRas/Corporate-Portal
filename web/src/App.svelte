<script lang="ts">
  import { app, loadMe, applyTheme } from './lib/state.svelte';
  import Login from './pages/Login.svelte';
  import Shell from './components/Shell.svelte';
  import Router from './Router.svelte';
  import Lazy from './components/Lazy.svelte';
  // forced 2FA setup, the first password change and the consent are rare: their code loads only when needed, keeping the startup bundle small
  const twoFactor = () => import('./components/TwoFactor.svelte');
  const firstRun = () => import('./components/FirstRun.svelte');

  applyTheme();
  loadMe();
  window.addEventListener('session-expired', () => { app.user = null; });
</script>

{#if !app.ready}
  <div class="center-screen"><span class="spin"></span></div>
{:else if !app.user}
  <Login />
{:else if app.user.must_change_password}
  <div class="center-screen">
    <Lazy load={firstRun} />
  </div>
{:else if app.user.must_setup_2fa}
  <div class="center-screen"><div class="login-box"><Lazy load={twoFactor} forced /></div></div>
{:else if !app.consents.includes('data')}
  <div class="center-screen">
    <Lazy load={firstRun} />
  </div>
{:else}
  {#if !app.user.on_break}<Shell><Router /></Shell>{/if}
  {#if app.user.breaks}{#await import('./breaks/Lock.svelte') then m}<m.default />{/await}{/if}
  {#await import('./greeting/Greeting.svelte') then m}<m.default />{/await}
{/if}
