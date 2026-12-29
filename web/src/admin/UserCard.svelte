<script lang="ts">
  // Карточка сотрудника в «Кадрах» — как профиль в мессенджере: большой аватар, «в сети / был(а) …», «Написать», «Профиль», «Позвонить»,
  // контакты и общие группы; ниже — учётная запись (табельный №, логин, роли, отдел, руководитель, дата приёма) из списка «Кадров».
  import { esc } from '../lib/esc';
  import { onMount } from 'svelte';
  import { api } from '../lib/api';
  import { app, go } from '../lib/state.svelte';
  import { presenceText } from '../lib/presence';
  import { fmtDate } from '../lib/format';
  import { roleLabel } from '../lib/w18n';
  import { arizaRoleLabel } from '../lib/arizalar';
  import Avatar from '../components/Avatar.svelte';
  import Icon from '../components/Icon.svelte';

  let { u, dept, manager, onclose, onedit, panel = false }: { u: any; dept: string; manager: string; onclose: () => void; onedit?: () => void; panel?: boolean } = $props();   // panel — карточка стоит справа от списка, а не окном
  const uz = $derived(app.lang === 'uz');
  const T = (ru: string, z: string) => (uz ? z : ru);
  let dialog: HTMLDialogElement | undefined = $state();
  let info: any = $state(null), common: any[] = $state([]), failed = $state(false), busy = $state(false);

  onMount(() => {
    dialog?.showModal();
    // сведения как в мессенджере (присутствие уважает настройку «скрывать время захода» — как в чате)
    api.get(`/api/chat/user/${u.id}`).then((r) => { info = r.user; common = r.common ?? []; }).catch(() => (failed = true));
    return () => dialog?.close();
  });

  const presence = $derived(!info ? '' : u.id === app.user?.id ? T('это вы', 'bu siz') : info.online ? T('в сети', 'onlayn') : presenceText(info.last_active_at, !!info.recently, app.lang));
  async function write() {
    busy = true;
    try { const r = await api.post('/api/chat/dm', { user_id: u.id }); onclose(); go(`/chat/${encodeURIComponent(r.channel)}`); }
    catch { failed = true; } finally { busy = false; }
  }
  const phone = $derived(info?.phone || u.phone);
</script>

{#snippet body()}
  <div class="uc-top">
    <Avatar zoom u={{ id: u.id, name: u.name, avatar_v: info?.avatar_v ?? u.avatar_v }} size={96} />
    <h2>{u.name}</h2>
    <p class="uc-sub" class:online={info?.online}>{#if !u.active}{T('Учётная запись отключена', 'Hisob o‘chirilgan')}{:else if info}{presence}{:else if failed}@{u.login}{:else}&nbsp;{/if}</p>
  </div>

  <div class="uc-acts">
    {#if u.active && u.id !== app.user?.id}<button type="button" class="uc-act" disabled={busy} onclick={write}><Icon name="chat" /><small>{T('Написать', 'Yozish')}</small></button>{/if}
    <a class="uc-act" href={`#/people/${u.id}?tab=profile`} onclick={onclose}><Icon name="user" /><small>{T('Профиль', 'Profil')}</small></a>
    {#if phone}<a class="uc-act" href="tel:{phone}"><Icon name="phone" /><small>{T('Позвонить', 'Qo‘ng‘iroq')}</small></a>{/if}
    {#if onedit}<button type="button" class="uc-act" onclick={() => { onedit?.(); onclose(); }}><Icon name="pencil" /><small>{T('Править', 'Tahrirlash')}</small></button>{/if}
  </div>

  <div class="uc-rows">
    {#if phone}<div class="uc-row"><Icon name="phone" /><span><b>{phone}</b><small>{T('Телефон', 'Telefon')}</small></span></div>{/if}
    {#if u.position || info?.position}<div class="uc-row"><Icon name="briefcase" /><span><b>{u.position || info.position}</b><small>{T('Должность', 'Lavozim')}</small></span></div>{/if}
    {#if dept}<div class="uc-row"><Icon name="building" /><span><b>{dept}</b><small>{T('Подразделение', 'Bo‘lim')}</small></span></div>{/if}
    {#if manager && manager !== '—'}<div class="uc-row"><Icon name="team" /><span><b>{manager}</b><small>{T('Руководитель', 'Rahbar')}</small></span></div>{/if}
    {#if info?.status}<div class="uc-row"><Icon name="info" /><span><b>{info.status}</b><small>{T('Статус', 'Holat')}</small></span></div>{/if}
    {#if info?.birthday}<div class="uc-row"><Icon name="cake" /><span><b>{info.birthday}</b><small>{T('День рождения', 'Tug‘ilgan kun')}</small></span></div>{/if}
  </div>

  <h4>{T('Учётная запись', 'Hisob')}</h4>
  <div class="uc-rows">
    <div class="uc-row"><Icon name="user" /><span><b>@{u.login}</b><small>{T('Логин', 'Login')}</small></span></div>
    {#if u.tab_number}<div class="uc-row"><Icon name="id-card" /><span><b>{u.tab_number}</b><small>{T('Табельный №', 'Tabel raqami')}</small></span></div>{/if}
    {#if u.hired_at}<div class="uc-row"><Icon name="calendar-check" /><span><b>{fmtDate(u.hired_at)}</b><small>{T('Дата приёма', 'Ishga kirgan sana')}</small></span></div>{/if}
    {#if u.roles?.length}<div class="uc-row"><Icon name="lock" /><span><b>{u.roles.map(roleLabel).join(', ')}</b><small>{T('Роли', 'Rollar')}</small></span></div>{/if}
    {#if u.arizalar}<div class="uc-row"><Icon name="briefcase" /><span><b>{arizaRoleLabel(u.arizalar.role, uz)}{#if u.arizalar.regions.length}: {u.arizalar.regions.join(', ')}{/if}</b><small>{T('Заявки', 'Arizalar')}</small></span></div>{/if}
  </div>

  {#if common.length}
    <h4>{T(`Общие группы · ${common.length}`, `Umumiy guruhlar · ${common.length}`)}</h4>
    <div class="uc-rows">{#each common as g (g.id)}<button type="button" class="uc-row link" onclick={() => { onclose(); go(`/chat/${encodeURIComponent(g.id)}`); }}><Icon name="users" /><span><b>{g.name}</b></span></button>{/each}</div>
  {/if}
{/snippet}

{#if panel}<aside class="card uc-side" aria-label={u.name}>{@render body()}</aside>
{:else}<dialog bind:this={dialog} use:esc={() => dialog?.close()} class="uc" onclose={onclose} aria-label={u.name}>
  <form method="dialog" class="uc-x"><button class="btn" aria-label={T('Закрыть', 'Yopish')}><Icon inline name="close" /></button></form>
  {@render body()}
</dialog>{/if}

<style>
  .uc { position: fixed; inset: 0; margin: auto; width: min(420px, calc(100% - 32px)); max-height: 92dvh; overflow: auto; padding: 28px 18px 18px;
    border: 1px solid var(--border); border-radius: 24px; color: var(--text); background: var(--card); box-shadow: 0 18px 64px #0005; }
  .uc-side { position: sticky; top: calc(var(--hdr) + 20px); max-height: calc(100vh - var(--hdr) - 40px); overflow-y: auto; scrollbar-width: thin; }
  /* справа от списка — как в макете: «Править» главной кнопкой, сведения строками «название — значение» без подложек и значков */
  .uc-side .uc-act:last-child { background: var(--grad); color: var(--grad-ink); }
  .uc-side .uc-rows { gap: 0; padding: 0; background: none; border-top: 1px solid var(--border); border-radius: 0; }
  .uc-side .uc-row { padding: 12px 0; border-bottom: 1px solid var(--border); border-radius: 0; } .uc-side .uc-row > :global(svg) { display: none; }
  .uc-side .uc-row span { flex: 1; flex-direction: row-reverse; justify-content: flex-end; gap: 12px; } .uc-side .uc-row small { flex: 0 0 38%; font-size: 14px; font-weight: 600; } .uc-side .uc-row b { font-weight: 700; }
  .uc-side h4 { margin: 20px 0 8px; }
  .uc::backdrop { background: #12112285; }
  /* тонкая полоса прокрутки как в мессенджере: без стрелок, видна только под курсором */
  .uc::-webkit-scrollbar { width: 6px; }
  .uc::-webkit-scrollbar-button { display: none; width: 0; height: 0; }
  .uc::-webkit-scrollbar-track { background: transparent; margin: 20px 0; }   /* не заходит на скруглённые углы */
  .uc::-webkit-scrollbar-thumb { background: transparent; border-radius: 3px; }
  .uc:hover::-webkit-scrollbar-thumb { background: color-mix(in srgb, var(--text) 22%, transparent); }
  @supports not selector(::-webkit-scrollbar) { .uc { scrollbar-width: thin; scrollbar-color: color-mix(in srgb, var(--text) 22%, transparent) transparent; } }
  .uc-x { position: absolute; top: 12px; right: 12px; }
  .uc-x button { display: grid; place-items: center; min-width: 40px; min-height: 40px; padding: 0; }
  .uc-top { display: grid; justify-items: center; gap: 6px; text-align: center; padding: 0 30px; }
  .uc-top h2 { margin: 8px 0 0; font-size: 21px; }
  .uc-sub { margin: 0; color: var(--muted); font-size: 14px; }
  .uc-sub.online { color: var(--accent-ink, var(--accent)); }
  .uc-acts { display: flex; justify-content: center; gap: 8px; margin: 16px 0 10px; }
  .uc-act { flex: 1; max-width: 92px; display: grid; justify-items: center; gap: 4px; padding: 10px 6px; border: 0; border-radius: 14px; background: var(--card-2); color: var(--accent-ink, var(--accent)); font: inherit; cursor: pointer; text-decoration: none; }
  .uc-act:hover { background: color-mix(in srgb, var(--accent) 14%, var(--card-2)); }
  .uc-act small { font-size: 12px; font-weight: 600; }
  /* значки — линии цвета текста (в тёмной теме светлые, в светлой тёмные), как в профиле мессенджера */
  :is(.uc, .uc-side) :global(svg) { fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
  .uc-act :global(svg) { width: 22px; height: 22px; }
  h4 { margin: 16px 6px 6px; font-size: 13px; color: var(--muted); font-weight: 600; }
  .uc-rows { display: grid; gap: 2px; border-radius: 14px; background: var(--card-2); padding: 4px; }
  .uc-row { display: flex; align-items: center; gap: 14px; padding: 8px 10px; border-radius: 10px; border: 0; background: none; color: inherit; font: inherit; text-align: left; width: 100%; }
  .uc-row.link { cursor: pointer; } .uc-row.link:hover { background: color-mix(in srgb, var(--text) 6%, transparent); }
  .uc-row > :global(svg) { width: 20px; height: 20px; color: color-mix(in srgb, var(--text) 70%, transparent); flex: none; }
  .uc-row span { display: flex; flex-direction: column; min-width: 0; }
  .uc-row b { font-weight: 500; overflow-wrap: anywhere; }
  .uc-row small { color: var(--muted); font-size: 12px; }
</style>
