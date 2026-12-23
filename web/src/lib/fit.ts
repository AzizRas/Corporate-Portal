// Всплывающее меню целиком в видимой области: если край вылезает за окно или за прокручиваемый контейнер
// (панель сведений, список), меню сдвигается внутрь. Сдвиг — через CSS translate, свои top/left/transform меню не трогаем.
const PAD = 8;

function bounds(el: HTMLElement) {
  let top = PAD, left = PAD, right = window.innerWidth - PAD, bottom = window.innerHeight - PAD;
  // fixed-меню не обрезается предками — достаточно окна
  if (getComputedStyle(el).position === 'fixed') return { top, left, right, bottom };
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const s = getComputedStyle(p);
    if (s.position === 'fixed' && !/(auto|scroll|hidden|clip)/.test(s.overflow + s.overflowX + s.overflowY)) break;
    if (!/(auto|scroll|hidden|clip)/.test(s.overflow + s.overflowX + s.overflowY)) continue;
    const r = p.getBoundingClientRect();
    top = Math.max(top, r.top + 4); left = Math.max(left, r.left + 4); right = Math.min(right, r.right - 4); bottom = Math.min(bottom, r.bottom - 4);
    if (s.position === 'fixed') break;
  }
  return { top, left, right, bottom };
}

export function fitMenu(el: HTMLElement) {
  let frame = 0;
  const fit = () => {
    el.style.translate = '';
    // меню появляется с анимацией scale: без этого размер снимался бы уменьшенным и низ меню оставался за краем окна
    // (!important сильнее анимации и не перезапускает её)
    el.style.setProperty('scale', '1', 'important');
    const r = el.getBoundingClientRect(), b = bounds(el);
    el.style.removeProperty('scale');
    let dx = 0, dy = 0;
    if (r.right > b.right) dx = b.right - r.right;
    if (r.left + dx < b.left) dx = b.left - r.left;
    if (r.bottom > b.bottom) dy = b.bottom - r.bottom;
    if (r.top + dy < b.top) dy = b.top - r.top;
    if (dx || dy) el.style.translate = `${Math.round(dx)}px ${Math.round(dy)}px`;
  };
  const later = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(fit); };
  fit(); later();
  const ro = new ResizeObserver(later); ro.observe(el);
  window.addEventListener('resize', later);
  return { update: later, destroy: () => { cancelAnimationFrame(frame); ro.disconnect(); window.removeEventListener('resize', later); } };
}
