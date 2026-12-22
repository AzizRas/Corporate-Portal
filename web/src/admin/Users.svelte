<script lang="ts">
  import { api, ApiError } from '../lib/api';
  import Modal from '../components/Modal.svelte';
  import { fmtDate } from '../lib/format';
  import { app } from '../lib/state.svelte';
  import Avatar from '../components/Avatar.svelte';
  import UserCard from './UserCard.svelte';
  import { roleLabel, wt } from '../lib/w18n';
  import Onboard from '../hire/Onboard.svelte';
  import PassportFields from '../components/PassportFields.svelte';
  import { passportError } from '../lib/passport';
  const amAdmin = $derived(!!app.user?.roles.includes('admin'));
  const uz = $derived(app.lang === 'uz');

  // роли показываются словами на языке пользователя (roleLabel), а не кодами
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
  const load = () => api.get('/api/admin/users').then((r) => { users = r.users; positions = r.positions ?? []; });
  load(); api.get('/api/departments').then((r) => (depts = r.departments));
  // узлы структуры: сотрудник размещается в узле дерева, отдел определяется по нему
  let orgNodes: any[] = $state([]);
  api.get('/api/org/tree').then((r) => (orgNodes = r.nodes)).catch(() => {});
  const nodePath = (id: number | null): string => { const n = orgNodes.find((x) => x.id === id); return n ? [n.parent_id != null && orgNodes.find((x) => x.id === n.parent_id)?.kind !== 'root' ? nodePath(n.parent_id) : '', n.name_ru].filter(Boolean).join(' / ') : ''; };
  const shown = $derived(users.filter((u) => !q || (u.name + u.login + (u.tab_number ?? '')).toLowerCase().includes(q.toLowerCase())));
  const deptName = (id: number) => depts.find((d) => d.id === id)?.name_ru ?? '';

  const blank = () => ({ name: '', login: '', tab_number: '', position: '', position_code: 'op', dept_id: '', node_id: '', lang: 'ru', is_system: false, roles: ['employee'], active: true, shift_start: '09:00', shift_end: '18:00' });
  // паспорт грузится при открытии карточки; пока не загружен, поля не показываются и не сохраняются (чтобы не стереть пустыми)
  let passport: Record<string, string | null> | null = $state(null), passportWas = '';
  async function loadPassport(id: number) {
    try {
      const r = await api.get(`/api/admin/users/${id}/passport`);
      if (edit?.id !== id) return;
      passport = { number: '', pinfl: '', issued_on: '', expires_on: '', issued_by: '', ...r.passport }; passportWas = JSON.stringify(passport);
    } catch { if (edit?.id === id) msg = t('Не удалось загрузить паспортные данные', 'Pasport maʼlumotlarini yuklab bo‘lmadi'); }
  }
  function open(u: any | null, system = false) { passport = null; isNew = !u; svc = u ? !!u.is_system : system; edit = u ? { ...u, roles: [...u.roles], shift_start: u.shift_start?.slice(0, 5), shift_end: u.shift_end?.slice(0, 5) } : system ? { name: '', login: '', lang: 'ru', is_system: true, roles: [] } : blank(); msg = ''; tempPw = ''; if (u && !u.is_system) loadPassport(u.id); }
  // служебная учётная запись — не сотрудник: только название, логин, язык и роли доступа; структуры, должности, смены и ролей сотрудника нет
  let svc = $state(false);   // фиксируется при открытии: галочка в карточке сотрудника не меняет форму на лету
  const SVC_ROLES = ['admin', 'editor', 'accountant', 'recruiter', 'hr'];
  const t = (ru: string, uzs: string) => (uz ? uzs : ru);
  // роли сотрудника по смыслу: «Сотрудник» и «Новичок» — от статуса (штат / стажёр), здесь не показываются и не теряются при сохранении
  const ROLE_GROUPS: { ru: string; uz: string; roles: string[]; hint?: [string, string] }[] = [
    { ru: 'Руководство', uz: 'Rahbarlik', roles: ['manager', 'head'], hint: ['обычно — у того, кто возглавляет узел структуры', 'odatda — tuzilma bo‘linmasi rahbarida'] },
    { ru: 'Дополнительно', uz: 'Qo‘shimcha', roles: ['mentor', 'senior'] },
    { ru: 'Доступ к разделам', uz: 'Bo‘limlarga kirish', roles: ['hr', 'recruiter', 'accountant', 'editor', 'admin'] },
  ];
  let positions: { code: string; ru: string; uz: string }[] = $state([]);
  // должность: выбор из списка ставит код и название; название можно уточнить вручную
  function pickPosition(code: string) { const p = positions.find((x) => x.code === code); const was = positions.find((x) => x.code === edit.position_code); edit.position_code = code; if (p && (!edit.position || edit.position === was?.ru)) edit.position = p.ru; }
  let action: null | 'transfer' | 'staff' | 'dismiss' | 'restore' = $state(null), af: any = $state({}), busy = $state(false);
  function act(a: typeof action) { action = a; af = {}; msg = ''; }
  async function runAct() {
    busy = true; msg = '';
    const id = edit.id;
    try {
      if (action === 'transfer') await api.post(`/api/org/users/${id}/transfer`, { node_id: Number(af.node), date: af.date || undefined });
      if (action === 'staff') await api.post(`/api/org/users/${id}/to-staff`);
      if (action === 'dismiss') await api.post(`/api/org/users/${id}/dismiss`, { reason: af.reason, date: af.date || undefined, exit: { q1: af.q1, q2: af.q2, q3: af.q3, q4: af.q4 } });
      if (action === 'restore') tempPw = (await api.post(`/api/org/users/${id}/restore`)).password;
      action = null;
      await load();
      const fresh = users.find((x) => x.id === id);
      if (fresh) { const pw = tempPw; open(fresh); tempPw = pw; }
    } catch (e) { msg = e instanceof ApiError ? ({ last_admin: t('Нельзя уволить последнего администратора', 'Oxirgi administratorni bo‘shatib bo‘lmaydi'), self_lock: t('Себя уволить нельзя', 'O‘zingizni bo‘shatib bo‘lmaydi'), not_intern: t('Уже в штате', 'Allaqachon shtatda'), invalid: t('Проверьте данные', 'Ma’lumotlarni tekshiring') } as any)[e.code] ?? e.code : t('Ошибка', 'Xatolik'); }
    finally { busy = false; }
  }
  const toggleRole = (r: string) => (edit.roles = edit.roles.includes(r) ? edit.roles.filter((x: string) => x !== r) : [...edit.roles, r]);

  async function save() {
    msg = '';
    try {
      const { manager_id, ...rest } = edit;   // прямой руководитель вычисляется из структуры
      const body: any = svc ? { name: edit.name, lang: edit.lang, roles: edit.roles, ...(isNew ? { login: edit.login, is_system: true } : { active: edit.active }) }
        : Object.fromEntries(['name', 'phone', 'birthday', 'tab_number', 'position', 'position_code', 'lang', 'shift_start', 'shift_end', 'roles'].map((k) => [k, rest[k] ?? null]).filter(([k, v]) => v !== null || !k.startsWith('shift')));
      if (!amAdmin) delete body.is_system;
      if (isNew) { const r = await api.post('/api/admin/users', body); tempPw = r.password; isNew = false; edit.id = r.id; edit.active = true; }
      else {
        // паспорт первым: при ошибке в нём карточка остаётся открытой и ничего не сохранено наполовину
        if (!svc && passport && JSON.stringify(passport) !== passportWas) { await api.put(`/api/admin/users/${edit.id}/passport`, passport); passportWas = JSON.stringify(passport); }
        await api.patch(`/api/admin/users/${edit.id}`, body); edit = null;
      }
      await load();
    } catch (e) { msg = e instanceof ApiError ? passportError(e.code, uz) ?? ({ exists: 'Такой логин или табельный уже есть', invalid: 'Проверьте введённые данные', invalid_login: 'Логин должен быть латиницей и содержать от 3 до 32 символов', invalid_name: 'Укажите ФИО', invalid_roles: 'Выберите роли из списка', invalid_shift: 'Укажите время начала и окончания смены', self_lock: 'Нельзя заблокировать себя или снять с себя роль администратора', forbidden_role: 'Роли администратора, HR и бухгалтерии и их учётные записи меняет только администратор', self: 'Свой пароль меняйте в профиле' } as any)[e.code] ?? e.code : 'Ошибка'; }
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
        <tr style:opacity={u.active ? 1 : .5}><td>{u.tab_number ?? ''}</td><td><button type="button" class="u-who" title={uz ? 'Profilni ko‘rish' : 'Посмотреть профиль'} onclick={() => (card = u)}><Avatar u={{ id: u.id, name: u.name, avatar_v: u.avatar_v }} size={36} /><span><b>{u.name}</b><span class="muted xs">{u.login}</span></span></button></td><td>{u.position}</td><td>{nodePath(u.node_id) || deptName(u.dept_id)}{#if u.employment === 'intern'} <span class="chip">{uz ? 'stajyor' : 'стажёр'}</span>{:else if u.employment === 'retraining'} <span class="chip">{uz ? 'qayta o‘qishda' : 'повторное обучение'}</span>{/if}{#if u.is_system} <span class="chip">{uz ? 'xizmat hisobi' : 'служебная'}</span>{/if}</td>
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
      <!-- сотрудник: основное правится здесь; место в структуре, статус и увольнение — своими действиями (журнал, руководитель, выходное интервью) -->
      <div class="uc-chips">
        {#if !edit.active}<span class="chip bad">{t('уволен', 'bo‘shatilgan')}{#if edit.dismissed_at}&nbsp;· {fmtDate(edit.dismissed_at)}{/if}</span>
        {:else if edit.employment === 'intern'}<span class="chip">{t('стажёр', 'stajyor')}</span>{:else if edit.employment === 'retraining'}<span class="chip">{t('на повторном обучении', 'qayta o‘qishda')}</span>{:else}<span class="chip">{t('штат', 'shtat')}</span>{/if}
        <span class="muted xs">@{edit.login}</span>
      </div>

      <h3 class="uc-h">{t('Основное', 'Asosiy')}</h3>
      <div class="grid u-e5976ac">
        <label class="f">{t('ФИО', 'F.I.Sh.')}<input bind:value={edit.name} /></label>
        <label class="f">{t('Телефон', 'Telefon')}<input bind:value={edit.phone} /></label>
        <label class="f">{t('Дата рождения', 'Tug‘ilgan sana')}<input type="date" bind:value={edit.birthday} /></label>
        <label class="f">{t('Табельный №', 'Tabel raqami')}<input bind:value={edit.tab_number} /></label>
        <label class="f">{t('Должность', 'Lavozim')}<select value={edit.position_code} onchange={(e) => pickPosition((e.currentTarget as HTMLSelectElement).value)}>{#each positions as p}<option value={p.code}>{uz ? p.uz : p.ru}</option>{/each}</select></label>
        <label class="f">{t('Название должности', 'Lavozim nomi')}<input bind:value={edit.position} /></label>
        <label class="f">{t('Язык', 'Til')}<select bind:value={edit.lang}><option value="ru">RU</option><option value="uz">UZ</option></select></label>
        <label class="f">{t('Смена с', 'Smena boshi')}<input type="time" bind:value={edit.shift_start} /></label>
        <label class="f">{t('Смена до', 'Smena oxiri')}<input type="time" bind:value={edit.shift_end} /></label>
      </div>

      {#if passport}
        <h3 class="uc-h">{t('Паспорт', 'Pasport')}</h3>
        <div class="grid u-e5976ac"><PassportFields bind:p={passport} /></div>
      {/if}

      <h3 class="uc-h">{t('Работа', 'Ish')}</h3>
      <dl class="uc-dl">
        <dt>{t('Подразделение', 'Bo‘linma')}</dt><dd>{nodePath(edit.node_id) || deptName(edit.dept_id) || '—'}{#if edit.active} <button class="btn xs" onclick={() => act('transfer')}>{t('Перевести', 'Ko‘chirish')}</button>{/if}</dd>
        <dt>{t('Руководитель', 'Rahbar')}</dt><dd>{mgrName(edit.manager_id)} <span class="muted xs">({t('по структуре', 'tuzilma bo‘yicha')})</span></dd>
        <dt>{t('Принят', 'Qabul qilingan')}</dt><dd>{edit.hired_at ? fmtDate(edit.hired_at) : '—'}</dd>
        <dt>{t('Статус', 'Holat')}</dt><dd>{#if edit.employment === 'intern'}{t('Стажёр', 'Stajyor')}{#if edit.mentor_name}&nbsp;· {t('наставник', 'murabbiy')} {edit.mentor_name}{:else}&nbsp;· <span class="bad">{t('без наставника', 'murabbiysiz')}</span>{/if}
            {#if edit.active} <button class="btn xs" onclick={() => act('staff')}>{t('Перевести в штат', 'Shtatga o‘tkazish')}</button>{/if}{:else if edit.employment === 'retraining'}{t('На повторном обучении (вне штата)', 'Qayta o‘qishda (shtatdan tashqari)')} <a class="btn xs" href="#/team/{edit.id}">{t('Открыть', 'Ochish')}</a>{:else if edit.active}{t('Штат', 'Shtat')}{:else}{t('Уволен', 'Bo‘shatilgan')}{#if edit.dismiss_reason}&nbsp;· {edit.dismiss_reason}{/if}{/if}</dd>
        {#if edit.probation}<dt>{t('Испытательный срок', 'Sinov muddati')}</dt><dd>{t('до', 'gacha')} {fmtDate(edit.probation.ends_on)} · {({ active: t('идёт', 'davom etmoqda'), extended: t('продлён', 'uzaytirilgan'), passed: t('пройден', 'o‘tdi'), failed: t('не пройден', 'o‘tmadi') } as any)[edit.probation.status] ?? edit.probation.status}</dd>{/if}
      </dl>

      {#if action}
        <div class="card uc-act">
          {#if action === 'transfer'}
            <b>{t('Перевод', 'Ko‘chirish')}: {edit.name}</b>
            <label class="f">{t('Куда', 'Qayerga')}<select bind:value={af.node}><option value="">—</option>{#each orgNodes.filter((n) => n.kind !== 'root' && n.id !== edit.node_id) as n}<option value={n.id}>{nodePath(n.id)}</option>{/each}</select></label>
            <label class="f">{t('С даты (пусто — сегодня)', 'Sanadan (bo‘sh — bugun)')}<input type="date" bind:value={af.date} /></label>
            <p class="muted xs">{t('Руководитель сменится по структуре, перевод попадёт в журнал.', 'Rahbar tuzilma bo‘yicha almashadi, ko‘chirish jurnalga yoziladi.')}</p>
          {:else if action === 'staff'}
            <b>{t('Перевести в штат', 'Shtatga o‘tkazish')}: {edit.name}</b>
            <p class="muted xs">{t('Стажёр → штат. История обучения сохранится.', 'Stajyor → shtat. O‘qish tarixi saqlanadi.')}</p>
          {:else if action === 'dismiss'}
            <b>{t('Уволить', 'Bo‘shatish')}: {edit.name}</b>
            <label class="f">{wt('o_reason')}<textarea bind:value={af.reason} maxlength="300" rows="2"></textarea></label>
            <label class="f">{t('Дата (пусто — сегодня)', 'Sana (bo‘sh — bugun)')}<input type="date" bind:value={af.date} /></label>
            <details class="o-exit"><summary>{wt('o_exit_t')}</summary><p class="muted xs">{wt('o_exit_hint')}</p>
              {#each ['q1', 'q2', 'q3', 'q4'] as k}<label class="f">{wt(`o_exit_${k}`)}<textarea bind:value={af[k]} maxlength="1000" rows="2"></textarea></label>{/each}</details>
            <p class="muted xs">{wt('o_dismiss_warn')}</p>
          {:else if action === 'restore'}
            <b>{t('Восстановить', 'Tiklash')}: {edit.name}</b>
            <p class="muted xs">{t('Учётная запись снова активна, выдаётся новый временный пароль. Место в структуре — прежнее, если узел не в архиве.', 'Hisob qayta faollashadi, yangi vaqtinchalik parol beriladi. Bo‘linma arxivda bo‘lmasa, avvalgi joyi saqlanadi.')}</p>
          {/if}
          <div class="row"><span class="sp"></span><button class="btn" disabled={busy} onclick={() => (action = null)}>{t('Отмена', 'Bekor qilish')}</button>
            <button class="btn {action === 'dismiss' ? 'danger' : 'grad'}" disabled={busy || (action === 'transfer' && !af.node) || (action === 'dismiss' && !af.reason?.trim())} onclick={runAct}>{t('Подтвердить', 'Tasdiqlash')}</button></div>
        </div>
      {/if}

      <h3 class="uc-h">{t('Доступ', 'Kirish')}</h3>
      {#each ROLE_GROUPS as g}
        <div class="muted small u-fdf33f2">{t(g.ru, g.uz)}{#if g.hint}&nbsp;<span class="xs">· {t(g.hint[0], g.hint[1])}</span>{/if}</div>
        <div class="row wrap u-2b583d7">{#each g.roles as r}<label class="chk chip" class:on={edit.roles.includes(r)}><input type="checkbox" class="sr" checked={edit.roles.includes(r)} onchange={() => toggleRole(r)} />{roleLabel(r)}</label>{/each}</div>
      {/each}
    {/if}
    {#if tempPw}<div class="alert ok">{t('Временный пароль (показывается один раз)', 'Vaqtinchalik parol (bir marta ko‘rsatiladi)')}: <b class="u-28fa523">{tempPw}</b></div>{/if}
    {#if msg}<div class="alert">{msg}</div>{/if}
    <div class="row u-ee23b8e">
      {#if !isNew && edit.active !== false}<button class="btn" onclick={reset}>{t('Сбросить пароль', 'Parolni tiklash')}</button>{/if}
      {#if !svc && !isNew && amAdmin}{#if edit.active}<button class="btn danger" disabled={edit.id === app.user?.id} onclick={() => act('dismiss')}>{t('Уволить…', 'Bo‘shatish…')}</button>{:else}<button class="btn" onclick={() => act('restore')}>{t('Восстановить', 'Tiklash')}</button>{/if}{/if}
      <span class="sp"></span><button class="btn" onclick={() => (edit = null)}>{t('Закрыть', 'Yopish')}</button>{#if svc || edit.active !== false}<button class="btn grad" onclick={save}>{t('Сохранить', 'Saqlash')}</button>{/if}
    </div>
  </Modal>
{/if}

<style>
  .uc-chips { display: flex; gap: 8px; align-items: center; margin: -4px 0 4px; }
  .uc-h { margin: 14px 0 6px; font-size: 15px; }
  .uc-dl { display: grid; grid-template-columns: minmax(9rem, auto) 1fr; gap: 6px 16px; margin: 0; }
  .uc-dl dt { color: var(--muted); } .uc-dl dd { margin: 0; }
  .uc-act { margin: 10px 0; display: grid; gap: 8px; }
  .o-exit summary { cursor: pointer; color: var(--muted); }
  .bad { color: var(--bad); }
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
