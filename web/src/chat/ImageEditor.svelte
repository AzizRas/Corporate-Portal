<script lang="ts">
  // Редактор фото перед отправкой, как в Telegram: кадр с ручками, отражение, поворот, пропорции и рисование.
  // Рисование: кисть, стрелка, маркер, размытие, ластик; стикеры, текст и фигуры — объекты, их можно двигать, растягивать и наклонять.
  // «Готово» в рисовании возвращает к кадру, «Готово» в кадре — сохраняет фото.
  import { onMount, untrack } from 'svelte';
  import { wt } from '../lib/w18n';
  import EmojiPanel from './EmojiPanel.svelte';
  import { fitMenu } from '../lib/fit';
  import { MI } from './media-icons';
  import Icon from '../components/Icon.svelte';
  import { LINE, dragCrop, exportEdit, fitText, flipped, freshEdit, isFresh, layers, loadSticker, objMatrix, ratioCrop, render, rotated, toLocal, toSource, toView, turned, type Edit, type Handle, type Obj, type Pt, type Rect, type Shape, type Tool } from './image-edit';

  let { src, edit, onclose, ondone }: { src: File; edit?: Edit; onclose: () => void; /** edit = null — фото вернули к исходному */ ondone: (file: File, edit: Edit | null) => void } = $props();
  const COLORS = ['#ff3b30', '#ff9500', '#ffcc00', '#34c759', '#32ade6', '#0a5cff', '#af52de', '#ffffff', '#000000'];
  const TOOLS: Tool[] = ['pen', 'arrow', 'marker', 'blur', 'eraser'], SHAPES: Shape[] = ['ellipse', 'rect', 'star', 'bubble', 'arrow'];
  type Section = 'brush' | 'sticker' | 'text' | 'shapes';
  const HANDLES: Handle[] = ['nw', 'ne', 'sw', 'se', 'n', 's', 'w', 'e'];

  let img: HTMLImageElement | null = $state.raw(null), e: Edit = $state.raw(freshEdit(1, 1)), err = $state(''), busy = $state(false);
  let mode = $state<'crop' | 'paint'>('crop'), ratioOpen = $state(false);
  let tool = $state<Tool>('pen'), color = $state(COLORS[0]), size = $state(6);
  let section = $state<Section>('brush'), pop = $state<'' | 'colors' | 'stickers' | 'shapes' | 'keys'>('');
  let selId = $state(0), typing = $state(0), textSize = $state(10), look = $state(0), filled = $state(false);
  type Snap = Pick<Edit, 'strokes' | 'objs'>;
  let past: Snap[] = $state.raw([]), future: Snap[] = $state.raw([]), before: Snap = { strokes: [], objs: [] }, tag = '';
  let sw = $state(0), sh = $state(0), cv: HTMLCanvasElement | undefined = $state(), root: HTMLElement | undefined = $state();
  const tmp = layers();

  onMount(() => {
    const url = URL.createObjectURL(src), im = new Image();
    im.onload = () => { e = untrack(() => edit) ?? freshEdit(im.naturalWidth, im.naturalHeight); img = im; };
    im.onerror = () => { err = wt('ch_ed_bad'); };
    im.src = url;
    const prev = document.activeElement as HTMLElement | null;
    root?.focus();
    return () => { URL.revokeObjectURL(url); prev?.focus?.(); };
  });

  const W = $derived(img?.naturalWidth ?? 1), H = $derived(img?.naturalHeight ?? 1);
  const full = $derived(turned(e, W, H));
  // в кадре видно всё фото, в рисовании — только то, что останется
  const area: Rect = $derived(mode === 'crop' ? { x: 0, y: 0, ...full } : e.crop);
  const k = $derived(Math.max(0.001, Math.min(sw / area.w, sh / area.h, 3)));
  const vw = $derived(area.w * k), vh = $derived(area.h * k);
  const ratios = $derived([
    { n: wt('ch_ed_free'), r: null }, { n: wt('ch_ed_orig'), r: full.w / full.h }, { n: wt('ch_ed_square'), r: 1 },
    ...[[4, 3], [3, 4], [3, 2], [2, 3], [16, 9], [9, 16]].map(([a, b]) => ({ n: `${a}:${b}`, r: a / b })),
  ] as { n: string; r: number | null }[]);
  const ratioIdx = $derived(ratios.findIndex((x) => (x.r === null || e.ratio === null ? x.r === e.ratio : Math.abs(x.r - e.ratio) < 0.001)));

  $effect(() => {
    if (!cv || !img || !sw || !sh) return;
    const c = cv, im = img, ed = e, a = area, dpr = window.devicePixelRatio || 1, w = Math.max(1, Math.round(vw * dpr)), h = Math.max(1, Math.round(vh * dpr)), skip = typing;
    const f = requestAnimationFrame(() => {
      if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
      render(c, tmp, im, ed, a, skip);
    });
    return () => cancelAnimationFrame(f);
  });

  /* кадр */
  let drag: { h: Handle; x: number; y: number; c: Rect; id: number } | null = null;
  function grab(ev: PointerEvent, h: Handle) {
    if (ev.button || drag) return;
    ev.preventDefault(); ev.stopPropagation();
    (ev.currentTarget as HTMLElement).setPointerCapture(ev.pointerId);
    drag = { h, x: ev.clientX, y: ev.clientY, c: e.crop, id: ev.pointerId };
  }
  function pull(ev: PointerEvent) {
    if (!drag || drag.id !== ev.pointerId) return;
    e = { ...e, crop: dragCrop(drag.c, drag.h, (ev.clientX - drag.x) / k, (ev.clientY - drag.y) / k, full.w, full.h, e.ratio, 48 / k) };
  }
  const drop = () => { drag = null; };
  function setRatio(r: number | null) { ratioOpen = false; e = { ...e, ratio: r, crop: r ? ratioCrop(full.w, full.h, r) : e.crop }; }

  /* история рисования: снимок до каждого действия; t склеивает подряд идущие мелкие правки (ползунок, выбор цвета) в одну */
  const snap = (): Snap => ({ strokes: e.strokes, objs: e.objs });
  function push(t = '') { if (t && t === tag) return; tag = t; past = [...past, snap()]; future = []; }
  function undo() { endTyping(); const s = past[past.length - 1]; if (!s || line >= 0) return; future = [...future, snap()]; past = past.slice(0, -1); e = { ...e, ...s }; tag = ''; if (!sel) selId = 0; }
  function redo() { endTyping(); const s = future[future.length - 1]; if (!s || line >= 0) return; past = [...past, snap()]; future = future.slice(0, -1); e = { ...e, ...s }; tag = ''; if (!sel) selId = 0; }

  /* кисть */
  let line = -1;
  const at = (ev: PointerEvent): Pt => {
    const b = cv!.getBoundingClientRect();
    return toSource(e, W, H, { x: area.x + (ev.clientX - b.left) / k, y: area.y + (ev.clientY - b.top) / k });
  };
  function down(ev: PointerEvent) {
    if (mode !== 'paint' || ev.button || line >= 0) return;
    ev.preventDefault(); pop = '';
    if (typing) { endTyping(); return; }
    const p = at(ev);
    if (section !== 'brush') {
      const hit = [...e.objs].reverse().find((o) => { const l = toLocal(o, p), pad = 8 / k; return Math.abs(l.x) < o.w / 2 + pad && Math.abs(l.y) < o.h / 2 + pad; });
      if (hit) { selId = hit.id; take(ev, 'move'); }
      else if (selId) selId = 0;
      else if (section === 'text') addText(p);
      return;
    }
    cv!.setPointerCapture(ev.pointerId); line = ev.pointerId; push();
    e = { ...e, strokes: [...e.strokes, { tool, color, size: size / k, pts: [p] }] };
  }
  function move(ev: PointerEvent) {
    if (held) { shift(ev); return; }
    if (line !== ev.pointerId) return;
    const s = e.strokes[e.strokes.length - 1], more = (ev.getCoalescedEvents?.() ?? []).map(at), add = more.length ? more : [at(ev)];
    e = { ...e, strokes: [...e.strokes.slice(0, -1), { ...s, pts: s.tool === 'arrow' ? [s.pts[0], add[add.length - 1]] : [...s.pts, ...add] }] };
  }
  const up = (ev: PointerEvent) => { if (line === ev.pointerId) line = -1; if (held?.id === ev.pointerId) held = null; };

  /* объекты: текст, стикеры, фигуры */
  const sel = $derived(e.objs.find((o) => o.id === selId));
  const isShape = (o: Obj) => (SHAPES as string[]).includes(o.kind);
  const put = (o: Obj) => { e = { ...e, objs: e.objs.map((x) => (x.id === o.id ? fitText(o) : x)) }; };
  let held: { how: 'move' | 'size' | 'turn'; id: number; from: Pt; o: Obj; moved: boolean } | null = null;
  function take(ev: PointerEvent, how: 'move' | 'size' | 'turn') {
    const o = e.objs.find((x) => x.id === selId);
    if (ev.button || held || !o || typing) return;
    ev.preventDefault(); ev.stopPropagation();
    (ev.currentTarget as HTMLElement).setPointerCapture(ev.pointerId);
    held = { how, id: ev.pointerId, from: at(ev), o, moved: false };
  }
  function shift(ev: PointerEvent) {
    if (!held || held.id !== ev.pointerId) return;
    const p = at(ev), { o, from, how } = held;
    if (!held.moved) { if (Math.hypot(p.x - from.x, p.y - from.y) * k < 3) return; held.moved = true; push(); }
    if (how === 'move') { put({ ...o, x: o.x + p.x - from.x, y: o.y + p.y - from.y }); return; }
    const l = toLocal(o, p), l0 = toLocal(o, from);
    if (how === 'turn') { let a = o.angle + Math.atan2(l.y, l.x) - Math.atan2(l0.y, l0.x); const q = Math.round(a / (Math.PI / 4)) * (Math.PI / 4); if (Math.abs(a - q) < 0.06) a = q; put({ ...o, angle: a }); return; }
    const min = 16 / k;
    if (isShape(o)) { put({ ...o, w: Math.max(min, 2 * Math.abs(l.x)), h: Math.max(min, 2 * Math.abs(l.y)) }); return; }
    const q = Math.max(min / Math.min(o.w, o.h), Math.hypot(l.x, l.y) / Math.max(1e-6, Math.hypot(l0.x, l0.y)));
    put({ ...o, w: o.w * q, h: o.h * q, size: o.size * q });
  }
  function add(o: Pick<Obj, 'kind' | 'w' | 'h' | 'size'> & Partial<Obj>, p?: Pt) {
    const c = p ?? toSource(e, W, H, { x: area.x + area.w / 2, y: area.y + area.h / 2 });
    const n = fitText({ id: 1 + Math.max(0, ...e.objs.map((x) => x.id)), color, angle: 0, rot: e.rot, flip: e.flip, ...c, ...o });
    push(); e = { ...e, objs: [...e.objs, n] }; selId = n.id;
  }
  function addText(p?: Pt) { add({ kind: 'text', text: '', look, w: 0, h: 0, size: (textSize * 4) / k }, p); typing = selId; }
  const side = () => Math.min(area.w, area.h);
  function addShape(s: Shape) {
    pop = '';
    const n = side(), wide = s === 'rect' || s === 'bubble';
    add({ kind: s, fill: filled, w: n * 0.45, h: n * (s === 'arrow' ? 0.12 : wide ? 0.32 : 0.45), size: size / k, angle: s === 'arrow' ? -Math.PI / 4 : 0 });
  }
  /** Заливка: для выбранной фигуры и для следующих */
  function setFill() { filled = !(sel && isShape(sel) ? sel.fill : filled); if (sel && isShape(sel)) { push(); put({ ...sel, fill: filled }); } }
  const addEmoji = (t: string) => { pop = ''; add({ kind: 'emoji', text: t, w: side() * 0.28, h: side() * 0.28, size: 0 }); };
  async function addSticker(s: any) {
    pop = '';
    try { await loadSticker(s.file_path); add({ kind: 'sticker', src: s.file_path, w: side() * 0.35, h: side() * 0.35, size: 0 }); } catch { err = wt('ch_ed_bad'); }
  }
  function remove() { if (!sel) return; push(); e = { ...e, objs: e.objs.filter((o) => o.id !== selId) }; selId = 0; }
  // пустая надпись не остаётся; если её только что добавили — и в истории следа нет
  function endTyping() {
    if (!typing) return;
    const o = e.objs.find((x) => x.id === typing), was = past[past.length - 1]; typing = 0;
    if (!o || o.text?.trim()) return;
    if (was && !was.objs.some((x) => x.id === o.id)) { past = past.slice(0, -1); e = { ...e, objs: was.objs }; } else e = { ...e, objs: e.objs.filter((x) => x !== o) };
    selId = 0;
  }
  function retype() { if (sel?.kind === 'text') { push(); typing = sel.id; } }
  function start(el: HTMLTextAreaElement) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
  const box = $derived.by(() => {
    if (!sel || mode !== 'paint') return null;
    const c = toView(e, W, H, sel);
    return { x: (c.x - area.x) * k, y: (c.y - area.y) * k, w: sel.w * k, h: sel.h * k, m: objMatrix(e, sel).join(',') };
  });

  /* цвет, вид надписи и толщина: действуют на выбранный объект и на всё следующее */
  function setColor(c: string) { color = c; if (sel && sel.kind !== 'emoji' && sel.kind !== 'sticker') { push(`c${selId}`); put({ ...sel, color: c }); } }
  function setLook(n: number) { look = n; if (sel?.kind === 'text') { push(); put({ ...sel, look: n }); } }
  const thick = $derived(!sel ? (section === 'text' ? textSize : size) : sel.kind === 'text' ? (sel.size * k) / 4 : isShape(sel) ? sel.size * k : (sel.h * k) / 12);
  function setThick(v: number) {
    v = Math.min(28, Math.max(2, v));
    if (!sel) { if (section === 'text') textSize = v; else size = v; return; }
    push(`s${selId}`);
    if (sel.kind === 'text') { textSize = v; put({ ...sel, size: (v * 4) / k }); }
    else if (isShape(sel)) { size = v; put({ ...sel, size: v / k }); }
    else { const q = (v * 12) / k / sel.h; put({ ...sel, w: sel.w * q, h: sel.h * q }); }
  }
  function open(s: Section) {
    endTyping(); const again = section === s; section = s; pop = '';
    if (s === 'brush') selId = 0;
    else if (s === 'sticker') pop = 'stickers';
    else if (s === 'shapes') pop = 'shapes';
    else if (s === 'text' && (!again || !sel)) addText();
  }
  const pickTool = (t: Tool) => { open('brush'); tool = t; };

  function paint() {
    before = snap(); future = []; tag = ''; ratioOpen = false; pop = ''; section = 'brush'; selId = 0; mode = 'paint';
    // при повторной правке отменять можно и прежние штрихи
    past = [...e.strokes.map((_, i) => ({ strokes: e.strokes.slice(0, i), objs: [] as Obj[] })), ...e.objs.map((_, i) => ({ strokes: e.strokes, objs: e.objs.slice(0, i) }))];
  }
  function leave() { line = -1; held = null; selId = 0; pop = ''; mode = 'crop'; }
  function cancel() {
    if (busy) return;
    if (mode === 'paint') { typing = 0; leave(); e = { ...e, ...before }; } else onclose();
  }
  async function done() {
    if (busy || !img) return;
    if (mode === 'paint') { endTyping(); leave(); return; }
    if (isFresh(e, W, H)) { ondone(src, null); return; }
    busy = true; err = '';
    try { ondone(await exportEdit(img, e, src.name, src.type), e); }
    catch { err = wt('ch_ed_bad'); } finally { busy = false; }
  }
  // по месту клавиши, а не по букве: работает и в русской раскладке
  const KEYS: Record<string, () => void> = {
    Digit1: () => pickTool('pen'), Digit2: () => pickTool('arrow'), Digit3: () => pickTool('marker'), Digit4: () => pickTool('blur'), Digit5: () => pickTool('eraser'),
    KeyS: () => open('sticker'), KeyT: () => open('text'), KeyR: () => open('shapes'), BracketLeft: () => setThick(thick - 1), BracketRight: () => setThick(thick + 1), Delete: remove, Backspace: remove,
  };
  const HELP: [string, string][] = [['1', 'ch_ed_pen'], ['2', 'ch_ed_arrow'], ['3', 'ch_ed_marker'], ['4', 'ch_ed_blur'], ['5', 'ch_ed_eraser'], ['S', 'ch_ed_sticker'], ['T', 'ch_ed_text'], ['R', 'ch_ed_shapes'],
    ['[  ]', 'ch_ed_size'], ['Delete', 'ch_ed_del'], ['Ctrl+Z', 'ch_ed_undo'], ['Ctrl+Shift+Z', 'ch_ed_redo'], ['Enter', 'ch_ed_done'], ['Esc', 'ch_cancel']];
  function key(ev: KeyboardEvent) {
    const t = ev.target as HTMLElement | null, btn = t?.closest?.('button'), mod = ev.ctrlKey || ev.metaKey;
    if (pop === 'stickers' && ev.key === 'Escape') { ev.preventDefault(); pop = ''; return; }
    if (t?.closest?.('textarea, input:not([type="range"], [type="color"])') && ev.key !== 'Tab') {
      if (ev.key === 'Escape' && typing) { ev.preventDefault(); endTyping(); root?.focus(); }
      return;
    }
    if (ev.key === 'Escape') { ev.preventDefault(); if (ratioOpen) ratioOpen = false; else if (pop) pop = ''; else if (selId) selId = 0; else cancel(); }
    else if (ev.key === 'Enter' && !btn) { ev.preventDefault(); void done(); }
    else if (mode === 'paint' && mod && ev.code === 'KeyZ') { ev.preventDefault(); if (ev.shiftKey) redo(); else undo(); }
    else if (mode === 'paint' && !mod && !ev.altKey && KEYS[ev.code]) { ev.preventDefault(); KEYS[ev.code](); }
    // фокус не уходит под редактор
    else if (ev.key === 'Tab' && root) {
      const all = [...root.querySelectorAll<HTMLElement>('button:not(:disabled), input, textarea')], i = all.indexOf(document.activeElement as HTMLElement);
      if (!all.length) return;
      ev.preventDefault(); all[(i + (ev.shiftKey ? (i < 0 ? 0 : -1) : 1) + all.length) % all.length].focus();
    }
  }
</script>

<svelte:window onkeydown={key} />
<div class="ie" role="dialog" aria-modal="true" aria-label={wt('ch_sm_edit')} tabindex="-1" bind:this={root}>
  <div class="ie-stage" bind:clientWidth={sw} bind:clientHeight={sh}>
    {#if img}
      <div class="ie-view" style:width="{vw}px" style:height="{vh}px">
        <canvas bind:this={cv} class:draw={mode === 'paint'} class:pick={section !== 'brush'} onmousedown={(ev) => ev.preventDefault()} onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up}></canvas>
        {#if mode === 'crop'}
          <div class="ie-shade"><div class="ie-crop" role="presentation" style:left="{e.crop.x * k}px" style:top="{e.crop.y * k}px" style:width="{e.crop.w * k}px" style:height="{e.crop.h * k}px"
            onpointerdown={(ev) => grab(ev, 'move')} onpointermove={pull} onpointerup={drop} onpointercancel={drop}></div></div>
          <div class="ie-frame" style:left="{e.crop.x * k}px" style:top="{e.crop.y * k}px" style:width="{e.crop.w * k}px" style:height="{e.crop.h * k}px">
            {#each HANDLES as h (h)}
              {#if !(e.ratio && h.length === 1)}<i class="ie-h {h}" role="presentation" onpointerdown={(ev) => grab(ev, h)} onpointermove={pull} onpointerup={drop} onpointercancel={drop}></i>{/if}
            {/each}
          </div>
        {:else if box && sel}
          <div class="ie-obj" role="presentation" style:left="{box.x}px" style:top="{box.y}px" style:width="{box.w}px" style:height="{box.h}px" style:margin="{-box.h / 2}px 0 0 {-box.w / 2}px" style:transform="matrix({box.m},0,0)"
            onpointerdown={(ev) => take(ev, 'move')} onpointermove={shift} onpointerup={up} onpointercancel={up} ondblclick={retype}>
            {#if typing === sel.id}
              <textarea use:start value={sel.text} rows="1" maxlength="300" spellcheck="false" aria-label={wt('ch_ed_text')} style:font-size="{sel.size * k}px" style:line-height={LINE} style:padding="{sel.size * k * 0.15}px 0" style:color={sel.look === 1 ? '#fff' : sel.color}
                onpointerdown={(ev) => ev.stopPropagation()} oninput={(ev) => sel && put({ ...sel, text: ev.currentTarget.value })} onblur={endTyping}></textarea>
            {:else}
              {#each ['nw', 'ne', 'sw', 'se'] as h (h)}<i class="ie-k {h}" role="presentation" onpointerdown={(ev) => take(ev, 'size')} onpointermove={shift} onpointerup={up} onpointercancel={up}></i>{/each}
              <i class="ie-k turn" role="presentation" title={wt('ch_ed_turn')} onpointerdown={(ev) => take(ev, 'turn')} onpointermove={shift} onpointerup={up} onpointercancel={up}></i>
            {/if}
          </div>
        {/if}
      </div>
    {/if}
  </div>
  {#if err}<p class="ie-err" role="alert">{err}</p>{/if}

  {#if mode === 'paint'}
    <label class="ie-size" title={wt('ch_ed_size')}><input type="range" min="2" max="28" step="0.5" value={thick} style:--d="{8 + thick * 0.6}px" aria-label={wt('ch_ed_size')} oninput={(ev) => setThick(Number(ev.currentTarget.value))} onchange={() => (tag = '')} /></label>
    <div class="ie-bar ie-tune">
      <button type="button" class="ie-i" title="{wt('ch_ed_undo')} (Ctrl+Z)" aria-label={wt('ch_ed_undo')} disabled={!past.length} onclick={undo}><Icon d={MI.undo} inline /></button>
      <span class="ie-mid">
        <button type="button" class="ie-wheel" title={wt('ch_ed_colors')} aria-label={wt('ch_ed_colors')} aria-expanded={pop === 'colors'} onclick={() => (pop = pop === 'colors' ? '' : 'colors')}><i style:background={color}></i></button>
        {#if section === 'brush'}
          {#each TOOLS as t (t)}<button type="button" class="ie-i" class:sel={tool === t} aria-pressed={tool === t} title={wt(`ch_ed_${t}`)} aria-label={wt(`ch_ed_${t}`)} onclick={() => (tool = t)}><Icon d={MI[t]} inline /></button>{/each}
        {:else if section === 'text'}
          {#each [0, 1, 2] as n (n)}<button type="button" class="ie-i" class:sel={(sel?.kind === 'text' ? sel.look : look) === n} title={wt(`ch_ed_look${n}`)} aria-label={wt(`ch_ed_look${n}`)} onclick={() => setLook(n)}><b class="ie-a l{n}">A</b></button>{/each}
        {:else if section === 'shapes'}
          <button type="button" class="ie-i" class:sel={sel && isShape(sel) ? sel.fill : filled} aria-pressed={!!(sel && isShape(sel) ? sel.fill : filled)} title={wt('ch_ed_fill')} aria-label={wt('ch_ed_fill')} onclick={setFill}><i class="ie-fill"></i></button>
        {/if}
        {#if sel && !typing}<button type="button" class="ie-i" title="{wt('ch_ed_del')} (Delete)" aria-label={wt('ch_ed_del')} onclick={remove}><Icon name="trash" inline /></button>{/if}
      </span>
      <button type="button" class="ie-i" title="{wt('ch_ed_redo')} (Ctrl+Shift+Z)" aria-label={wt('ch_ed_redo')} disabled={!future.length} onclick={redo}><Icon d={MI.redo} inline /></button>
      {#if pop === 'colors'}
        <div class="ie-pal" use:fitMenu>
          {#each COLORS as c, i (c)}<button type="button" class="ie-col" class:on={color === c} style:background={c} aria-label={wt('ch_ed_color', { n: i + 1 })} aria-pressed={color === c} onclick={() => { setColor(c); tag = ''; pop = ''; }}></button>{/each}
          <input type="color" value={color} title={wt('ch_ed_custom')} aria-label={wt('ch_ed_custom')} oninput={(ev) => setColor(ev.currentTarget.value)} onchange={() => (tag = '')} />
        </div>
      {/if}
      {#if pop === 'stickers'}<EmojiPanel onemoji={addEmoji} onsticker={addSticker} onclose={() => (pop = '')} />{/if}
    </div>
    <button type="button" class="ie-i ie-keys" title={wt('ch_ed_keys')} aria-label={wt('ch_ed_keys')} aria-expanded={pop === 'keys'} onclick={() => (pop = pop === 'keys' ? '' : 'keys')}><Icon d={MI.keys} inline /></button>
    {#if pop === 'keys'}<dl class="ie-help">{#each HELP as [b, n] (b)}<dt>{b}</dt><dd>{wt(n)}</dd>{/each}</dl>{/if}
  {/if}
  <div class="ie-bar" class:wide={mode === 'paint'}>
    <button type="button" class="ie-t" disabled={busy} onclick={cancel}>{wt('ch_cancel')}</button>
    {#if mode === 'crop'}
      <button type="button" class="ie-i" class:on={e.flip} title={wt('ch_ed_flip')} aria-label={wt('ch_ed_flip')} disabled={!img || busy} onclick={() => (e = flipped(e, W, H))}><Icon d={MI.flip} inline /></button>
      <button type="button" class="ie-i" title={wt('ch_ed_rotate')} aria-label={wt('ch_ed_rotate')} disabled={!img || busy} onclick={() => (e = rotated(e, W, H))}><Icon d={MI.rotate} inline /></button>
      <button type="button" class="ie-i" class:on={e.strokes.length + e.objs.length > 0} title={wt('ch_ed_draw')} aria-label={wt('ch_ed_draw')} disabled={!img || busy} onclick={paint}><Icon d={MI.brush} inline /></button>
      <span class="ie-rel">
        <button type="button" class="ie-i" class:on={e.ratio !== null} title={wt('ch_ed_ratio')} aria-label={wt('ch_ed_ratio')} aria-haspopup="menu" aria-expanded={ratioOpen} disabled={!img || busy} onclick={() => (ratioOpen = !ratioOpen)}><Icon d={MI.ratio} inline /></button>
        {#if ratioOpen}
          <div class="ie-back" role="presentation" onclick={() => (ratioOpen = false)}></div>
          <div class="ie-menu" role="menu" use:fitMenu>
            {#each ratios as x, i (i)}<button type="button" role="menuitemradio" aria-checked={ratioIdx === i} class:on={ratioIdx === i} onclick={() => setRatio(x.r)}>{x.n}</button>{/each}
          </div>
        {/if}
      </span>
    {:else}
      <button type="button" class="ie-i" class:on={section === 'brush'} title={wt('ch_ed_draw')} aria-label={wt('ch_ed_draw')} aria-pressed={section === 'brush'} onclick={() => open('brush')}><Icon d={MI.brush} inline /></button>
      <button type="button" class="ie-i ch-emoji-btn" class:on={section === 'sticker'} title={wt('ch_ed_sticker')} aria-label={wt('ch_ed_sticker')} aria-pressed={section === 'sticker'} onclick={() => { if (pop === 'stickers') pop = ''; else open('sticker'); }}><Icon d={MI.sticker} inline /></button>
      <button type="button" class="ie-i" class:on={section === 'text'} title={wt('ch_ed_text')} aria-label={wt('ch_ed_text')} aria-pressed={section === 'text'} onclick={() => open('text')}><Icon d={MI.text} inline /></button>
      <span class="ie-rel">
        <button type="button" class="ie-i" class:on={section === 'shapes'} title={wt('ch_ed_shapes')} aria-label={wt('ch_ed_shapes')} aria-haspopup="menu" aria-expanded={pop === 'shapes'} onclick={() => { if (pop === 'shapes') pop = ''; else open('shapes'); }}><Icon d={MI.shapes} inline /></button>
        {#if pop === 'shapes'}
          {@const on = !!(sel && isShape(sel) ? sel.fill : filled)}
          <div class="ie-menu ie-shapes" role="menu" use:fitMenu>
            {#each SHAPES as t (t)}<button type="button" role="menuitem" onclick={() => addShape(t)}><Icon d={t === 'arrow' ? MI.line : MI[t]} inline />{wt(`ch_ed_${t}`)}</button>{/each}
            <hr />
            <button type="button" role="menuitemcheckbox" aria-checked={on} onclick={setFill}><i class="ie-fill" class:full={on}></i>{wt('ch_ed_fill')}</button>
          </div>
        {/if}
      </span>
    {/if}
    <button type="button" class="ie-t ok" disabled={!img || busy} onclick={done}>{wt('ch_ed_done')}</button>
  </div>
</div>

<style>
  /* тёмный фон в обеих темах: фото оценивают на нейтральном */
  .ie { position: fixed; inset: 0; z-index: 210; display: flex; flex-direction: column; align-items: center; gap: 12px; padding: 24px 24px max(20px, env(safe-area-inset-bottom)); background: rgba(12,14,18,.86); backdrop-filter: blur(36px); -webkit-backdrop-filter: blur(36px); color: #fff; outline: none; user-select: none; -webkit-user-select: none; }
  .ie-stage { flex: 1; width: 100%; min-height: 0; display: grid; place-items: center; }
  .ie-view { position: relative; }
  canvas { display: block; width: 100%; height: 100%; }
  canvas.draw { cursor: crosshair; touch-action: none; }
  canvas.pick { cursor: default; }
  .ie-obj { position: absolute; border: 1.5px dashed rgba(255,255,255,.85); box-shadow: 0 0 0 1px rgba(0,0,0,.25); cursor: move; touch-action: none; }
  .ie-obj textarea { position: absolute; inset: 0; width: 100%; height: 100%; min-height: 0; box-sizing: border-box; border: 0; border-radius: 0; background: rgba(0,0,0,.35); box-shadow: none; outline: none; resize: none; overflow: hidden; text-align: center; font-family: Manrope, system-ui, sans-serif; font-weight: 600; white-space: pre; user-select: text; -webkit-user-select: text; }
  .ie-k { position: absolute; width: 26px; height: 26px; display: grid; place-items: center; touch-action: none; }
  .ie-k::before { content: ''; width: 12px; height: 12px; border-radius: 50%; background: #fff; box-shadow: 0 0 0 1.5px #3390ec; }
  .ie-k.nw, .ie-k.sw { left: -13px; } .ie-k.ne, .ie-k.se { right: -13px; } .ie-k.nw, .ie-k.ne { top: -13px; } .ie-k.sw, .ie-k.se { bottom: -13px; }
  .ie-k.nw, .ie-k.se { cursor: nwse-resize; } .ie-k.ne, .ie-k.sw { cursor: nesw-resize; }
  .ie-k.turn { left: 50%; margin-left: -13px; top: -40px; cursor: grab; } .ie-k.turn::before { background: #3390ec; box-shadow: 0 0 0 1.5px #fff; }
  .ie-shade { position: absolute; inset: 0; overflow: hidden; }
  .ie-crop { position: absolute; box-shadow: 0 0 0 9999px rgba(0,0,0,.6); cursor: move; touch-action: none; }
  .ie-frame { position: absolute; border: 1px solid rgba(255,255,255,.75); pointer-events: none; }
  .ie-h { position: absolute; width: 32px; height: 32px; pointer-events: auto; touch-action: none; }
  .ie-h.nw, .ie-h.sw { left: -4px; } .ie-h.ne, .ie-h.se { right: -4px; } .ie-h.nw, .ie-h.ne { top: -4px; } .ie-h.sw, .ie-h.se { bottom: -4px; }
  .ie-h.nw, .ie-h.se { cursor: nwse-resize; } .ie-h.ne, .ie-h.sw { cursor: nesw-resize; }
  .ie-h.nw::before, .ie-h.ne::before, .ie-h.sw::before, .ie-h.se::before { content: ''; position: absolute; width: 22px; height: 22px; border: 0 solid #fff; }
  .ie-h.nw::before { left: 0; top: 0; border-width: 4px 0 0 4px; } .ie-h.ne::before { right: 0; top: 0; border-width: 4px 4px 0 0; }
  .ie-h.sw::before { left: 0; bottom: 0; border-width: 0 0 4px 4px; } .ie-h.se::before { right: 0; bottom: 0; border-width: 0 4px 4px 0; }
  .ie-h.n, .ie-h.s { left: 28px; right: 28px; width: auto; height: 18px; cursor: ns-resize; } .ie-h.n { top: -9px; } .ie-h.s { bottom: -9px; }
  .ie-h.w, .ie-h.e { top: 28px; bottom: 28px; height: auto; width: 18px; cursor: ew-resize; } .ie-h.w { left: -9px; } .ie-h.e { right: -9px; }
  .ie-err { margin: 0; font-size: 14px; color: #ffb4ab; }
  .ie-bar { display: flex; align-items: center; gap: 6px; max-width: 100%; padding: 6px 10px; border-radius: 16px; background: rgba(0,0,0,.55); }
  .ie-tune, .ie-bar.wide { position: relative; width: min(440px, 100%); justify-content: space-between; }
  .ie-mid { display: flex; align-items: center; gap: 4px; }
  .ie-i.sel { background: rgba(255,255,255,.26); border-radius: 50%; }
  .ie-wheel { width: 32px; height: 32px; padding: 0; display: grid; place-items: center; border: 0; border-radius: 50%; margin-right: 6px; cursor: pointer; background: conic-gradient(#ff3b30, #ffcc00, #34c759, #32ade6, #0a5cff, #af52de, #ff3b30); }
  .ie-wheel i { width: 26px; height: 26px; box-sizing: border-box; border-radius: 50%; border: 3px solid #0c0e12; }
  .ie-pal { position: absolute; z-index: 3; left: 50%; bottom: calc(100% + 8px); margin-left: -100px; width: 200px; box-sizing: border-box; display: grid; grid-template-columns: repeat(5, 1fr); gap: 12px; justify-items: center; padding: 14px; border-radius: 14px; background: #1d2129; box-shadow: 0 12px 30px rgba(0,0,0,.5); }
  .ie-pal input { width: 26px; height: 26px; min-height: 0; padding: 0; border: 0; border-radius: 6px; background: none; cursor: pointer; }
  .ie-a { width: 22px; height: 22px; display: grid; place-items: center; border-radius: 6px; font-size: 14px; line-height: 1; }
  .ie-a.l1 { background: #fff; color: #0c0e12; } .ie-a.l2 { background: rgba(255,255,255,.3); }
  /* толщина: клин слева, как в Telegram — сверху толще */
  .ie-size { position: absolute; z-index: 2; left: 18px; top: 50%; width: 32px; height: 260px; margin-top: -170px; }
  .ie-size::before { content: ''; position: absolute; inset: 0 4px; background: rgba(255,255,255,.6); clip-path: polygon(0 0, 100% 0, 58% 100%, 42% 100%); border-radius: 12px 12px 0 0; }
  .ie-size input { position: absolute; inset: 0; width: 100%; height: 100%; min-height: 0; margin: 0; padding: 0; border: 0; background: none; box-shadow: none; appearance: none; -webkit-appearance: none; writing-mode: vertical-lr; direction: rtl; cursor: pointer; touch-action: none; }
  .ie-size input::-webkit-slider-runnable-track { background: none; width: 32px; height: 100%; }
  .ie-size input::-webkit-slider-thumb { -webkit-appearance: none; width: var(--d); height: var(--d); margin-left: calc((32px - var(--d)) / 2); border: 0; border-radius: 50%; background: #fff; box-shadow: 0 1px 6px rgba(0,0,0,.6); }
  .ie-size input::-moz-range-track { background: none; }
  .ie-size input::-moz-range-thumb { width: var(--d); height: var(--d); border: 0; border-radius: 50%; background: #fff; box-shadow: 0 1px 6px rgba(0,0,0,.6); }
  .ie-size input:focus-visible { outline: 2px solid #7cc0ff; border-radius: 10px; }
  .ie-keys { position: absolute; left: 18px; bottom: 24px; }
  .ie-menu.ie-shapes { z-index: 4; width: 190px; margin-left: -95px; }
  .ie-shapes button { display: flex; align-items: center; gap: 14px; }
  .ie-shapes button :global(svg) { width: 20px; height: 20px; }
  .ie-shapes hr { width: 100%; margin: 6px 0; border: 0; border-top: 1px solid rgba(255,255,255,.14); }
  .ie-fill { flex: none; width: 18px; height: 18px; box-sizing: border-box; border: 2px solid rgba(255,255,255,.7); border-radius: 50%; }
  .ie-fill.full, .ie-i.sel .ie-fill { background: #fff; border-color: #fff; }
  .ie-help { position: absolute; z-index: 3; left: 18px; bottom: 74px; margin: 0; display: grid; grid-template-columns: auto auto; gap: 7px 18px; padding: 14px 16px; border-radius: 14px; background: #1d2129; box-shadow: 0 12px 30px rgba(0,0,0,.5); font-size: 13px; }
  .ie-help dt { font-weight: 700; } .ie-help dd { margin: 0; color: rgba(255,255,255,.75); }
  .ie-t, .ie-i, .ie-menu button { border: 0; background: none; color: #fff; font: inherit; cursor: pointer; border-radius: 10px; }
  .ie-t { padding: 10px 14px; font-size: 14px; font-weight: 600; }
  .ie-t.ok, .ie-i.on, .ie-menu button.on { color: #7cc0ff; }
  .ie-i { width: 42px; height: 42px; display: grid; place-items: center; font-size: 20px; }
  .ie-t:hover:not(:disabled), .ie-i:hover:not(:disabled), .ie-menu button:hover { background: rgba(255,255,255,.12); }
  .ie-t:focus-visible, .ie-i:focus-visible, .ie-col:focus-visible, .ie-menu button:focus-visible { outline: 2px solid #7cc0ff; outline-offset: 1px; }
  .ie-wheel:focus-visible { outline: 2px solid #7cc0ff; outline-offset: 2px; }
  .ie-t:disabled, .ie-i:disabled { opacity: .4; cursor: default; }
  .ie-col { width: 24px; height: 24px; padding: 0; border-radius: 50%; border: 2px solid rgba(255,255,255,.35); cursor: pointer; }
  .ie-col.on { border-color: #fff; box-shadow: 0 0 0 2px #7cc0ff; }
  .ie-rel { position: relative; }
  .ie-back { position: fixed; inset: 0; z-index: 1; }
  .ie-menu { position: absolute; z-index: 2; left: 50%; bottom: calc(100% + 10px); margin-left: -75px; width: 150px; display: flex; flex-direction: column; padding: 6px; border-radius: 12px; background: #1d2129; box-shadow: 0 12px 30px rgba(0,0,0,.5); }
  .ie-menu button { padding: 8px 12px; font-size: 14px; text-align: left; }
  @media (max-width: 560px) { .ie { padding: 14px 10px max(14px, env(safe-area-inset-bottom)); } .ie-bar { gap: 0; padding: 4px; } .ie-keys, .ie-help { display: none; } .ie-size { left: 4px; height: 200px; margin-top: -140px; } .ie-mid { gap: 0; } .ie-t { padding: 10px 8px; } .ie-i { width: 36px; } }
</style>
