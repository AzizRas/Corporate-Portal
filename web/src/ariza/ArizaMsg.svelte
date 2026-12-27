<script lang="ts">
  // Заявка, которой поделились в чате. Данных в сообщении нет: карточку каждый раз отдаёт сервер, поэтому статус и срок всегда нынешние.
  import { api, ApiError } from '../lib/api';
  import { useLive } from '../lib/live.svelte';
  import Icon from '../components/Icon.svelte';
  import { dmy, t } from './core.svelte';
  let { id, request, onopen }: { id: number; request: string; onopen: (request: string) => void } = $props();
  let c: any = $state(null), gone = $state(false), timer: ReturnType<typeof setTimeout> | undefined;
  const load = async () => { try { c = await api.get(`/api/chat/message/${id}/ariza`); gone = false; } catch (e) { if (e instanceof ApiError && !c) gone = true; } };
  // карточек в ленте может быть много: события собираются в одно обновление
  const soon = () => { clearTimeout(timer); timer = setTimeout(load, 300 + Math.random() * 700); };
  $effect(() => { void id; void load(); return () => clearTimeout(timer); });
  useLive('ariza', (ev) => { if (ev.type !== 'akt') soon(); });
  useLive('ariza_card', soon);
  const line = $derived(!c ? '' : c.state === 'closed' ? t('Заявка закрыта', 'Ariza yopilgan') : c.state === 'wait' ? t('Ждём срок от менеджера', 'Menejerdan muddat kutilmoqda')
    : c.state === 'broken' ? `${t(`Обещали ${dmy(c.date)}, срок прошёл`, `${dmy(c.date)} va’da qilingan, muddat o‘tdi`)}${c.broken > 1 ? ` · ${t(`${c.broken}-й раз`, `${c.broken}-marta`)}` : ''}`
    : c.state === 'promised' ? `${t('Срок', 'Muddat')}: ${dmy(c.date)}` : t('Срок не запрашивали', 'Muddat so‘ralmagan'));
</script>

{#snippet inner()}
  <span class="h"><Icon name="request" inline /><b>{t('Заявка', 'Ariza')} {request}</b>{#if c}<small>{c.status}</small>{/if}</span>
  {#if c}<span>{[c.brand, c.product].filter(Boolean).join(' · ')}</span><small>{c.filial} · {t(`принята ${dmy(c.received)}`, `qabul qilingan ${dmy(c.received)}`)}</small>
    <span class="s s-{c.state}"><Icon name={c.state === 'closed' ? 'lock' : c.state === 'promised' ? 'check' : 'hourglass'} inline />{line}</span>
  {:else}<small>{gone ? t('Карточка недоступна', 'Karta mavjud emas') : t('Загружаем…', 'Yuklanmoqda…')}</small>{/if}
{/snippet}
{#if c?.full}<button type="button" class="am" onclick={() => onopen(request)}>{@render inner()}</button>{:else}<div class="am">{@render inner()}</div>{/if}

<style>
  .am { display: flex; flex-direction: column; gap: 4px; width: min(300px, 100%); margin: 2px 0 6px; padding: 10px 12px; text-align: left; border: 1px solid var(--border); border-radius: 12px; background: var(--card); color: var(--text); font: inherit; font-size: 14px; }
  button.am { cursor: pointer; } button.am:hover { border-color: var(--accent); }
  .h { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; } .h small { margin-left: auto; }
  small { color: var(--muted); font-size: 12.5px; }
  .s { display: flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 700; color: var(--muted); }
  .s-promised { color: var(--success); } .s-wait { color: var(--warning); } .s-broken { color: var(--danger); }
</style>
