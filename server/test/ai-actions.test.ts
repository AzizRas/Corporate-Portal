// Команды в окне «Спросить ИИ»: что узнаём, кого находим, что готовим. Запуск: npx tsx --test test/ai-actions.test.ts (БД не нужна)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readBefore, smallTalk, unname } from '../src/ai-talk.js';
import { askBody, bodyOf, findPerson, hideNames, insteadOf, looksLikeName, matchPeople, taskTitle, pageQuery, parseCommand, type WriteCmd } from '../src/ai-actions.js';
import { findDates } from '../src/ai-dates.js';
import { HELP_TOPICS, scoreTopics } from '../src/help-topics.js';

const TEAM = ['RAHIMOV AZIZ', 'KARIMOV AZIZ OLIM O‘G‘LI', 'TOSHEV BAKIR', 'Каримова Мадина', 'Юсупова Алия', 'Хасанов Шерзод', 'QODIROVA GULNORA', 'Ergashev Boburjon'].map((name) => ({ name }));
const write = (s: string) => {
  const c = parseCommand(s) as WriteCmd | null;
  if (c?.kind !== 'write') return c?.kind ?? null;
  const m = matchPeople(TEAM, c), b = bodyOf(s, c, m.used);
  return { who: m.hits.map((x) => x.name.split(' ').slice(0, 2).join(' ')), guess: m.guess, ...b };
};

test('написать коллеге: узбекский, кириллица и русский', () => {
  assert.deepEqual(write('bakirga yoz'), { who: ['TOSHEV BAKIR'], guess: false, body: '', clean: true });
  assert.deepEqual(write('Bakirga xabar yozib yubor'), { who: ['TOSHEV BAKIR'], guess: false, body: '', clean: true });
  assert.deepEqual(write('Азизга ёз, 15 дақиқа кечикаман'), { who: ['RAHIMOV AZIZ', 'KARIMOV AZIZ'], guess: false, body: '15 дақиқа кечикаман', clean: true });
  assert.deepEqual(write('Aziz Rahimovga yoz: 15 daqiqa kechikaman'), { who: ['RAHIMOV AZIZ'], guess: false, body: '15 daqiqa kechikaman', clean: true });
  assert.deepEqual(write('Напиши Бакиру, что я опоздаю на 15 минут'), { who: ['TOSHEV BAKIR'], guess: false, body: 'Я опоздаю на 15 минут', clean: true });
  assert.deepEqual(write('напиши пожалуйста Мадине Каримовой позвони мне'), { who: ['Каримова Мадина'], guess: false, body: 'Позвони мне', clean: true });
  assert.deepEqual(write('Скажи Алие, что отчёт готов'), { who: ['Юсупова Алия'], guess: false, body: 'Отчёт готов', clean: true });
  assert.deepEqual(write('Sherzodga kech qolaman deb ayt'), { who: ['Хасанов Шерзод'], guess: false, body: 'Kech qolaman', clean: true });
  assert.deepEqual(write('Bakirga ertaga kelmasligimni aytib qo‘y'), { who: ['TOSHEV BAKIR'], guess: false, body: 'Ertaga kelmasligimni', clean: false });
});
test('имя с ошибкой — только предложение, незнакомое имя — пусто', () => {
  assert.deepEqual([(write('Bokirga yoz') as any).who, (write('Bokirga yoz') as any).guess], [['TOSHEV BAKIR'], true]);
  assert.deepEqual((write('Zafarga yoz') as any).who, []);
});
test('не имя — значит вопрос', () => {
  const is = (s: string) => looksLikeName(s, parseCommand(s) as WriteCmd);
  for (const s of ['zafarga yoz', 'Zafarga xabar yoz', 'Напиши Зафару', 'скажи Зафару привет']) assert.ok(is(s), s);
  for (const s of ['скажи график работы', 'Скажи номер сервиса', 'kompressorga gaz yubor', 'Muzlatgich ishlamayapti, ustaga ayting', 'Напиши поздравление с новым годом']) assert.ok(!is(s), s);
  assert.equal(parseCommand('Bugun nima yangilik bor'), null); assert.equal(parseCommand('Открой счёт клиента'), null);
});
test('вопросы и просьбы о тексте командой не считаются', () => {
  for (const s of ['Mijozga qanday javob yozish kerak?', 'Mijozga yozib ber', 'Напиши ответ клиенту про возврат', 'Как написать Азизу?', 'menga yozib ber', 'Как оформить возврат товара?', 'Сколько длится обед у клиента в сервисе?',
    'Клиент хочет открыть холодильник, дверь не открывается', 'Клиент просит приезд мастера в выходной', 'Ta’til necha kun beriladi?', 'Сколько дней отпуск?', 'Vazifa nima degani?', 'Kafolat muddati qancha?', 'Tanaffus qoidalari qanday?', 'Перерыв в работе кондиционера, что делать?']) assert.equal(parseCommand(s), null, s);
});
test('группа, руководитель, запрещённые действия', () => {
  assert.equal((parseCommand('Hammaga yoz, ertaga yig‘ilish') as any).to, 'many'); assert.equal((parseCommand('напиши всем') as any).to, 'many');
  assert.equal((parseCommand('Rahbarimga yoz, kechikaman') as any).to, 'leader'); assert.equal((parseCommand('напиши начальнику') as any).to, 'leader');
  for (const s of ['Azizning dam olishini tasdiqla', 'Одобри отпуск Азиза', 'удали сотрудника']) assert.equal(parseCommand(s)?.kind, 'no', s);
});
test('перерыв', () => {
  for (const [s, k] of [['Choyga chiqaman', 'tea'], ['иду на обед', 'lunch'], ['tushlik', 'lunch'], ['Namozga ketdim', 'prayer'], ['tanaffus olaman', null], ['хочу перерыв', null], ['Bugun nechta tanaffus oldim?', null], ['выхожу в туалет', 'wc'], ['чой', 'tea']] as const)
    assert.deepEqual(parseCommand(s), { kind: 'break', pick: k }, s);
});
test('открыть страницу', () => {
  const page = (s: string) => { const c = parseCommand(s) as any; return c?.kind === 'open' ? scoreTopics(pageQuery(c.query), HELP_TOPICS)[0]?.t.route : c; };
  assert.equal(page('jadvalimni och'), '/schedule'); assert.equal(page('открой мой график'), '/schedule'); assert.equal(page('Kutubxonani ochib ber'), '/library');
  assert.equal(page('maoshimni ko‘rsat'), '/pay'); assert.equal(page('перейди в базу знаний'), '/kb'); assert.equal(page('muzlatgichni och'), undefined);
});

const NOW = '2026-12-30';   // среда
const days = (s: string) => findDates(s, NOW).dates.map((d) => d.day);
test('даты живой речью', () => {
  assert.deepEqual(days('ertaga'), ['2026-12-31']); assert.deepEqual(days('послезавтра'), ['2027-01-01']); assert.deepEqual(days('juma kuni dam olmoqchiman'), ['2027-01-01']);
  assert.deepEqual(days('в среду'), ['2027-01-06'], 'сегодня среда — значит следующая'); assert.deepEqual(days('25-yanvar kuni'), ['2027-01-25']); assert.deepEqual(days('31 декабря'), ['2026-12-31']);
  assert.deepEqual(days('с 5 по 15 января'), ['2027-01-05', '2027-01-15']); assert.deepEqual(days('5-15 yanvar'), ['2027-01-05', '2027-01-15']); assert.deepEqual(days('5-yanvardan 15-yanvargacha'), ['2027-01-05', '2027-01-15']);
  assert.deepEqual(days('10.02.2027'), ['2027-02-10']); assert.deepEqual(days('31 февраля'), []); assert.deepEqual(days('у меня 3 вопроса'), []);
  assert.equal(findDates('с 5 января на 3 дня', NOW).days, 3); assert.equal(findDates('hisobot, jumagacha', NOW).dates[0].till, true); assert.equal(findDates('отчёт до пятницы', NOW).dates[0].till, true);
});
test('выходной, отпуск, больничный', () => {
  for (const [s, m] of [['Juma kuni dam olmoqchiman', 'day'], ['dam olaman', 'day'], ['Можно выходной в пятницу?', 'day'], ['хочу отпуск с 5 по 15 января', 'vacation'], ['5-yanvardan ta’til olmoqchiman', 'vacation'], ['Заболел, не приду', 'sick'], ['kasal bo‘ldim', 'sick']] as const)
    assert.deepEqual(parseCommand(s), { kind: 'off', mode: m }, s);
});
test('задачи: поручить и отметить', () => {
  for (const s of ['Madinaga vazifa ber: hisobot tayyorla, jumagacha', 'Поставь задачу Мадине: подготовить отчёт до пятницы']) {
    assert.equal(parseCommand(s)?.kind, 'task', s);
    const m = findPerson(TEAM, s); assert.deepEqual(m.hits.map((x) => x.name), ['Каримова Мадина'], s);
    const d = findDates(s, NOW).dates; assert.equal(d[0].day, '2027-01-01');
    assert.equal(taskTitle(s, m.used, d), s.startsWith('M') ? 'Hisobot tayyorla' : 'Подготовить отчёт', s);
  }
  for (const s of ['Hisobot vazifasini bajardim', 'сделал задачу по отчёту']) assert.equal(parseCommand(s)?.kind, 'done', s);
});
test('вопрос руководству, день, приход', () => {
  assert.deepEqual(parseCommand('Rahbariyatga taklif: choyxona ochaylik'), { kind: 'ask', ask: 'suggestion' }); assert.equal(askBody('Rahbariyatga taklif: choyxona ochaylik'), 'Choyxona ochaylik');
  assert.deepEqual(parseCommand('Вопрос руководству: когда премия?'), { kind: 'ask', ask: 'question' }); assert.equal(askBody('Вопрос руководству: когда премия?'), 'Когда премия?');
  for (const s of ['Bugun nima ishim bor?', 'Что у меня сегодня?', 'mening kunim']) assert.equal(parseCommand(s)?.kind, 'day', s);
  assert.equal((parseCommand('ishga keldim') as any).topic, 'checkin');
});
test('сообщение важнее слов внутри него', () => {
  for (const s of ['Bakirga yoz: vazifani bajardim', 'Rahbarimga yoz, ertaga dam olmoqchiman', 'Напиши Азизу, что заболел']) assert.equal(parseCommand(s)?.kind, 'write', s);
});
test('модели показываем только просьбы, имена скрыты', () => {
  assert.deepEqual(hideNames('Bakirga va Мадине Каримовой aytib qo‘y', TEAM), { text: '[X1] va [X2] [X3] aytib qo‘y', words: ['Bakirga', 'Мадине', 'Каримовой'] });
});

test('обращение к помощнице по имени убирается, остальной текст не меняется', () => {
  for (const [a, b] of [['Dariana, Azizga yoz: kechikaman', 'Azizga yoz: kechikaman'], ['Дариана напиши Азизу', 'напиши Азизу'], ['choyga chiqaman, Dariana!', 'choyga chiqaman'], ['Dariana', 'salom'], ['Darianaga yoz', 'Darianaga yoz'], ['напиши Dariana', 'напиши Dariana'], ['Dariana kim?', 'Dariana kim?']]) assert.equal(unname(a), b, a);
  assert.equal(smallTalk(unname('Salom, Dariana!')), 'hi'); assert.equal(smallTalk(unname('спасибо, Dariana')), 'thanks');
});

test('простые вопросы узнаём без модели, похожие рабочие вопросы — нет', () => {
  const is = (k: string, l: string[]) => l.forEach((s) => assert.equal(smallTalk(s), k, s));
  is('date', ['bugun sana nechi?', 'bugun qaysi kun', 'Bugun nechanchi sana', 'ertaga qaysi kun', 'бугун сана нечи', 'Какое сегодня число?', 'какой сегодня день недели', 'bugungi sana']);
  is('time', ['soat nechi', 'soat necha bo‘ldi?', 'hozir soat nechi', 'который час', 'сколько времени?']);
  is('hi', ['salom', 'Assalomu alaykum', 'Ассалому алайкум', 'привет', 'Добрый день', 'salom yaxshimisiz']);
  is('thanks', ['rahmat', 'Katta rahmat!', 'спасибо большое']); is('help', ['nima qila olasan?', 'Что ты умеешь?']); is('who', ['sen kimsan', 'Isming nima?', 'кто ты', 'Как тебя зовут?', 'Dariana kim?']);
  is('manager', ['rahbarim kim', 'Mening rahbarim kim?', 'кто мой руководитель']); is('shift', ['ertaga ishlaymanmi', 'juma kuni ishlaymanmi?', 'завтра я работаю?']); is('next_off', ['qachon dam olaman']);
  for (const s of ['soat nechida ochiladi', 'necha kun ta’til beriladi', 'chegirma necha foiz', 'kafolat necha yil', 'E4 xatosi nima', 'rahbar kim', 'kim mening mijozim', 'какой день доставки', 'yaxshi mahsulot qaysi', 'сколько стоит доставка']) assert.equal(smallTalk(s), null, s);
});
test('предыстория: чужие поля и мусор отбрасываются', () => {
  assert.deepEqual(readBefore('x'), []); assert.deepEqual(readBefore([{}, null, 5]), []);
  const [b] = readBefore([{ q: 'a'.repeat(900), card: { kind: 'write', to: '7', state: 'x', evil: 1 } }]);
  assert.equal(b.q.length, 300); assert.deepEqual([b.card!.to, b.card!.state, (b.card as any).evil], [7, 'ждёт кнопки', undefined]);
});
test('мысль стоит раньше слова «taklif»', () => { assert.equal(askBody('ishxonaga konditsioner qo‘yishsin degan taklif bor edi'), 'Ishxonaga konditsioner qo‘yishsin'); });
test('замена получателя', () => { assert.equal(insteadOf('Bakirga emas, Abubakirga'), 'Abubakirga'); assert.equal(insteadOf('не Бакиру, а Абубакиру'), 'Абубакиру'); assert.equal(insteadOf('Bakirga yoz'), ''); assert.equal(insteadOf('kerak emas'), ''); });
