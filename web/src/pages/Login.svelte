<script lang="ts">
  import { api, ApiError } from '../lib/api';
  import { loadMe } from '../lib/state.svelte';
  import { t } from '../lib/i18n-core';
  import { app } from '../lib/state.svelte';
  import { setLang, toggleTheme } from '../lib/state.svelte';
  import Icon from '../components/Icon.svelte';
  import Logo from '../components/Logo.svelte';

  let login = $state(''), password = $state(''), code = $state(''), second = $state(false), err = $state(''), busy = $state(false), showPw = $state(false);
  const uz = $derived(app.lang === 'uz');
  const dark = $derived((app.theme, document.documentElement.dataset.theme === 'dark'));
  // пауза: говорим, сколько ждать и чья она — этой учётной записи или всего офиса (общий адрес)
  function waitText(x: ApiError) {
    const s = Number(x.body?.retry_after) || 0;
    if (!s) return t('login_locked');
    const left = s < 60 ? (uz ? `${s} soniya` : `${s} с`) : (uz ? `${Math.ceil(s / 60)} daqiqa` : `${Math.ceil(s / 60)} мин`);
    return x.code === 'too_many'
      ? (uz ? `Tarmog‘ingizdan noto‘g‘ri urinishlar ko‘p bo‘ldi. ${left}dan keyin qayta urinib ko‘ring.` : `Из вашей сети было слишком много неверных попыток. Повторите через ${left}.`)
      : (uz ? `Parol bir necha marta noto‘g‘ri kiritildi. ${left}dan keyin qayta urinib ko‘ring.` : `Пароль несколько раз введён неверно. Повторите через ${left}.`);
  }
  async function submit(e: Event) {
    e.preventDefault(); busy = true; err = '';
    try {
      const r = await api.post('/api/login', { login, password, ...(second ? { code: code.trim() } : {}) });
      if (r?.need_2fa) { second = true; code = ''; } else await loadMe();   // пароль верный, но нужен код из приложения
    }
    catch (x) { err = x instanceof ApiError && x.code === 'bad_code' ? (uz ? 'Kod noto‘g‘ri' : 'Неверный код') : x instanceof ApiError && x.status === 429 ? waitText(x) : x instanceof ApiError && x.status === 401 ? t('login_bad') : (uz ? 'Server javob bermadi. Internetni tekshirib, qayta urinib ko‘ring.' : 'Сервер не ответил. Проверьте интернет и попробуйте ещё раз.'); }
    finally { busy = false; }
  }
</script>

<div class="lg">
  <div class="lg-dots" aria-hidden="true"></div>
  <svg class="lg-chart" viewBox="0 0 1200 720" preserveAspectRatio="xMidYMax slice" aria-hidden="true"><path class="lg-line" pathLength="1" d="M0 640 C150 630 220 600 320 560 S500 500 600 440 S800 330 920 260 S1100 130 1200 90" /></svg>
  <div class="lg-card">
  <aside class="lg-side">
    <div class="lg-logo"><Logo />Qadam</div>
    <div class="lg-pitch">
      <h2>{uz ? 'Bilim, o‘sish va jamoa — bir joyda' : 'Знания, рост и команда — в одном месте'}</h2>
      <p>{uz ? 'Kurslar, ta’tillar, chat va vazifalar Darian Electronics xodimlari uchun.' : 'Курсы, отпуска, чат и задачи для сотрудников Darian Electronics.'}</p>
    </div>
    <div class="lg-foot">Darian Electronics</div>
  </aside>
  <main class="lg-main">
    <div class="lg-bar">
      <div class="lg-logo lg-logo-m"><Logo />Qadam</div>
      <div class="lg-ctl">
        <div class="lg-seg" role="group" aria-label="Language">
          <button type="button" class:on={!uz} aria-pressed={!uz} onclick={() => setLang('ru')}>RU</button>
          <button type="button" class:on={uz} aria-pressed={uz} onclick={() => setLang('uz')}>UZ</button>
        </div>
        <button type="button" class="lg-ico" onclick={toggleTheme} aria-label={uz ? 'Mavzu' : 'Тема'}><Icon name={dark ? 'sun' : 'moon'} inline /></button>
      </div>
    </div>
    <form class="lg-form" onsubmit={submit}>
      <div><h1>{t('login_title')}</h1><p>{t('login_sub')}</p></div>
      {#if !second}
      <label>{t('login_id')}<span class="lg-f"><Icon name="user" inline /><input bind:value={login} autocomplete="username" required /></span></label>
      <label>{t('login_pw')}<span class="lg-f"><Icon name="lock" inline /><input type={showPw ? 'text' : 'password'} bind:value={password} autocomplete="current-password" required />
        <button type="button" class="lg-eye" onclick={() => (showPw = !showPw)} aria-label={uz ? 'Parolni ko‘rsatish' : 'Показать пароль'} aria-pressed={showPw}><Icon name="eye" inline /></button></span></label>
      {:else}
      <p class="lg-note">{uz ? 'Ilovadagi 6 xonali kodni yoki zaxira kodni kiriting.' : 'Введите 6-значный код из приложения или резервный код.'}</p>
      <label>{uz ? 'Kod' : 'Код'}<span class="lg-f"><Icon name="lock" inline /><input bind:value={code} inputmode="numeric" autocomplete="one-time-code" maxlength="10" required /></span></label>
      {/if}
      {#if err}<div class="alert" role="alert">{err}</div>{/if}
      <button class="lg-btn" disabled={busy}>{t('login_btn')}<Icon name="chev" inline /></button>
    </form>
  </main>
  </div>
</div>

<style>
  .lg { position: relative; overflow: hidden; min-height: 100vh; display: grid; place-items: center; padding: 20px; box-sizing: border-box; background: var(--bg); color: var(--text); }
  .lg-dots { position: absolute; inset: 0; background-image: linear-gradient(color-mix(in srgb, var(--text) 7%, transparent) 1px, transparent 1px), linear-gradient(90deg, color-mix(in srgb, var(--text) 7%, transparent) 1px, transparent 1px); background-size: 60px 60px; }
  .lg-chart { position: absolute; inset: 0; width: 100%; height: 100%; }
  .lg-line { fill: none; stroke: var(--accent); stroke-width: 3; stroke-linecap: round; stroke-dasharray: 1; stroke-dashoffset: 1; animation: lg-draw 7s ease-in-out infinite; }
  @keyframes lg-draw { 0% { stroke-dashoffset: 1; opacity: 1; } 60% { stroke-dashoffset: 0; opacity: 1; } 90% { stroke-dashoffset: 0; opacity: 1; } 100% { stroke-dashoffset: 0; opacity: 0; } }
  .lg-card { position: relative; width: min(860px, 100%); min-height: 540px; display: flex; border-radius: 22px; overflow: hidden; background: var(--card); border: 1px solid var(--border); }
  .lg-side { flex: 0 0 340px; box-sizing: border-box; padding: 32px; display: flex; flex-direction: column; justify-content: space-between;
    background: color-mix(in srgb, var(--accent) 13%, var(--card)); border-right: 1px solid var(--border); }
  .lg-logo { position: relative; display: flex; align-items: center; gap: 10px; font-size: 22px; font-weight: 700; letter-spacing: -.02em; }
  .lg-logo :global(svg) { width: 36px; height: 36px; color: var(--accent); }
  .lg-logo-m { display: none; }
  .lg-pitch { position: relative; }
  .lg-pitch h2 { margin: 0; font-size: 26px; line-height: 1.15; font-weight: 700; letter-spacing: -.03em; }
  .lg-pitch p { margin: 12px 0 0; font-size: 14px; line-height: 1.55; color: var(--muted); }
  .lg-foot { position: relative; font-size: 13px; color: var(--muted); }
  .lg-main { flex: 1; min-width: 0; box-sizing: border-box; padding: 24px 36px 32px; display: flex; flex-direction: column; }
  .lg-bar { display: flex; justify-content: flex-end; align-items: center; }
  .lg-ctl { display: flex; gap: 8px; align-items: center; }
  .lg-seg { display: flex; padding: 3px; border-radius: 12px; background: var(--card); border: 1px solid var(--border); }
  .lg-seg button { min-width: 44px; height: 36px; border: 0; border-radius: 9px; background: transparent; color: var(--muted); font-size: 13px; font-weight: 600; font-family: inherit; cursor: pointer; }
  .lg-seg button.on { background: var(--card-2); color: var(--text); }
  .lg-ico { width: 44px; height: 44px; border-radius: 12px; border: 1px solid var(--border); background: var(--card); color: var(--text); display: grid; place-items: center; cursor: pointer; font-size: 18px; }
  .lg-form { width: 100%; margin: auto 0; display: flex; flex-direction: column; gap: 22px; padding-top: 12px; }
  .lg-form h1 { margin: 0; font-size: 28px; font-weight: 700; letter-spacing: -.025em; }
  .lg-form p { margin: 8px 0 0; font-size: 14px; color: var(--muted); }
  .lg-form p.lg-note { margin: 0; }
  .lg-form label { display: flex; flex-direction: column; gap: 8px; font-size: 13px; font-weight: 600; color: var(--muted); }
  .lg-f { display: flex; align-items: center; gap: 10px; height: 48px; padding: 0 14px; border-radius: 10px; background: var(--card); border: 1px solid var(--border); color: var(--muted); font-size: 18px; }
  .lg-f:focus-within { border-color: var(--accent); box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 22%, transparent); }
  .lg-f input { flex: 1; min-width: 0; border: 0 !important; outline: 0 !important; box-shadow: none !important; background: transparent !important; padding: 0 !important; font-size: 15px; color: var(--text); }
  .lg-eye { border: 0; background: transparent; color: var(--muted); cursor: pointer; display: grid; place-items: center; padding: 6px; font-size: 18px; }
  .lg-btn { height: 50px; border: 0; border-radius: 10px; background: var(--accent); color: var(--grad-ink); font-size: 16px; font-weight: 700; cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 8px; }
  .lg-btn:disabled { opacity: .6; cursor: not-allowed; }
  @media (max-width: 880px) {
    .lg-side { display: none; }
    .lg-card { min-height: 0; }
    .lg-main { padding: 20px; }
    .lg-bar { justify-content: space-between; }
    .lg-logo-m { display: flex; }
  }
</style>
