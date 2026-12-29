<script lang="ts">
  import { api } from '../lib/api';
  import { app } from '../lib/state.svelte';
  import { wt } from '../lib/w18n';
  import { refreshNotify } from '../lib/notify.svelte';
  import { pushState } from '../lib/push';
  import { saveSound, soundPrefs, testSound } from '../lib/sound';

  let p: any = $state(null), quiet = $state(false), msg = $state(''), busy = $state(false);
  api.get('/api/me/notify-prefs').then((r) => { p = { ...r.prefs, quiet_from: r.prefs.quiet_from ?? '22:00', quiet_to: r.prefs.quiet_to ?? '07:00' }; quiet = !!r.prefs.quiet_from; });
  let ps: 'off' | 'denied' | 'on' | 'idle' = $state('off'), pbusy = $state(false);
  pushState().then((s) => (ps = s)).catch(() => {});
  async function togglePush() {
    pbusy = true;
    try { ps = (await (await import('../lib/alerts.svelte')).togglePush(ps !== 'on')); }
    catch { msg = wt('ch_err'); } finally { pbusy = false; }
  }
  // звук — настройка этого устройства: действует сразу, без «Сохранить»
  let snd = $state(soundPrefs());
  const setSnd = () => saveSound({ on: snd.on, chat: snd.chat, vol: snd.vol });
  const tx = (ru: string, uz: string) => (app.lang === 'uz' ? uz : ru);
  async function save() {
    busy = true; msg = '';
    try {
      await api.put('/api/me/notify-prefs', { chat: p.chat, mentions: p.mentions, news: p.news, reactions: p.reactions, quiet_from: quiet ? p.quiet_from : null, quiet_to: quiet ? p.quiet_to : null });
      msg = wt('np_saved'); await refreshNotify();
    } catch { msg = wt('ch_err'); } finally { busy = false; }
  }
</script>

<section class="card stack">
  <h3 class="card-title">{wt('np_title')}</h3>
  {#if p}
    <label class="chk"><input type="checkbox" bind:checked={p.chat} /> {wt('np_chat')}</label>
    <label class="chk"><input type="checkbox" bind:checked={p.mentions} /> {wt('np_mentions')}</label>
    <label class="chk"><input type="checkbox" bind:checked={p.reactions} /> {wt('np_reactions')}</label>
    <label class="chk"><input type="checkbox" bind:checked={p.news} /> {wt('np_news')}</label>
    <label class="chk"><input type="checkbox" bind:checked={quiet} /> {wt('np_quiet')}</label>
    {#if quiet}
      <div class="row u-f3d7ce7"><label class="f u-5d50d57">{wt('np_from')}<input type="time" bind:value={p.quiet_from} required /></label><label class="f u-5d50d57">{wt('np_to')}<input type="time" bind:value={p.quiet_to} required /></label></div>
    {/if}
    {#if ps !== 'off'}
      <div class="row u-f3d7ce7">
        <button class="btn" onclick={togglePush} disabled={pbusy || ps === 'denied'}>{ps === 'on' ? (app.lang === 'uz' ? 'Bu qurilmada push-ni o‘chirish' : 'Отключить push на этом устройстве') : (app.lang === 'uz' ? 'Bu qurilmada push-ni yoqish' : 'Включить push на этом устройстве')}</button>
        {#if ps === 'denied'}<span class="muted xs">{app.lang === 'uz' ? 'Brauzerda bloklangan' : 'Запрещено в настройках браузера'}</span>{/if}
      </div>
    {/if}
    <p class="muted xs">{wt('np_hint')}</p>
    {#if msg}<div class="alert ok">{msg}</div>{/if}
    <button class="btn grad" onclick={save} disabled={busy}>{app.lang === 'uz' ? 'Saqlash' : 'Сохранить'}</button>
    <div class="snd stack">
      <label class="chk"><input type="checkbox" bind:checked={snd.on} onchange={setSnd} /> {tx('Звук уведомлений на этом устройстве', 'Bu qurilmada bildirishnoma ovozi')}</label>
      <label class="chk"><input type="checkbox" bind:checked={snd.chat} onchange={setSnd} /> {tx('Звуки в открытом чате: отправка и новое сообщение', 'Ochiq chatdagi ovozlar: yuborish va yangi xabar')}</label>
      {#if snd.on || snd.chat}
        <label class="snd-vol"><span>{tx('Громкость', 'Balandligi')}</span><input type="range" min="0.1" max="1" step="0.1" bind:value={snd.vol} onchange={() => { setSnd(); void testSound(snd.on ? 'msg' : 'in', snd.vol); }} /></label>
        <div class="snd-try">
          {#if snd.on}
          <button type="button" class="btn sm" onclick={() => testSound('msg', snd.vol)}>{tx('Прослушать: сообщение', 'Tinglash: xabar')}</button>
          <button type="button" class="btn sm" onclick={() => testSound('urgent', snd.vol)}>{tx('Прослушать: важное', 'Tinglash: muhim')}</button>
          {/if}
          {#if snd.chat}
          <button type="button" class="btn sm" onclick={() => testSound('sent', snd.vol)}>{tx('Прослушать: отправлено', 'Tinglash: yuborildi')}</button>
          <button type="button" class="btn sm" onclick={() => testSound('in', snd.vol)}>{tx('Прослушать: пришло в чат', 'Tinglash: chatga keldi')}</button>
          {/if}
        </div>
      {/if}
      <p class="muted xs">{tx('Работает, пока портал открыт. Когда он закрыт, уведомление звучит так, как настроено в телефоне или компьютере.', 'Portal ochiq turganda ishlaydi. Yopiq bo‘lsa, telefon yoki kompyuterning o‘z bildirishnoma ovozi chiqadi.')}</p>
    </div>
  {:else}<span class="spin"></span>{/if}
</section>

<style>
  .snd { padding-top: 12px; border-top: 1px solid var(--border); }
  .snd-vol { display: flex; align-items: center; gap: 12px; }
  .snd-vol input { flex: 1; max-width: 260px; min-width: 0; padding: 0; accent-color: var(--accent); }
  .snd-try { display: flex; flex-wrap: wrap; gap: 8px; }
</style>
