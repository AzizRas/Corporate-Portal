// Без max браузер даёт набрать в дате год из шести цифр (222222). Ставим предел всем полям даты, где своего нет.
const MAX: Record<string, string> = { date: '9999-12-31', 'datetime-local': '9999-12-31T23:59', month: '9999-12' };
export function startDateYear() {
  document.addEventListener('focusin', (e) => {
    const el = e.target as HTMLInputElement;
    if (el.tagName === 'INPUT' && MAX[el.type] && !el.max) el.max = MAX[el.type];
  });
}
