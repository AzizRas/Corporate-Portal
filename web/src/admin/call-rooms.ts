// Компьютеры для звонков на плане залов: типы и состояние стола.
export type Worker = { id: number; name: string; seat_id: number | null; version: string; seen_at: string | null; online: boolean; working: boolean; done_today: number; audio_today: number; work_today: number };
export type PlanSeat = { id: number; room: number; no: number; name: string | null };
/** work — распознаёт звонок, idle — на связи и ждёт, off — нет связи, fresh — код выдан, программа ещё не подключалась, none — компьютера на столе нет. */
export type PcState = 'work' | 'idle' | 'off' | 'fresh' | 'none';
export const pcState = (w?: Pick<Worker, 'online' | 'working' | 'seen_at'>): PcState => (!w ? 'none' : w.online ? (w.working ? 'work' : 'idle') : w.seen_at ? 'off' : 'fresh');
