<script lang="ts">
  import PageHelp from '../components/PageHelp.svelte';
  import { api, ApiError } from '../lib/api';
  import { app, setLang, setTheme, logout, loadMe, go } from '../lib/state.svelte';
  import { t } from '../lib/i18n';
  import { st } from '../lib/s18n';
  import Avatar from '../components/Avatar.svelte';
  import { wt, roleLabel } from '../lib/w18n';
  import { setDensity, pickDensity, type Density } from '../lib/density';
  import WellnessSettings from '../wellness/WellnessSettings.svelte';
  import Payroll from './Payroll.svelte';
  import NotifyPrefs from '../components/NotifyPrefs.svelte';
  import Segmented from '../components/Segmented.svelte';
  import TwoFactor from '../components/TwoFactor.svelte';
  import TelegramLink from '../components/TelegramLink.svelte';
  import { restartTour } from '../lib/tour.svelte';

  // tab: «me» (#/profile — фото и статус), «settings» (#/profile/settings) и «pay» (#/pay — «Зарплата и KPI» в разделе «Моя работа»); документы и отпуск переехали в «Заявки» (#/requests)
  let { tab = 'me' }: { tab?: string } = $props();

  let oldPw = $state(''), newPw = $state(''), newPw2 = $state(''), msg = $state(''), ok = $state(false);
  async function change(e: Event) {
    e.preventDefault(); msg = '';
    if (newPw.length < 8) { msg = t('pw_weak'); ok = false; return; }
    if (newPw !== newPw2) { msg = app.lang === 'uz' ? 'Parollar mos kelmadi' : 'Пароли не совпадают'; ok = false; return; }
    try { await api.patch('/api/me', { password: newPw, old_password: oldPw }); msg = t('pw_ok'); ok = true; oldPw = newPw = newPw2 = ''; }
    catch (x) { msg = x instanceof ApiError && x.code === 'bad_old' ? t('login_bad') : t('error'); ok = false; }
  }
  let dens: Density = $state(pickDensity((() => { try { return localStorage.getItem('density'); } catch { return null; } })(), app.user?.roles ?? []));
  const chooseDens = (d: Density) => { dens = d; setDensity(d, app.user?.roles ?? []); };
  let loMsg = $state('');
  async function logoutOthers() { loMsg = ''; try { const r = await api.post('/api/me/logout-others'); loMsg = wt('lo_done', { n: r.closed }); } catch { loMsg = t('error'); } }
  let status = $state(app.user?.status ?? ''), birthday = $state(app.user?.birthday ?? ''), pmsg = $state(''), perr = $state(''), busy = $state(false);
  async function saveProfile(e: Event) {
    e.preventDefault(); pmsg = perr = '';
    try { await api.patch('/api/me/profile', { status, birthday: birthday || null }); await loadMe(); pmsg = st('pf_saved'); }
    catch { perr = t('error'); }
  }
  // фото: обрезаем до квадрата и сжимаем в JPEG прямо в браузере — 256×256 для кружков и до 1280×1280 для просмотра во весь экран
  async function pickPhoto(e: Event) {
    const input = e.currentTarget as HTMLInputElement, f = input.files?.[0]; if (!f) return;   // после await currentTarget уже пуст
    perr = ''; busy = true;
    try {
      const img = await new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(f); });
      const side = Math.min(img.width, img.height);
      const square = (px: number) => {
        const c = document.createElement('canvas'), x = c.getContext('2d')!; c.width = c.height = px;
        x.fillStyle = '#fff'; x.fillRect(0, 0, px, px); x.imageSmoothingQuality = 'high';
        x.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, px, px);
        return c;
      };
      // запрос целиком должен уложиться в 1 МБ — при нужде понижаем качество
      const big = square(Math.min(side, 1280));
      let full = '';
      for (const k of [0.92, 0.85, 0.75, 0.6, 0.4]) { full = big.toDataURL('image/jpeg', k); if (full.length <= 850_000) break; }
      URL.revokeObjectURL(img.src);
      await api.post('/api/me/avatar', { data: square(256).toDataURL('image/jpeg', 0.88), full });
      await loadMe();
    } catch { perr = st('pf_photo_err'); } finally { busy = false; input.value = ''; }
  }
  async function dropPhoto() { await api.del('/api/me/avatar'); await loadMe(); }
  let presence = $state<boolean | null>(null), presenceBusy = $state(false), presenceError = $state(false);
  api.get<{ visible: boolean }>('/api/me/presence').then((r) => (presence = r.visible)).catch(() => {});
  async function togglePresence(visible: boolean) {
    presenceBusy = true; presenceError = false;
    try { presence = (await api.put<{ visible: boolean }>('/api/me/presence', { visible })).visible; }
    catch { presenceError = true; }
    finally { presenceBusy = false; }
  }
</script>

{#if tab !== 'pay'}
  <header class="page-head"><div><h1>{t('profile_title')}<PageHelp topic="profile_photo" /></h1><p class="sub">{app.user?.name} · {app.user?.position}</p></div></header>
  <!-- «Профиль» и «Настройки» — две страницы одной карточки внизу колонки; это переключатель, а не ряд вкладок раздела -->
  <div class="mb-4"><Segmented label={wt('ut_profile_settings')} value={tab === 'settings' ? 'settings' : 'me'} options={[{ id: 'me', label: wt('i2_profile') }, { id: 'settings', label: wt('i2_settings') }]} onchange={(id) => go(id === 'settings' ? '/profile/settings' : '/profile')} /></div>
{/if}
{#if tab === 'pay'}<Payroll />
{:else if tab === 'settings'}
<div class="grid u-0e12b30">
  <section class="card stack">
    <div><div class="muted small">{t('profile_lang')}</div>
      <div class="tabs u-c94d43e"><button class:on={app.lang === 'ru'} onclick={() => setLang('ru')}>Русский</button><button class:on={app.lang === 'uz'} onclick={() => setLang('uz')}>O‘zbekcha</button></div></div>
    <div><div class="muted small">{t('profile_theme')}</div>
      <div class="tabs u-c94d43e">
        {#each [['system', 'theme_system'], ['light', 'theme_light'], ['dark', 'theme_dark']] as [v, k]}
          <button class:on={app.theme === v} onclick={() => setTheme(v as any)}>{t(k as any)}</button>
        {/each}</div></div>
    <div><div class="muted small">{wt('dn_title')}</div><div class="tabs u-c94d43e">{#each ['normal', 'compact'] as d}<button class:on={dens === d} onclick={() => chooseDens(d as Density)}>{wt(d === 'normal' ? 'dn_normal' : 'dn_compact')}</button>{/each}</div><p class="muted xs u-fe7b497">{wt('dn_hint')}</p></div>
    <div class="row wrap u-33fcd4c"><button class="btn danger" onclick={logout}>{t('nav_logout')}</button><button class="btn" onclick={logoutOthers}>{wt('lo_others')}</button></div>
    <p class="muted xs">{loMsg || wt('lo_others_hint')}</p>
  </section>
  <section class="card stack"><h3 class="card-title">{wt('tr_restart')}</h3><p class="muted small">{wt('tr_restart_hint')}</p><button class="btn grad u-c9adc42" onclick={restartTour}>{wt('tr_restart')}</button></section>
  {#if presence !== null}
    <section class="card stack">
      <label class="chk"><input type="checkbox" checked={presence} disabled={presenceBusy} onchange={(e) => {
        const input = e.currentTarget;
        const visible = input.checked;
        input.checked = presence ?? false;
        void togglePresence(visible);
      }} /> {app.lang === 'uz' ? 'So‘nggi faolligimni hamkasblarga ko‘rsatish' : 'Показывать коллегам мою последнюю активность'}</label>
      {#if presenceError}<p class="alert" role="alert">{app.lang === 'uz' ? 'Sozlama saqlanmadi.' : 'Не удалось сохранить настройку.'}</p>{/if}
    </section>
  {/if}
  <NotifyPrefs />
  <TwoFactor />
  <TelegramLink />
  <section class="card stack"><h3 class="card-title">{st('pf_wellness')}</h3><WellnessSettings /></section>
  <form class="card stack" onsubmit={change}>
    <h3 class="card-title">{t('profile_pw')}</h3>
    <label class="f u-1169661">{t('pw_old')}<input type="password" bind:value={oldPw} autocomplete="current-password" required /></label>
    <label class="f u-1169661">{t('pw_new')}<input type="password" bind:value={newPw} autocomplete="new-password" required /></label>
    <label class="f u-1169661">{app.lang === 'uz' ? 'Parolni takrorlang' : 'Повторите пароль'}<input type="password" bind:value={newPw2} autocomplete="new-password" required /></label>
    {#if msg}<div class="alert" class:ok>{msg}</div>{/if}
    <button class="btn grad">{t('save')}</button>
  </form>
</div>

{:else}
<div class="grid u-0e12b30">
  <form class="card stack" onsubmit={saveProfile}>
    <h3 class="card-title">{st('pf_photo')}</h3>
    <div class="row u-3c1a400">
      <Avatar zoom u={{ ...app.user!, bday: false }} size={96} />
      <div class="stack u-33fcd4c">
        <label class="btn sm u-3b6a3a6">{app.user?.avatar_v ? st('pf_photo_change') : st('pf_photo_add')}<input type="file" accept="image/*" class="sr" onchange={pickPhoto} disabled={busy} /></label>
        {#if app.user?.avatar_v}<button type="button" class="btn sm" onclick={dropPhoto}>{st('pf_photo_del')}</button>{/if}
        <span class="muted xs">{st('pf_crop')}</span>
      </div>
    </div>
    {#if perr}<div class="alert">{perr}</div>{/if}
    <label class="f u-1169661">{st('pf_status')}<input maxlength="80" bind:value={status} placeholder={st('pf_status_ph')} /></label>
    <label class="f u-1169661">{st('pf_birthday')}<input type="date" min="1900-01-01" max={new Date().toLocaleDateString('en-CA')} bind:value={birthday} /></label>
    <!-- роли словами (E6): блок переехал сюда из «Настроек» -->
    <div><div class="muted small">{t('role')}</div><div class="row wrap u-8a77e5a">{#each app.user?.roles ?? [] as r}<span class="chip">{roleLabel(r)}</span>{/each}</div></div>
    {#if pmsg}<div class="alert ok">{pmsg}</div>{/if}
    <button class="btn grad">{t('save')}</button>
  </form>
</div>
{/if}
