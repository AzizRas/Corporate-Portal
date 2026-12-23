<script lang="ts">
  import { A } from './store.svelte';
  import { api } from '../lib/api';
  import { at } from './i18n';
  import { sortReasons } from './logic';
  import { PHRASES } from './search';
  import Icon from '../components/Icon.svelte';
  import Say from './Say.svelte';
  const D = $derived(A.data!);
  // журнал выбора: по нему причины встают по частоте
  const pick = (reason: string) => { api.post('/api/assist/reasons', { reason }).catch(() => {}); };
  const ICONS: Record<string, string> = { start: 'gear', status: 'hourglass', repeat: 'thumb-down', buy: 'pay', phone: 'phone', parts: 'clip', brand: 'compass', sc: 'pin', return: 'back', wrong: 'mute' };
</script>

<h1 class="as-h1">{at('home_h')}</h1>
<p class="as-sub">{at('home_sub')}</p>
<Say label={at('greeting')} ru={PHRASES[0].ru} uzText={D.UZ.open} />
<h2 class="as-lbl5">{at('home_pick')}</h2>
<div class="as-router why">
  {#each sortReasons(A.reasons) as r (r.id)}
    <a class="as-rbtn" class:main={'main' in r && r.main} href="#/assist/{r.go}" onclick={() => pick(r.id)}>
      <Icon name={ICONS[r.id]} /><div><b>{at('rt_' + r.id)}</b><span>{at('rth_' + r.id)}</span></div>
    </a>
  {/each}
</div>
<h2 class="as-lbl5">{at('home_more')}</h2>
<div class="as-quick">
  <a href="#/assist/flow/missed">{at('nav_missed')}</a>
  <a href="#/assist/flow/hc">Happy Call</a>
  <a href="#/assist/p/model">{at('q_model')}</a>
  <a href="#/assist/p/close">{at('nav_close')}</a>
  <a href="#/assist/codes">{at('nav_codes')}</a>
  <a href="#/assist/p/day1">{at('q_day1')}</a>
</div>
<p class="as-hint">{at('home_foot', { phone: D.CRM.hotline, hours: D.CRM.hours })}</p>
