<script lang="ts">
  import PageHelp from '../components/PageHelp.svelte';
  import { api, ApiError } from '../lib/api';
  import { app, has, lead, go } from '../lib/state.svelte';
  import { wt } from '../lib/w18n';
  import { fmtDate, fmtDateTime } from '../lib/format';
  import Avatar from '../components/Avatar.svelte';
  import Modal from '../components/Modal.svelte';
  import Icon from '../components/Icon.svelte';
  import Segmented from '../components/Segmented.svelte';
  import OrgChart from './OrgChart.svelte';
  import { ot } from './oc18n';

  let tree: any = $state(null), selected: number | null = $state(null), people: any[] = $state([]), noAccess = $state(false), loadingP = $state(false);
  // tab задаёт страницу адресом (/people → схема, /admin/org → дерево); внутри страницы режимы переключает Segmented (ниже), вкладок раздела у неё нет:
  // вкладки «Компании» и «Управления» рисует HubTabs. Архив, журнал и замещение остаются режимами этой страницы, пока эпики H и J не разнесут их по карточке человека,
  // странице «Увольнения» и блоку «Замещение» на «Моей команде». /admin/org?node=<номер> открывает дерево на выбранном узле (так работает кнопка из схемы).
  let { tab: tabProp = undefined }: { tab?: 'chart' | 'tree' | 'archive' | 'log' | 'deleg' } = $props();
  let tab = $derived<'chart' | 'tree' | 'archive' | 'log' | 'deleg'>(tabProp ?? 'chart');
  let allPeople: any[] = $state([]), open: Record<number, boolean> = $state({});
  let dragId: number | null = $state(null), dropId: number | null = $state(null), toast = $state('');

  const lang = $derived(app.lang);
  const nm = (n: any) => (lang === 'uz' && n.name_uz) || n.name_ru;
  const kindL = (k: string) => wt(`o_k_${k}`);
  const nodes = $derived<any[]>(tree?.nodes ?? []);
  const byId = $derived(new Map<number, any>(nodes.map((n) => [n.id, n])));
  const kids = $derived.by(() => {
    const m = new Map<number | null, any[]>();
    for (const n of nodes) { const a = m.get(n.parent_id) ?? []; a.push(n); m.set(n.parent_id, a); }
    for (const a of m.values()) a.sort((x, y) => x.sort - y.sort || x.id - y.id);
    return m;
  });
  const sel = $derived(selected != null ? byId.get(selected) : null);
  const canEdit = $derived(!!tree?.can_edit), canLife = $derived(!!tree?.can_lifecycle);
  const isLead = $derived(lead());
  // режимы одной страницы: на /people — схема, а руководителю ещё и «Замещение»; на /admin/org — дерево, архив, журнал и замещение
  const modes = $derived.by(() => {
    const deleg = { id: 'deleg', label: wt('o_tab_deleg') };
    if ((tabProp ?? 'chart') === 'chart') return isLead ? [{ id: 'chart', label: ot('tabChart') }, deleg] : [];
    return [{ id: 'tree', label: wt('o_tab_tree') }, ...(canLife ? [{ id: 'archive', label: wt('o_tab_archive') }, { id: 'log', label: wt('o_tab_log') }] : []), ...(isLead || canEdit ? [deleg] : [])];
  });

  const flash = (m: string) => { toast = m; setTimeout(() => (toast = ''), 3500); };
  const nodeFromUrl = () => Number(new URLSearchParams(app.route.split('?')[1] ?? '').get('node')) || null;
  async function loadTree() {
    tree = await api.get('/api/org/tree');
    if (selected == null || !byId.has(selected)) {
      const want = nodeFromUrl(), mine = (want != null ? byId.get(want) : null) ?? nodes.find((n: any) => n.mine) ?? nodes.find((n: any) => n.can_open && n.kind !== 'root') ?? nodes[0];
      if (mine) await pick(mine);
    }
  }
  async function pick(n: any) {
    selected = n.id; noAccess = false;
    if (!n.can_open) { people = []; noAccess = true; return; }
    loadingP = true;
    try { people = (await api.get(`/api/org/nodes/${n.id}/people`)).people; } catch { people = []; noAccess = true; } finally { loadingP = false; }
  }
  const reload = async () => { const id = selected; await loadTree(); if (id != null && byId.has(id)) await pick(byId.get(id)); };
  const loadPeople = async () => { if (!allPeople.length) allPeople = (await api.get('/api/people')).people; };
  loadTree();

  /* ----- перетаскивание: админ переносит узел на другой ----- */
  const descendant = (rootId: number, id: number): boolean => id === rootId || (kids.get(rootId) ?? []).some((c) => descendant(c.id, id));
  const canDrop = (drag: any, target: any) => !!drag && drag.id !== target.id && drag.kind !== 'root' && tree.child_kinds[target.kind]?.includes(drag.kind) && !descendant(drag.id, target.id) && drag.parent_id !== target.id;
  async function drop(target: any) {
    const d = dragId != null ? byId.get(dragId) : null;
    dragId = null; dropId = null;
    if (!d || !canDrop(d, target)) return;
    try { await api.post(`/api/org/nodes/${d.id}/move`, { parent_id: target.id }); open[target.id] = true; await reload(); flash('✓'); }
    catch (e) { flash(e instanceof ApiError && e.code === 'cycle' ? wt('o_err_cycle') : e instanceof ApiError && e.code === 'bad_level' ? wt('o_err_level') : wt('o_err')); }
  }
  async function order(n: any, dir: 'up' | 'down') { await api.post(`/api/org/nodes/${n.id}/order`, { dir }); await reload(); }

  /* ----- диалоги ----- */
  let dlg: { type: string; node?: any; person?: any } | null = $state(null);
  let f: Record<string, any> = $state({}), err = $state(''), busy = $state(false), result = $state('');
  const todayIso = () => new Date().toISOString().slice(0, 10);
  function show(type: string, o: { node?: any; person?: any } = {}) {
    dlg = { type, ...o }; err = ''; result = ''; busy = false;
    f = { name_ru: '', name_uz: '', kind: '', head: '', allowed: ['chat', 'training'], parent: '', node: '', date: '', leave: 'vacation', from: todayIso(), to: todayIso(), deputy: '', reason: '', confirm: '', to_user: '' };
    if (type === 'add') f.kind = tree.child_kinds[o.node.kind][0] ?? '';
    if (type === 'edit') { f.name_ru = o.node.name_ru; f.name_uz = o.node.name_uz; f.head = o.node.head?.id ?? ''; f.allowed = [...o.node.allowed]; f.parent = o.node.parent_id ?? ''; }
    if (['add', 'edit', 'leave', 'deleg'].includes(type)) loadPeople();
  }
  const close = () => (dlg = null);
  const ecode = (e: unknown) => (e instanceof ApiError ? e.code : 'error');
  const msg = (c: string) => ({ bad_level: wt('o_err_level'), cycle: wt('o_err_cycle'), not_empty: wt('o_not_empty'), reason_required: wt('o_reason'), confirm_mismatch: wt('o_delete_hint') } as Record<string, string>)[c] ?? wt('o_err');
  async function run(fn: () => Promise<any>, after?: (r: any) => void) {
    busy = true; err = '';
    try { const r = await fn(); if (after) after(r); else close(); await reload(); }
    catch (e) { err = msg(ecode(e)); } finally { busy = false; }
  }
  const submit = () => {
    const d = dlg!, n = d.node, p = d.person;
    if (d.type === 'add') return run(() => api.post('/api/org/nodes', { parent_id: n.id, kind: f.kind, name_ru: f.name_ru, name_uz: f.name_uz, head_user_id: f.head || null, allowed: f.allowed }), () => { open[n.id] = true; close(); });
    if (d.type === 'edit') return run(async () => {
      await api.patch(`/api/org/nodes/${n.id}`, { name_ru: f.name_ru, name_uz: f.name_uz, head_user_id: f.head || null, ...(n.kind === 'external' ? { allowed: f.allowed } : {}) });
      if (f.parent && Number(f.parent) !== n.parent_id) await api.post(`/api/org/nodes/${n.id}/move`, { parent_id: Number(f.parent) });
    });
    if (d.type === 'delete') return run(() => api.del(`/api/org/nodes/${n.id}`), () => { selected = null; close(); });
    if (d.type === 'transfer') return run(() => api.post(`/api/org/users/${p.id}/transfer`, { node_id: Number(f.node), date: f.date || undefined }));
    if (d.type === 'staff') return run(() => api.post(`/api/org/users/${p.id}/to-staff`));
    if (d.type === 'leave') return run(() => api.post(`/api/org/users/${p.id}/leave`, { kind: f.leave, from: f.from, to: f.to, deputy_id: f.deputy || undefined }));
    if (d.type === 'dismiss') return run(() => api.post(`/api/org/users/${p.id}/dismiss`, { reason: f.reason, date: f.date || undefined, exit: { q1: f.q1, q2: f.q2, q3: f.q3, q4: f.q4 } }));
    if (d.type === 'restore') return run(() => api.post(`/api/org/users/${p.id}/restore`), (r) => { result = `${wt('o_restored_pw')} ${r.password}`; });
    if (d.type === 'purge') return run(() => api.post(`/api/org/users/${p.id}/delete`, { confirm_name: f.confirm }));
    if (d.type === 'deleg') return run(() => api.post('/api/org/delegations', { to_user_id: Number(f.to_user), from: f.from, to: f.to }), () => { close(); loadDeleg(); });
  };

  /* ----- допуски для выбора ----- */
  const parents = (n: any) => nodes.filter((p) => tree.child_kinds[p.kind]?.includes(n.kind) && !descendant(n.id, p.id));
  const transferTargets = $derived(nodes.filter((n) => n.kind !== 'root'));
  const pathOf = (id: number): string => { const n = byId.get(id); return n ? [n.parent_id != null && byId.get(n.parent_id)?.kind !== 'root' ? pathOf(n.parent_id) : '', nm(n)].filter(Boolean).join(' / ') : ''; };

  /* ----- вкладки: архив, журнал, замещение ----- */
  let archive: any[] = $state([]), log: any[] = $state([]), deleg: any[] = $state([]);
  const loadArchive = async () => (archive = (await api.get('/api/org/archive')).people);
  const loadLog = async () => (log = (await api.get('/api/org/log')).items);
  const loadDeleg = async () => (deleg = (await api.get('/api/org/delegations')).items);
  $effect(() => { if (tab === 'archive') loadArchive(); else if (tab === 'log') loadLog(); else if (tab === 'deleg') loadDeleg(); });
  async function dropDeleg(id: number) { await api.del(`/api/org/delegations/${id}`); await loadDeleg(); }
  const LOG_RU: Record<string, string> = { org_node_create: 'Создан узел', org_node_rename: 'Узел изменён', org_head_set: 'Назначен руководитель узла', org_node_move: 'Узел перенесён', org_node_reorder: 'Порядок изменён', org_node_delete: 'Узел удалён',
    org_import: 'Импорт из Excel', org_export: 'Экспорт в Excel', emp_transfer: 'Перевод сотрудника', emp_to_staff: 'Перевод в штат', emp_leave: 'Отпуск / больничный', emp_leave_cancel: 'Отпуск отменён', emp_delegate: 'Права делегированы',
    emp_delegate_cancel: 'Делегирование снято', emp_dismiss: 'Увольнение', emp_restore: 'Восстановление из архива', emp_delete: 'Полное удаление',
    org_ref_create: 'Добавлено справочное подразделение', org_ref_update: 'Справочное подразделение изменено', org_ref_delete: 'Справочное подразделение удалено', org_ref_person_add: 'Добавлен контакт справочного подразделения', org_ref_person_update: 'Контакт справочного подразделения изменён', org_ref_person_delete: 'Контакт справочного подразделения удалён' };
  const LOG_UZ: Record<string, string> = { org_node_create: 'Bo‘linma yaratildi', org_node_rename: 'Bo‘linma o‘zgardi', org_head_set: 'Bo‘linma rahbari tayinlandi', org_node_move: 'Bo‘linma ko‘chirildi', org_node_reorder: 'Tartib o‘zgardi', org_node_delete: 'Bo‘linma o‘chirildi',
    org_import: 'Exceldan import', org_export: 'Excelga eksport', emp_transfer: 'Xodim ko‘chirildi', emp_to_staff: 'Shtatga o‘tkazildi', emp_leave: 'Ta’til / kasallik', emp_leave_cancel: 'Ta’til bekor qilindi', emp_delegate: 'Huquqlar topshirildi',
    emp_delegate_cancel: 'Topshirish bekor qilindi', emp_dismiss: 'Ishdan bo‘shatish', emp_restore: 'Arxivdan tiklash', emp_delete: 'Butunlay o‘chirish',
    org_ref_create: 'Ma’lumot uchun bo‘lim qo‘shildi', org_ref_update: 'Ma’lumot uchun bo‘lim o‘zgardi', org_ref_delete: 'Ma’lumot uchun bo‘lim o‘chirildi', org_ref_person_add: 'Kontakt qo‘shildi', org_ref_person_update: 'Kontakt o‘zgardi', org_ref_person_delete: 'Kontakt o‘chirildi' };
  const logL = (a: string) => ((lang === 'uz' ? LOG_UZ : LOG_RU)[a] ?? a);
  const metaTxt = (m: any) => (m ? Object.entries(m).map(([k, v]) => `${k}: ${v}`).join(' · ').slice(0, 140) : '');

  /* ----- Excel ----- */
  let imp: { file: File; res: any } | null = $state(null), impBusy = $state(false);
  async function pickImport(e: Event) {
    const file = (e.currentTarget as HTMLInputElement).files?.[0]; (e.currentTarget as HTMLInputElement).value = '';
    if (file) await runImport(file, false);
  }
  async function runImport(file: File, commit: boolean) {
    impBusy = true;
    const fd = new FormData(); fd.append('commit', commit ? '1' : '0'); fd.append('file', file);
    try { imp = { file, res: await api.upload('/api/org/import.xlsx', fd) }; if (commit) await reload(); }
    catch (e) { imp = { file, res: e instanceof ApiError ? e.body : { errors: [{ sheet: '', row: 0, msg: wt('o_err') }] } }; }
    finally { impBusy = false; }
  }
  const sectionsAll = $derived<string[]>(tree?.sections ?? []);
  const toggleSec = (s: string) => { f.allowed = f.allowed.includes(s) ? f.allowed.filter((x: string) => x !== s) : [...f.allowed, s]; };
</script>

<header class="page-head">
  <div><h1>{wt('o_title')}<PageHelp topic="structure" /></h1><p class="sub">{wt('o_sub')}</p></div>
  {#if canLife}
    <div class="head-actions row u-6447294">
      <a class="btn sm" href="/api/org/export.xlsx" download>{wt('o_export')}</a>
      {#if canEdit}<label class="btn sm u-3b6a3a6">{wt('o_import')}<input type="file" accept=".xlsx" class="sr" onchange={pickImport} /></label>{/if}
    </div>
  {/if}
</header>

{#if app.user?.acting}<div class="alert info u-2b583d7">{wt('o_acting')}</div>{/if}
{#if toast}<div class="alert u-2b583d7">{toast}</div>{/if}

{#if modes.length}<div class="mb-4"><Segmented label={wt('o_title')} value={tab} options={modes} onchange={(id) => (tab = id as typeof tab)} /></div>{/if}

{#if imp}
  <section class="card stack u-87c136d">
    {#if imp.res.errors?.length}
      <h3 class="card-title">{wt('o_import_err')}</h3>
      <div class="list">{#each imp.res.errors as e}<div><span class="small">{e.sheet ? `${e.sheet}, ` : ''}{e.row ? `строка ${e.row}: ` : ''}{e.msg}</span></div>{/each}</div>
    {:else}
      <p class="small">{wt('o_import_sum', { n: imp.res.nodes_new ?? 0, u: imp.res.users_new ?? 0, up: imp.res.users_update ?? 0 })}</p>
      {#if imp.res.created?.length}
        <p class="muted small">{wt('o_import_pw')}</p>
        <div class="list">{#each imp.res.created as c}<div><span>{c.name} <span class="muted xs">({c.login})</span></span><b>{c.password}</b></div>{/each}</div>
      {/if}
      {#if !imp.res.committed}<button class="btn grad" disabled={impBusy} onclick={() => runImport(imp!.file, true)}>{wt('o_import_apply')}</button>{/if}
    {/if}
    <button class="btn sm" onclick={() => (imp = null)}>{wt('o_cancel')}</button>
    <span class="muted xs">{wt('o_import_hint')}</span>
  </section>
{/if}

{#if tab === 'chart'}
  <OrgChart canManage={canLife || canEdit} onmanage={(id) => go(`/admin/org?node=${id}`)} />
{:else if tab === 'tree'}
  {#if !tree}<span class="spin"></span>{:else}
  <div class="org-grid">
    <section class="card org-tree">
      {#if canEdit}<p class="muted xs u-fdf33f2">{wt('o_move_hint')}</p>{/if}
      {#snippet branch(pid: number | null, depth: number)}
        {#each kids.get(pid) ?? [] as n (n.id)}
          {@const ch = kids.get(n.id) ?? []}
          <div class="tn">
            <div class="tn-row" class:sel={selected === n.id} class:drop={dropId === n.id} style:padding-left={`${6 + depth * 18}px`}
              role="treeitem" aria-selected={selected === n.id} tabindex="0" draggable={canEdit && n.kind !== 'root'}
              ondragstart={() => (dragId = n.id)} ondragend={() => { dragId = null; dropId = null; }}
              ondragover={(e) => { const d = dragId != null ? byId.get(dragId) : null; if (d && canDrop(d, n)) { e.preventDefault(); dropId = n.id; } }}
              ondragleave={() => dropId === n.id && (dropId = null)} ondrop={(e) => { e.preventDefault(); drop(n); }}
              onclick={() => pick(n)} onkeydown={(e) => e.key === 'Enter' && pick(n)}>
              {#if ch.length}<button class="tn-t" aria-label="toggle" onclick={(e) => { e.stopPropagation(); open[n.id] = !(open[n.id] ?? depth < 2); }}><svg viewBox="0 0 24 24" style:transform="rotate({(open[n.id] ?? depth < 2) ? 90 : 0}deg)"><path d="M9 6l6 6-6 6" /></svg></button>{:else}<span class="tn-t"></span>{/if}
              <span class="tn-k k-{n.kind}">{kindL(n.kind)}</span>
              <b class="tn-n">{nm(n)}</b>
              {#if n.head}<span class="muted xs tn-h">{n.head.name}</span>{/if}
              <span class="tn-c muted xs">{n.total}</span>
            </div>
            {#if ch.length && (open[n.id] ?? depth < 2)}{@render branch(n.id, depth + 1)}{/if}
          </div>
        {/each}
      {/snippet}
      <div role="tree">{@render branch(null, 0)}</div>
    </section>

    <section class="card org-node stack">
      {#if sel}
        <div class="row u-0b30386">
          <div class="u-829299a">
            <div class="muted xs">{kindL(sel.kind)}{#if sel.kind !== 'root'} · {pathOf(sel.id)}{/if}</div>
            <h2 class="u-66dc289">{nm(sel)}</h2>
            <div class="small muted">{wt('o_head')}: <b class="u-f045bbe">{sel.head?.name ?? wt('o_no_head')}</b> · {wt('o_direct')}: {sel.direct} · {wt('o_total')}: {sel.total}</div>
            {#if sel.kind === 'external'}<div class="small u-fe7b497">{wt('o_external_note')}<br />{#each sel.allowed as s}<span class="chip u-b9d445e">{wt(`o_s_${s}`)}</span>{/each}</div>{/if}
          </div>
          {#if canEdit}
            <div class="row wrap u-f0abc1d">
              {#if tree.child_kinds[sel.kind]?.length}<button class="btn sm" onclick={() => show('add', { node: sel })}>{wt('o_add_in')}</button>{/if}
              <button class="btn sm" onclick={() => show('edit', { node: sel })}>{wt('o_edit')}</button>
              {#if sel.kind !== 'root'}
                <button class="btn sm" aria-label="up" onclick={() => order(sel, 'up')}>↑</button><button class="btn sm" aria-label="down" onclick={() => order(sel, 'down')}>↓</button>
                <button class="btn sm danger" onclick={() => show('delete', { node: sel })}>{wt('o_delete')}</button>
              {/if}
            </div>
          {/if}
        </div>

        <h3 class="card-title">{wt('o_people')}</h3>
        {#if noAccess}<p class="muted small">{wt('o_no_access')}</p>
        {:else if loadingP}<span class="spin"></span>
        {:else if !people.length}<p class="muted small">{wt('o_people_none')}</p>
        {:else}
          <div class="org-people">
            {#each people as p (p.id)}
              <div class="op-row">
                <a href="#/people/{p.id}?tab=profile" aria-label={p.name}><Avatar u={{ ...p, bday: false }} size={38} /></a>
                <div class="op-info">
                  <a href="#/people/{p.id}?tab=profile"><b>{p.name}</b></a> <span class="chip" class:warn={p.employment === 'intern' || p.employment === 'retraining'}>{p.employment === 'intern' ? wt('o_e_intern') : p.employment === 'retraining' ? wt('o_e_retraining') : wt('o_e_staff')}</span>
                  {#if p.on_leave}<span class="chip"><Icon inline name="palm" /> {wt('o_on_leave')}</span>{/if}
                  {#if p.pending_transfer}<span class="chip">↪ {wt('o_pending_tr', { d: fmtDate(p.pending_transfer.effective_date) })}</span>{/if}
                  <div class="muted xs">{p.position}</div>
                </div>
                {#if canLife || p.can_leave || p.can_dismiss}
                  <div class="row wrap u-a042bcd">
                    {#if canLife}<button class="btn sm" onclick={() => show('transfer', { person: p })}>{wt('o_a_transfer')}</button>{/if}
                    {#if canLife && p.employment === 'intern'}<button class="btn sm" onclick={() => show('staff', { person: p })}>{wt('o_a_staff')}</button>{/if}
                    {#if p.can_leave}<button class="btn sm" onclick={() => show('leave', { person: p })}>{wt('o_a_leave')}</button>{/if}
                    {#if p.can_dismiss}<button class="btn sm danger" onclick={() => show('dismiss', { person: p })}>{wt('o_a_dismiss')}</button>{/if}
                  </div>
                {/if}
              </div>
            {/each}
          </div>
        {/if}
      {/if}
    </section>
  </div>
  {/if}
{:else if tab === 'archive'}
  <section class="card">
    {#if !archive.length}<p class="muted">{wt('o_arch_none')}</p>{:else}
      <div class="list">
        {#each archive as p (p.id)}
          <div class="u-0b30386">
            <span class="u-3922d32"><b>{p.name}</b> <span class="muted xs">({p.login})</span><br /><span class="muted xs">{p.position} · {p.node_path}</span><br />
              <span class="xs">{wt('o_dismissed')}: {p.dismissed_at ? fmtDate(p.dismissed_at) : '—'}{#if p.dismiss_reason} · {wt('o_reason_l')}: {p.dismiss_reason}{/if}</span>
              {#if p.exit}<details class="o-exit"><summary class="xs">{wt('o_exit_t')}{#if p.exit.by_name} · {p.exit.by_name}{/if}</summary>
                {#each ['q1', 'q2', 'q3', 'q4'] as k}{#if p.exit.answers?.[k]}<p class="xs"><b>{wt(`o_exit_${k}`)}</b><br />{p.exit.answers[k]}</p>{/if}{/each}
              </details>{/if}</span>
            <span class="row u-f0abc1d"><button class="btn sm" onclick={() => show('restore', { person: p })}>{wt('o_restore')}</button>
              {#if canEdit}<button class="btn sm danger" onclick={() => show('purge', { person: p })}>{wt('o_delete_person')}</button>{/if}</span>
          </div>
        {/each}
      </div>
    {/if}
  </section>
{:else if tab === 'log'}
  <section class="card">
    {#if !log.length}<p class="muted">{wt('o_log_none')}</p>{:else}
      <div class="list">{#each log as l (l.id)}<div class="u-0486f78"><span><b>{logL(l.action)}</b> <span class="muted xs">{metaTxt(l.meta)}</span></span><span class="muted xs u-54c2afb">{l.by_name ?? '—'}<br />{fmtDateTime(l.created_at)}</span></div>{/each}</div>
    {/if}
  </section>
{:else}
  <section class="card stack">
    <h3 class="card-title">{wt('o_deleg_title')}</h3>
    <p class="muted small">{wt('o_deleg_hint')}</p>
    <button class="btn grad u-c9adc42" onclick={() => show('deleg')}>{wt('o_deleg_add')}</button>
    {#if !deleg.length}<p class="muted small">{wt('o_deleg_none')}</p>{:else}
      <div class="list">{#each deleg as d (d.id)}<div><span class="small">{d.from_name} → <b>{d.to_name}</b> · {fmtDate(d.from_date)} — {fmtDate(d.to_date)}</span>
        {#if d.from_user_id === app.user?.id || canEdit}<button class="btn sm" onclick={() => dropDeleg(d.id)}>{wt('o_cancel')}</button>{/if}</div>{/each}</div>
    {/if}
  </section>
{/if}

{#if dlg}
  <Modal onclose={close}>
    <form class="stack" onsubmit={(e) => { e.preventDefault(); submit(); }}>
      {#if dlg.type === 'add' || dlg.type === 'edit'}
        <h2>{dlg.type === 'add' ? wt('o_add_in') : wt('o_edit')}: {nm(dlg.node)}</h2>
        {#if dlg.type === 'add'}
          <label class="f">{wt('o_kind')}<select bind:value={f.kind}>{#each tree.child_kinds[dlg.node.kind] as k}<option value={k}>{kindL(k)}</option>{/each}</select></label>
        {/if}
        <label class="f">{wt('o_name_ru')}<input bind:value={f.name_ru} required maxlength="100" /></label>
        <label class="f">{wt('o_name_uz')}<input bind:value={f.name_uz} maxlength="100" /></label>
        <label class="f">{wt('o_head')}<select bind:value={f.head}><option value="">{wt('o_no_head')}</option>{#each allPeople as p}<option value={p.id}>{p.name} — {p.position}</option>{/each}</select></label>
        {#if dlg.type === 'edit' && dlg.node.kind !== 'root'}
          <label class="f">→<select bind:value={f.parent}>{#each parents(dlg.node) as p}<option value={p.id}>{kindL(p.kind)}: {nm(p)}</option>{/each}</select></label>
        {/if}
        {#if (dlg.type === 'add' && f.kind === 'external') || (dlg.type === 'edit' && dlg.node.kind === 'external')}
          <div><div class="muted small">{wt('o_allowed')}</div><div class="row wrap u-48807bc">
            {#each sectionsAll as s}<button type="button" class="chip" class:on={f.allowed.includes(s)} onclick={() => toggleSec(s)}>{f.allowed.includes(s) ? '✓ ' : ''}{wt(`o_s_${s}`)}</button>{/each}</div></div>
        {/if}
      {:else if dlg.type === 'delete'}
        <h2>{wt('o_delete')}: {nm(dlg.node)}</h2><p class="muted">{wt('o_not_empty')}</p>
      {:else if dlg.type === 'transfer'}
        <h2>{wt('o_a_transfer')}: {dlg.person.name}</h2>
        <label class="f">{wt('o_transfer_to')}<select bind:value={f.node} required><option value="">{wt('o_pick')}</option>{#each transferTargets as n}<option value={n.id}>{kindL(n.kind)}: {pathOf(n.id)}</option>{/each}</select></label>
        <label class="f">{wt('o_transfer_date')}<input type="date" bind:value={f.date} /></label>
        <p class="muted small">{wt('o_transfer_note')}</p>
      {:else if dlg.type === 'staff'}
        <h2>{wt('o_a_staff')}: {dlg.person.name}</h2><p class="muted">{wt('o_e_intern')} → {wt('o_e_staff')}</p>
      {:else if dlg.type === 'leave'}
        <h2>{wt('o_a_leave')}: {dlg.person.name}</h2>
        <div class="tabs u-1169661"><button type="button" class:on={f.leave === 'vacation'} onclick={() => (f.leave = 'vacation')}>{wt('o_vacation')}</button><button type="button" class:on={f.leave === 'sick'} onclick={() => (f.leave = 'sick')}>{wt('o_sick')}</button></div>
        <div class="row u-f3d7ce7"><label class="f u-5d50d57">{wt('o_from')}<input type="date" data-range="from" bind:value={f.from} required /></label><label class="f u-5d50d57">{wt('o_to')}<input type="date" data-range="to" bind:value={f.to} required /></label></div>
        <label class="f">{wt('o_deputy')}<select bind:value={f.deputy}><option value="">{wt('o_none')}</option>{#each allPeople.filter((p) => p.id !== dlg!.person.id) as p}<option value={p.id}>{p.name}</option>{/each}</select></label>
        <p class="muted small">{wt('o_leave_note')}</p>
      {:else if dlg.type === 'dismiss'}
        <h2>{wt('o_a_dismiss')}: {dlg.person.name}</h2>
        <label class="f">{wt('o_reason')}<textarea bind:value={f.reason} required maxlength="300"></textarea></label>
        <details class="o-exit">
          <summary>{wt('o_exit_t')}</summary>
          <p class="muted xs">{wt('o_exit_hint')}</p>
          {#each ['q1', 'q2', 'q3', 'q4'] as k}<label class="f">{wt(`o_exit_${k}`)}<textarea bind:value={f[k]} maxlength="1000" rows="2"></textarea></label>{/each}
        </details>
        <p class="muted small">{wt('o_dismiss_warn')}</p>
      {:else if dlg.type === 'restore'}
        <h2>{wt('o_restore')}: {dlg.person.name}</h2>
        {#if result}<div class="alert ok u-28fa523">{result}</div>{/if}
      {:else if dlg.type === 'purge'}
        <h2>{wt('o_delete_person')}</h2><p class="muted">{wt('o_delete_hint')} <b>{dlg.person.name}</b></p><input bind:value={f.confirm} required placeholder={dlg.person.name} />
      {:else if dlg.type === 'deleg'}
        <h2>{wt('o_deleg_title')}</h2>
        <label class="f">{wt('o_deleg_to')}<select bind:value={f.to_user} required><option value="">{wt('o_pick')}</option>{#each allPeople.filter((p) => p.id !== app.user?.id) as p}<option value={p.id}>{p.name} — {p.position}</option>{/each}</select></label>
        <div class="row u-f3d7ce7"><label class="f u-5d50d57">{wt('o_from')}<input type="date" data-range="from" bind:value={f.from} required /></label><label class="f u-5d50d57">{wt('o_to')}<input type="date" data-range="to" bind:value={f.to} required /></label></div>
        <p class="muted small">{wt('o_deleg_hint')}</p>
      {/if}
      {#if err}<div class="alert">{err}</div>{/if}
      <div class="row u-9990cea">
        <button type="button" class="btn" onclick={close}>{result ? 'OK' : wt('o_cancel')}</button>
        {#if !result}<button class="btn grad" disabled={busy}>{dlg.type === 'dismiss' || dlg.type === 'delete' || dlg.type === 'purge' ? wt('o_confirm') : wt('o_save')}</button>{/if}
      </div>
    </form>
  </Modal>
{/if}

<style>
  .o-exit { margin: 4px 0 8px; }
  .o-exit summary { cursor: pointer; color: var(--muted); }
  .org-grid { display: grid; grid-template-columns: minmax(300px, 420px) 1fr; gap: 20px; align-items: start; }
  .org-tree { padding: 14px 10px; overflow-x: auto; }
  .tn-row { display: flex; align-items: center; gap: 8px; padding: 7px 8px; border-radius: 12px; cursor: pointer; min-height: 40px; border: 1px dashed transparent; }
  .tn-row:hover { background: var(--card-2); }
  .tn-row.sel { background: var(--nav-on); }
  .tn-row.drop { border-color: var(--accent); background: color-mix(in srgb, var(--accent) 15%, transparent); }
  .tn-t { width: 22px; height: 22px; border: 0; background: none; color: var(--muted); display: grid; place-items: center; cursor: pointer; flex: none; padding: 0; }
  .tn-t svg { width: 14px; height: 14px; stroke: currentColor; fill: none; stroke-width: 2.2; stroke-linecap: round; stroke-linejoin: round; transition: transform .15s; }
  .tn-k { font-size: 10px; text-transform: uppercase; letter-spacing: .06em; padding: 2px 7px; border-radius: 8px; background: var(--chip); color: var(--muted); flex: none; }
  .tn-k.k-external { background: color-mix(in srgb, #f59e0b 25%, transparent); color: inherit; }
  .tn-n { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .tn-h { margin-left: auto; white-space: nowrap; max-width: 120px; overflow: hidden; text-overflow: ellipsis; }
  .tn-c { flex: none; min-width: 22px; text-align: right; }
  .org-people { display: flex; flex-direction: column; gap: 4px; }
  .op-row { display: flex; align-items: center; gap: 12px; padding: 10px 6px; border-bottom: 1px solid var(--border); flex-wrap: wrap; }
  .op-row:last-child { border-bottom: 0; }
  .op-row .chip { padding: 2px 10px; font-size: 12px; }
  .op-info { flex: 1 1 220px; min-width: 0; }
  .chip.warn { background: color-mix(in srgb, #f59e0b 25%, transparent); }
  .chip.on { background: var(--chip-on-bg); color: var(--chip-on-ink); }
  button.chip { cursor: pointer; border: 1px solid var(--border); }
  @media (max-width: 980px) { .org-grid { grid-template-columns: 1fr; } }
</style>
