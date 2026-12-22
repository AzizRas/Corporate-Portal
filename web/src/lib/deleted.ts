// Удалённый сотрудник: сервер отдаёт вместо имени эту строку (DELETED_NAME в server/src/chat-core.ts), здесь она переводится.
import { app } from './state.svelte';

export const DELETED_NAME = 'Удалённый аккаунт';
const DELETED_NAMES = [DELETED_NAME, 'O‘chirilgan hisob'];
export const isDeletedName = (n: unknown) => DELETED_NAMES.includes(String(n ?? ''));
/** Имя автора для показа */
export const personName = (n: string | null | undefined): string => (isDeletedName(n) ? DELETED_NAMES[app.lang === 'uz' ? 1 : 0] : n ?? '');
/** Первое слово имени; «Удалённый аккаунт» не сокращается */
export const firstName = (n: string | null | undefined): string => (isDeletedName(n) ? personName(n) : (n ?? '').split(/\s+/)[0]);
