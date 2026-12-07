// Live hiring screens: events come over the app-wide stream (GET /api/live, scope 'hire') — no separate connection.
// A screen calls onHireChange(reload) while it initialises; it reloads right after any change — its own, or a colleague's —
// and after a lost connection comes back (changes may have been missed).
import { onLive, startLive } from '../lib/live.svelte';
const subs = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | undefined, off: (() => void) | null = null;

function fire() { clearTimeout(timer); timer = setTimeout(() => { for (const f of [...subs]) { try { f(); } catch { /* one screen must not stop the rest */ } } }, 120); }

/** Call during component init: `fn` runs after every hiring change while the component is mounted. */
export function onHireChange(fn: () => void) {
  $effect(() => {
    subs.add(fn);
    if (!off) { startLive(); off = onLive('hire', fire); }
    return () => { subs.delete(fn); if (!subs.size) { off?.(); off = null; clearTimeout(timer); } };
  });
}
