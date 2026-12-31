<script lang="ts">
  // Первый вход (App.svelte): обязательная смена пароля, затем согласие на обработку данных
  import { app, loadMe } from '../lib/state.svelte';
  import { t } from '../lib/i18n';
  import { api } from '../lib/api';
  import PasswordInput from './PasswordInput.svelte';

  let pw1 = $state(''), pw2 = $state(''), msg = $state(''), busy = $state(false), show = $state(false);
  async function changePw(e: Event) {
    e.preventDefault();
    if (pw1.length < 8) { msg = t('pw_weak'); return; }
    if (pw1 !== pw2) { msg = app.lang === 'uz' ? 'Parollar mos kelmadi' : 'Пароли не совпадают'; return; }
    busy = true;
    try { await api.patch('/api/me', { password: pw1 }); await loadMe(); pw1 = pw2 = ''; msg = ''; }
    catch { msg = t('error'); } finally { busy = false; }
  }
  async function consent() {
    await api.post('/api/me/consent', { kind: 'data' });
    app.consents = [...app.consents, 'data'];
  }
</script>

{#if app.user?.must_change_password}
  <form class="card login-box stack" onsubmit={changePw}>
    <h2>{t('pw_title')}</h2>
    <p class="muted small">{t('pw_sub')}</p>
    <label class="f">{t('pw_new')}<PasswordInput bind:value={pw1} bind:show /></label>
    <label class="f">{app.lang === 'uz' ? 'Parolni takrorlang' : 'Повторите пароль'}<PasswordInput bind:value={pw2} bind:show /></label>
    {#if msg}<div class="alert">{msg}</div>{/if}
    <button class="btn grad block" disabled={busy}>{t('save')}</button>
  </form>
{:else}
  <div class="card login-box stack">
    <h2>{t('consent_title')}</h2>
    <p class="muted">{t('consent_text')}</p>
    <button class="btn grad block" onclick={consent}>{t('consent_btn')}</button>
  </div>
{/if}
