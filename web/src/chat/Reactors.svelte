<script lang="ts">
  // Кто отреагировал на сообщение (как в Telegram): вкладки «Все» и по каждой реакции, человек, время и его реакция; щелчок по человеку — карточка.
  import { untrack } from 'svelte';
  import { api } from '../lib/api';
  import { wt } from '../lib/w18n';
  import { fitMenu } from '../lib/fit';
  import { menuLock } from '../lib/menu-lock';
  import Avatar from '../components/Avatar.svelte';

  type Person = { user_id: number; name: string; avatar_v: number; emoji: string; at: string };
  let { id, x, y, start = null, stamp, when, onperson, onclose }: {
    id: number; x: number; y: number; start?: string | null;
    /** меняется вместе с реакциями сообщения — список перечитывается, пока окно открыто */ stamp: string;
    when: (iso: string) => string; onperson: (id: number) => void; onclose: () => void;
  } = $props();
  let people: Person[] = $state([]), ready = $state(false), failed = $state(false);
  let tab: string | null = $state(untrack(() => start));

  $effect(() => {
    void stamp; const mid = id; let off = false;
    api.get(`/api/chat/message/${mid}/reactions`).then((r) => { if (!off) { people = r.people; failed = false; } })
      .catch(() => { if (!off) failed = true; }).finally(() => { if (!off) ready = true; });
    return () => { off = true; };
  });
  const tabs = $derived([...people.reduce((m, p) => m.set(p.emoji, (m.get(p.emoji) ?? 0) + 1), new Map<string, number>())].sort((a, b) => b[1] - a[1]));
  const cur = $derived(tabs.length > 1 && tabs.some(([e]) => e === tab) ? tab : null);
  const shown = $derived(cur ? people.filter((p) => p.emoji === cur) : people);
</script>

<div class="rx-pop" role="dialog" tabindex="-1" aria-label={wt('ch_rx_who')} style:left="{x}px" style:top="{y}px" use:fitMenu use:menuLock={onclose}>
  {#if tabs.length > 1}
    <div class="rx-tabs" role="tablist">
      <button type="button" role="tab" aria-selected={!cur} class:on={!cur} onclick={() => (tab = null)}>{wt('ch_rx_all')} {people.length}</button>
      {#each tabs as [e, n] (e)}<button type="button" role="tab" aria-selected={cur === e} class:on={cur === e} onclick={() => (tab = e)}>{e} {n}</button>{/each}
    </div>
  {/if}
  <div class="rx-list">
    {#each shown as p (`${p.user_id}${p.emoji}`)}
      <button type="button" class="ch-read-person" onclick={(e) => { e.stopPropagation(); onperson(p.user_id); }}>
        <Avatar u={{ id: p.user_id, name: p.name, avatar_v: p.avatar_v }} size={34} /><span><b>{p.name}</b><small>{when(p.at)}</small></span><i class="rx-e">{p.emoji}</i>
      </button>
    {:else}<p>{!ready ? wt('ch_loading') : failed ? wt('ch_rx_err') : wt('ch_rx_none')}</p>{/each}
  </div>
</div>

<style>
  .rx-pop { position: fixed; z-index: 101; width: 290px; max-width: calc(100vw - 16px); max-height: min(380px, calc(100vh - 16px)); display: flex; flex-direction: column; padding: 6px; border: 1px solid var(--border); border-radius: 14px; background: var(--card); color: var(--text); box-shadow: 0 12px 35px rgba(0, 0, 0, .28); }
  .rx-tabs { flex: none; display: flex; gap: 4px; overflow-x: auto; padding: 2px 2px 6px; }
  .rx-tabs button { flex: none; border: 0; border-radius: 99px; padding: 5px 11px; background: none; color: var(--muted); font: inherit; font-size: 13px; font-weight: 600; cursor: pointer; }
  .rx-tabs button:hover { background: var(--card-2); }
  .rx-tabs button.on { background: color-mix(in srgb, var(--accent) 18%, transparent); color: var(--text); }
  .rx-list { min-height: 0; overflow-y: auto; overscroll-behavior: contain; }
  .rx-list p { margin: 12px 8px; color: var(--muted); font-size: 13px; }
  .rx-e { flex: none; font-style: normal; font-size: 19px; line-height: 1; }
</style>
