// Без max браузер даёт набрать в дате год из шести цифр (222222). Ставим предел всем полям даты, где своего нет.
const MAX: Record<string, string> = { date: '9999-12-31', 'datetime-local': '9999-12-31T23:59', month: '9999-12' };
export function startDateYear() {
  document.addEventListener('focusin', (e) => {
    const el = e.target as HTMLInputElement;
    if (el.tagName === 'INPUT' && MAX[el.type] && !el.max) el.max = MAX[el.type];
  });
}

// Вместо календаря браузера у всех полей даты открывается свой. На iPhone и iPad системный выбор отменить нельзя — там он и остаётся.
const IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.userAgent));
export function startDateField() {
  if (IOS) return;
  const on = (e: Event) => {
    const el = e.target as HTMLInputElement, k = (e as KeyboardEvent).key;
    if (el.tagName !== 'INPUT' || !MAX[el.type] || el.disabled || el.readOnly || (k && k !== ' ' && k !== 'F4')) return;
    const open = () => void import('./date-field').then((m) => m.openDateField(el));
    // касание части «дд.мм.гггг» Chrome не превращает в click; пауза — чтобы обычный click не попал уже в календарь
    if (e.type === 'pointerup') { if ((e as PointerEvent).pointerType !== 'mouse') setTimeout(open, 80); return; }
    e.preventDefault();
    if ((e as PointerEvent).pointerType !== 'touch') open();
  };
  document.addEventListener('pointerup', on, true);
  document.addEventListener('click', on, true);
  document.addEventListener('keydown', on, true);
}
