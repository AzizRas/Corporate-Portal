// Пока человек сдаёт тест, ИИ ему не отвечает: проверяет сервер, поэтому второе окно и телефон не помогут. Статьи базы знаний остаются открыты.
import { q } from './db.js';

/** Адреса, по которым можно получить ответ ИИ на свой вопрос. Проверка ответов в самом тесте и тренажёре сюда не входит. */
const ASK = ['/api/search/chat', '/api/search/chat/kb', '/api/search/chat/act', '/api/search/chat/rewrite', '/api/search/ask', '/api/kb/ask', '/api/growth/mentor', '/api/growth/mentor/stream'];
export const asksAi = (method: string, url: string) => method === 'POST' && ASK.includes(url.split('?')[0].replace(/\/+$/, ''));

/** Идёт ли тест: попытка теста урока с действием за последний час или открытая проверка готовности (она живёт 6 часов). */
export async function examRunning(userId: number): Promise<boolean> {
  return (await q(
    `SELECT EXISTS (SELECT 1 FROM quiz_attempts WHERE user_id=$1 AND finished_at IS NULL AND NOT archived AND COALESCE(seen_at, started_at) > now() - interval '1 hour')
         OR EXISTS (SELECT 1 FROM readiness_sessions WHERE user_id=$1 AND finished_at IS NULL AND started_at > now() - interval '6 hours') AS on_exam`, [userId])).rows[0].on_exam;
}
