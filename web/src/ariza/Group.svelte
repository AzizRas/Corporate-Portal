<script lang="ts">
  import WideScroll from '../components/WideScroll.svelte';
  // Заявки одного регионального менеджера: его имя и телефон, ниже таблица. Одна и та же в «Открытых заявках» и в «Запчастях» региона.
  import Modal from '../components/Modal.svelte';
  import Icon from '../components/Icon.svelte';
  import Ask from './Ask.svelte';
  import Copy from './Copy.svelte';
  import EtaCard from './EtaCard.svelte';
  import { pin } from './motion';
  import { canAsk, dmy, etaFromRow, isPromised, longWait, many, onTop, partTitle, requests, st, t, waited, when } from './core.svelte';
  let { g, onshow, changed }: { g: { name: string; phone: string; regions: string; n: number; rows: any[] }; onshow: (r: any) => void; changed: () => void } = $props();
  let ask: any = $state(null), talk = $state('');
  // то же условие, что на сервере: прошло больше трёх календарных дней с приёма
  const mayAsk = (r: any) => canAsk() && !r.written && r.region_id && r.eta?.status !== 'pending' && (Date.parse(st.cur!.today) - Date.parse(r.received)) / 864e5 > 3;
  const talking = $derived(g.rows.find((r) => r.id === talk && r.eta));
  const late = (r: any) => Math.round((Date.parse(st.cur!.today) - Date.parse(r.eta.promisedDate)) / 864e5);
</script>

<section class="az-grp">
  <div class="az-group" use:pin={'--azg'}><b>{g.name}</b>{#if g.phone}&nbsp;<a href="tel:{g.phone.replace(/[^\d+]/g, '')}">{g.phone}</a>{/if}<span class="az-sub">{g.regions} · {requests(g.n)}</span></div>
  <WideScroll><table class="table az-table">
    <thead><tr><th>ID</th><th>{t('Статус', 'Status')}</th><th class="n">{t('Просрочка', 'Kechikdi')}</th><th>{t('Филиал', 'Filial')}</th><th>{t('Бренд', 'Brend')}</th><th>{t('Тип техники', 'Texnika turi')}</th><th>{t('Модель', 'Model')}</th><th>{t('Описание', 'Tavsif')}</th><th>{t('Запчасти', 'Zapchast')}</th>{#if canAsk()}<th>{t('Ответ рег. менеджера', 'Region menejer javobi')}</th>{/if}<th>{t('Принята', 'Qabul qilingan')}</th></tr></thead>
    <tbody>{#each g.rows as r (r.id)}<tr>
      <td><div class="az-nowrap"><Copy text={r.id} />{#if r.p0}&nbsp;<span class="az-pill p0">P0</span>{/if}</div></td>
      <td>{r.status}</td><td class="n az-nowrap">{#if r.late > 0}<span class="az-late">{r.late} {t('дн.', 'kun')}</span>{:else}<span class="muted">{r.written ? '—' : t('в срок', 'muddatida')}</span>{/if}</td>
      <td>{r.filial}</td><td>{r.brand}</td><td>{r.product}</td><td>{r.model}</td><td class="az-desc2">{r.description}</td>
      <td><div>{#each r.items as i, n (n)}<div><button class="az-link" onclick={() => onshow(r)}>{partTitle(i)}</button></div>{:else}<span class="muted">—</span>{/each}</div></td>
      {#if canAsk()}<td><div>{#if r.eta}<button class="az-link az-ans" onclick={() => (talk = r.id)}>
              {#if r.eta.status === 'answered'}<b class:az-late={late(r) > 0}>{dmy(r.eta.promisedDate)}</b>{#if late(r) > 0}&nbsp;<small class="az-late">{t(`просрочка ${late(r)} дн.`, `${late(r)} kun kechikdi`)}</small>{/if}{#if r.eta.replyNote}<span>{r.eta.replyNote}</span>{/if}<span class="az-sub">{[r.eta.manager, r.eta.answeredAt && when(r.eta.answeredAt)].filter(Boolean).join(', ')}</span>
              {:else}<span class:az-late={longWait(r.eta.requestedAt)}><Icon name="hourglass" inline /> {t(`ждёт ${waited(r.eta.requestedAt)}`, `${waited(r.eta.requestedAt)} kutmoqda`)}</span>{/if}
              {#if r.eta.moved}<span class="az-sub az-late">{t(`Срок переносили: ${r.eta.moved}`, `Muddat ${r.eta.moved} marta surildi`)}</span>{/if}{#if r.eta.comments?.length}<span class="az-sub"><Icon name="chat" inline /> {many(r.eta.comments.length, 'комментарий', 'комментария', 'комментариев', 'ta izoh')}</span>{/if}</button>{/if}
            {#if mayAsk(r)}<button class="btn sm" onclick={() => (ask = r)}>{r.eta && isPromised(r.eta) ? t('Попросить ускорить', 'Tezlashtirishni so‘rash') : t('Отправить запрос', 'So‘rov yuborish')}</button>{:else if !r.eta}<span class="muted">—</span>{/if}</div></td>{/if}
      <td class="az-nowrap">{dmy(r.received)}</td>
    </tr>{/each}</tbody></table></WideScroll></section>
{#if ask}<div use:onTop><Modal onclose={() => (ask = null)}><div class="row wrap mb-4"><h2 class="az-h">{t('Заявка', 'Ariza')} <Copy text={ask.id} /></h2><button class="btn sm az-end" onclick={() => (ask = null)}>{t('Закрыть', 'Yopish')}</button></div><p class="muted">{ask.filial} · {t(`просрочка ${ask.late} дн.`, `${ask.late} kun kechikdi`)}</p>{#if ask.description}<p>{ask.description}</p>{/if}<Ask id={ask.id} open speed={ask.eta && isPromised(ask.eta) ? ask.eta.answeredAt : null} done={() => { ask = null; changed(); }} /></Modal></div>{/if}
{#if talking}<div use:onTop><Modal wide onclose={() => (talk = '')}><EtaCard r={etaFromRow(talking)} {changed} /></Modal></div>{/if}