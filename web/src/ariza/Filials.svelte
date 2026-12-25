<script lang="ts">
  // Регион филиала: по нему заявка попадает к региональному менеджеру. all — полный список («Настройки»), иначе только филиалы без региона («Загрузка»).
  import { api } from '../lib/api';
  import { errText, t } from './core.svelte';
  type F = { name: string; regionId: number | null };
  let { filials, regions, canEdit, saved, all = false }: { filials: F[]; regions: { id: number; name: string }[]; canEdit: boolean; saved: () => Promise<unknown>; all?: boolean } = $props();
  let saving = $state(''), msg = $state('');
  const left = $derived(filials.filter((f) => !f.regionId).length);
  async function pick(name: string, value: string) {
    if (!value) return;
    saving = name; msg = '';
    try { await api.put('/api/ariza/filials', { name, regionId: Number(value) }); } catch (e) { msg = errText(e); } finally { await saved(); saving = ''; }
  }
</script>

<section class="card stack"><h2>{all ? t('Филиалы', 'Filiallar') : t('Филиалы без региона', 'Hududsiz filiallar')}</h2>
  {#if left}<p class="alert" role="status">{t(`Без региона: ${left}. Заявки этих филиалов не видит ни один региональный менеджер.`, `Hududsiz: ${left}. Bu filiallar arizalarini birorta region menejer ko‘rmaydi.`)}</p>{/if}
  {#if msg}<p class="alert" role="alert">{msg}</p>{/if}
  <div class="scroll-x"><table class="table az-table"><thead><tr><th>{t('Филиал', 'Filial')}</th><th>{t('Регион', 'Hudud')}</th></tr></thead>
    <tbody>{#each filials as f (f.name)}<tr><td>{f.name}</td><td>{#if canEdit}<select value={String(f.regionId ?? '')} disabled={saving === f.name} aria-label={`${t('Регион филиала', 'Filial hududi')} ${f.name}`} onchange={(e) => pick(f.name, e.currentTarget.value)}><option value="">{t('Выберите регион', 'Hududni tanlang')}</option>{#each regions as r (r.id)}<option value={String(r.id)}>{r.name}</option>{/each}</select>{:else}{regions.find((r) => r.id === f.regionId)?.name ?? t('Без региона', 'Hududsiz')}{/if}</td></tr>{/each}</tbody></table></div>
</section>
