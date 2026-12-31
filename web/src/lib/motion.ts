// Маленькие «награды» за изменение, как в Telegram: счётчик подпрыгивает, галочка ✓→✓✓ встаёт с пружиной, новая реакция выскакивает.
// Анимируется только изменение, а не первая отрисовка: открыть чат или список — спокойно, пришло новое — заметно.
export const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export function play(el: Element, cls = 'mo-pop') {
  if (reduced()) return;
  el.classList.remove(cls);
  void (el as HTMLElement).offsetWidth;   // перезапуск анимации
  el.classList.add(cls);
  el.addEventListener('animationend', () => el.classList.remove(cls), { once: true });
}

// последнее увиденное значение по ключу: если элемент пересоздан (счётчик был 0 и исчез, сообщение получило настоящий id),
// при появлении с другим значением он тоже подпрыгнет; без ключа в карте — первая отрисовка, тихо
const seen = new Map<string, unknown>();

/** use:bump={{ k: 'cl' + id, v: n }} — подпрыгнуть, когда значение изменилось */
export function bump(node: HTMLElement, p: { k?: string; v: unknown }) {
  let v = p.v;
  if (p.k !== undefined) { if (seen.has(p.k) && seen.get(p.k) !== v) play(node); seen.set(p.k, v); }
  return {
    update(n: { k?: string; v: unknown }) {
      if (n.v !== v) play(node);
      v = n.v;
      if (n.k !== undefined) seen.set(n.k, v);
    },
  };
}

/** use:reacts={m.reactions} на пузыре: новая реакция выскакивает, у изменившейся — подпрыгивает число */
export function reacts(node: HTMLElement, list: { emoji: string; count: number }[] | null | undefined) {
  let prev = new Map((list ?? []).map((r) => [r.emoji, r.count]));
  return {
    update(next: { emoji: string; count: number }[] | null | undefined) {
      const now = new Map((next ?? []).map((r) => [r.emoji, r.count]));
      const changed = [...now].filter(([e, n]) => prev.get(e) !== n).map(([e]) => e);
      prev = now;
      if (!changed.length) return;
      requestAnimationFrame(() => {
        for (const btn of node.querySelectorAll<HTMLElement>('[data-rx]')) if (changed.includes(btn.dataset.rx!)) play(btn, 'mo-rx');
      });
    },
  };
}

