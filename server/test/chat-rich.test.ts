// Разметка сообщений чата (web/src/chat/rich.ts) и общий набор реакций клиента и сервера.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseRich, plainText, toggleMark } from '../../web/src/chat/rich.ts';
import { REACTIONS } from '../src/chat-reactions.js';

const flat = (nodes: any[]): string => nodes.map((n) => n.c ? `<${n.t}>${flat(n.c)}</${n.t}>` : n.t === 'text' ? n.s : `<${n.t}:${n.s}>`).join('');

test('Разметка: жирный, курсив, зачёркнутый, код, блок кода, скрытый; вложенность и ссылки', () => {
  assert.equal(flat(parseRich('a **b** __c__ ~~d~~ `e` ||f||')), 'a <b>b</b> <i>c</i> <s>d</s> <code:e> <spoiler>f</spoiler>');
  assert.equal(flat(parseRich('**жирный __и курсив__**')), '<b>жирный <i>и курсив</i></b>');
  assert.equal(flat(parseRich('```js\nconst a = **1**;\n```')), '<pre:const a = **1**;\n>', 'внутри кода разметки нет');
  assert.equal(flat(parseRich('см. https://x.uz/a__b__c и **https://y.uz**')), 'см. <url:https://x.uz/a__b__c> и <b><url:https://y.uz></b>', 'ссылка не ломается');
  assert.equal(flat(parseRich('привет @Иван Петров, как дела', ['@Иван Петров'])), 'привет <mn:@Иван Петров>, как дела', 'подсвечено только имя');
  assert.equal(flat(parseRich('**незакрытый')), '**незакрытый');
  assert.equal(plainText('**a** ||секрет|| `c`'), 'a •••••• c');
});

test('Кнопки форматирования: обернуть выделение и снять повторным нажатием', () => {
  const on = toggleMark('ab cd ef', 3, 5, '**');
  assert.deepEqual(on, { value: 'ab **cd** ef', start: 5, end: 7 });
  assert.deepEqual(toggleMark(on.value, on.start, on.end, '**'), { value: 'ab cd ef', start: 3, end: 5 });
});

test('Реакции: набор клиента совпадает с сервером', () => {
  const src = fs.readFileSync(new URL('../../web/src/chat/stickers.ts', import.meta.url), 'utf8');
  const block = /export const REACTIONS = \[([\s\S]*?)\] as const/.exec(src)![1];
  assert.deepEqual([...block.matchAll(/'([^']+)'/g)].map((m) => m[1]), [...REACTIONS]);
});
