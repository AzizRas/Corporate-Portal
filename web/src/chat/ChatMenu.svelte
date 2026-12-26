<script lang="ts">
  // Меню «⋮» в шапке чата, как в Telegram: уведомления (на время или навсегда), информация, медиа, закреплённые,
  // выбор сообщений, очистка истории у себя, выход из группы.
  import { wt } from '../lib/w18n';
  import { app } from '../lib/state.svelte';
  import { fmtDayTime } from '../lib/format';
  import Icon from '../components/Icon.svelte';
  import { fitMenu } from '../lib/fit';
  import { menuLock } from '../lib/menu-lock';

  type Act = 'mute' | 'unmute' | 'info' | 'media' | 'pins' | 'select' | 'clear' | 'leave';
  let { cur, hasPins, onact }: { cur: any; hasPins: boolean; onact: (a: Act, sec?: number) => void } = $props();
  let open = $state(false), sub = $state(false), root: HTMLElement | undefined = $state();
  const MUTES: [string, number][] = [['ch_mute_1h', 3600], ['ch_mute_8h', 8 * 3600], ['ch_mute_1d', 86400], ['ch_mute_7d', 7 * 86400]];
  const untilText = $derived(cur?.muted_until ? fmtDayTime(cur.muted_until) : '');
  function act(a: Act, sec?: number) { open = false; sub = false; onact(a, sec); }
</script>

<svelte:window onclick={(e) => { if (open && root && !root.contains(e.target as Node)) { open = false; sub = false; } }} onkeydown={(e) => { if (e.key === 'Escape') { open = false; sub = false; } }} />
<div class="cm" bind:this={root}>
  <button class="ch-ib" type="button" title={wt('ch_more')} aria-label={wt('ch_more')} aria-haspopup="menu" aria-expanded={open} onclick={() => { open = !open; sub = false; }}><Icon name="dots-v" /></button>
  {#if open}
    <div class="cm-menu" role="menu" use:fitMenu use:menuLock={() => { open = false; sub = false; }}>
      <div class="cm-subwrap" role="none" onmouseenter={() => (sub = true)} onmouseleave={() => (sub = false)}>
        <button type="button" role="menuitem" aria-haspopup="menu" aria-expanded={sub} onclick={() => (sub = !sub)}>
          <Icon name={cur?.muted ? 'mute' : 'bell'} /><span>{cur?.muted ? (untilText ? wt('ch_muted_until', { t: untilText }) : wt('ch_muted_forever')) : wt('ch_notifications')}</span><Icon name="chev" />
        </button>
        {#if sub}
          <div class="cm-menu cm-sub" role="menu" use:fitMenu>
            {#if cur?.muted}<button type="button" role="menuitem" onclick={() => act('unmute')}><Icon name="bell" /><span>{wt('ch_unmute')}</span></button>
            {:else}
              {#each MUTES as [k, sec]}<button type="button" role="menuitem" onclick={() => act('mute', sec)}><Icon name="mute" /><span>{wt(k)}</span></button>{/each}
              <button type="button" role="menuitem" class="danger" onclick={() => act('mute')}><Icon name="mute" /><span>{wt('ch_mute_forever')}</span></button>
            {/if}
          </div>
        {/if}
      </div>
      <hr />
      <button type="button" role="menuitem" onclick={() => act('info')}><Icon name={cur?.kind === 'dm' && cur.peer?.id != null ? 'user' : 'info'} /><span>{cur?.kind === 'dm' && cur.peer?.id != null ? wt('ch_view_profile') : wt('ch_chat_info')}</span></button>
      <button type="button" role="menuitem" onclick={() => act('media')}><Icon name="image" /><span>{wt('ch_media_title')}</span></button>
      {#if hasPins}<button type="button" role="menuitem" onclick={() => act('pins')}><Icon name="pin" /><span>{wt('ch_pins')}</span></button>{/if}
      <button type="button" role="menuitem" onclick={() => act('select')}><Icon name="check" /><span>{wt('ch_select_msgs')}</span></button>
      <button type="button" role="menuitem" onclick={() => act('clear')}><Icon name="archive" /><span>{wt('ch_clear')}</span></button>
      {#if cur?.kind === 'group' || cur?.kind === 'channel'}<button type="button" role="menuitem" class="danger" onclick={() => act('leave')}><Icon name="logout" /><span>{cur.kind === 'channel' ? wt('ch_leave_channel') : wt('ch_leave')}</span></button>
      {:else if cur?.kind === 'dm'}<button type="button" role="menuitem" class="danger" onclick={() => act('leave')}><Icon name="close" /><span>{wt('ch_delete_chat')}</span></button>{/if}
    </div>
  {/if}
</div>

<style>
  .cm { position: relative; }
  .cm-menu { position: absolute; right: 0; top: calc(100% + 6px); z-index: 60; min-width: 250px; padding: 6px; background: var(--card); color: var(--text); border: 1px solid var(--border); border-radius: 12px; box-shadow: 0 14px 40px rgba(0,0,0,.35); display: flex; flex-direction: column; }
  .cm-sub { right: calc(100% + 4px); top: -6px; min-width: 210px; }
  .cm-subwrap { position: relative; }
  .cm-menu button { display: flex; align-items: center; gap: 14px; width: 100%; padding: 9px 12px; border: 0; border-radius: 8px; background: none; color: inherit; font: inherit; font-size: 14px; text-align: left; cursor: pointer; }
  .cm-menu button span { flex: 1; }
  .cm-menu button:hover { background: var(--card-2); }
  .cm-menu button.danger { color: var(--bad); }
  .cm-menu :global(svg) { width: 19px; height: 19px; flex: none; stroke: currentColor; fill: none; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; color: var(--muted); }
  .cm-menu button.danger :global(svg) { color: var(--bad); }
  hr { border: 0; border-top: 1px solid var(--border); margin: 4px 0; }
  @media (max-width: 600px) { .cm-sub { right: 0; top: 100%; } }
</style>
