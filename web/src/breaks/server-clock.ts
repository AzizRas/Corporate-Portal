// Одни часы на все таймеры перерывов. Раньше каждый ответ сервера сдвигал таймер на свою задержку в сети: секунды прыгали и пропускались,
// а ответ, пролежавший, пока компьютер спал, отбрасывал таймер назад — он «останавливался» до следующего запроса.
/** Разница часов сервера и устройства. Точность замера — половина времени запроса, поэтому более грубый замер точный не заменяет. */
export function skew() {
  let shift = 0, err = Infinity;
  return {
    /** sent и got — часы устройства до запроса и после ответа, server — время сервера в ответе. */
    add(sent: number, got: number, server: number) {
      if (!Number.isFinite(server) || got < sent) return;   // часы устройства перевели во время запроса
      const e = (got - sent) / 2, s = server - (sent + got) / 2;
      // замеры противоречат друг другу — часы устройства перевели: верим новому
      if (e < err || Math.abs(s - shift) > e + err + 50) { shift = s; err = e; }
    },
    at: (t: number) => t + shift,
  };
}
const clock = skew();
export const serverNow = () => clock.at(Date.now());
/** Запрос, ответ которого несёт server_time: заодно сверяет часы. */
export async function timed<T extends { server_time?: string }>(get: () => Promise<T>): Promise<T> {
  const sent = Date.now(), r = await get();
  if (r.server_time) clock.add(sent, Date.now(), Date.parse(r.server_time));
  return r;
}
/** Ход таймера. Четыре раза в секунду: при шаге ровно в секунду таймер время от времени перескакивал через одну. Экран включили — время верное сразу. */
export function ticking(set: (now: number) => void) {
  const f = () => set(serverNow()), t = setInterval(f, 250);
  document.addEventListener('visibilitychange', f);
  return () => { clearInterval(t); document.removeEventListener('visibilitychange', f); };
}
