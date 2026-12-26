<script lang="ts">
  import WideScroll from '../components/WideScroll.svelte';
  // Филиал → регион: по нему заявка попадает к региональному менеджеру. Филиалы без региона — сверху и красным.
  import { api } from '../lib/api';
  import { errText, t, toast, viewOnly } from './core.svelte';
  type F = { name: string; regionId: number | null };
  let { filials, regions, canEdit, saved }: { filials: F[]; regions: { id: number; name: string }[]; canEdit: boolean; saved: () => Promise<unknown> } = $props();
  let picked: Record<string, string> = $state({}), saving = $state(''), msg = $state('');
  const value = (f: F) => picked[f.name] ?? String(f.regionId ?? '');
  async function save(f: F) {
    if (viewOnly()) return;
    saving = f.name; msg = '';
    try { await api.put('/api/ariza/filials', { name: f.name, regionId: Number(value(f)) }); await saved(); delete picked[f.name]; toast(t('Сохранено', 'Saqlandi')); } catch (e) { msg = errText(e); } finally { saving = ''; }
  }
</script>

<section class="card stack"><h2>{t('Филиалы (название в файле DCRM → регион)', 'Filiallar (DCRM faylidagi nomi → hudud)')}</h2>
  {#if msg}<p class="alert" role="alert">{msg}</p>{/if}
  <WideScroll><table class="table az-refs"><thead><tr><th>{t('Филиал', 'Filial')}</th><th>{t('Регион', 'Hudud')}</th><th></th></tr></thead>
    <tbody>{#each filials as f (f.name)}<tr><td>{#if f.regionId}{f.name}{:else}<b class="az-late">{f.name}</b>{/if}</td>
      <td><select value={value(f)} disabled={!canEdit} aria-label={`${t('Регион филиала', 'Filial hududi')} ${f.name}`} onchange={(e) => (picked[f.name] = e.currentTarget.value)}><option value="" disabled>{t('выберите', 'tanlang')}</option>{#each regions as r (r.id)}<option value={String(r.id)}>{r.name}</option>{/each}</select></td>
      <td><button class="btn sm" disabled={!canEdit || !value(f) || saving === f.name} onclick={() => save(f)}>{t('Сохранить', 'Saqlash')}</button></td></tr>{/each}</tbody></table></WideScroll>
</section>
