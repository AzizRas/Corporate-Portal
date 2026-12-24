<script lang="ts">
  // Блок «Заявки» в карточке сотрудника и в форме нового: роль, а под ней — то, что ей нужно (регионы, бренды или внутренние номера).
  import { onMount, untrack } from 'svelte';
  import { api } from '../lib/api';
  import { app } from '../lib/state.svelte';
  import { ARIZA_ROLES, type ArizaAccess } from '../lib/arizalar';

  let { a = $bindable(), code = '', userId = null }: { a: ArizaAccess; code?: string; userId?: number | null } = $props();
  const uz = $derived(app.lang === 'uz');
  const t = (ru: string, z: string) => (uz ? z : ru);
  let o: { regions: { id: number; name: string; user_id: number | null; user_name: string | null }[]; brands: { id: number; name: string }[] } | null = $state(null), failed = $state(false);
  onMount(() => { api.get('/api/admin/arizalar/options').then((r) => (o = r)).catch(() => (failed = true)); });

  // выбрали должность «Региональный менеджер» — предлагаем и роль; у открытой карточки ничего само не меняется
  let was = untrack(() => code);
  $effect(() => { const now = code; untrack(() => { if (now !== was && now === 'rm' && !a.role) a.role = 'manager'; was = now; }); });

  const flip = (list: number[], id: number) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  const ext = (id: number) => a.lines.find((l) => l.brand_id === id)?.ext ?? '';
  const setExt = (id: number, v: string) => { const rest = a.lines.filter((l) => l.brand_id !== id); a.lines = v.trim() ? [...rest, { brand_id: id, ext: v.trim() }] : rest; };
</script>

<label class="f">{t('Роль в заявках', 'Arizalardagi roli')}
  <select value={a.role ?? ''} onchange={(e) => (a.role = e.currentTarget.value || null)}>
    <option value="">{t('Нет доступа', 'Kirish yo‘q')}</option>{#each ARIZA_ROLES as [c, ru, z] (c)}<option value={c}>{t(ru, z)}</option>{/each}
  </select></label>
{#if failed}<p class="alert" role="alert">{t('Не удалось загрузить регионы и бренды', 'Hudud va brendlarni yuklab bo‘lmadi')}</p>
{:else if o && a.role === 'manager'}
  <div class="muted small">{t('Регионы', 'Hududlar')} <span class="xs">· {t('у региона один менеджер', 'bitta hududda bitta menejer')}</span></div>
  <div class="row wrap">{#each o.regions as r (r.id)}<label class="chk chip" class:on={a.regions.includes(r.id)}><input type="checkbox" class="sr" checked={a.regions.includes(r.id)} onchange={() => (a.regions = flip(a.regions, r.id))} />{r.name}{#if r.user_id && r.user_id !== userId}&nbsp;<span class="muted xs">· {r.user_name}</span>{/if}</label>{/each}</div>
  {#if !a.regions.length}<p class="muted xs">{t('Без региона человек не увидит ни одной заявки.', 'Hudud tanlanmasa, xodim birorta ham arizani ko‘rmaydi.')}</p>{/if}
{:else if o && a.role === 'brand'}
  <div class="muted small">{t('Бренды', 'Brendlar')}</div>
  <div class="row wrap">{#each o.brands as b (b.id)}<label class="chk chip" class:on={a.brands.includes(b.id)}><input type="checkbox" class="sr" checked={a.brands.includes(b.id)} onchange={() => (a.brands = flip(a.brands, b.id))} />{b.name}</label>{/each}</div>
{:else if o && a.role === 'operator'}
  <div class="muted small">{t('Внутренний номер в телефонии бренда', 'Brend telefoniyasidagi ichki raqam')}</div>
  <div class="ar-lines">{#each o.brands as b (b.id)}<label class="f">{b.name}<input inputmode="numeric" maxlength="10" value={ext(b.id)} oninput={(e) => setExt(b.id, e.currentTarget.value)} /></label>{/each}</div>
{:else if a.role}<p class="muted xs">{t('Видит все регионы и бренды.', 'Barcha hudud va brendlarni ko‘radi.')}</p>{/if}

<style>
  .ar-lines { display: grid; grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); gap: 8px; }
</style>
