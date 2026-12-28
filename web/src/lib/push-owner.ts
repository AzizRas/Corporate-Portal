// Чьё это устройство для push. Отдельный файл: нужен только при входе и выходе, в стартовый не попадает.
import { api } from './api';
import { pushSupported } from './push';

const current = async () => (pushSupported() ? (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription() : null);
/** Подписка браузера переживает смену аккаунта: закрепить её за тем, кто вошёл сейчас. */
export async function attachPush() {
  const sub = await current();
  if (sub) await api.post('/api/push/subscribe', sub.toJSON());
}
/** Выход: сервер забывает устройство, подписка в браузере остаётся — при следующем входе attachPush вернёт её. */
export async function detachPush() {
  const sub = await current();
  if (sub) await api.post('/api/push/unsubscribe', { endpoint: sub.endpoint });
}
