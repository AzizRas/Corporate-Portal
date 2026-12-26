<script lang="ts">
  // «Испытательный срок» в «Моей команде»: решение принимает руководитель сотрудника (HR в этом не участвует).
  // Показываются только идущие сроки; нет таких — блока нет.
  import { api } from '../lib/api';
  import { app } from '../lib/state.svelte';
  import { fmtDate } from '../lib/format';
  import { confirmBox, promptBox } from '../lib/dialog.svelte';
  import Avatar from '../components/Avatar.svelte';
  import '../pages/hr.css';

  const uz = $derived(app.lang === 'uz');
  const L = $derived(uz
    ? { title: 'Sinov muddati', hint: 'Muddat tugashidan oldin qaror qabul qiling: o‘tdi, uzaytirish yoki o‘tmadi.', left: 'kun qoldi', over: 'muddati o‘tgan', pass: 'O‘tdi', ext: 'Uzaytirish', fail: 'O‘tmadi', active: 'jarayonda', extended: 'uzaytirildi', newEnd: 'Yangi tugash sanasi (YYYY-MM-DD)', sure: 'Xodim sinov muddatidan o‘tmadi deb belgilansinmi?', byLead: 'qarorni uning rahbari qabul qiladi', err: 'Saqlab bo‘lmadi' }
    : { title: 'Испытательный срок', hint: 'До конца срока примите решение: прошёл, продлить или не прошёл.', left: 'дн. осталось', over: 'срок прошёл', pass: 'Прошёл', ext: 'Продлить', fail: 'Не прошёл', active: 'идёт', extended: 'продлён', newEnd: 'Новая дата окончания (ГГГГ-ММ-ДД)', sure: 'Отметить, что сотрудник не прошёл испытательный срок?', byLead: 'решает его руководитель', err: 'Не удалось сохранить' });

  let items: any[] = $state([]), msg = $state(''), busy = $state(false);
  const load = () => api.get('/api/hr/probations').then((r) => (items = r.items.filter((p: any) => p.status === 'active' || p.status === 'extended'))).catch(() => (items = []));
  load();

  async function decide(p: any, status: 'passed' | 'extended' | 'failed') {
    let ends_on: string | undefined;
    if (status === 'extended') { const v = await promptBox(L.newEnd, { value: p.ends_on }); if (!v) return; ends_on = v; }
    if (status === 'failed' && !(await confirmBox(L.sure, { danger: true }))) return;
    busy = true; msg = '';
    try { await api.post(`/api/hr/probations/${p.user_id}/decide`, { status, ends_on }); await load(); }
    catch { msg = L.err; }
    finally { busy = false; }
  }
</script>

{#if items.length}
  <section class="card stack tprob">
    <div><h3 class="card-title">{L.title} · {items.length}</h3><p class="muted small">{L.hint}</p></div>
    {#each items as p (p.user_id)}
      <div class="hr-row">
        <span class="row"><Avatar zoom u={{ id: p.user_id, name: p.name, avatar_v: p.avatar_v }} size={34} /><span><a href="#/team/{p.user_id}"><b>{p.name}</b></a><br /><span class="muted xs">{p.position} · {fmtDate(p.starts_on)} — {fmtDate(p.ends_on)}</span></span></span>
        <span class="hr-st st-pending">{(L as any)[p.status]} · {p.days_left >= 0 ? `${p.days_left} ${L.left}` : L.over}</span>
        {#if p.can_decide}
          <button class="btn sm grad" disabled={busy} onclick={() => decide(p, 'passed')}>{L.pass}</button>
          <button class="btn sm" disabled={busy} onclick={() => decide(p, 'extended')}>{L.ext}</button>
          <button class="btn sm danger" disabled={busy} onclick={() => decide(p, 'failed')}>{L.fail}</button>
        {:else}<span class="muted xs">{L.byLead}</span>{/if}
      </div>
    {/each}
    {#if msg}<p class="err small">{msg}</p>{/if}
  </section>
{/if}

<style>
  .tprob { margin-top: 16px; }
</style>
