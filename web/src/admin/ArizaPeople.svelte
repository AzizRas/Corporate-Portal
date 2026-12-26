<script lang="ts">
  import WideScroll from '../components/WideScroll.svelte';
  // Кто из дашборда заявок — какой сотрудник портала. Подтверждение связывает прежние записи человека с его учётной записью и выдаёт те же права.
  import { api, ApiError } from '../lib/api';
  import { app } from '../lib/state.svelte';
  import { arizaError, arizaRoleLabel, withTakeover } from '../lib/arizalar';
  import ErrorState from '../components/ErrorState.svelte';
  import EmptyState from '../components/EmptyState.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  const uz = $derived(app.lang === 'uz'), t = (ru: string, z: string) => (uz ? z : ru);
  type P = { login: string | null; role: string; active: boolean; manager: string | null; brands: string[]; regions: string[]; user_id: number | null; user_name: string | null; suggest: number | null };
  let d: { run: { source_day: string; final: boolean } | null; users: { id: number; name: string; login: string }[]; people: P[] } | null = $state(null), error: unknown = $state(null);
  let pick: Record<string, string> = $state({}), grant: Record<string, boolean> = $state({}), msg = $state(''), busy = $state(''), old = $state(false);
  const key = (p: P) => p.login ?? `m:${p.manager}`;
  const load = () => api.get('/api/admin/arizalar/people').then((r) => { d = r; error = null; for (const p of r.people as P[]) { pick[key(p)] ??= String(p.suggest ?? ''); grant[key(p)] ??= p.active; } }).catch((e) => (error = e));
  load();
  const list = $derived((d?.people ?? []).filter((p) => old || p.active)), left = $derived((d?.people ?? []).filter((p) => p.active && !p.user_id).length);
  async function save(p: P, user_id: number | null) {
    busy = key(p); msg = '';
    try { await withTakeover(uz, (takeover) => api.put('/api/admin/arizalar/people', { login: p.login, manager: p.manager, user_id, grant: user_id !== null && grant[key(p)], takeover })); await load(); }
    catch (e) { msg = (e instanceof ApiError && arizaError(e.code, uz)) || t('Не получилось. Попробуйте ещё раз.', 'Bajarib bo‘lmadi. Qayta urinib ko‘ring.'); } finally { busy = ''; }
  }
</script>

{#if error}<ErrorState {error} retry={load} />
{:else if !d}<Skeleton card rows={6} />
{:else if !d.people.length}<section class="card"><EmptyState title={t('Данные ещё не перенесены', 'Ma’lumotlar hali ko‘chirilmagan')} hint={t('После первого переноса здесь появятся люди из дашборда заявок.', 'Birinchi ko‘chirishdan keyin bu yerda arizalar dashboardidagi odamlar chiqadi.')} /></section>
{:else}
  <section class="card stack">
    <p>{t('Выберите, кто это в портале, и подтвердите. Прежние запчасти, запросы и комментарии станут записями этого сотрудника.', 'Portalda bu kim ekanini tanlab, tasdiqlang. Oldingi zapchast, so‘rov va izohlar shu xodimniki bo‘ladi.')}</p>
    <div class="row wrap"><b>{t('Осталось подтвердить', 'Tasdiqlash kerak')}: {left}</b><label class="chk"><input type="checkbox" bind:checked={old} /> {t('Показать отключённых', 'O‘chirilganlarni ko‘rsatish')}</label></div>
    {#if msg}<p class="alert" role="alert">{msg}</p>{/if}
    <WideScroll><table class="table">
      <thead><tr><th>{t('В дашборде', 'Dashboardda')}</th><th>{t('Роль', 'Rol')}</th><th>{t('Сотрудник портала', 'Portal xodimi')}</th><th>{t('Действие', 'Amal')}</th></tr></thead>
      <tbody>{#each list as p (key(p))}<tr>
        <td><div><b>{p.manager || p.login}</b><div class="muted xs">{p.manager && p.login ? p.login : ''}{p.login ? '' : t('без логина', 'loginsiz')}{p.active ? '' : ` · ${t('отключён', 'o‘chirilgan')}`}</div></div></td>
        <td><div>{arizaRoleLabel(p.role, uz)}<div class="muted xs">{(p.role === 'brand' ? p.brands : p.regions).join(', ')}</div></div></td>
        <td>{#if p.user_id}<b class="pill-ok">{p.user_name}</b>{:else}<select bind:value={pick[key(p)]} aria-label={t('Сотрудник портала', 'Portal xodimi')}><option value="">{t('Не выбран', 'Tanlanmagan')}</option>{#each d.users as u (u.id)}<option value={String(u.id)}>{u.name} ({u.login})</option>{/each}</select>
          {#if p.suggest && pick[key(p)] === String(p.suggest)}<div class="muted xs">{t('Похоже на него — проверьте', 'O‘xshaydi — tekshiring')}</div>{/if}{/if}</td>
        <td>{#if p.user_id}<button class="btn sm" disabled={!!busy} onclick={() => save(p, null)}>{t('Отвязать', 'Ajratish')}</button>
          {:else}<div class="stack gap-2"><label class="chk small"><input type="checkbox" bind:checked={grant[key(p)]} /> {t('выдать те же права', 'o‘sha huquqlarni berish')}</label><button class="btn sm grad" disabled={!!busy || !pick[key(p)]} onclick={() => save(p, Number(pick[key(p)]))}>{t('Подтвердить', 'Tasdiqlash')}</button></div>{/if}</td>
      </tr>{/each}</tbody>
    </table></WideScroll>
  </section>
{/if}
