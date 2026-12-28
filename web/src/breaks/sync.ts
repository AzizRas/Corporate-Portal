// Живые данные перерывов. Событие SSE (и ответ на своё действие) несёт готовое состояние людей — страница вставляет его сразу, без запроса.
// Перечитывать нужно, только если событие общее (места, настройки, переподключение) или человека на странице нет. v — порядок: опоздавший старый ответ не затирает новое.
import type { Clear, Item, Presence, Room } from './core';
export interface Patch { user_id: number; items: Item[]; used: { lunch: number; rest: number }; clears?: Clear[]; presence?: Presence | null; off?: string | null }
export interface LiveBreaks { v?: number; people?: Patch[] }
type Row = { user_id?: number; items?: Item[]; used?: Patch['used']; clears?: Clear[]; presence?: Presence | null; off?: string | null };

/** Событие «сколько вышло из залов»: обновляет счётчик своего зала; более старое событие пропускаем. */
export function applyRoom(d: { v?: number; seat?: { room: number; no_limit?: boolean } | null; room?: Room | null } | null, ev: { v?: number; rooms?: Record<string, Room>; [k: string]: unknown }) {
  const r = d?.seat && !d.seat.no_limit && ev.rooms?.[d.seat.room];
  if (d && r && ev.v! > (d.room?.v ?? d.v ?? 0)) d.room = { ...r, v: ev.v };
}

/** rows — где на странице лежат люди. one — на странице один человек: события о других её не касаются, перечитывать из-за них не нужно. */
export function sync<D extends { v?: number }>(rows: (d: D) => Row[], one = false) {
  let recent: Required<LiveBreaks>[] = [];
  const seen = new Map<number, number>();   // человек → версия, которая сейчас показана
  const put = (d: D, ev: Required<LiveBreaks>) => {
    const at = rows(d); let all = true;
    for (const p of ev.people) {
      const r = at.find((x) => x.user_id === p.user_id);
      if (!r) { all = all && one; continue; }
      if (ev.v <= (seen.get(p.user_id) ?? d.v ?? 0)) continue;
      r.items = p.items; r.used = p.used; if (p.clears) r.clears = p.clears; if (p.presence !== undefined) r.presence = p.presence; if (p.off !== undefined) r.off = p.off;
      seen.set(p.user_id, ev.v);
    }
    return all;
  };
  return {
    /** Пришёл полный ответ: что показывать. События новее ответа накладываются сверху. */
    fresh(next: D, prev: D | null): D {
      if (prev?.v && next.v && next.v < prev.v && prev.v - next.v < 60_000) return prev;
      seen.clear(); recent = recent.filter((e) => e.v > (next.v ?? 0));
      for (const e of recent) put(next, e);
      return next;
    },
    /** Событие: true — уже на странице, false — нужно перечитать. */
    apply(d: D | null, ev: LiveBreaks | undefined): boolean {
      if (!ev?.v || !ev.people) return false;
      recent = [...recent.slice(-49), ev as Required<LiveBreaks>];
      return !!d && put(d, ev as Required<LiveBreaks>);
    },
  };
}
