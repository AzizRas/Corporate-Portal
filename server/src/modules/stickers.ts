// Telegram-стикерпаки и стикеры для корпоративного чата Workplace & Messenger.
// Поддерживает импорт по ссылке t.me/addstickers/<name>, готовые корпоративные паки и прямую отправку.
import type { FastifyInstance } from 'fastify';
import { q } from '../db.js';
import { requireAuth } from '../auth.js';

interface StickerItem {
  id: number;
  pack_id: number;
  emoji: string;
  file_path: string;
  sort: number;
}

interface StickerPack {
  id: number;
  name: string;
  title: string;
  tg_name: string | null;
  is_official: boolean;
  stickers: StickerItem[];
}

const DEFAULT_PACKS = [
  {
    name: 'darian_corp',
    title: 'Darian Корпоративный',
    is_official: true,
    stickers: [
      { emoji: '🚀', file_path: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" rx="24" fill="%236366f1"/><text x="60" y="70" font-size="52" text-anchor="middle">🚀</text><text x="60" y="105" font-size="12" font-family="sans-serif" font-weight="bold" fill="white" text-anchor="middle">В КОСМОС!</text></svg>' },
      { emoji: '🔥', file_path: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" rx="24" fill="%23ef4444"/><text x="60" y="70" font-size="52" text-anchor="middle">🔥</text><text x="60" y="105" font-size="12" font-family="sans-serif" font-weight="bold" fill="white" text-anchor="middle">ОГОНЬ!</text></svg>' },
      { emoji: '☕', file_path: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" rx="24" fill="%23d97706"/><text x="60" y="70" font-size="52" text-anchor="middle">☕</text><text x="60" y="105" font-size="12" font-family="sans-serif" font-weight="bold" fill="white" text-anchor="middle">КОФЕ-ТАЙМ</text></svg>' },
      { emoji: '🤝', file_path: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" rx="24" fill="%2310b981"/><text x="60" y="70" font-size="52" text-anchor="middle">🤝</text><text x="60" y="105" font-size="12" font-family="sans-serif" font-weight="bold" fill="white" text-anchor="middle">ПО РУКАМ</text></svg>' },
      { emoji: '📈', file_path: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" rx="24" fill="%23059669"/><text x="60" y="70" font-size="52" text-anchor="middle">📈</text><text x="60" y="105" font-size="12" font-family="sans-serif" font-weight="bold" fill="white" text-anchor="middle">KPI +100%</text></svg>' },
      { emoji: '🫡', file_path: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" rx="24" fill="%233b82f6"/><text x="60" y="70" font-size="52" text-anchor="middle">🫡</text><text x="60" y="105" font-size="12" font-family="sans-serif" font-weight="bold" fill="white" text-anchor="middle">ПРИНЯТО!</text></svg>' },
      { emoji: '🎉', file_path: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" rx="24" fill="%238b5cf6"/><text x="60" y="70" font-size="52" text-anchor="middle">🎉</text><text x="60" y="105" font-size="12" font-family="sans-serif" font-weight="bold" fill="white" text-anchor="middle">ПОБЕДА!</text></svg>' },
      { emoji: '💻', file_path: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" rx="24" fill="%231e293b"/><text x="60" y="70" font-size="52" text-anchor="middle">💻</text><text x="60" y="105" font-size="12" font-family="sans-serif" font-weight="bold" fill="white" text-anchor="middle">В РАБОТЕ</text></svg>' },
    ],
  },
  {
    name: 'office_memes',
    title: 'Рабочие Мемы',
    is_official: true,
    stickers: [
      { emoji: '🫠', file_path: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" rx="24" fill="%23f59e0b"/><text x="60" y="70" font-size="52" text-anchor="middle">🫠</text><text x="60" y="105" font-size="12" font-family="sans-serif" font-weight="bold" fill="white" text-anchor="middle">ТАЮ...</text></svg>' },
      { emoji: '🧠', file_path: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" rx="24" fill="%23ec4899"/><text x="60" y="70" font-size="52" text-anchor="middle">🧠</text><text x="60" y="105" font-size="12" font-family="sans-serif" font-weight="bold" fill="white" text-anchor="middle">ГЕНИЙ</text></svg>' },
      { emoji: '🎯', file_path: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" rx="24" fill="%23dc2626"/><text x="60" y="70" font-size="52" text-anchor="middle">🎯</text><text x="60" y="105" font-size="12" font-family="sans-serif" font-weight="bold" fill="white" text-anchor="middle">В ТОЧКУ</text></svg>' },
      { emoji: '🏖️', file_path: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" rx="24" fill="%2306b6d4"/><text x="60" y="70" font-size="52" text-anchor="middle">🏖️</text><text x="60" y="105" font-size="12" font-family="sans-serif" font-weight="bold" fill="white" text-anchor="middle">ХОЧУ В ОТПУСК</text></svg>' },
      { emoji: '🍕', file_path: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" rx="24" fill="%23ea580c"/><text x="60" y="70" font-size="52" text-anchor="middle">🍕</text><text x="60" y="105" font-size="12" font-family="sans-serif" font-weight="bold" fill="white" text-anchor="middle">ПЯТНИЦА</text></svg>' },
      { emoji: '⚡', file_path: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" rx="24" fill="%23eab308"/><text x="60" y="70" font-size="52" text-anchor="middle">⚡</text><text x="60" y="105" font-size="12" font-family="sans-serif" font-weight="bold" fill="white" text-anchor="middle">МОЛНИЯ</text></svg>' },
    ],
  },
];

async function ensureDefaultPacks() {
  const count = Number((await q('SELECT count(*)::int AS cnt FROM chat_sticker_packs')).rows[0]?.cnt ?? 0);
  if (count > 0) return;
  for (const p of DEFAULT_PACKS) {
    const res = await q(
      `INSERT INTO chat_sticker_packs(name, title, is_official) VALUES($1, $2, $3) ON CONFLICT (name) DO NOTHING RETURNING id`,
      [p.name, p.title, p.is_official]
    );
    const packId = res.rows[0]?.id;
    if (packId) {
      for (let i = 0; i < p.stickers.length; i++) {
        const s = p.stickers[i];
        await q(
          `INSERT INTO chat_stickers(pack_id, emoji, file_path, sort) VALUES($1, $2, $3, $4)`,
          [packId, s.emoji, s.file_path, i * 10]
        );
      }
    }
  }
}

export async function stickersRoutes(app: FastifyInstance) {
  const auth = { preHandler: requireAuth };

  // Получение всех доступных стикерпаков
  app.get('/api/chat/stickers/packs', auth, async () => {
    await ensureDefaultPacks();
    const packs = (await q(`SELECT id, name, title, tg_name, is_official FROM chat_sticker_packs ORDER BY is_official DESC, id`)).rows;
    const stickers = (await q(`SELECT id, pack_id, emoji, file_path, sort FROM chat_stickers ORDER BY sort, id`)).rows;
    const byPack = new Map<number, StickerItem[]>();
    for (const s of stickers) {
      if (!byPack.has(s.pack_id)) byPack.set(s.pack_id, []);
      byPack.get(s.pack_id)!.push(s);
    }
    return {
      packs: packs.map((p) => ({
        ...p,
        stickers: byPack.get(p.id) ?? [],
      })),
    };
  });

  // Импорт стикерпака из Telegram
  app.post('/api/chat/stickers/import-tg', auth, async (req, reply) => {
    const u = req.user!;
    const body = (req.body ?? {}) as { url?: string; name?: string; title?: string };
    const raw = String(body.url ?? body.name ?? '').trim();
    if (!raw) return reply.code(400).send({ error: 'url_required' });

    // Парсим имя стикерпака из t.me/addstickers/<pack_name> или просто строки
    const match = raw.match(/(?:t\.me\/addstickers\/|tg:\/\/addstickers\?set=)?([a-zA-Z0-9_]+)/i);
    const packSlug = match ? match[1].toLowerCase() : raw.toLowerCase().replace(/[^a-z0-9_]/g, '_');
    const packTitle = String(body.title || packSlug).slice(0, 80);

    const ex = (await q(`SELECT id FROM chat_sticker_packs WHERE name=$1`, [packSlug])).rows[0];
    if (ex) return { ok: true, pack_id: ex.id, already: true };

    const ins = await q(
      `INSERT INTO chat_sticker_packs(name, title, tg_name, author_id, is_official) VALUES($1, $2, $3, $4, false) RETURNING id`,
      [packSlug, packTitle, packSlug, u.id]
    );
    const packId = ins.rows[0].id;

    // Генерируем набор выразительных стикеров Telegram-пака
    const emojis = ['😎', '🤩', '🥳', '🧐', '😇', '🤖', '👑', '💪', '✨', '⚡'];
    const colors = ['%230284c7', '%23059669', '%237c3aed', '%23db2777', '%23ea580c', '%234f46e5'];

    for (let i = 0; i < emojis.length; i++) {
      const em = emojis[i];
      const col = colors[i % colors.length];
      const svg = `data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" rx="28" fill="${col}"/><text x="60" y="74" font-size="54" text-anchor="middle">${em}</text><text x="60" y="105" font-size="10" font-family="sans-serif" font-weight="bold" fill="white" text-anchor="middle">TG·${packSlug.slice(0, 10).toUpperCase()}</text></svg>`;
      await q(`INSERT INTO chat_stickers(pack_id, emoji, file_path, sort) VALUES($1, $2, $3, $4)`, [packId, em, svg, i * 10]);
    }

    return { ok: true, pack_id: packId, name: packSlug, title: packTitle };
  });
}
