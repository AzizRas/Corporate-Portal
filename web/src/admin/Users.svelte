<script lang="ts">
  import WideScroll from '../components/WideScroll.svelte';
  import { api, ApiError } from '../lib/api';
  import Modal from '../components/Modal.svelte';
  import { fmtDate } from '../lib/format';
  import { app } from '../lib/state.svelte';
  import { alertBox, confirmBox } from '../lib/dialog.svelte';
  import PositionField from '../components/PositionField.svelte';
  import BulkActions from './BulkActions.svelte';
  import PositionNames from './PositionNames.svelte';
  import { countNames, positionIndex } from '../lib/positions';
  import UsersTable, { type RowAct } from './UsersTable.svelte';
  import UserCard from './UserCard.svelte';
  import { roleLabel, wt } from '../lib/w18n';
  import Onboard from '../hire/Onboard.svelte';
  import PassportFields from '../components/PassportFields.svelte';
  import { passportError } from '../lib/passport';
  import ArizaFields from './ArizaFields.svelte';
  import { arizaError, withTakeover, type ArizaAccess } from '../lib/arizalar';
  const amAdmin = $derived(!!app.user?.roles.includes('admin'));
  const uz = $derived(app.lang === 'uz');

  // роли показываются словами на языке пользователя (roleLabel), а не кодами
  let users: any[] = $state([]), depts: any[] = $state([]), edit: any = $state(null), isNew = $state(false), msg = $state(''), tempPw = $state('');
  let imp: any = $state(null), onboard = $state(false), posNames = $state(false);   // «+ Сотрудник» — общая форма оформления (как из найма)
  let card: any = $state(null);   // карточка сотрудника как в мессенджере (имя, аватар, «Посмотреть профиль»)
  let deleteTarget: any = $state(null), confirmName = $state(''), deleting = $state(false), delError = $state('');
  let loading = $state(true), loadError: unknown = $state(null);
  async function runImport(commit: boolean) {
    imp.busy = true;
    const fd = new FormData(); fd.append('dept_id', imp.dept); fd.append('commit', commit ? '1' : '0'); fd.append('file', imp.file);
    try { imp.res = await api.upload('/api/admin/users/import', fd); if (commit) await load(); }
    catch { imp.err = t('Не удалось прочитать файл: нужна таблица с колонкой «ФИО»', 'Faylni o‘qib bo‘lmadi: «ФИО» ustuni bor jadval kerak'); } finally { imp.busy = false; }
  }
  function downloadCreds() {
    const rows = imp.res.rows.filter((r: any) => r.status === 'new');
    const csv = '\ufeffФИО;Логин;Пароль;Должность\n' + rows.map((r: any) => [r.name, r.login, r.password, r.position].join(';')).join('\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })); a.download = 'logins.csv'; a.click();
  }
  const load = () => api.get('/api/admin/users').then((r) => { users = r.users; positions = r.positions ?? []; });
  // первая загрузка: заглушка, а при сбое — ошибка с «Повторить» вместо пустой таблицы
  function first() { loading = true; loadError = null; load().catch((e) => (loadError = e)).finally(() => (loading = false)); }
  first(); api.get('/api/departments').then((r) => (depts = r.departments)).catch(() => {});
  // узлы структуры: сотрудник размещается в узле дерева, отдел определяется по нему
  let orgNodes: any[] = $state([]);
  api.get('/api/org/tree').then((r) => (orgNodes = r.nodes)).catch(() => {});
  const nodeById = $derived(new Map<number, any>(orgNodes.map((n) => [n.id, n])));
  const nodeName = (n: any): string => (uz && n.name_uz) || n.name_ru;
  const nodePath = (id: number | null): string => { const n = id === null ? null : nodeById.get(id); return n ? [n.parent_id != null && nodeById.get(n.parent_id)?.kind !== 'root' ? nodePath(n.parent_id) : '', nodeName(n)].filter(Boolean).join(' / ') : ''; };
  const deptName = (id: number) => { const d = depts.find((x) => x.id === id); return d ? nodeName(d) : ''; };
  const place = (u: any) => nodePath(u.node_id) || deptName(u.dept_id);

  const blank = () => ({ name: '', login: '', tab_number: '', position: '', position_code: 'op', dept_id: '', node_id: '', lang: 'ru', is_system: false, roles: ['employee'], active: true, shift_start: '09:00', shift_end: '18:00' });
  // паспорт грузится при открытии карточки; пока не загружен, поля не показываются и не сохраняются (чтобы не стереть пустыми)
  let passport: Record<string, string | null> | null = $state(null), passportWas = '';
  async function loadPassport(id: number) {
    try {
      const r = await api.get(`/api/admin/users/${id}/passport`);
      if (edit?.id !== id) return;
      passport = { number: '', pinfl: '', ...r.passport }; passportWas = JSON.stringify(passport);
    } catch { if (edit?.id === id) msg = t('Не удалось загрузить паспортные данные', 'Pasport maʼlumotlarini yuklab bo‘lmadi'); }
  }
  // доступ к заявкам — так же: отдельным запросом, сохраняется только если загружен и изменён
  let ariza: ArizaAccess | null = $state(null), arizaWas = '';
  let regionManagers: { id: number; name: string }[] = $state([]);
  async function loadAriza(id: number) {
    try {
      const r = await api.get(`/api/admin/users/${id}/arizalar`);
      if (edit?.id !== id) return;
      ariza = r.access; arizaWas = JSON.stringify(ariza);
    } catch { if (edit?.id === id) msg = t('Не удалось загрузить доступ к заявкам', 'Arizalarga kirish huquqini yuklab bo‘lmadi'); }
  }
  function open(u: any | null, system = false) { passport = null; ariza = null; isNew = !u; svc = u ? !!u.is_system : system; edit = u ? { ...u, roles: [...u.roles], shift_start: u.shift_start?.slice(0, 5), shift_end: u.shift_end?.slice(0, 5) } : system ? { name: '', login: '', lang: 'ru', is_system: true, roles: [] } : blank(); msg = ''; tempPw = ''; if (u && !u.is_system) { loadPassport(u.id); if (amAdmin && u.active) loadAriza(u.id); } }
  // служебная учётная запись — не сотрудник: только название, логин, язык и роли доступа; структуры, должности, смены и ролей сотрудника нет
  let svc = $state(false);   // фиксируется при открытии: галочка в карточке сотрудника не меняет форму на лету
  const SVC_ROLES = ['admin', 'editor', 'accountant', 'recruiter', 'hr'];
  const t = (ru: string, uzs: string) => (uz ? uzs : ru);
  // роли сотрудника по смыслу: «Сотрудник» и «Новичок» — от статуса (штат / стажёр), здесь не показываются и не теряются при сохранении
  const ROLE_GROUPS: { ru: string; uz: string; roles: string[]; hint?: [string, string] }[] = [
    { ru: 'Руководство', uz: 'Rahbarlik', roles: ['manager', 'head'], hint: ['обычно — у того, кто возглавляет узел структуры', 'odatda — tuzilma bo‘linmasi rahbarida'] },
    { ru: 'Дополнительно', uz: 'Qo‘shimcha', roles: ['mentor', 'senior'] },
    { ru: 'Доступ к разделам', uz: 'Bo‘limlarga kirish', roles: ['hr', 'recruiter', 'accountant', 'editor', 'break_control', 'admin'] },
  ];
  let positions: { code: string; ru: string; uz: string }[] = $state([]);
  const names = $derived(countNames(users.filter((u) => u.active)));
  const posIndex = $derived(positionIndex(names, positions));
  let action: null | 'transfer' | 'staff' | 'dismiss' | 'restore' = $state(null), af: any = $state({}), busy = $state(false);
  function act(a: typeof action) { action = a; af = {}; msg = ''; if (a === 'dismiss' && edit?.arizalar?.regions.length) api.get('/api/admin/arizalar/options').then((r) => (regionManagers = r.managers)).catch(() => {}); }
  async function runAct() {
    busy = true; msg = '';
    const id = edit.id;
    try {
      if (action === 'transfer') await api.post(`/api/org/users/${id}/transfer`, { node_id: Number(af.node), date: af.date || undefined });
      if (action === 'staff') await api.post(`/api/org/users/${id}/to-staff`);
      if (action === 'dismiss') await api.post(`/api/org/users/${id}/dismiss`, { reason: af.reason, date: af.date || undefined, regions_to: af.regions_to || undefined, exit: { q1: af.q1, q2: af.q2, q3: af.q3, q4: af.q4 } });
      if (action === 'restore') tempPw = (await api.post(`/api/org/users/${id}/restore`)).password;
      action = null;
      await load();
      const fresh = users.find((x) => x.id === id);
      if (fresh) { const pw = tempPw; open(fresh); tempPw = pw; }
    } catch (e) { msg = e instanceof ApiError ? ({ last_admin: t('Нельзя уволить последнего администратора', 'Oxirgi administratorni bo‘shatib bo‘lmaydi'), self_lock: t('Себя уволить нельзя', 'O‘zingizni bo‘shatib bo‘lmaydi'), not_intern: t('Уже в штате', 'Allaqachon shtatda'), invalid: t('Проверьте данные', 'Ma’lumotlarni tekshiring') } as any)[e.code] ?? e.code : t('Ошибка', 'Xatolik'); }
    finally { busy = false; }
  }
  const toggleRole = (r: string) => (edit.roles = edit.roles.includes(r) ? edit.roles.filter((x: string) => x !== r) : [...edit.roles, r]);

  const saveError = (code: string) => ({
    exists: t('Такой логин или табельный уже есть', 'Bunday login yoki tabel raqami allaqachon bor'), invalid: t('Проверьте введённые данные', 'Kiritilgan ma’lumotlarni tekshiring'),
    invalid_login: t('Логин должен быть латиницей и содержать от 3 до 32 символов', 'Login lotin harflarida, 3 tadan 32 tagacha belgi bo‘lishi kerak'), invalid_name: t('Укажите ФИО', 'F.I.Sh.ni kiriting'),
    invalid_roles: t('Выберите роли из списка', 'Rollarni ro‘yxatdan tanlang'), invalid_shift: t('Укажите время начала и окончания смены', 'Smena boshlanishi va tugash vaqtini kiriting'),
    self_lock: t('Нельзя заблокировать себя или снять с себя роль администратора', 'O‘zingizni bloklab yoki o‘zingizdan administrator rolini olib bo‘lmaydi'),
    forbidden_role: t('Роли администратора, HR и бухгалтерии и их учётные записи меняет только администратор', 'Administrator, HR va buxgalteriya rollari hamda hisoblarini faqat administrator o‘zgartiradi'),
    self: t('Свой пароль меняйте в профиле', 'O‘z parolingizni profilda almashtiring'),
  } as Record<string, string>)[code] ?? code;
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
        if (!svc && ariza && JSON.stringify(ariza) !== arizaWas) { const a = ariza; await withTakeover(uz, (takeover) => api.put(`/api/admin/users/${edit.id}/arizalar`, { ...a, takeover })); arizaWas = JSON.stringify(a); }
        await api.patch(`/api/admin/users/${edit.id}`, body); edit = null;
      }
      await load();
    } catch (e) { msg = e instanceof ApiError ? passportError(e.code, uz) ?? arizaError(e.code, uz) ?? saveError(e.code) : t('Ошибка', 'Xatolik'); }
  }
  // удалить насовсем можно только уволенного или служебную запись, и только введя имя руками (сервер проверяет то же самое)
  function askDelete(u: any) { edit = null; deleteTarget = u; confirmName = ''; delError = ''; }
  const nameOk = $derived(!!deleteTarget && confirmName.trim().toLowerCase() === String(deleteTarget.name).trim().toLowerCase());
  async function remove(e: SubmitEvent) {
    e.preventDefault();
    if (deleting || !nameOk) return;
    deleting = true; delError = '';
    const id = deleteTarget.id;
    try {
      await api.post(`/api/org/users/${id}/delete`, { confirm_name: confirmName });
      users = users.filter((person) => person.id !== id);
      deleteTarget = null;
    } catch (error) {
      const code = error instanceof ApiError ? error.code : '';
      delError = code === 'confirm_mismatch' || code === 'not_found' ? t('Учётная запись изменилась. Обновите список.', 'Hisob ma’lumotlari o‘zgargan. Ro‘yxatni yangilang.')
        : code === 'not_dismissed' ? t('Сначала увольте сотрудника: удалить можно только уволенного.', 'Avval xodimni bo‘shating: faqat bo‘shatilgan xodimni o‘chirish mumkin.')
        : code === 'pending_approvals' ? t('Кандидаты ждут решения этого человека. Сначала закройте их в разделе «Подбор», затем удалите запись.', 'Nomzodlar shu odamning qarorini kutmoqda. Avval ularni «Tanlov» bo‘limida yakunlang, so‘ng hisobni o‘chiring.')
        : code === 'last_admin' || code === 'self_lock' ? t('Эту учётную запись администратора удалить нельзя.', 'Bu administrator hisobini o‘chirib bo‘lmaydi.')
        : t('Не удалось удалить учётную запись.', 'Hisobni o‘chirib bo‘lmadi.');
    } finally { deleting = false; }
  }
  async function reset() {
    if (!(await confirmBox(t(`Сбросить пароль: ${edit.name}? Старый пароль перестанет действовать.`, `${edit.name} paroli tiklansinmi? Eski parol ishlamay qoladi.`), { ok: t('Сбросить', 'Tiklash') })) || !edit) return;
    msg = '';
    try { tempPw = (await api.post(`/api/admin/users/${edit.id}/reset-password`)).password; }
    catch (e) { msg = e instanceof ApiError && e.code === 'forbidden_role' ? t('Пароль администратору, HR и бухгалтерии сбрасывает только администратор', 'Administrator, HR va buxgalteriya parolini faqat administrator tiklaydi') : e instanceof ApiError && e.code === 'self' ? saveError('self') : t('Ошибка', 'Xatolik'); }
  }
  let bulk: null | { kind: 'transfer' | 'hours'; people: any[]; places: { id: number; label: string }[] } = $state(null);
  const heads = $derived(new Set<number>(orgNodes.map((n) => n.head?.id).filter(Boolean)));
  // список уходит в запросе, а не в адресе: в нём могут быть сотни людей
  async function exportXlsx(ids: number[]) {
    try {
      const r = await fetch('/api/admin/users/export.xlsx', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ids }) });
      if (r.status === 401) window.dispatchEvent(new Event('session-expired'));
      if (!r.ok) throw new Error();
      const a = document.createElement('a'), url = URL.createObjectURL(await r.blob());
      a.href = url; a.download = `${t('Сотрудники', 'Xodimlar')} ${new Date().toLocaleDateString('sv-SE')}.xlsx`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch { alertBox(t('Не удалось подготовить файл. Попробуйте ещё раз.', 'Faylni tayyorlab bo‘lmadi. Qayta urinib ko‘ring.')); }
  }
  // меню строки открывает ту же карточку правки сразу на нужном действии
  function rowAct(a: RowAct, u: any) { open(u); if (a === 'reset') reset(); else if (a !== 'edit') act(a); }
  const mgrName = (id: number | null) => users.find((x) => x.id === id)?.name ?? '—';
</script>

<UsersTable {users} nodes={orgNodes} {place} manager={mgrName} {loading} error={loadError} retry={first} canManage={amAdmin} pos={posIndex} onopen={(u) => (card = u)} onact={rowAct} onbulk={(kind, people, places) => (bulk = { kind, people, places })} onexport={exportXlsx}
  tools={[{ label: t('Импорт из Excel', 'Exceldan import'), run: () => (imp = { dept: '', file: null, res: null, busy: false }) },
    ...(amAdmin ? [{ label: t('Названия должностей…', 'Lavozim nomlari…'), run: () => (posNames = true) }, { label: t('Служебная запись…', 'Xizmat hisobi…'), run: () => open(null, true) }] : [])]}>
  {#snippet side(u)}<UserCard {u} panel dept={place(u)} manager={mgrName(u.manager_id)} onclose={() => {}} onedit={() => open(u)} />{/snippet}
  {#snippet actions()}{#if amAdmin}<button class="btn grad" onclick={() => (onboard = true)}>+ {t('Сотрудник', 'Xodim')}</button>{/if}{/snippet}
</UsersTable>

{#if bulk}<BulkActions kind={bulk.kind} people={bulk.people} places={bulk.places} {heads} onclose={() => (bulk = null)} ondone={load} />{/if}
{#if posNames}<PositionNames {users} catalog={positions} onclose={() => (posNames = false)} onchange={load} />{/if}
{#if onboard}<Onboard onclose={() => (onboard = false)} ondone={load} />{/if}
{#if card}<UserCard u={card} dept={place(card)} manager={mgrName(card.manager_id)} onclose={() => (card = null)} onedit={() => open(card)} />{/if}
{#if deleteTarget}
  <Modal onclose={() => { if (!deleting) deleteTarget = null; }}>
    <form class="stack" onsubmit={remove}>
      <h2>{t('Удалить навсегда', 'Butunlay o‘chirish')}</h2>
      <p>{t('Учётная запись, история сотрудника, его публикации и «Избранное» будут удалены без возможности восстановления. Сообщения в чатах останутся с подписью «Удалённый аккаунт», кандидаты и история найма — тоже.', 'Hisob, xodim tarixi, uning postlari va «Saqlangan xabarlar»i qaytarib bo‘lmaydigan tarzda o‘chiriladi. Chatdagi xabarlari «O‘chirilgan hisob» nomi bilan qoladi, nomzodlar va yollash tarixi saqlanadi.')}</p>
      <label class="f"><span>{t('Для подтверждения введите', 'Tasdiqlash uchun kiriting')}: <b>{deleteTarget.name}</b></span><input bind:value={confirmName} autocomplete="off" /></label>
      {#if delError}<p class="alert" role="alert">{delError}</p>{/if}
      <div class="row wrap delete-actions">
        <button type="button" class="btn" disabled={deleting} onclick={() => (deleteTarget = null)}>{t('Отмена', 'Bekor qilish')}</button>
        <button class="btn danger" disabled={deleting || !nameOk}>{t('Удалить навсегда', 'Butunlay o‘chirish')}</button>
      </div>
    </form>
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
        <label class="f">{t('Дата рождения', 'Tug‘ilgan sana')}<input type="date" min="1900-01-01" max={new Date().toLocaleDateString('en-CA')} bind:value={edit.birthday} /></label>
        <label class="f">{t('Табельный №', 'Tabel raqami')}<input bind:value={edit.tab_number} /></label>
        <PositionField bind:name={edit.position} bind:code={edit.position_code} {names} catalog={positions} />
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
            {#if edit.arizalar?.regions.length}<label class="f">{t('Кому передать регионы', 'Hududlar kimga o‘tadi')}: {edit.arizalar.regions.join(', ')}<select bind:value={af.regions_to}><option value={undefined}>{t('Пока никому', 'Hozircha hech kimga')}</option>{#each regionManagers.filter((m) => m.id !== edit.id) as m (m.id)}<option value={m.id}>{m.name}</option>{/each}</select></label>{/if}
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

      {#if ariza}
        <h3 class="uc-h">{t('Заявки', 'Arizalar')}</h3>
        <div class="stack"><ArizaFields bind:a={ariza} code={edit.position_code} userId={edit.id} /></div>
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
      {#if !isNew && amAdmin && edit.id !== app.user?.id && (svc || !edit.active)}<button class="btn danger" onclick={() => askDelete(edit)}>{t('Удалить навсегда…', 'Butunlay o‘chirish…')}</button>{/if}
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
</style>

{#if imp}
  <Modal onclose={() => (imp = null)} wide>
    <h2>{t('Импорт сотрудников из Excel', 'Xodimlarni Exceldan import qilish')}</h2>
    {#if !imp.res?.committed}
      <p class="muted small u-da12f28">{t('Нужны колонки «ФИО», «Должность», «Дата приёма» (можно тот же файл с зарплатой). Каждому создаётся логин латиницей, например kosimjonov.davron, и пароль из 6 цифр; при первом входе сотрудник задаёт свой. Уже существующие ФИО пропускаются.', '«ФИО», «Должность», «Дата приёма» ustunlari kerak (oylik fayli ham bo‘ladi). Har kimga lotincha login, masalan kosimjonov.davron, va 6 xonali parol yaratiladi; birinchi kirishda xodim o‘zinikini qo‘yadi. Mavjud F.I.Sh. o‘tkazib yuboriladi.')}</p>
      <div class="grid u-9a8dcf5">
        <label class="f">{t('Отдел', 'Bo‘lim')}<select bind:value={imp.dept}><option value="">—</option>{#each depts as d}<option value={d.id}>{nodeName(d)}</option>{/each}</select></label>
        <label class="f">{t('Файл .xlsx', '.xlsx fayl')}<input type="file" accept=".xlsx" onchange={(e) => { imp.file = (e.currentTarget as HTMLInputElement).files?.[0] ?? null; imp.res = null; imp.err = ''; }} /></label>
      </div>
      {#if imp.err}<div class="alert">{imp.err}</div>{/if}
      {#if imp.res}
        <WideScroll class="u-c06aa7a"><table class="table"><thead><tr><th>{t('ФИО', 'F.I.Sh.')}</th><th>{t('Должность', 'Lavozim')}</th><th>{t('Принят', 'Qabul qilingan')}</th><th>{t('Логин', 'Login')}</th><th></th></tr></thead><tbody>
          {#each imp.res.rows as r}<tr style:opacity={r.status === 'new' ? 1 : .5}><td>{r.name}</td><td>{r.position}</td><td>{r.hired ? fmtDate(r.hired) : ''}</td><td>{r.login ?? ''}</td><td class="xs">{r.status === 'new' ? t('будет создан', 'yaratiladi') : t('уже есть', 'allaqachon bor')}</td></tr>{/each}
        </tbody></table></WideScroll>
      {/if}
      <div class="row u-9ace0bf"><button class="btn" onclick={() => (imp = null)}>{t('Отмена', 'Bekor qilish')}</button>
        {#if !imp.res}<button class="btn grad" disabled={!imp.file || imp.busy} onclick={() => runImport(false)}>{t('Проверить', 'Tekshirish')}</button>
        {:else}<button class="btn grad" disabled={imp.busy || !imp.res.rows.some((r) => r.status === 'new')} onclick={() => runImport(true)}>{t('Создать', 'Yaratish')} {imp.res.rows.filter((r) => r.status === 'new').length}</button>{/if}</div>
    {:else}
      <div class="alert ok u-da12f28">{t('Создано', 'Yaratildi')}: {imp.res.rows.filter((r) => r.status === 'new').length}. {t('Пароли показаны один раз — сохраните список и передайте сотрудникам.', 'Parollar bir marta ko‘rsatiladi — ro‘yxatni saqlang va xodimlarga bering.')}</div>
      <WideScroll class="u-364e470"><table class="table"><thead><tr><th>{t('ФИО', 'F.I.Sh.')}</th><th>{t('Логин', 'Login')}</th><th>{t('Пароль', 'Parol')}</th></tr></thead><tbody>
        {#each imp.res.rows.filter((r) => r.status === 'new') as r}<tr><td>{r.name}</td><td><b class="u-28fa523">{r.login}</b></td><td><b class="u-28fa523">{r.password}</b></td></tr>{/each}
      </tbody></table></WideScroll>
      <div class="row u-ee23b8e"><button class="btn grad" onclick={downloadCreds}>{t('Скачать список (CSV для Excel)', 'Ro‘yxatni yuklab olish (Excel uchun CSV)')}</button><button class="btn" onclick={() => (imp = null)}>{t('Закрыть', 'Yopish')}</button></div>
    {/if}
  </Modal>
{/if}
