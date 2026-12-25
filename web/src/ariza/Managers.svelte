<script lang="ts">
  // Региональные менеджеры и их регионы. Имя, телефон и фото — из карточки сотрудника портала; здесь руководство заявок распределяет регионы.
  import { api } from '../lib/api';
  import { confirmBox } from '../lib/dialog.svelte';
  import ErrorState from '../components/ErrorState.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import Head from './Head.svelte';
  import { errText, place, st, t } from './core.svelte';
  type M = { id: number; name: string; phone: string; regionIds: number[]; total: number; shares: { regionId: number; percent: number }[] };
  let d: { managers: M[]; regions: { id: number; name: string; managerId: number | null }[] } | null = $state.raw(null), error: unknown = $state(null), msg = $state(''), ok = $state(''), busy = $state(false), opened = $state(0), picked: number[] = $state([]);
  const load = async () => { try { d = await api.get('/api/ariza/managers'); error = null; } catch (e) { if (d) msg = errText(e); else error = e; } };
  void load();
  const free = $derived(d ? d.regions.filter((r) => !d!.managers.some((m) => m.id === r.managerId)) : []);
  const nameOf = (id: number) => place(d!.regions.find((r) => r.id === id)?.name ?? '');
  const owner = (r: { managerId: number | null }, m: M) => d!.managers.find((x) => x.id === r.managerId && x.id !== m.id);
  const toggle = (m: M) => { msg = ok = ''; if (opened === m.id) opened = 0; else { opened = m.id; picked = [...m.regionIds]; } };
  async function save(m: M) {
    const moved = d!.regions.filter((r) => picked.includes(r.id) && owner(r, m));
    if (moved.length && !(await confirmBox(`${t('Регионы перейдут от другого менеджера', 'Hududlar boshqa menejerdan o‘tadi')}: ${moved.map((r) => `${place(r.name)} (${owner(r, m)!.name})`).join(', ')}`, { ok: t('Передать', 'O‘tkazish') }))) return;
    busy = true; msg = ok = '';
    try { await api.put(`/api/ariza/managers/${m.id}`, { regions: picked }); await load(); ok = t('Сохранено', 'Saqlandi'); } catch (e) { msg = errText(e); } finally { busy = false; }
  }
</script>

<Head title={t('Менеджеры', 'Menejerlar')} sub={!d ? '' : free.length ? t(`Регионов без менеджера: ${free.length}`, `${free.length} ta hududga menejer biriktirilmagan`) : t('У всех регионов есть менеджер', 'Barcha hududlarga menejer biriktirilgan')} />
{#if error}<ErrorState {error} retry={load} />
{:else if !d}<Skeleton card rows={6} />
{:else}
  <div class="stack">
    {#if msg}<p class="alert" role="alert">{msg}</p>{:else if ok}<p class="alert ok" role="status">{ok}</p>{/if}
    {#if free.length}<p class="alert info" role="note">{t('Без менеджера', 'Menejersiz')}: {free.map((r) => place(r.name)).join(', ')}</p>{/if}
    {#each d.managers as m (m.id)}
      <section class="card az-man"><button type="button" class="az-manhead" aria-expanded={opened === m.id} onclick={() => toggle(m)}><span><b>{m.name}</b> {m.phone}<small>{m.regionIds.map(nameOf).join(', ') || t('регион не назначен', 'hudud biriktirilmagan')}</small></span><i aria-hidden="true">{opened === m.id ? '▴' : '▾'}</i></button>
        {#if opened === m.id}
          <form class="stack mt-4" onsubmit={(e) => { e.preventDefault(); void save(m); }}>
            {#if m.total}<p class="muted">{t(`Открыл заявок в DCRM: ${m.total}. Процент — из каких они регионов.`, `Faylda ${m.total} ta ariza ochgan. Foiz — shu arizalar qaysi hududdanligi.`)}</p>{/if}
            <b>{t('Регионы', 'Hududlari')}</b>
            <div class="az-boxes">{#each d.regions as r (r.id)}{@const o = owner(r, m)}{@const p = m.shares.find((s) => s.regionId === r.id)?.percent ?? 0}<label><input type="checkbox" value={r.id} bind:group={picked} disabled={st.cur!.readOnly} /><span>{place(r.name)}{#if p >= 10}&nbsp;<em>{p}%</em>{/if}{#if o}<small>{t('сейчас', 'hozir')}: {o.name}</small>{/if}</span></label>{/each}</div>
            {#if !st.cur!.readOnly}<div><button class="btn grad" disabled={busy}>{t('Сохранить', 'Saqlash')}</button></div>{/if}
          </form>
        {/if}</section>
    {:else}<section class="card muted">{t('Региональных менеджеров пока нет.', 'Region menejerlar hali yo‘q.')}</section>{/each}
    <p class="muted small">{t('Нового менеджера, имя, телефон и фото добавляет администратор портала в карточке сотрудника.', 'Yangi menejer, ism, telefon va rasmni portal admini xodim kartasida kiritadi.')}</p>
  </div>
{/if}
