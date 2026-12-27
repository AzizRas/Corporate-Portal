// Значки причин перерыва: <Icon d={KI.lunch} />. Отдельно от Icon.svelte, чтобы грузились только вместе с разделом.
import type { Kind } from './core';
export const KI: Record<Kind, string> = {
  lunch: 'M7 3v18M4 3v5a3 3 0 0 0 6 0V3M17 21v-7M17 14c-2 0-3-2-3-5s1-6 3-6z',
  tea: 'M4 9h13v6a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM17 10h1a3 3 0 0 1 0 6h-1M8 3v3M12 3v3',
  prayer: 'M20 14A8.5 8.5 0 1 1 10 4a7 7 0 0 0 10 10z',
  wc: 'M6 21V3h12v18M3 21h18M14 12h.01',
  personal: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c0-4 3.5-6 8-6s8 2 8 6',
  other: 'M4 12a1 1 0 1 0 2 0 1 1 0 1 0-2 0zM11 12a1 1 0 1 0 2 0 1 1 0 1 0-2 0zM18 12a1 1 0 1 0 2 0 1 1 0 1 0-2 0z',
  work: 'M3 8h18v12H3zM9 8V4h6v4M3 13h18',
};
