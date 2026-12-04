// Live hiring screens: one EventSource for the whole app (GET /api/hire/stream pings on every change under /api/hire).
// A screen calls onHireChange(reload) while it initialises; it reloads right after any change — its own, or a colleague's —
// and after a lost connection comes back (changes may have been missed). The connection closes when no screen listens.
const subs = new Set<() => void>();
let es: EventSource | null = null, timer: ReturnType<typeof setTimeout> | undefined, broken = false;

function fire() { clearTimeout(timer); timer = setTimeout(() => { for (const f of [...subs]) { try { f(); } catch { /* one screen must not stop the rest */ } } }, 120); }
function open() {
  if (es || typeof EventSource === 'undefined') return;
  es = new EventSource('/api/hire/stream');
  es.onmessage = fire;
  es.onerror = () => { broken = true; };
  es.onopen = () => { if (broken) { broken = false; fire(); } };
}
function close() { es?.close(); es = null; clearTimeout(timer); }

/** Call during component init: `fn` runs after every hiring change while the component is mounted. */
export function onHireChange(fn: () => void) {
  $effect(() => {
    subs.add(fn); open();
    return () => { subs.delete(fn); if (!subs.size) close(); };
  });
}
