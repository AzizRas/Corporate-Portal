<script lang="ts">
  import { api, ApiError } from '../lib/api';
  import { app } from '../lib/state.svelte';
  import Modal from '../components/Modal.svelte';
  import PositionField from '../components/PositionField.svelte';
  import PassportFields from '../components/PassportFields.svelte';
  import { passportError } from '../lib/passport';
  import { roleLabel } from '../lib/w18n';
  import ArizaFields from '../admin/ArizaFields.svelte';
  import { arizaError, emptyAccess, withTakeover } from '../lib/arizalar';

  // pipelineId нет — «Новый сотрудник» у админа: та же форма и тот же путь создания, только без вакансии
  let { pipelineId = null, onclose, ondone }: { pipelineId?: number | null; onclose: () => void; ondone?: () => void } = $props();
  const base = $derived(pipelineId ? `/api/hire/pipeline/${pipelineId}/onboard` : '/api/admin/onboard');
  const uz = $derived(app.lang === 'uz');
  const L = $derived(uz
    ? { title: pipelineId ? 'Xodimni rasmiylashtirish' : 'Yangi xodim', name: 'F.I.Sh.', phone: 'Telefon', position: 'Lavozim', code: 'Lavozim kodi', node: 'Tuzilmadagi bo‘linma', type: 'Turi', intern: 'Stajyor', staff: 'Shtat', start: 'Ishga chiqish', prob: 'Sinov muddati tugashi', noProb: 'sinov muddatisiz', salary: 'Maosh (so‘m)', login: 'Login', lang: 'Til', mentor: 'Murabbiy', group: 'Guruh (supervayzer)', groupHint: 'Guruh supervayzeri — stajyorning murabbiysi. Ro‘yxatda avval stajyori kam guruhlar.', interns: 'stajyor', noGroups: 'Tuzilmada supervayzer guruhlari yo‘q: murabbiy — bo‘lim rahbari.', mentorSet: 'Murabbiy (supervayzer)', mentorLead: 'vaqtincha murabbiy — rahbar, supervayzer tayinlash vazifasi qo‘yildi', course: 'Moslashuv kursi', none: '—', go: 'Rasmiylashtirish', cancel: 'Bekor qilish', done: 'Xodim yaratildi', once: 'Parol faqat bir marta ko‘rsatiladi. Xodimga bering yoki chop eting.', url: 'Portal manzili', pass: 'Vaqtinchalik parol', print: 'Chop etish', copy: 'Nusxalash', close: 'Yopish', already: 'Bu nomzod allaqachon rasmiylashtirilgan', taken: 'Bu login band', invalid: 'Maydonlarni tekshiring', err: 'Xatolik', open: 'Kartochkani ochish' }
    : { title: pipelineId ? 'Оформить сотрудника' : 'Новый сотрудник', name: 'ФИО', phone: 'Телефон', position: 'Должность', code: 'Код должности', node: 'Подразделение в структуре', type: 'Тип', intern: 'Стажёр', staff: 'Штат', start: 'Дата выхода', prob: 'Конец испытательного срока', noProb: 'без испытательного срока', salary: 'Оклад (сум)', login: 'Логин', lang: 'Язык', mentor: 'Наставник', group: 'Группа (супервайзер)', groupHint: 'Супервайзер группы — наставник стажёра. Сверху — группы, где меньше стажёров.', interns: 'стажёров', noGroups: 'В структуре нет групп супервайзеров: наставником будет руководитель подразделения.', mentorSet: 'Наставник (супервайзер)', mentorLead: 'временно наставник — руководитель, ему поставлена задача назначить супервайзера', course: 'Курс адаптации', none: '—', go: 'Оформить', cancel: 'Отмена', done: 'Сотрудник создан', once: 'Пароль показывается один раз. Передайте его сотруднику или распечатайте карточку.', url: 'Адрес портала', pass: 'Временный пароль', print: 'Печать', copy: 'Копировать', close: 'Закрыть', already: 'Этот кандидат уже оформлен', taken: 'Такой логин уже занят', invalid: 'Проверьте поля', err: 'Не получилось', open: 'Открыть карточку' });

  // у админа («Новый сотрудник» без вакансии) роли выбираются внизу формы, как раньше; из найма — по должности, без выбора
  const ROLE_GROUPS: { ru: string; uz: string; roles: string[] }[] = [
    { ru: 'Руководство', uz: 'Rahbarlik', roles: ['manager', 'head'] },
    { ru: 'Дополнительно', uz: 'Qo‘shimcha', roles: ['mentor', 'senior'] },
    { ru: 'Доступ к разделам', uz: 'Bo‘limlarga kirish', roles: ['hr', 'recruiter', 'accountant', 'editor', 'break_control', 'call_quality', 'admin'] },
  ];
  let roles: string[] = $state([]), ariza = $state(emptyAccess());
  const toggleRole = (r: string) => (roles = roles.includes(r) ? roles.filter((x) => x !== r) : [...roles, r]);
  let meta: any = $state(null), f: any = $state(null), busy = $state(false), msg = $state(''), res: any = $state(null), noProb = $state(false);
  let passport: Record<string, string | null> = $state({});
  // паспорт вводят только HR и администратор (сервер от остальных поле не принимает)
  const seesPassport = $derived(!!app.user?.roles.some((r) => r === 'admin' || r === 'hr'));
  $effect(() => {
    api.get(base).then((r) => { meta = r; f = { ...r.prefill }; }).catch(() => (msg = L.err));
  });
  async function submit(e: Event) {
    e.preventDefault(); busy = true; msg = '';
    try {
      res = await withTakeover(uz, (takeover) => api.post(base, { ...f, passport, ...(pipelineId ? {} : { roles, arizalar: { ...ariza, takeover } }), probation_end: noProb ? null : f.probation_end, salary: f.salary === '' ? null : f.salary, node_id: Number(f.node_id), course_id: f.course_id || null }));
      ondone?.();
    } catch (x) { msg = x instanceof ApiError ? passportError(x.code, uz) ?? arizaError(x.code, uz) ?? ({ already: L.already, login_taken: L.taken, invalid: L.invalid } as any)[x.code] ?? L.err : L.err; } finally { busy = false; }
  }
  // стажёра ведёт супервайзер: выбираем его группу; при смене «Штат» → «Стажёр» ставим группу наименее загруженного супервайзера
  const groups = $derived<any[]>(meta?.groups ?? []);
  const asIntern = $derived(f?.employment === 'intern' && groups.length > 0);
  $effect(() => { if (asIntern && !groups.some((g) => g.node_id === Number(f.node_id))) f.node_id = groups[0].node_id; });
  async function copy() { try { await navigator.clipboard.writeText(`${res.name}\n${L.url}: ${res.url}\n${L.login}: ${res.login}\n${L.pass}: ${res.password}`); } catch { /* буфер недоступен */ } }
</script>

<Modal {onclose} wide>
  {#if res}
    <div class="stack ob-card">
      <h2>{L.done}</h2>
      <p class="muted small">{L.once}</p>
      <div class="ob-access">
        <img src={res.qr} alt="QR" width="160" height="160" />
        <div class="stack">
          <div><span class="muted xs">{L.name}</span><br /><b>{res.name}</b></div>
          <div><span class="muted xs">{L.url}</span><br /><b>{res.url}</b></div>
          <div><span class="muted xs">{L.login}</span><br /><b class="ob-mono">{res.login}</b></div>
          <div><span class="muted xs">{L.pass}</span><br /><b class="ob-mono">{res.password}</b></div>
          {#if res.mentor}<div><span class="muted xs">{L.mentorSet}</span><br /><b>{res.mentor.name}</b>{#if !res.mentor.supervisor}<br /><span class="muted xs">{L.mentorLead}</span>{/if}</div>{/if}
        </div>
      </div>
      <div class="row wrap"><button class="btn" onclick={() => window.print()}>{L.print}</button><button class="btn" onclick={copy}>{L.copy}</button><a class="btn" href="#/team/{res.user_id}">{L.open}</a><button class="btn grad" onclick={onclose}>{L.close}</button></div>
    </div>
  {:else if meta?.done}
    <p>{L.already}</p><a class="btn" href="#/team/{meta.done.user_id}">{L.open}</a>
  {:else if f}
    <form class="stack" onsubmit={submit}>
      <h2>{L.title}</h2>
      <div class="grid ob-grid">
        <label class="f">{L.name}<input bind:value={f.name} required /></label>
        <label class="f">{L.phone}<input bind:value={f.phone} /></label>
        <PositionField bind:name={f.position} bind:code={f.position_code} names={meta.position_names ?? []} catalog={meta.positions} required />
        {#if asIntern}
          <label class="f">{L.group}<select bind:value={f.node_id} required>{#each groups as g (g.node_id)}<option value={g.node_id}>{g.supervisor} · {g.interns} {L.interns} — {g.path}</option>{/each}</select>
            <small class="muted xs">{L.groupHint}</small></label>
        {:else}
          <label class="f">{L.node}<select bind:value={f.node_id} required><option value="">{L.none}</option>{#each meta.nodes as n}<option value={n.id}>{n.name}</option>{/each}</select>
            {#if f.employment === 'intern'}<small class="muted xs">{L.noGroups}</small>{/if}</label>
        {/if}
        <label class="f">{L.type}<select bind:value={f.employment}><option value="intern">{L.intern}</option><option value="staff">{L.staff}</option></select></label>
        <label class="f">{L.start}<input type="date" bind:value={f.start_date} required /></label>
        <label class="f">{L.prob}<input type="date" bind:value={f.probation_end} disabled={noProb} /></label>
        <label class="f">{L.salary}<input type="number" min="0" step="1000" bind:value={f.salary} /></label>
        <label class="f">{L.login}<input bind:value={f.login} required pattern="[a-z0-9_.\-]{'{'}3,32{'}'}" /></label>
        <label class="f">{L.lang}<select bind:value={f.lang}><option value="ru">Русский</option><option value="uz">O‘zbekcha</option></select></label>
        <label class="f">{L.course}<select bind:value={f.course_id}><option value="">{L.none}</option>{#each meta.courses as c}<option value={c.id}>{uz ? c.title_uz || c.title_ru : c.title_ru}</option>{/each}</select></label>
      </div>
      <label class="chk"><input type="checkbox" bind:checked={noProb} /> {L.noProb}</label>
      {#if seesPassport}
        <div class="muted small">{uz ? 'Pasport maʼlumotlari' : 'Паспортные данные'}</div>
        <div class="grid ob-grid"><PassportFields bind:p={passport} /></div>
      {/if}
      {#if !pipelineId}
        <div class="muted small">{uz ? 'Arizalar' : 'Заявки'}</div>
        <ArizaFields bind:a={ariza} code={f.position_code} />
        <div class="muted small">{uz ? 'Rollar (bir nechta bo‘lishi mumkin) · «Xodim» / «Yangi xodim» — turiga qarab' : 'Роли (можно несколько) · «Сотрудник» / «Новичок» — по типу'}</div>
        {#each ROLE_GROUPS as g}
          <div class="ob-roles"><span class="muted xs">{uz ? g.uz : g.ru}</span>{#each g.roles as r}<label class="chk chip" class:on={roles.includes(r)}><input type="checkbox" class="sr" checked={roles.includes(r)} onchange={() => toggleRole(r)} />{roleLabel(r)}</label>{/each}</div>
        {/each}
      {/if}
      {#if msg}<div class="alert">{msg}</div>{/if}
      <div class="row"><button type="button" class="btn" onclick={onclose}>{L.cancel}</button><button class="btn grad" disabled={busy || !f.node_id}>{L.go}</button></div>
    </form>
  {:else if msg}<div class="alert">{msg}</div>{:else}<span class="spin"></span>{/if}
</Modal>

<style>
  .ob-roles { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
  .ob-roles > span { min-width: 9rem; }
  .ob-grid { grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); }
  .ob-access { display: flex; gap: 18px; align-items: center; flex-wrap: wrap; padding: 14px; border: 1px dashed var(--border); border-radius: 14px; }
  .ob-access img { background: #fff; border-radius: 10px; padding: 6px; }
  .ob-mono { font-family: ui-monospace, monospace; font-size: 18px; letter-spacing: .04em; }
</style>
