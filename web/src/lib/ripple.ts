// Волна от точки нажатия, как в Telegram: на рядах списков, пунктах меню, вкладках и кнопках.
// Рисуется отдельным слоем поверх элемента (position: fixed по его прямоугольнику), чтобы не менять раскладку самих элементов.
const SEL = ".btn, .cl-row, [role='menuitem'], [role='menuitemcheckbox'], [role='tab'], .ci-row.link, .nv, .tabbar a, .ci-act, .rm-row, .rv-go, .cl-pt";
const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

function wave(e: PointerEvent) {
  if (e.button !== 0 || reduced()) return;
  const el = (e.target as Element | null)?.closest<HTMLElement>(SEL);
  if (!el || el.matches(':disabled, [aria-disabled="true"]')) return;
  const r = el.getBoundingClientRect();
  if (r.width < 8 || r.height < 8) return;
  const host = document.createElement('span');
  host.className = 'rp-host';
  const cs = getComputedStyle(el);
  Object.assign(host.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, borderRadius: cs.borderRadius, color: cs.color });
  const d = Math.hypot(Math.max(e.clientX - r.left, r.right - e.clientX), Math.max(e.clientY - r.top, r.bottom - e.clientY)) * 2;
  const w = document.createElement('span');
  w.className = 'rp-wave';
  Object.assign(w.style, { width: `${d}px`, height: `${d}px`, left: `${e.clientX - r.left - d / 2}px`, top: `${e.clientY - r.top - d / 2}px` });
  host.appendChild(w); document.body.appendChild(host);
  // элемент «проседает» (scale в motion.css) — слой волны проседает вместе с ним, иначе край виден полоской
  const ROW = "[role='menuitem'], [role='menuitemcheckbox'], a.cl-row, a.nv, .ci-row.link, .cl-row";
  const PRESS = "button, .btn, [role='button'], [role='tab'], .tabbar a";
  const k = el.matches(ROW) ? .985 : el.matches(PRESS) ? .96 : 1;
  if (k < 1) requestAnimationFrame(() => (host.style.scale = String(k)));
  // отпустили — волна гаснет; держат — остаётся, пока не отпустят (но не дольше 1,5 с)
  let gone = false;
  const done = () => { if (gone) return; gone = true; host.classList.add('out'); setTimeout(() => host.remove(), 340); window.removeEventListener('pointerup', done); window.removeEventListener('pointercancel', done); };
  window.addEventListener('pointerup', done); window.addEventListener('pointercancel', done);
  setTimeout(done, 1500);
}

export function startRipple() {
  document.addEventListener('pointerdown', wave, { passive: true });
}
