<script lang="ts">
  import { t } from '../lib/i18n';
  import { fmtTime } from '../lib/format';
  import { bt } from '../breaks/b18n';
  import DayMark from '../components/DayMark.svelte';

  let st: any = $state(null);
  const methodLabel = (m: string) => ({ geo: t('att_geo'), qr: t('att_qr'), selfie: t('att_selfie'), wifi: t('att_wifi') } as any)[m] ?? m;
</script>

<header class="page-head"><div><h1>{t('att_title')}</h1><p class="sub">{t('att_time_server')}</p></div></header>

<DayMark bind:st />
{#if !st}<span class="spin"></span>{:else}
  <section class="card">
    <div class="card-head"><h3>{t('att_today')}</h3></div>
    <div class="list">
      {#each st.today as m}
        <div><span>{m.kind === 'in' ? t('att_in') : t('att_out')}
          {#if m.by_control}<span class="muted small"> · {bt('byControl')}</span>{/if}{#if m.status === 'pending'}<span class="pill-warn small"> · {t('att_pending')}</span>{/if}</span><b>{fmtTime(m.at)}</b></div>
      {:else}<p class="muted">{t('att_no_marks')}</p>{/each}
    </div>
    <div class="row wrap">{#each Object.entries(st.methods).filter(([, v]) => v) as [k]}<span class="chip">{methodLabel(k)}</span>{/each}</div>
  </section>
{/if}
