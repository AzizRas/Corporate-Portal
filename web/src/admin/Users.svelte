<script lang="ts">
  import { api, ApiError } from '../lib/api';
  import Modal from '../components/Modal.svelte';
  import { fmtDate } from '../lib/format';
  import { app } from '../lib/state.svelte';
  import Avatar from '../components/Avatar.svelte';
  import UserCard from './UserCard.svelte';
  import { roleLabel } from '../lib/w18n';
  import Onboard from '../hire/Onboard.svelte';
  const amAdmin = $derived(!!app.user?.roles.includes('admin'));
  const uz = $derived(app.lang === 'uz');

  // роли показываются словами на языке пользователя (roleLabel), а не кодами
  const ROLES = ['employee', 'newbie', 'mentor', 'senior', 'manager', 'head', 'hr', 'recruiter', 'accountant', 'editor', 'admin'];
  let users: any[] = $state([]), depts: any[] = $state([]), edit: any = $state(null), isNew = $state(false), msg = $state(''), tempPw = $state(''), q = $state('');
  let imp: any = $state(null), onboard = $state(false);   // «+ Сотрудник» — общая форма оформления (как из найма)
  let card: any = $state(null);   // карточка сотрудника как в мессенджере (имя, аватар, «Посмотреть профиль»)
  let profile: any = $state(null), deleteTarget: any = $state(null), deleting = $state(false), listError = $state('');
  async function runImport(commit: boolean) {
    imp.busy = true;
    const fd = new FormData(); fd.append('dept_id', imp.dept); fd.append('commit', commit ? '1' : '0'); fd.append('file', imp.file);
    try { imp.res = await api.upload('/api/admin/users/import', fd); if (commit) await load(); }
    catch { imp.err = 'Не удалось прочитать файл: нужна таблица с колонкой «ФИО»'; } finally { imp.busy = false; }
  }
  function downloadCreds() {
    const rows = imp.res.rows.filter((r: any) => r.status === 'new');
    const csv = '\ufeffФИО;Логин;Пароль;Должность\n' + rows.map((r: any) => [r.name, r.login, r.password, r.position].join(';')).join('\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })); a.download = 'logins.csv'; a.click();
  }
  const load = () => api.get('/api/admin/users').then((r) => (users = r.users));
  load(); api.get('/api/departments').then((r) => (depts = r.departments));
  // узлы структуры: сотрудник размещается в узле дерева, отдел определяется по нему
  let orgNodes: any[] = $state([]);
  api.get('/api/org/tree').then((r) => (orgNodes = r.nodes)).catch(() => {});
  const nodePath = (id: number | null): string => { const n = orgNodes.find((x) => x.id === id); return n ? [n.parent_id != null && orgNodes.find((x) => x.id === n.parent_id)?.kind !== 'root' ? nodePath(n.parent_id) : '', n.name_ru].filter(Boolean).join(' / ') : ''; };
  const shown = $derived(users.filter((u) => !q || (u.name + u.login + (u.tab_number ?? '')).toLowerCase().includes(q.toLowerCase())));
  const deptName = (id: number) => depts.find((d) => d.id === id)?.name_ru ?? '';

  const blank = () => ({ name: '', login: '', tab_number: '', position: '', position_code: 'op', dept_id: '', node_id: '', lang: 'ru', is_system: false, roles: ['employee'], active: true, shift_start: '09:00', shift_end: '18:00' });
  function open(u: any | null, system = false) { isNew = !u; svc = u ? !!u.is_system : system; edit = u ? { ...u, roles: [...u.roles], shift_start: u.shift_start?.slice(0, 5), shift_end: u.shift_end?.slice(0, 5) } : system ? { name: '', login: '', lang: 'ru', is_system: true, roles: [] } : blank(); msg = ''; tempPw = ''; }
  // служебная учётная запись — не сотрудник: только название, логин, язык и роли доступа; структуры, должности, смены и ролей сотрудника нет
  let svc = $state(false);   // фиксируется при открытии: галочка в карточке сотрудника не меняет форму на лету
  const SVC_ROLES = ['admin', 'editor', 'accountant', 'recruiter', 'hr'];
  const toggleRole = (r: string) => (edit.roles = edit.roles.includes(r) ? edit.roles.filter((x: string) => x !== r) : [...edit.roles, r]);

  async function save() {
    msg = '';
    try {
      const { manager_id, ...rest } = edit;   // прямой руководитель вычисляется из структуры
      const body: any = svc ? { name: edit.name, lang: edit.lang, roles: edit.roles, ...(isNew ? { login: edit.login, is_system: true } : { active: edit.active }) }
        : { ...rest, dept_id: edit.node_id ? undefined : edit.dept_id || null, node_id: edit.node_id || null };
      if (!amAdmin) delete body.is_system;
      if (isNew) { const r = await api.post('/api/admin/users', body); tempPw = r.password; isNew = false; edit.id = r.id; edit.active = true; }
      else { await api.patch(`/api/admin/users/${edit.id}`, body); edit = null; }
      await load();
    } catch (e) { msg = e instanceof ApiError ? ({ exists: 'Такой логин или табельный уже есть', invalid: 'Проверьте введённые данные', invalid_login: 'Логин должен быть латиницей и содержать от 3 до 32 символов', invalid_name: 'Укажите ФИО', invalid_roles: 'Выберите роли из списка', invalid_shift: 'Укажите время начала и окончания смены', self_lock: 'Нельзя заблокировать себя или снять с себя роль администратора', forbidden_role: 'Роли администратора, HR и бухгалтерии и их учётные записи меняет только администратор', self: 'Свой пароль меняйте в профиле' } as any)[e.code] ?? e.code : 'Ошибка'; }
  }
  async function remove(u: any) {
    if (deleting || !amAdmin || u.id === app.user?.id) return;
    deleting = true;
    listError = '';
    try {
      await api.post(`/api/org/users/${u.id}/delete`, { confirm_name: u.name });
      users = users.filter((person) => person.id !== u.id);
    } catch (error) {
      const code = error instanceof ApiError ? error.code : '';
      if (code === 'confirm_mismatch' || code === 'not_found') {
        listError = uz ? 'Hisob ma’lumotlari o‘zgargan. Ro‘yxatni yangilang.' : 'Учётная запись изменилась. Обновите список.';
      } else if (code === 'last_admin' || code === 'self_lock') {
        listError = uz ? 'Bu administrator hisobini o‘chirib bo‘lmaydi.' : 'Эту учётную запись администратора удалить нельзя.';
      } else {
        listError = uz ? 'Hisobni o‘chirib bo‘lmadi.' : 'Не удалось удалить учётную запись.';
      }
    } finally { deleting = false; deleteTarget = null; }
  }
  async function reset() {
    msg = '';
    try { tempPw = (await api.post(`/api/admin/users/${edit.id}/reset-password`)).password; }
    catch (e) { msg = e instanceof ApiError && e.code === 'forbidden_role' ? 'Пароль администратору, HR и бухгалтерии сбрасывает только администратор' : e instanceof ApiError && e.code === 'self' ? 'Свой пароль меняйте в профиле' : 'Ошибка'; }
  }
  const mgrName = (id: number | null) => users.find((x) => x.id === id)?.name ?? '—';
</script>

<div class="row u-87c136d"><input class="u-3521b3d" type="search" placeholder="Поиск" bind:value={q} /><span class="sp"></span><button class="btn" onclick={() => (imp = { dept: '', file: null, res: null, busy: false })}>Импорт из Excel</button>{#if amAdmin}<button class="btn" title="Учётная запись без структуры и графика (бот, интеграция)" onclick={() => open(null, true)}>+ Служебная запись</button><button class="btn grad" onclick={() => (onboard = true)}>+ Сотрудник</button>{/if}</div>
{#if listError}<p class="alert" role="alert">{listError}</p>{/if}
<div class="card scroll-x u-fdf20b9">
  <table class="table">
    <thead><tr><th>Таб.</th><th>ФИО</th><th>Должность</th><th>Отдел</th><th>Роли</th><th></th></tr></thead>
    <tbody>
      {#each shown as u (u.id)}
        <tr style:opacity={u.active ? 1 : .5}><td>{u.tab_number ?? ''}</td><td><button type="button" class="u-who" title={uz ? 'Profilni ko‘rish' : 'Посмотреть профиль'} onclick={() => (card = u)}><Avatar u={{ id: u.id, name: u.name, avatar_v: u.avatar_v }} size={36} /><span><b>{u.name}</b><span class="muted xs">{u.login}</span></span></button></td><td>{u.position}</td><td>{nodePath(u.node_id) || deptName(u.dept_id)}{#if u.employment === 'intern'} <span class="chip">стажёр</span>{/if}{#if u.is_system} <span class="chip">{uz ? 'xizmat hisobi' : 'служебная'}</span>{/if}</td>
          <td>{#each u.roles as r}<span class="chip u-ec1174f">{roleLabel(r)}</span>{/each}</td>
          <td><div class="row wrap">
            <button class="btn sm" onclick={() => (card = u)}>{uz ? 'Profilni ko‘rish' : 'Посмотреть профиль'}</button>
            <button class="btn sm" onclick={() => open(u)}>{uz ? 'Tahrirlash' : 'Править'}</button>
            {#if amAdmin && u.id !== app.user?.id}<button class="btn sm danger" disabled={deleting} onclick={() => (deleteTarget = u)}>{uz ? 'O‘chirish' : 'Удалить'}</button>{/if}
          </div></td>
        </tr>
      {/each}
    </tbody>
  </table>
</div>

{#if onboard}<Onboard onclose={() => (onboard = false)} ondone={load} />{/if}
{#if card}<UserCard u={card} dept={nodePath(card.node_id) || deptName(card.dept_id)} manager={mgrName(card.manager_id)} onclose={() => (card = null)} onedit={() => open(card)} />{/if}
{#if profile}
  <Modal onclose={() => (profile = null)}>
    <div class="u-phead"><Avatar u={{ id: profile.id, name: profile.name, avatar_v: profile.avatar_v }} size={64} /><h2>{profile.name}</h2></div>
    <p class="muted">@{profile.login} · {profile.active ? (uz ? 'Faol' : 'Активен') : (uz ? 'Faol emas' : 'Неактивен')}</p>
    <dl class="profile-details">
      <dt>{uz ? 'Tabel raqami' : 'Табельный №'}</dt><dd>{profile.tab_number || '—'}</dd>
      <dt>{uz ? 'Lavozim' : 'Должность'}</dt><dd>{profile.position || '—'}</dd>
      <dt>{uz ? 'Bo‘lim' : 'Отдел'}</dt><dd>{nodePath(profile.node_id) || deptName(profile.dept_id) || '—'}</dd>
      <dt>{uz ? 'Rahbar' : 'Руководитель'}</dt><dd>{mgrName(profile.manager_id)}</dd>
      <dt>{uz ? 'Ishga kirgan sana' : 'Дата приёма'}</dt><dd>{profile.hired_at ? fmtDate(profile.hired_at) : '—'}</dd>
      <dt>{uz ? 'Telefon' : 'Телефон'}</dt><dd>{profile.phone || '—'}</dd>
      <dt>{uz ? 'Rollar' : 'Роли'}</dt><dd>{profile.roles.map(roleLabel).join(', ') || '—'}</dd>
    </dl>
    {#if !deleteTarget}<a class="btn" href={`#/people/${profile.id}?tab=profile`} onclick={() => (profile = null)}>{uz ? 'Sahifasini ochish' : 'Открыть страницу сотрудника'}</a>{/if}
    <button class="btn" onclick={() => (profile = null)}>{deleteTarget ? (uz ? 'Orqaga' : 'Назад') : (uz ? 'Yopish' : 'Закрыть')}</button>
  </Modal>
{:else if deleteTarget}
  <Modal onclose={() => { if (!deleting) deleteTarget = null; }}>
    <div class="stack">
      <h2>{uz ? 'Hisobni o‘chirish' : 'Удаление учётной записи'}</h2>
      <p>{uz ? `«${deleteTarget.name}» (@${deleteTarget.login}) hisobini butunlay o‘chirishga aminmisiz? Bu amalni bekor qilib bo‘lmaydi.`
        : `Удалить учётную запись «${deleteTarget.name}» (@${deleteTarget.login}) без возможности восстановления?`}</p>
      <div class="row wrap delete-actions">
        <button type="button" class="btn" disabled={deleting} onclick={() => (profile = deleteTarget)}>{uz ? 'Profilni ko‘rish' : 'Посмотреть профиль'}</button>
        <button type="button" class="btn" disabled={deleting} onclick={() => (deleteTarget = null)}>{uz ? 'Bekor qilish' : 'Отмена'}</button>
        <button type="button" class="btn danger" disabled={deleting} onclick={() => remove(deleteTarget)}>{uz ? 'O‘chirish' : 'Удалить'}</button>
      </div>
    </div>
  </Modal>
{/if}

{#if edit}
  <Modal onclose={() => (edit = null)} wide>
    <h2>{isNew ? (uz ? 'Xizmat hisobi' : 'Служебная учётная запись') : edit.name}{#if svc && !isNew} <span class="chip">{uz ? 'xizmat' : 'служебная'}</span>{/if}</h2>
    {#if svc}
      <p class="muted small">{uz ? 'Xodim emas (bot, integratsiya, texnik kirish): tuzilma, jadval va odamlar ro‘yxatida yo‘q. Faqat kirish huquqlari beriladi.'
        : 'Не сотрудник (бот, интеграция, технический вход): нет в структуре, графике и списках людей. Выдаются только права доступа.'}</p>
      <div class="grid u-e5976ac">
        <label class="f">{uz ? 'Nomi' : 'Название'}<input bind:value={edit.name} placeholder={uz ? 'Masalan: Telegram-bot' : 'Например: Telegram-бот'} /></label>
        <label class="f">{uz ? 'Login (lotin)' : 'Логин (латиница)'}{#if !isNew}<input value={edit.login} disabled />{:else}<input bind:value={edit.login} minlength="3" maxlength="32" pattern={'[a-zA-Z0-9_.-]{3,32}'} autocomplete="off" />{/if}</label>
        <label class="f">{uz ? 'Til' : 'Язык'}<select bind:value={edit.lang}><option value="ru">RU</option><option value="uz">UZ</option></select></label>
      </div>
      <div class="muted small u-fdf33f2">{uz ? 'Kirish huquqlari' : 'Права доступа'}</div>
      <div class="row wrap u-2b583d7">{#each SVC_ROLES as r}<label class="chk chip" class:on={edit.roles.includes(r)}><input type="checkbox" class="sr" checked={edit.roles.includes(r)} onchange={() => toggleRole(r)} />{roleLabel(r)}</label>{/each}</div>
      {#if !isNew}<label class="chk u-2b583d7"><input type="checkbox" bind:checked={edit.active} /> {uz ? 'Faol' : 'Активна'}</label>{/if}
    {:else}
    <div class="grid u-e5976ac">
      <label class="f">ФИО<input bind:value={edit.name} /></label>
      <label class="f">Логин (латиница){#if !isNew}<input value={edit.login} disabled />{:else}<input bind:value={edit.login} minlength="3" maxlength="32" pattern={'[a-zA-Z0-9_.-]{3,32}'} autocomplete="off" /><span class="muted xs">От 3 до 32 символов: латинские буквы, цифры, точка, дефис или подчёркивание. Например: hr1</span>{/if}</label>
      <label class="f">Табельный №<input bind:value={edit.tab_number} /></label>
      <label class="f">Должность<input bind:value={edit.position} /></label>
      <label class="f">Код должности<select bind:value={edit.position_code}>{#each ['op', 'sr', 'sv', 'hd', 'wh', 'ex'] as c}<option>{c}</option>{/each}</select></label>
      <label class="f">Узел структуры<select bind:value={edit.node_id}><option value="">— (по отделу)</option>{#each orgNodes.filter((n) => n.kind !== 'root') as n}<option value={n.id}>{nodePath(n.id)}</option>{/each}</select></label>
      {#if !edit.node_id}<label class="f">Отдел<select bind:value={edit.dept_id}><option value="">—</option>{#each depts as d}<option value={d.id}>{d.name_ru}</option>{/each}</select></label>{/if}
      {#if !isNew}<label class="f">Руководитель (по структуре)<input value={mgrName(edit.manager_id)} disabled /></label>{/if}
      <label class="f">Язык<select bind:value={edit.lang}><option value="ru">RU</option><option value="uz">UZ</option></select></label>
      <label class="f">Смена с<input type="time" bind:value={edit.shift_start} /></label>
      <label class="f">Смена до<input type="time" bind:value={edit.shift_end} /></label>
    </div>
    <div class="muted small u-fdf33f2">Роли (можно несколько)</div>
    <div class="row wrap u-2b583d7">{#each ROLES as r}<label class="chk chip" class:on={edit.roles.includes(r)}><input type="checkbox" class="sr" checked={edit.roles.includes(r)} onchange={() => toggleRole(r)} />{roleLabel(r)}</label>{/each}</div>
    {#if !isNew}<label class="chk u-2b583d7"><input type="checkbox" bind:checked={edit.active} /> Активен (при снятии фото прихода удаляются)</label>{/if}
    {/if}
    {#if amAdmin && !svc && !isNew}<label class="chk u-2b583d7"><input type="checkbox" bind:checked={edit.is_system} /> Служебная учётная запись (не сотрудник: нет в структуре, графике и списках людей)</label>{/if}
    {#if tempPw}<div class="alert ok">Временный пароль (показывается один раз): <b class="u-28fa523">{tempPw}</b></div>{/if}
    {#if msg}<div class="alert">{msg}</div>{/if}
    <div class="row u-ee23b8e">
      {#if !isNew}<button class="btn" onclick={reset}>Сбросить пароль</button>{/if}
      <span class="sp"></span><button class="btn" onclick={() => (edit = null)}>Закрыть</button><button class="btn grad" onclick={save}>Сохранить</button>
    </div>
  </Modal>
{/if}

<style>
  .delete-actions { justify-content: flex-end; }
  .profile-details { display: grid; grid-template-columns: minmax(7rem, auto) 1fr; gap: 8px 16px; margin: 16px 0; }
  .profile-details dt { color: var(--muted); }
  .profile-details dd { margin: 0; overflow-wrap: anywhere; }
  /* сотрудник в списке: аватар и имя — одна кнопка, открывает карточку учётной записи */
  .u-who { display: flex; align-items: center; gap: 10px; border: 0; background: none; padding: 0; color: inherit; font: inherit; text-align: left; cursor: pointer; border-radius: 10px; }
  .u-who > span { display: flex; flex-direction: column; }
  .u-who:hover b { color: var(--accent-ink, var(--accent)); text-decoration: underline; text-underline-offset: 2px; }
  .u-phead { display: flex; align-items: center; gap: 14px; margin-bottom: 4px; }
</style>

{#if imp}
  <Modal onclose={() => (imp = null)} wide>
    <h2>Импорт сотрудников из Excel</h2>
    {#if !imp.res?.committed}
      <p class="muted small u-da12f28">Нужны колонки «ФИО», «Должность», «Дата приёма» (можно тот же файл с зарплатой). Каждому создаётся логин (латиницей, например <b>kosimjonov.davron</b>) и пароль из 6 цифр; при первом входе сотрудник задаёт свой. Уже существующие ФИО пропускаются.</p>
      <div class="grid u-9a8dcf5">
        <label class="f">Отдел<select bind:value={imp.dept}><option value="">—</option>{#each depts as d}<option value={d.id}>{d.name_ru}</option>{/each}</select></label>
        <label class="f">Файл .xlsx<input type="file" accept=".xlsx" onchange={(e) => { imp.file = (e.currentTarget as HTMLInputElement).files?.[0] ?? null; imp.res = null; imp.err = ''; }} /></label>
      </div>
      {#if imp.err}<div class="alert">{imp.err}</div>{/if}
      {#if imp.res}
        <div class="scroll-x u-c06aa7a"><table class="table"><thead><tr><th>ФИО</th><th>Должность</th><th>Принят</th><th>Логин</th><th></th></tr></thead><tbody>
          {#each imp.res.rows as r}<tr style:opacity={r.status === 'new' ? 1 : .5}><td>{r.name}</td><td>{r.position}</td><td>{r.hired ? fmtDate(r.hired) : ''}</td><td>{r.login ?? ''}</td><td class="xs">{r.status === 'new' ? 'будет создан' : 'уже есть'}</td></tr>{/each}
        </tbody></table></div>
      {/if}
      <div class="row u-9ace0bf"><button class="btn" onclick={() => (imp = null)}>Отмена</button>
        {#if !imp.res}<button class="btn grad" disabled={!imp.file || imp.busy} onclick={() => runImport(false)}>Проверить</button>
        {:else}<button class="btn grad" disabled={imp.busy || !imp.res.rows.some((r) => r.status === 'new')} onclick={() => runImport(true)}>Создать {imp.res.rows.filter((r) => r.status === 'new').length}</button>{/if}</div>
    {:else}
      <div class="alert ok u-da12f28">Создано: {imp.res.rows.filter((r) => r.status === 'new').length}. Пароли показаны один раз — сохраните список и передайте сотрудникам.</div>
      <div class="scroll-x u-364e470"><table class="table"><thead><tr><th>ФИО</th><th>Логин</th><th>Пароль</th></tr></thead><tbody>
        {#each imp.res.rows.filter((r) => r.status === 'new') as r}<tr><td>{r.name}</td><td><b class="u-28fa523">{r.login}</b></td><td><b class="u-28fa523">{r.password}</b></td></tr>{/each}
      </tbody></table></div>
      <div class="row u-ee23b8e"><button class="btn grad" onclick={downloadCreds}>Скачать список (CSV для Excel)</button><button class="btn" onclick={() => (imp = null)}>Закрыть</button></div>
    {/if}
  </Modal>
{/if}
