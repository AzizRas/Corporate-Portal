<script lang="ts">
  // Карточки уведомлений: выезжают справа, уходят вправо, остальные плавно занимают место (правила показа — lib/alerts.svelte.ts).
  import { flip } from 'svelte/animate';
  import { cubicIn, cubicOut } from 'svelte/easing';
  import { app, go } from '../lib/state.svelte';
  import { answerOffer, closeAll, closeToast, hold, toasts, type Toast } from '../lib/alerts.svelte';
  import Avatar from './Avatar.svelte';
  import Icon from './Icon.svelte';

  const uz = $derived(app.lang === 'uz');
  const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  let drag = $state({ key: '', dx: 0 }), from: { x: number; y: number } | null = null, moved = false;

  let root: HTMLElement | undefined = $state();
  const mouse = matchMedia('(hover: hover)').matches;   // на телефоне :hover «залипает» после касания
  $effect(() => { hold.on = () => !!from || !!root && ((mouse && root.matches(':hover')) || !!root.querySelector(':focus-visible')); return () => { hold.on = () => false; }; });

  function slide(el: HTMLElement, { duration, easing }: { duration: number; easing: (t: number) => number }) {
    if (calm()) return { duration: 120, css: (t: number) => `opacity:${t}` };
    // уход начинается с места, куда карточку уже сдвинули пальцем; запас — отступ от края и тень
    const start = new DOMMatrix(getComputedStyle(el).transform).m41, far = el.offsetWidth + 48;
    return { duration, easing, css: (t: number) => `transform:translateX(${start + (far - start) * (1 - t)}px);opacity:${Math.min(1, t * 2.5)}` };
  }
  const shift = (el: Element, r: { from: DOMRect; to: DOMRect }) => flip(el, r, { duration: calm() ? 0 : 300, easing: cubicOut });

  function open(x: Toast) {
    if (moved) { moved = false; return; }
    if (x.offer) return;
    closeToast(x.key);
    if (x.link) go(x.link.replace(/^#/, ''));
  }
  function down(e: PointerEvent, x: Toast) { moved = false; if (e.pointerType === 'mouse') return; from = { x: e.clientX, y: e.clientY }; drag = { key: x.key, dx: 0 }; }
  function move(e: PointerEvent) {
    if (!from) return;
    const dx = Math.max(0, e.clientX - from.x);
    if (!moved && dx > 8) { moved = true; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); }
    if (moved) drag.dx = dx;
  }
  function up() {
    if (!from) return;
    from = null;
    if (drag.dx > 80) closeToast(drag.key); else drag = { key: '', dx: 0 };
  }
</script>

<div class="ts" role="status" aria-live="polite" bind:this={root}>
  {#each toasts.list as x (x.key)}
    <div class="tc" class:men={x.mention} class:drag={drag.key === x.key && drag.dx > 0} style:--dx="{drag.key === x.key ? drag.dx : 0}px"
      animate:shift in:slide={{ duration: 350, easing: cubicOut }} out:slide={{ duration: 250, easing: cubicIn }}
      role="presentation" onpointerdown={(e) => down(e, x)} onpointermove={move} onpointerup={up} onpointercancel={up}>
      <button type="button" class="tm" class:flat={!x.link} onclick={() => open(x)}>
        {#if x.photo}<img class="tp" src={x.photo} alt="" />
        {:else if x.author}<Avatar u={x.author} size={40} />
        {:else if x.icon}<i class="ti"><Icon name={x.icon} inline /></i>{/if}
        <span class="tt">
          <b>{x.title}</b>
          {#if x.body}<span class="tb">{x.body}</span>{/if}
          {#if (x.n ?? 1) > 1}<span class="tn">{uz ? `${x.n} ta yangi xabar` : `Новых сообщений: ${x.n}`}</span>{/if}
        </span>
      </button>
      {#if x.offer}
        <div class="ta"><button type="button" class="btn sm grad" onclick={() => answerOffer(true)}>{uz ? 'Yoqish' : 'Включить'}</button>
          <button type="button" class="btn sm" onclick={() => answerOffer(false)}>{uz ? 'Kerak emas' : 'Не нужно'}</button></div>
      {/if}
      <button type="button" class="tx" aria-label={uz ? 'Yopish' : 'Закрыть'} onclick={() => (x.offer ? answerOffer(false) : closeToast(x.key))}><Icon name="close" inline /></button>
    </div>
  {/each}
  {#if toasts.more}
    <button type="button" class="more" in:slide={{ duration: 300, easing: cubicOut }} out:slide={{ duration: 200, easing: cubicIn }}
      onclick={() => { closeAll(); go('/chat'); }}>{uz ? `Yana ${toasts.more} ta xabar` : `Ещё сообщений: ${toasts.more}`}</button>
  {/if}
</div>

<style>
  .ts { position: fixed; z-index: 80; top: 18px; right: 18px; width: min(380px, calc(100vw - 24px)); display: flex; flex-direction: column; gap: 10px; pointer-events: none; }
  .tc { position: relative; pointer-events: auto; background: var(--card); color: var(--text); border: 1px solid var(--border); border-radius: 16px;
    box-shadow: 0 12px 36px rgba(15, 18, 40, .2); transform: translateX(var(--dx)); transition: transform .2s var(--ease-out); touch-action: pan-y; }
  .tc.drag { transition: none; }
  .tc.men { border-left: 3px solid var(--accent); }
  .tm { display: flex; align-items: flex-start; gap: 12px; width: 100%; padding: 14px 44px 14px 14px; border: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; border-radius: inherit; }
  .tm.flat { cursor: default; }
  .tp { width: 40px; height: 40px; border-radius: 50%; object-fit: cover; flex: none; }
  .ti { width: 40px; height: 40px; border-radius: 50%; display: grid; place-items: center; flex: none; font-size: 20px; color: var(--accent); background: color-mix(in srgb, var(--accent) 14%, transparent); }
  .tt { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 2px; align-self: center; }
  .tt b { font-size: 14.5px; line-height: 1.3; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow-wrap: anywhere; }
  .tb { font-size: 14px; line-height: 1.4; color: var(--muted); overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow-wrap: anywhere; }
  .tn { font-size: 12.5px; font-weight: 700; color: var(--accent); }
  .tx { position: absolute; top: 8px; right: 8px; width: 30px; height: 30px; display: grid; place-items: center; border: 0; border-radius: 50%; background: none; color: var(--muted); cursor: pointer; font-size: 15px; }
  .tx:hover { background: color-mix(in srgb, var(--text) 8%, transparent); color: var(--text); }
  .ta { display: flex; gap: 8px; padding: 0 14px 14px 66px; }
  .more { pointer-events: auto; align-self: flex-end; padding: 7px 14px; border: 1px solid var(--border); border-radius: 999px; background: var(--card); color: var(--accent); font: inherit; font-size: 13px; font-weight: 700; cursor: pointer; box-shadow: 0 6px 18px rgba(15, 18, 40, .16); }
  @media (max-width: 880px) { .ts { top: calc(10px + env(safe-area-inset-top)); right: 12px; } }
</style>
