// Разметка сообщений чата (web/src/chat/rich.ts) и общий набор реакций клиента и сервера.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseRich, plainText, toggleMark } from '../../web/src/chat/rich.ts';
import { albumRows } from '../../web/src/chat/album.ts';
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

test('Альбом: все фото по порядку, до 4 в ряд, высота разумная, широкое не режется пополам', () => {
  const land = { w: 1600, h: 900 }, port = { w: 900, h: 1600 }, sq = { w: 1000, h: 1000 };
  const shape = (p: any[]) => albumRows(p).map((r) => r.ratios.length);
  for (let n = 2; n <= 10; n++) for (const mix of [[land], [port], [sq], [land, port, sq], [{}]]) {
    const pics = Array.from({ length: n }, (_, i) => mix[i % mix.length]), rows = albumRows(pics);
    assert.equal(rows.reduce((c, r) => c + r.ratios.length, 0), n); assert.deepEqual(rows.map((r) => r.from), rows.map((_, i) => rows.slice(0, i).reduce((c, r) => c + r.ratios.length, 0)));
    const h = rows.reduce((c, r) => c + 1 / r.ratio, 0);
    assert.ok(h > 0.2 && h < 1.7, `${n} фото: высота ${h.toFixed(2)} ширины`); assert.ok(rows.every((r) => r.ratios.length <= 4));
  }
  assert.deepEqual(shape([sq, sq, sq, sq]), [2, 2]); assert.deepEqual(shape([port, port]), [2]); assert.deepEqual(shape([port, port, port]), [3]);
  const wide = { w: 1920, h: 1000 };
  assert.deepEqual(shape([wide, wide]), [1, 1], 'два снимка экрана — друг под другом'); assert.deepEqual(shape([wide, port]), [2]); assert.deepEqual(shape([sq, sq]), [2]);
});
