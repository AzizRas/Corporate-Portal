// Yopilish muddati modeli: diskret «xavf» funksiyasi (Kaplan–Meier) + guruhlar bo'yicha ierarxik silliqlash.
//
//   h(d) — d kungacha ochiq turgan arizaning aynan d-kuni yopilish ehtimoli.
//   guruhda:  h(d) = (yopilgan(d) + K·h_ota(d)) / (xavf_ostida(d) + K)
//   N kun kutgan ariza t kungacha ham yopilmaslik ehtimoli: S(t | N) = (1−h(N))·…·(1−h(t))
//
// Hali ochiq arizalar ham hisobda (shu kungacha yopilmagan deb), shuning uchun natija optimistik bo'lib qolmaydi.
// Ma'lumot kam guruh o'z-o'zidan kattaroq guruhga yaqinlashadi: qo'pol chegara kerak emas.

/** Ta'mir tugagan deb hisoblanadigan statuslar. */
export const DONE = ['Готов', 'Оплачено', 'Запрос на оплату отправлен', 'Подтвержден', 'Ожидает Happy Call', 'Недозвон'];
const DROPPED = ['Отменен', 'Ложный', 'Списание', 'Сам решил'];
/** Ariza emas: modelga umuman kirmaydi. */
const SKIPPED = ['Перезвон'];

export const PARAMS = {
  window: 14, // shuncha kun ichida qabul qilingan arizalardan o'rganiladi: tartib tez o'zgaradi
  k: 20, // silliqlash kuchi: guruhda xavf ostidagi arizalar shundan kam bo'lsa, ota guruh ustun
  backup: 90, // «window» javob bera olmasa (uzoq kutgan ariza), shuncha kunlik ma'lumot olinadi
  bulk: 2.5, // kunlik yopishlar medianidan shuncha barobar ko'p bo'lsa — ommaviy yopish kuni
  stale: 30, // ommaviy kunda yopilgan va bundan eski ariza o'rganishga kirmaydi
};
const MAX = 365;
/** Eng katta guruhda ham shundan kam ariza kuzatilgan kunlar uchun taxmin qilinmaydi. */
const MIN_RISK = 20;

const number = (day) => Date.parse(`${day}T00:00:00Z`) / 86400000;
export const addDays = (day, n) => new Date((number(day) + n) * 86400000).toISOString().slice(0, 10);

/** Umumiydan aniqroqqa. DCRM’dagi dostavka belgisi ishlatilmaydi: u ariza ochilganda hali ma’lum emas. */
const LEVELS = [
  () => '',
  (r) => r.region || null,
  (r) => (r.filial ? `${r.region}|${r.filial}` : null),
  (r) => (r.product ? `${r.region}|${r.filial}|${r.product}` : null),
];

function bulkDays(rows, factor) {
  const per = new Map();
  for (const r of rows) if (r.closed) per.set(r.closed, (per.get(r.closed) ?? 0) + 1);
  const counts = [...per.values()].sort((a, b) => a - b);
  const median = counts[Math.floor(counts.length / 2)] ?? 0;
  return new Set([...per].filter(([, n]) => n > factor * median).map(([day]) => day));
}

/**
 * rows: [{received, closed, status, region, filial, product}] — har arizaning «today» kunidagi holati.
 * Qaytadi: predict(ariza, necha kundan beri ochiq) → {days}: mediana, ya'ni yarmi yopiladigan kun (qabul kunidan boshlab), yoki null.
 */
export function buildModel(rows, today, params = PARAMS) {
  const { window, k, bulk, stale } = params;
  const now = number(today);
  rows = rows.filter((r) => !SKIPPED.includes(r.status));
  const mass = bulkDays(rows, bulk);
  const levels = LEVELS.map(() => new Map());
  let used = 0;
  for (const r of rows) {
    const received = number(r.received);
    if (received > now || received <= now - window) continue;
    const done = DONE.includes(r.status);
    const end = done || DROPPED.includes(r.status) ? (r.closed ? number(r.closed) : null) : now;
    if (end === null) continue; // yopilgan, lekin sanasi noma'lum
    const days = Math.min(MAX, Math.max(0, end - received));
    if (done && days > stale && mass.has(r.closed)) continue;
    used++;
    LEVELS.forEach((key, i) => {
      const id = key(r);
      if (id === null) return;
      let g = levels[i].get(id);
      if (!g) levels[i].set(id, (g = { events: new Float64Array(MAX + 1), leaving: new Float64Array(MAX + 1), total: 0 }));
      g.total++;
      g.leaving[days]++;
      if (done) g.events[days]++;
    });
  }
  // har guruhda: d kuni xavf ostida nechta ariza bor
  for (const level of levels) {
    for (const g of level.values()) {
      g.risk = new Float64Array(MAX + 1);
      for (let d = MAX, left = 0; d >= 0; d--) g.risk[d] = left += g.leaving[d];
    }
  }

  const cache = new Map();
  function predict(r, age = 0) {
    const groups = LEVELS.map((key, i) => {
      const id = key(r);
      return id === null ? undefined : levels[i].get(id);
    });
    const id = `${age}|${LEVELS.map((key) => key(r)).join('~')}`;
    if (cache.has(id)) return cache.get(id);
    const root = groups[0];
    let alive = 1, found = null;
    for (let d = Math.max(0, age); d <= MAX && root && root.risk[d] >= MIN_RISK; d++) {
      let h = root.events[d] / root.risk[d];
      for (let i = 1; i < groups.length; i++) if (groups[i]) h = (groups[i].events[d] + k * h) / (groups[i].risk[d] + k);
      alive *= 1 - h;
      if (1 - alive >= 0.5) {
        found = { days: d };
        break;
      }
    }
    cache.set(id, found);
    return found;
  }
  return { predict, used };
}

/** Asosiy model «window» kunlik. U javob bera olmagan arizagagina uzunroq davr ishlatiladi va «long» deb belgilanadi. */
export function buildEstimator(rows, today, params = PARAMS) {
  const main = buildModel(rows, today, params);
  let backup;
  return {
    predict(r, age = 0) {
      const found = main.predict(r, age);
      if (found) return { ...found, long: false };
      backup ??= buildModel(rows, today, { ...params, window: params.backup });
      const older = backup.predict(r, age);
      return older && { ...older, long: true };
    },
  };
}
