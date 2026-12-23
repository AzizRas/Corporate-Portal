// Имя для обращения в уведомлениях. Копия web/src/lib/person-name.ts (сервер собирается без web), одинаковость проверяет test/home-cover.test.ts.
// В базе ФИО хранится одной строкой и обычно начинается с фамилии («KARIMOV DAVRON …»), но встречается и «Рустам А.».
const SURNAME = /(ov|ova|ev|eva|yov|yova|skiy|skaya|ов|ова|ев|ева|ёв|ёва|ский|ская)$/i;
const PATRONYMIC = /(ovich|evich|ovna|evna|ович|евич|овна|евна)$/i;
const SHORT = /^\(|^\p{L}{1,2}\.|^\p{L}$/u;             // «А.», «А.Б.», «(HR)» — это не имя

/** «КАРИМОВ ДАВРОН» → «Даврон»; «Рустам А.» → «Рустам»; одно слово остаётся как есть. */
export function firstName(full: string | null | undefined): string {
  const [a = '', b] = String(full ?? '').trim().split(/\s+/);
  const nameFirst = !b || SHORT.test(b) || PATRONYMIC.test(b) || (SURNAME.test(b) && !SURNAME.test(a));
  const n = nameFirst ? a : b;
  return n.length > 1 && n === n.toUpperCase() ? n[0] + n.slice(1).toLowerCase() : n;
}
