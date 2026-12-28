<script lang="ts">
  // Окно «Подробнее» поверх чата: данные заявки, менеджер, история сроков и обращений, все комментарии, запчасти (если сервер их отдал).
  import './ariza.css';
  import { api } from '../lib/api';
  import { useLive } from '../lib/live.svelte';
  import ErrorState from '../components/ErrorState.svelte';
  import Icon from '../components/Icon.svelte';
  import Modal from '../components/Modal.svelte';
  import Shots from './Shots.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import Ask from './Ask.svelte';
  import Brand from './Brand.svelte';
  import Copy from './Copy.svelte';
  import EtaCard from './EtaCard.svelte';
  import Opinion from './Opinion.svelte';
  import OpinionCard from './OpinionCard.svelte';
  import Who from './Who.svelte';
  import ShareDialog from './ShareDialog.svelte';
  import { aktStatus, asksText, catName, dmy, etaFromRow, isBroken, isPromised, loadState, partStatus, partTitle, photoUrl, place, roleShort, stale, t, weekday, when } from './core.svelte';
  let { id, onclose, changed = () => {}, onuser, known }: { /** профиль по нажатию на имя */ onuser?: (id: number) => void; /** у бывших сотрудников профиля нет */ known?: (id: number) => boolean; id: string; onclose: () => void; changed?: () => void } = $props();
  let r: any = $state(null), error: unknown = $state(null), sharing = $state(false);
  const load = async () => { try { if (stale()) await loadState(); r = await api.get(`/api/ariza/requests/${id}/details`); error = null; } catch (e) { if (!r) error = e; } };
  void load();
  useLive('ariza', () => void load());
  const done = () => { void load(); changed(); };
  const eta = $derived(r?.eta ? etaFromRow(r) : null);
  const canRepeat = $derived(r?.open && r.canAsk && r.manager && (eta ? eta.status === 'pending' || isBroken(eta) : r.overdue));
  /** Названные даты и обращения — одной лентой по времени. */
  const story = $derived(!r ? [] : [...r.asks.map((x: any) => ({ ...x, k: `a${x.id}`, ask: true })), ...r.promises.map((x: any) => ({ ...x, k: `p${x.id}` }))].sort((a, b) => Date.parse(a.at) - Date.parse(b.at)));
  /** Комментарии текущего запроса показывает сама карточка; здесь — из прежних запросов. */
  const older = $derived(!r ? [] : r.comments.filter((c: any) => c.etaId !== r.eta?.id));
</script>

<Modal wide onclose={() => { if (!sharing) onclose(); }}>
  <div class="row wrap mb-4"><h2 class="az-h">{t('Заявка', 'Ariza')} <Copy text={id} /></h2>
    <button type="button" class="btn sm az-end" onclick={() => (sharing = true)}><Icon name="forward" inline /> {t('Поделиться', 'Ulashish')}</button><button type="button" class="btn sm" onclick={onclose}>{t('Закрыть', 'Yopish')}</button></div>
  {#if error}<ErrorState {error} retry={load} />
  {:else if !r}<Skeleton rows={6} />
  {:else}
    <div class="stack">
      <div class="row wrap"><span class="az-pill">{r.status}</span>{#if r.p0}<span class="az-pill p0">P0</span>{/if}{#if r.open && r.asks.length > 1}<span class="az-pill warn">{asksText(r.asks.length)}</span>{/if}{#if r.closed}<span class="muted small">{t(`закрыта ${dmy(r.closed)}`, `yopilgan ${dmy(r.closed)}`)}</span>{/if}</div>
      <p class="row wrap"><Brand name={r.brand} />{#each [r.product, r.model].filter(Boolean) as x (x)}<span class="muted" aria-hidden="true">|</span>{x}{/each}</p>
      {#if r.description}<p>{r.description}</p>{/if}
      <p class="muted">{[r.region && place(r.region), r.filial, t(`принята ${dmy(r.received)}`, `qabul qilingan ${dmy(r.received)}`)].filter(Boolean).join(' · ')}</p>
      <p>{t('Региональный менеджер', 'Region menejer')}: {#if r.manager}<b><Who id={r.managerId} name={r.manager} {onuser} {known} /></b>{#if r.phone}&nbsp;<a href="tel:{r.phone.replace(/[^\d+]/g, '')}">{r.phone}</a>{/if}{:else}{t('не назначен', 'biriktirilmagan')}{/if}</p>
      {#if eta}{#key eta.id}<EtaCard bare r={eta} changed={done} {onuser} {known} />{/key}{/if}
      {#if canRepeat}<Ask {id} repeat={!!eta} {done} />{:else if r.open && r.canAsk && r.manager && eta && isPromised(eta)}<Ask {id} speed={eta.answeredAt} {done} />{/if}
      {#if r.canRate || r.opinions.length}<section class="stack"><h3>{t('Мнение клиента', 'Mijoz fikri')}</h3>
        {#each r.opinions as o (o.id)}<OpinionCard bare {o} changed={done} {onuser} {known} />{/each}
        {#if r.canRate}<Opinion {id} again={r.opinions.length > 0} {done} />{/if}</section>{/if}

      {#if story.length}<section class="stack"><h3>{t('История сроков', 'Muddat tarixi')}</h3>
        <ol class="st">{#each story as x (x.k)}<li class:bad={x.broken}><time>{when(x.at)}</time><span>{#if x.ask}<b><Who id={x.userId} name={x.by} {onuser} {known} /></b> {t('спрашивает', 'so‘radi')}: {catName(x.category)}{:else}<b><Who id={x.userId} name={x.by} {onuser} {known} /></b> {t('назвал срок', 'muddat berdi')}: <b>{dmy(x.date)}</b>, {weekday(x.date)}{#if x.broken}{' · '}<em>{t('нарушено', 'buzilgan')}</em>{/if}{/if}{#if x.note}<br />{x.note}{/if}</span></li>{/each}</ol></section>{/if}
      {#if older.length}<section class="stack"><h3>{t('Комментарии прежних запросов', 'Oldingi so‘rovlar izohlari')}</h3>
        {#each older as c (c.id)}<p class="az-quote"><span class="az-sub"><b><Who id={c.userId} name={c.author} {onuser} {known} /></b>{#if c.role}{' · '}{roleShort(c.role)}{/if} · {when(c.at)}</span>{c.text}</p>{/each}</section>{/if}
      {#if r.parts}<section class="stack"><h3>{t('Запчасти', 'Zapchastlar')}</h3>
        {#each r.parts as p (p.id)}<div class="pt"><b>{partTitle(p)}</b>{#if p.kind === 'part'}<span class="az-pill">{partStatus(p.status)}</span>{/if}{#if p.aktStatus}<span class="az-pill">{t('АКТ', 'AKT')}: {aktStatus(p.aktStatus)}</span>{/if}{#if p.reason || p.note}<small class="muted">{[p.reason, p.note].filter(Boolean).join(' · ')}</small>{/if}
          {#if p.photos.length}<Shots urls={p.photos.map((f) => photoUrl(f.file))} />{/if}</div>
        {:else}<p class="muted">{t('Запчасти не запрашивали.', 'Zapchast so‘ralmagan.')}</p>{/each}</section>{/if}
    </div>
  {/if}
</Modal>
{#if sharing}<ShareDialog {id} onclose={() => (sharing = false)} />{/if}

<style>
  .st { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 10px; }
  .st li { display: flex; gap: 12px; padding-left: 10px; border-left: 3px solid var(--border); overflow-wrap: anywhere; } .st li.bad { border-color: var(--danger); }
  .st time { flex: 0 0 96px; color: var(--muted); font-size: 13px; } .st em { font-style: normal; font-weight: 700; color: var(--danger); }
  .pt { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; }
</style>
