// Личные отметки в localStorage — отдельно для каждого аккаунта: за одним компьютером работают несколько человек.
import { app } from './state.svelte';

export function userKey(base: string) {
  const key = `${base}-${app.user?.id ?? 0}`;
  try {
    // прежний общий ключ достаётся первому вошедшему и удаляется
    const old = localStorage.getItem(base);
    if (old !== null && app.user) { if (localStorage.getItem(key) === null) localStorage.setItem(key, old); localStorage.removeItem(base); }
  } catch { /* приватный режим */ }
  return key;
}
