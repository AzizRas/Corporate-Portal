// Форматтеры Intl создаются дорого (десятые доли миллисекунды каждый): в списках из сотни строк это заметная остановка экрана.
// Поэтому каждый набор настроек создаём один раз и берём из памяти. new Intl.DateTimeFormat / NumberFormat напрямую в web/src не пишем (проверяет тест).
const dates = new Map<string, Intl.DateTimeFormat>(), numbers = new Map<string, Intl.NumberFormat>();
export function dtf(locale: string, o: Intl.DateTimeFormatOptions = {}) {
  const k = locale + JSON.stringify(o);
  let f = dates.get(k);
  if (!f) dates.set(k, (f = new Intl.DateTimeFormat(locale, o)));
  return f;
}
export function nf(locale: string, o: Intl.NumberFormatOptions = {}) {
  const k = locale + JSON.stringify(o);
  let f = numbers.get(k);
  if (!f) numbers.set(k, (f = new Intl.NumberFormat(locale, o)));
  return f;
}
