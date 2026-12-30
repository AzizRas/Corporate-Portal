// Ответ — на языке вопроса, а не интерфейса.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { langOf, replyLang } from '../src/ai-lang.js';

const is = (l: string | null, list: string[]) => list.forEach((s) => assert.equal(langOf(s), l, s));
test('узбекский: латиница, кириллица, опечатки, вперемешку', () => is('uz', ['Sen kimsan?', 'salom', 'e03 xato nma qilay', 'muzlatgich ishlamayapti', 'chegirma necha foiz', 'сен кимсан', 'кондиционер ишламаяпти нима қилай', 'музлатгич совутмаяпти', 'mijoz гарантия haqida so‘rayapti', 'Samsung kir mashina suv olmayapti', 'rahmat', 'bugun nechanchi sana', 'yo‘q', 'raxbarimga yoz kechikaman', 'qanaqa ошибка bu']));
test('русский: обычный, разговорный, транслитом', () => is('ru', ['кто ты', 'e03 ошибка чо делать', 'Samsung не включается', 'стералка не сливает', 'привет', 'спасибо', 'холодильник LG течёт', 'chto delat esli ne rabotaet', 'kak oformit vozvrat', 'дай адрес сервиса', 'тренинг когда', 'какой сегодня день']));
test('по фразе не понять — язык прошлых реплик, затем интерфейса', () => {
  is(null, ['E03', 'Samsung', 'LG F2J3', 'ok', '12345', '', 'Wi-Fi']);
  assert.equal(replyLang(['E03', 'muzlatgich buzildi', 'привет'], 'ru'), 'uz');
  assert.equal(replyLang(['E03', undefined], 'ru'), 'ru'); assert.equal(replyLang(['E03'], 'uz'), 'uz');
});
