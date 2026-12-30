// Обед под видом «Другого»: узнаём его в пояснении, как бы его ни написали — «abed», «0beddd», «o b e d», «обет», «tushlk», «щиув» (не та раскладка).
// Строка сводится к латинице без повторов, цифр и знаков; дальше сверяем слова. Имена (Obid, Abid), OLED и «объединение» обедом не считаются.
export const CYR: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ж: 'j', з: 'z', и: 'i', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 's', ч: 'ch', ш: 'sh', щ: 'sh',
  ъ: '', ы: 'i', ь: '', э: 'e', ю: 'yu', я: 'ya', қ: 'q', ғ: 'g', ҳ: 'h',
};
const LAT = "qwertyuiop[]asdfghjkl;'zxcvbnm,.", RUS = 'йцукенгшщзхъфывапролджэячсмитьбю';
const relay = (s: string, from: string, to: string) => [...s].map((c) => { const i = from.indexOf(c); return i < 0 ? c : to[i]; }).join('');

/** Слова пояснения: латиница, цифры-буквы (0 → o, 3 → e, 4 → a) заменены, повторы и знаки убраны. */
function words(s: string): string[] {
  const t = s.normalize('NFKD').replace(/[\p{M}\p{Cf}'’‘ʻʼ`]/gu, '');
  const raw = (t.match(/[\p{L}\p{N}@]+/gu) ?? []).filter((w) => /\p{L}/u.test(w) || w === '0' || w === '3');
  return raw.map((w) => [...w.replace(/0/g, 'o').replace(/3/g, 'e').replace(/[4@]/g, 'a').replace(/\p{N}/gu, '')].map((c) => CYR[c] ?? c).join('')
    .replace(/x/g, 'h').replace(/(.)\1+/g, '$1').replace(/ye/g, 'e')).filter(Boolean);
}

const END = '(?:a|u|e|i|om|ik|im|at|al|ali|aem|ayu|ga|ka|da|dan|ni|gani|lik|imga|imda|lanish|lanishga|lanaman|lani?b|dagi)?';
const MEAL = [
  new RegExp(`^(?:na|v)?[oa]be[dt]${END}$`), /^pobeda(?:t|l|la|em|yu)$/, new RegExp(`^(?:obde|oebd|boed|obd|oved)${END}$`),   // обед, пообедать (не «победа»)
  /^t[uo]sh?l[iyeu]?[kgq]/, /^[oa]vo?[qkg]a?t/, /^taom/, /^tamadi/, /^osh(?:ga|gani)?$/, /^osh?ona/,   // tushlik, ovqat, taom, tamaddi, osh, oshxona
  /^(?:biznes)?l[aue]nch/, /^(?:po|s)?kusha/, /^poe(?:st|m|l|la|dim|dat)$/, /^eda$|^edoi$/, /^stolov/, /^perekus/, /^(?:pro)?golod/, /^(?:eish|egani$|emak)/,
];
/** Отличается не больше чем на одну букву: пропуск, лишняя, другая или две соседние местами. */
export function near(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0; while (i < a.length && a[i] === b[i]) i++;
  const x = a.slice(i), y = b.slice(i);
  return x.slice(1) === y.slice(1) || x.slice(1) === y || x === y.slice(1) || (x.length > 1 && x[0] === y[1] && x[1] === y[0] && x.slice(2) === y.slice(2));
}
const meal = (w: string) => MEAL.some((r) => r.test(w)) || ['tushlik', 'ovqat'].some((m) => near(w.replace(/(?:dan|ga|ka|qa|da|ni)$/, ''), m));

function found(s: string): boolean {
  const w = words(s);
  // «o b e d», «o.b.e.d» — буквы по одной собираем в слово
  const glued: string[] = []; let run = '';
  for (const x of w) { if (x.length === 1) { run += x; continue; } if (run) glued.push(run); run = ''; glued.push(x); }
  if (run) glued.push(run);
  return glued.some((x, i) => {
    const next = glued[i + 1] ?? '', prev = glued[i - 1] ?? '';
    if (/^[oa]b(?:e[dt])?$|^[oa]$|^[oa]be$/.test(x) && /^[oa]be[dt](?:ga)?$/.test(x + next)) return true;   // «ob ed», «o bed»
    if (!meal(x)) return false;
    return !(/^(?:posle|do)$/.test(prev) || (/dan$/.test(x) && /^(?:keyin|kein|song|sung)/.test(next)));   // «после обеда», «obeddan keyin» — не обед
  });
}
export function noteIsLunch(note: string): boolean {
  const s = note.toLowerCase();
  return found(s) || found(relay(s, LAT, RUS)) || found(relay(s, RUS, LAT));
}
