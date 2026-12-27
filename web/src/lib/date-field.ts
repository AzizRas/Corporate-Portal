import { mount, unmount } from 'svelte';
import Calendar from '../components/Calendar.svelte';

let close: (() => void) | null = null, at: HTMLInputElement | null = null;

/** Календарь портала у поля даты. Значение пишется в само поле, поэтому bind:value, min/max и required работают как раньше. */
export function openDateField(field: HTMLInputElement) {
  if (at === field) return;
  close?.();
  const done = () => { if (close !== done) return; close = null; at = null; void unmount(view); };
  const view = mount(Calendar, {
    // окно <dialog> делает недоступным всё снаружи: календарь ставим внутрь него
    target: field.closest('dialog') ?? document.body,
    props: {
      field, onclose: done,
      onpick: (v: string) => { field.value = v; field.dispatchEvent(new Event('input', { bubbles: true })); field.dispatchEvent(new Event('change', { bubbles: true })); },
    },
  });
  close = done; at = field;
}
