<script lang="ts">
  // Новогоднее поздравление поверх размытого портала, как экран перерыва. Закрыть можно через 10 секунд; закрытое больше не появится (POST /api/me/greeting).
  import { api } from '../lib/api';
  import { app } from '../lib/state.svelte';
  import { firstName } from '../lib/person-name';
  import { fireworks } from './fireworks';

  let { done }: { done: () => void } = $props();
  const WAIT = 10;
  const T = {
    ru: { hi: 'С Новым годом,', wish: 'Пусть 2027 год принесёт мир в ваш дом, достаток за ваш стол и здоровье вашим близким. Спасибо от всего сердца за ваш труд. Мы рады, что вы в нашей команде.',
      sign: 'С уважением, команда Darian Electronics!', wait: (s: number) => `Закрыть можно через ${s} с`, go: 'Спасибо, продолжим' },
    uz: { hi: 'Yangi yilingiz muborak,', wish: '2027-yil uyingizga tinchlik, dasturxoningizga baraka, yaqinlaringizga sog‘liq olib kelsin. Mehnatingiz uchun chin dildan rahmat. Siz bilan bir jamoada ekanimizdan xursandmiz.',
      sign: 'Hurmat bilan, Darian Electronics jamoasi!', wait: (s: number) => `Yopish: ${s} soniyadan keyin`, go: 'Rahmat, davom etamiz' },
  };
  const t = $derived(T[app.lang] ?? T.ru), name = $derived(firstName(app.user?.name));
  let box: HTMLDialogElement | undefined = $state(), cv: HTMLCanvasElement | undefined = $state(), nameEl: HTMLElement | undefined = $state(), wishEl: HTMLElement | undefined = $state();
  let el = $state(0);
  const left = $derived(Math.max(0, Math.ceil(WAIT - el))), calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const show = (from: number) => (calm ? 1 : Math.min(1, Math.max(0, (el - from) / .8)));

  // имя занимает ширину окна, но не выше пятой части экрана
  function fit() {
    if (!nameEl || !box) return;
    nameEl.style.fontSize = '100px';
    const r = document.createRange(); r.selectNodeContents(nameEl);
    nameEl.style.fontSize = `${Math.min(((box.clientWidth - 48) / r.getBoundingClientRect().width) * 98, box.clientHeight * .2, 150)}px`;
  }

  $effect(() => {
    if (!box || !cv || !nameEl || !wishEl) return;
    const [c, n, w, b] = [cv, nameEl, wishEl, box];
    let raf = 0, last = 0, stop = false, fw: ReturnType<typeof fireworks> | undefined;
    if (!b.open) b.showModal();
    b.focus();                                   // не на кнопке: пробел или Enter не должны закрыть окно, пока его читают
    const redraw = () => { fit(); fw?.measure(); if (calm) fw?.still(); };
    const loop = (now: number) => {
      const dt = last ? Math.min(.25, (now - last) / 1000) : 0;
      last = now; el += dt;
      if (!calm) fw?.frame(el, Math.min(.05, dt), WAIT);
      raf = requestAnimationFrame(loop);
    };
    const start = () => { if (stop || fw) return; fit(); fw = fireworks(c, n, w); if (calm) fw.still(); raf = requestAnimationFrame(loop); };
    // Шрифт имени грузится отсюда, а не со стартовой страницы. Пока таблица стилей не пришла, fonts.load отвечает сразу и впустую — ждём сначала её.
    // Без сети салют начнётся с запасным шрифтом через полторы секунды; придёт позже — имя измерим заново.
    const wait = setTimeout(start, 1500), css = document.createElement('link');
    css.rel = 'stylesheet'; css.href = 'https://fonts.googleapis.com/css2?family=Unbounded:wght@700&display=swap';
    css.onload = () => document.fonts.load('700 40px Unbounded', n.textContent ?? '').then(() => { if (fw) redraw(); else start(); }, start);
    css.onerror = start;
    document.head.append(css);
    const ro = new ResizeObserver(() => { if (fw) redraw(); });
    ro.observe(b);
    return () => { stop = true; clearTimeout(wait); cancelAnimationFrame(raf); ro.disconnect(); css.remove(); };
  });

  function close() {
    if (left) return;
    api.post('/api/me/greeting').catch(() => {});  // не сохранилось — поздравим ещё раз при следующем входе
    done();
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<dialog bind:this={box} tabindex="-1" aria-labelledby="ny-n" lang={app.lang} oncancel={(e) => { e.preventDefault(); close(); }} onclose={() => { if (left) box?.showModal(); else close(); }}>
  <canvas bind:this={cv} aria-hidden="true"></canvas>
  <div class="in">
    <p class="hi">{t.hi}</p>
    <h1 id="ny-n" bind:this={nameEl} style:opacity={show(2.5)}>{name}!</h1>
    <div class="txt" bind:this={wishEl} style:opacity={show(1.9)}><p>{t.wish}</p><p class="sign">{t.sign}</p></div>
    <button class:ny-go={!left} disabled={left > 0} onclick={close}><i style:transform={`scaleX(${Math.min(1, el / WAIT)})`}></i><span>{left ? t.wait(left) : t.go}</span></button>
  </div>
</dialog>

<style>
  dialog { width: 100vw; height: 100dvh; max-width: none; max-height: none; margin: 0; padding: 0; border: 0; overflow: hidden auto; background: rgb(12 9 44 / .86); backdrop-filter: blur(14px); color: #f3f2fc; }
  dialog:focus-visible { outline: none; } dialog::backdrop { background: none; }
  canvas { position: fixed; inset: 0; width: 100%; height: 100%; pointer-events: none; }
  .in { position: relative; min-height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; padding: 24px; }
  p, h1 { margin: 0; max-width: 100%; }
  .hi { font-weight: 800; font-size: clamp(22px, 3.6vw, 46px); line-height: 1.15; }
  h1 { font-family: Unbounded, Manrope, sans-serif; font-weight: 700; font-size: 72px; line-height: 1.2; letter-spacing: normal; white-space: nowrap; color: #fff6df; margin: 10px 0 18px; }
  .txt { max-width: 620px; font-size: clamp(16px, 1.7vw, 21px); line-height: 1.55; font-weight: 500; text-wrap: pretty; }
  .sign { font-size: 17px; font-weight: 700; margin-top: 14px; }
  button { position: relative; overflow: hidden; margin-top: 24px; min-width: 280px; min-height: 58px; padding: 0 20px; border: 0; border-radius: 16px; background: rgb(255 255 255 / .16); color: #fff; font: inherit; font-weight: 800; font-size: 17px; cursor: pointer; }
  button:disabled { cursor: default; opacity: 1; }
  button i { position: absolute; inset: 0; background: rgb(255 255 255 / .17); transform-origin: left; } button span { position: relative; }
  .ny-go { background: #fff; color: #3b2f9e; } .ny-go i { display: none; }
  button:focus-visible { outline: 3px solid #24c6dc; outline-offset: 3px; }
</style>
