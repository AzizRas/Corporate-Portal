<script lang="ts">
  // Мнение клиента о закрытой заявке. В чате региона и в «Запросах срока» — недовольство, на которое менеджер отвечает прямо здесь.
  import './ariza.css';
  import { api } from '../lib/api';
  import Icon from '../components/Icon.svelte';
  import Brand from './Brand.svelte';
  import Copy from './Copy.svelte';
  import Who from './Who.svelte';
  import { errText, isManager, regionName, t, toast, viewOnly, when } from './core.svelte';
  let { o, changed, onopen, onuser, known, bare = false }: { o: any; changed: () => void; onopen?: (id: string) => void; onuser?: (id: number) => void; known?: (id: number) => boolean; /** внутри карточки заявки: номер и товар уже видны */ bare?: boolean } = $props();
  let text = $state(''), msg = $state(''), busy = $state(false);
  async function send(e: Event) {
    e.preventDefault();
    if (viewOnly() || busy || !text.trim()) return;
    busy = true; msg = '';
    try { await api.put(`/api/ariza/opinions/${o.id}`, { text }); text = ''; toast(t('Ответ отправлен', 'Javob yuborildi')); changed(); }
    catch (x) { msg = errText(x); } finally { busy = false; }
  }
</script>

<article class="op" class:bad={!o.happy} class:bare>
  <header><b class="s" class:bad={!o.happy}>{o.happy ? t('Клиент доволен', 'Mijoz rozi') : t('Клиент недоволен', 'Mijoz norozi')}</b><small>{when(o.at)}</small></header>
  {#if !bare}<div class="row wrap"><b>{t('Заявка', 'Ariza')} <Copy text={o.request} /></b><Brand name={o.brand} /><small>{[o.product, regionName(o), o.filial].filter(Boolean).join(' · ')}</small></div>{/if}
  {#if o.note}<p>{o.note}</p>{/if}
  {#if o.by}<small><Who id={o.userId} name={o.by} {onuser} {known} /></small>{/if}
  {#if o.reply}<p class="az-quote"><span class="az-sub"><b><Who id={o.replierId} name={o.repliedBy ?? ''} {onuser} {known} /></b> · {when(o.repliedAt)}</span>{o.reply}</p>
  {:else if o.waiting && isManager()}<form class="az-line az-ask" onsubmit={send}><input bind:value={text} maxlength="200" placeholder={t('Что сделано, без номера телефона', 'Nima qilindi, telefon raqamsiz')} aria-label={t('Ответ', 'Javob')} /><button class="btn grad" disabled={busy || !text.trim()}>{t('Ответить', 'Javob berish')}</button></form>
  {:else if o.waiting}<small class="wait"><Icon name="hourglass" inline />{t('Ждём ответа менеджера', 'Menejer javobi kutilmoqda')}</small>{/if}
  {#if onopen}<button type="button" class="az-link more" onclick={() => onopen(o.request)}>{t('Подробнее о заявке', 'Ariza haqida batafsil')}</button>{/if}
  {#if msg}<p class="alert" role="alert">{msg}</p>{/if}
</article>

<style>
  .op { width: min(520px, 100%); display: flex; flex-direction: column; gap: 8px; padding: 12px 14px; border: 1px solid var(--border); border-radius: 14px; background: var(--card-2); font-size: 14px; }
  .op.bad { border-color: color-mix(in srgb, var(--danger) 60%, var(--border)); } .op.bare { width: 100%; }
  .op p { margin: 0; overflow-wrap: anywhere; }
  header { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 4px 12px; }
  .s { color: var(--success); } .s.bad { color: var(--danger); }
  small { color: var(--muted); font-size: 12.5px; } .wait { display: flex; align-items: center; gap: 6px; font-weight: 700; color: var(--warning); }
  .more { align-self: flex-start; font-size: 13px; }
</style>
