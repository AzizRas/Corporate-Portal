<script lang="ts">
  // «Заявки» в чатах (#/chat/ariza): оператор вводит телефон клиента или номер заявки, регион и менеджера находит портал. Запрос уходит карточкой в чат региона, ответ возвращается сюда.
  import './ariza.css';
  import { api } from '../lib/api';
  import { useLive } from '../lib/live.svelte';
  import { refreshAriza } from '../lib/notify.svelte';
  import ErrorState from '../components/ErrorState.svelte';
  import Icon from '../components/Icon.svelte';
  import Modal from '../components/Modal.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import Brand from './Brand.svelte';
  import Copy from './Copy.svelte';
  import EtaCard from './EtaCard.svelte';
  import Find from './Find.svelte';
  import { asksText, dmy, isBroken, loadState, regionName, st, t, waited } from './core.svelte';
  let { onback, onchanged }: { onback: () => void; onchanged: () => void } = $props();
  let data: Record<string, any[]> | null = $state(null), error: unknown = $state(null), open = $state(0), shown = $state(20);
  const load = async () => { try { if (!st.cur) await loadState(); data = await api.get('/api/ariza/eta?mine=1'); error = null; } catch (e) { if (!data) error = e; } };
  void load();
  useLive('ariza', (ev) => { if (ev.type !== 'akt') void load(); });
  const changed = () => { void load(); void refreshAriza(); onchanged(); };
  // сверху — где есть новости или ждут вас, затем ожидающие менеджера, затем отвеченные
  const rank = (r: any) => (r.unread || r.turn === 'reply' ? 0 : r.status === 'pending' ? 1 : 2);
  const mine = $derived(data ? [...data.pending, ...data.answered].sort((a, b) => rank(a) - rank(b)) : []);
  const target = $derived(open && data ? [...mine, ...data.closed].find((r) => r.id === open) : null);
  const late = isBroken;
</script>

<div class="av">
  <div class="ch-head"><button class="ch-ib ch-back" type="button" aria-label={t('Назад', 'Orqaga')} onclick={onback}><Icon name="back" /></button>
    <span class="ttl"><h3 class="ch-title">{t('Заявки', 'Arizalar')}</h3><span class="ch-subtitle">{t('Регион и менеджера портал найдёт сам', 'Hudud va menejerni portal o‘zi topadi')}</span></span></div>
  <div class="body">
    {#if error}<ErrorState {error} retry={load} />
    {:else if !data || !st.cur}<Skeleton card rows={5} />
    {:else}
      <section class="find"><Find {changed} center recent action={t('Найти', 'Topish')} /></section>
      <section class="mine" aria-label={t('Мои запросы', 'So‘rovlarim')}>
        <h3>{t('Мои запросы', 'So‘rovlarim')}</h3>
        {#each mine.slice(0, shown) as r (r.id)}
          <div class="it"><button type="button" class="go" aria-label={t(`Открыть запрос по заявке ${r.request}`, `Ariza ${r.request} so‘rovini ochish`)} onclick={() => (open = r.id)}></button>
            <span class="r1"><Copy text={r.request} />{#if r.unread}<em>{t('Новый ответ', 'Yangi javob')}</em>{/if}</span>
            <span class="bn"><Brand name={r.brand} /></span><small>{[r.product, regionName(r)].filter(Boolean).join(' · ')}</small>
            {#if r.turn === 'reply'}<span class="s warn"><Icon name="chat" inline />{t('Ждут вашего ответа', 'Sizdan javob kutilyapti')}</span>
            {:else if r.status === 'pending'}<span class="s warn"><Icon name="hourglass" inline />{t(`Ждём ответа ${waited(r.requestedAt)}`, `Javob kutilmoqda: ${waited(r.requestedAt)}`)}</span>{#if r.asks > 1}<small>{asksText(r.asks)}</small>{/if}
            {:else}<span class="s" class:bad={late(r)}><Icon name={late(r) ? 'hourglass' : 'check'} inline />{late(r) ? t('Срок прошёл', 'Muddat o‘tdi') : t('Срок', 'Muddat')}: {dmy(r.promisedDate)}</span>{/if}
          </div>
        {:else}<p class="muted">{t('Вы пока ничего не запрашивали. Найдите заявку по телефону клиента или номеру.', 'Hali so‘rov yubormagansiz. Arizani mijoz telefoni yoki raqami bo‘yicha toping.')}</p>{/each}
        {#if mine.length > shown}<button type="button" class="btn sm" onclick={() => (shown += 20)}>{t('Показать ещё', 'Yana ko‘rsatish')} ({mine.length - shown})</button>{/if}
      </section>
    {/if}
  </div>
</div>
{#if target}<Modal wide onclose={() => (open = 0)}><div class="row wrap mb-4"><h2 class="az-h">{t('Карточка запроса', 'So‘rov kartasi')}</h2><button class="btn sm az-end" onclick={() => (open = 0)}>{t('Закрыть', 'Yopish')}</button></div>{#key target.id}<EtaCard r={target} {changed} />{/key}</Modal>{/if}

<style>
  .av { flex: 1; display: flex; flex-direction: column; min-height: 0; }
  .ttl { display: flex; flex-direction: column; min-width: 0; }
  .body { flex: 1; min-height: 0; overflow-y: auto; padding: 18px 20px; display: flex; flex-wrap: wrap; align-items: flex-start; align-content: flex-start; gap: 20px; }
  .find { flex: 999 1 380px; min-width: 0; display: flex; flex-direction: column; gap: 14px; }
  .mine { flex: 1 1 230px; min-width: 0; display: flex; flex-direction: column; gap: 8px; }
  .mine h3 { margin: 0; font-size: 15px; }
  .it { position: relative; display: flex; flex-direction: column; gap: 5px; width: 100%; padding: 11px 13px; text-align: left; border: 1px solid var(--border); border-radius: 14px; background: var(--card-2); color: inherit; font: inherit; font-size: 14px; }
  .go { position: absolute; inset: 0; border: 0; border-radius: inherit; background: none; cursor: pointer; } .it :global(.az-copy) { position: relative; z-index: 1; } .bn { font-size: 13.5px; }
  .it:hover { border-color: var(--accent); }
  .it small { color: var(--muted); font-size: 12.5px; }
  .r1 { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 4px 8px; }
  .r1 em { font-style: normal; font-size: 12px; font-weight: 700; padding: 1px 9px; border-radius: 99px; background: var(--accent); color: var(--grad-ink); }
  .s { display: flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 700; color: var(--success); } .s.warn { color: var(--warning); } .s.bad { color: var(--danger); }
</style>
