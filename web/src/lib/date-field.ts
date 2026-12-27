import { mount, unmount } from 'svelte';
import Calendar from '../components/Calendar.svelte';

let close: (() => void) | null = null, at: HTMLInputElement | null = null;

/** Вторая половина периода: ближайшее поле с data-range наоборот. */
function pairOf(field: HTMLInputElement) {
  const side = field.dataset.range;
  if (!side) return;
  for (let box = field.parentElement; box; box = box.parentElement) {
    const other = box.querySelector<HTMLInputElement>(`input[data-range="${side === 'from' ? 'to' : 'from'}"]`);
    if (other) return other.disabled || other.readOnly ? undefined : side === 'from' ? { from: field, to: other } : { from: other, to: field };
  }
}
const fire = (el: HTMLInputElement, type: string) => el.dispatchEvent(new Event(type, { bubbles: true }));

/** Календарь портала у поля даты. Значение пишется в само поле, поэтому bind:value, min/max и required работают как раньше.
    Поля с data-range="from" и "to" выбираются вместе; data-past добавляет готовые периоды (неделя, месяц). */
export function openDateField(field: HTMLInputElement) {
  if (at === field) return;
  close?.();
  const pair = pairOf(field);
  let dirty = false;
  const done = () => {
    if (close !== done) return;
    close = null; at = null; void unmount(view);
    if (dirty) fire(pair!.to, 'change');   // один раз на период: страница не загружает данные дважды
  };
  const view = mount(Calendar, {
    // окно <dialog> делает недоступным всё снаружи: календарь ставим внутрь него
    target: field.closest('dialog') ?? document.body,
    props: {
      field, pair, onclose: done,
      onpick: (v: string, to = '') => {
        if (!pair) { field.value = v; fire(field, 'input'); fire(field, 'change'); return; }
        for (const [el, x] of [[pair.from, v], [pair.to, to]] as const) if (el.value !== x) { el.value = x; fire(el, 'input'); dirty = true; }
      },
    },
  });
  close = done; at = field;
}
