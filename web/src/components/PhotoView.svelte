<script lang="ts">
  // Фото профиля или группы во весь экран, как в Telegram. Закрывается щелчком, крестиком и Esc.
  let { src, name, close, onclose }: { src: string; name: string; /** подпись крестика */ close: string; onclose: () => void } = $props();
  let box: HTMLDialogElement | undefined = $state(), side = $state(0);
  $effect(() => { if (box && !box.open) box.showModal(); });
</script>

<!-- Esc закрывает только фото: карточка под ним остаётся -->
<dialog class="phv" bind:this={box} aria-label={name} {onclose} onclick={() => box?.close()} onkeydown={(e) => { if (e.key === 'Escape') e.stopPropagation(); }}>
  <!-- маленькое старое фото сильно не растягиваем: иначе видно мыло -->
  <img {src} alt={name} class:ready={side > 0} style:--side="{Math.max(side, 360)}px" onload={(e) => { const i = e.currentTarget as HTMLImageElement; side = Math.max(i.naturalWidth, i.naturalHeight); }} />
  <b>{name}</b>
  <button type="button" aria-label={close}>×</button>
</dialog>

<style>
  .phv { position: fixed; inset: 0; width: 100vw; height: 100dvh; max-width: none; max-height: none; margin: 0; padding: 0; border: 0; background: none; color: #fff; }
  .phv[open] { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 14px; cursor: zoom-out; }
  .phv::backdrop { background: rgba(0, 0, 0, .86); }
  img { width: min(var(--side), 94vw, 100dvh - 120px); height: auto; max-height: calc(100dvh - 120px); object-fit: contain; border-radius: 12px; opacity: 0; scale: .94; transition: opacity .18s ease-out, scale .18s ease-out; }
  img.ready { opacity: 1; scale: 1; }
  b { max-width: 90vw; font-size: 16px; text-align: center; }
  button { position: absolute; top: 14px; right: 16px; width: 42px; height: 42px; border: 0; border-radius: 50%; background: rgba(255, 255, 255, .14); color: #fff; font-size: 26px; line-height: 1; cursor: pointer; }
  button:hover { background: rgba(255, 255, 255, .24); }
  @media (prefers-reduced-motion: reduce) { img { transition: none; } }
</style>
