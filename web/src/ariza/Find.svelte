<script lang="ts">
  // Поиск одной заявки по номеру или телефону клиента: статус, срок и вопрос менеджеру. Телефон уходит в теле запроса и нигде не сохраняется.
  import { api } from '../lib/api';
  import Ask from './Ask.svelte';
  import Copy from './Copy.svelte';
  import EtaCard from './EtaCard.svelte';
  import { dmy, errText, etaFromRow, st, t } from './core.svelte';
  let { changed, center = false }: { changed: () => void; center?: boolean } = $props();
  let v = $state(''), rows: any[] | null = $state(null), total = $state(0), msg = $state(''), busy = $state(false);
  const digits = $derived(v.replace(/\D/g, ''));
  async function find() {
    if (!digits) return;
    busy = true; msg = '';
    try {
      if (digits.length >= 9) { const r = await api.post('/api/ariza/by-phone', { phone: v }); rows = r.rows; total = r.total; }
      else { rows = [await api.get(`/api/ariza/requests/${digits}`)]; total = 1; }
    } catch (e) { rows = null; msg = errText(e); } finally { busy = false; }
  }
</script>

<section class="card stack az-find" class:center>
  <form class="az-line" onsubmit={(e) => { e.preventDefault(); void find(); }}>
    <input type="search" inputmode="tel" bind:value={v} placeholder={st.cur!.phone ? t('Номер заявки или телефон клиента', 'Ariza ID yoki mijoz raqami') : t('Номер заявки', 'Ariza ID')} aria-label={t('Найти заявку', 'Arizani topish')} />
    <button class="btn grad" disabled={busy || !digits}>{t('Дата закрытия', 'Yopilish sanasi')}</button></form>
  {#if msg}<p class="alert" role="alert">{msg}</p>{/if}
  {#each rows ?? [] as r (r.id)}
    <div class="az-part">
      <div class="row wrap"><Copy text={r.id} /><span class="az-pill">{r.status}</span>{#if r.p0}<span class="az-pill bad">P0</span>{/if}{#if r.overdue}<span class="az-pill bad">{t('Срок прошёл', 'Muddati o‘tgan')}</span>{/if}</div>
      <p class="muted">{[r.brand, r.product].filter(Boolean).join(' · ')} — {r.filial}{#if r.region}, {r.region}{/if} · {t('принята', 'qabul qilingan')} {dmy(r.received)}{#if r.manager}{' · '}{t('менеджер', 'menejer')}: {r.manager}{/if}</p>
      {#if r.eta?.status === 'answered'}<p>{t('Менеджер обещал', 'Menejer va’da qilgan')}: <b>{dmy(r.eta.promisedDate)}</b>{#if r.eta.replyNote} — {r.eta.replyNote}{/if}</p>
      {:else if r.eta}<p>{t('Скажите клиенту: уточняем срок у регионального менеджера и сообщим, как только он ответит.', 'Mijozga ayting: region menejerdan muddatni aniqlayapmiz, javob kelishi bilan xabar beramiz.')}</p>
      {:else if r.open && !r.overdue && r.estimate}<p>{t('Ориентировочно до', 'Taxminan')} <b>{dmy(r.estimate.date)}</b>{t('', ' gacha')}</p>{/if}
      {#if r.eta}<EtaCard r={etaFromRow(r)} changed={() => { void find(); changed(); }} />{/if}
      {#if r.overdue && r.canAsk && (!r.eta || (r.eta.status === 'answered' && r.eta.promisedDate < st.cur!.today)) && !st.cur!.readOnly}<Ask id={r.id} done={() => { void find(); changed(); }} />{/if}
    </div>
  {/each}
  {#if rows && total > rows.length}<p class="muted small">{t('Показаны последние', 'Oxirgilari ko‘rsatildi')}: {rows.length} / {total}</p>{/if}
</section>
