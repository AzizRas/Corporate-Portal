<script lang="ts">
  // «Качество звонков»: у контролёра — звонки, отчёт и критерии, у оператора — его оценки. Адрес /quality/бренд/звонок открывает один звонок (на него ведут ссылки из Excel).
  import { app } from '../lib/state.svelte';
  import Segmented from '../components/Segmented.svelte';
  import Calls from './Calls.svelte';
  import CriteriaPage from './CriteriaPage.svelte';
  import Mine from './Mine.svelte';
  import Report from './Report.svelte';
  import Review from './Review.svelte';
  import { t } from './state.svelte';
  let { parts = [] }: { parts?: string[] } = $props();
  const quality = $derived(!!app.user?.roles.some((r) => r === 'admin' || r === 'call_quality'));
  const view = $derived(parts[0] === 'report' || parts[0] === 'criteria' ? parts[0] : 'calls');
</script>

{#if parts.length >= 2}{#key parts.join('/')}<Review brand={decodeURIComponent(parts[0])} uuid={decodeURIComponent(parts[1])} />{/key}
{:else if !quality}<Mine />
{:else}<div class="stack"><Segmented label={t('Раздел', 'Bo‘lim')} value={view} onchange={(id) => (location.hash = id === 'calls' ? '/quality' : `/quality/${id}`)} options={[{ id: 'calls', label: t('Звонки', 'Qo‘ng‘iroqlar') }, { id: 'report', label: t('Отчёт и Excel', 'Hisobot va Excel') }, { id: 'criteria', label: t('Критерии', 'Mezonlar') }]} />
  {#if view === 'report'}<Report />{:else if view === 'criteria'}<CriteriaPage />{:else}<Calls />{/if}</div>{/if}
