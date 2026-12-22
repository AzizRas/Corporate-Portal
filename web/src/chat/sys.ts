// Текст системного события чата («создал группу», «покинул канал», «вернулся») — в ленте и в превью списка чатов.
import { wt } from '../lib/w18n';
import { personName } from '../lib/deleted';

export function sysText(s: any, kind?: string): string {
  if (!s?.type) return wt('ch_pv_event');
  const channel = kind === 'channel' && (s.type === 'left' || s.type === 'returned') ? '_channel' : '';
  return wt(`ch_sys_${s.type}${channel}`, { a: personName(s.actor), n: s.name ?? '', names: (s.names ?? []).map(personName).join(', ') });
}
