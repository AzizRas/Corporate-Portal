// «Кто печатает» — одинаково в шапке чата и в списке, как в Telegram:
// «Азизбек печатает», «Азизбек и Дильноза печатают», «Азизбек и ещё 2 печатают». В личке имя не нужно.
import { wt } from '../lib/w18n';
import { firstName } from '../lib/person-name';

export function typingLabel(names: string[], dm: boolean): string {
  if (!names.length) return '';
  if (dm) return wt('ch_typing');
  const [a, b] = names.map(firstName);
  return names.length === 1 ? wt('ch_typing_one', { n: a })
    : names.length === 2 ? wt('ch_typing_two', { a, b }) : wt('ch_typing_many', { a, n: names.length - 1 });
}
