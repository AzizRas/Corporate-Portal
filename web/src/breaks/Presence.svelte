<script lang="ts">
  // «На работе / ушёл» и кнопка отметки. Место проверяет сервер: в сети офиса — одно нажатие, иначе — страница отметки (геолокация, QR, селфи).
  import { api } from '../lib/api';
  import { confirmBox } from '../lib/dialog.svelte';
  import { fmtTime } from '../lib/format';
  import { go } from '../lib/state.svelte';
  import { bt, markErr } from './b18n';
  import { openOf } from './core';
  import EarlyLeave from '../components/EarlyLeave.svelte';
  import { markText, needReason } from '../components/mark18n';
  let { d, onchange }: { d: any; onchange: () => unknown } = $props();
  let busy = $state(false), msg = $state(''), leave: any = $state(null), now = $state(0);
  const st = $derived(d.presence?.state as 'in' | 'out' | 'no' | undefined);
  async function mark() {
    if (!d.one_tap) { go('/att'); return; }
    const kind = st === 'in' ? 'out' : 'in';
    if (kind === 'out') {
      // до конца смены уход просит причину; что уже разрешено — знает сервер
      busy = true; const s = await api.get('/api/attendance/state').catch(() => null); busy = false;
      if (s) { now = Date.parse(s.server_time); if (needReason(s, now)) { leave = s; return; } }
      if (!(await confirmBox(bt('askLeave'), { ok: bt('leave') }))) return;
    }
    const e = await send({ kind }); if (e) msg = e;
  }
  async function send(body: object): Promise<string | void> {
    busy = true; msg = ''; let bad: string | undefined;
    try { await api.post('/api/attendance/mark', body); leave = null; } catch (e: any) { bad = markText(e?.code) ?? markErr(e); }
    await onchange(); busy = false;
    return bad;
  }
</script>

{#if st}
  <div class="ps {st}"><i></i><span>{bt(st === 'in' ? 'here' : st === 'out' ? 'goneAt' : 'notCame')}{#if d.presence.at}&nbsp;<b>{fmtTime(d.presence.at)}</b>{/if}</span>
    {#if !openOf(d.items)}<button class="btn sm" class:grad={st !== 'in'} disabled={busy} onclick={mark}>{bt(st === 'in' ? 'leave' : 'came')}</button>{/if}</div>
  {#if msg}<p class="bad" role="alert">{msg}</p>{/if}
  {#if st !== 'in'}<p class="muted small">{bt('needIn')} {bt('onlyOffice')}</p>{/if}
{/if}
{#if leave}<EarlyLeave d={leave} {now} onclose={() => (leave = null)} onsend={(v) => send({ kind: 'out', early: v })} />{/if}

<style>
  .ps { display: flex; align-items: center; gap: 10px; padding: 10px 12px; margin-bottom: 12px; border-radius: 12px; background: var(--card-2); }
  .ps span { flex: 1; min-width: 0; } .ps b { font-variant-numeric: tabular-nums; }
  i { flex: none; width: 11px; height: 11px; border-radius: 50%; border: 2px solid var(--muted); } .in i { border-color: var(--good); background: var(--good); }
  p { margin: 0 0 10px; } .bad { color: var(--bad); }
</style>
