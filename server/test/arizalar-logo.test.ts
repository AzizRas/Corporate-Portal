// Логотипы брендов: пустые поля обрезаются, подложка берёт цвет фона логотипа. База не нужна.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { trimLogo } = await import(new URL('../../web/src/ariza/brand-logo.ts', import.meta.url).href);
type C = [number, number, number, number];
const WHITE: C = [255, 255, 255, 255], GREEN: C = [0, 176, 155, 255], BLACK: C = [0, 0, 0, 255], NONE: C = [0, 0, 0, 0];
function picture(w: number, h: number, color: (x: number, y: number) => C) {
  const p = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) p.set(color(x, y), (y * w + x) * 4);
  return p;
}
const inside = (x: number, y: number, l: number, t: number, r: number, b: number) => x >= l && x < r && y >= t && y < b;

test('цветной прямоугольник в белых полях: поля убраны, подложка его цвета', () => {
  const p = picture(60, 60, (x, y) => (inside(x, y, 20, 28, 40, 32) ? WHITE : inside(x, y, 10, 15, 50, 45) ? GREEN : WHITE));
  assert.deepEqual(trimLogo(p, 60, 60), { box: { l: 20, t: 28, r: 40, b: 32 }, bg: [0, 176, 155] });
});
test('тёмный знак на белом: подложка белая, вокруг знака пусто', () => {
  const p = picture(60, 40, (x, y) => ((x - 30) ** 2 + (y - 20) ** 2 < 100 ? BLACK : WHITE));
  const { box, bg } = trimLogo(p, 60, 40);
  assert.deepEqual(bg, [255, 255, 255]); assert.deepEqual(box, { l: 21, t: 11, r: 40, b: 30 });
});
test('прозрачные поля обрезаются, цвет подложки не выдумывается', () => {
  const p = picture(40, 40, (x, y) => ((x - 20) ** 2 + (y - 20) ** 2 < 64 ? BLACK : NONE));
  assert.deepEqual(trimLogo(p, 40, 40), { box: { l: 13, t: 13, r: 28, b: 28 }, bg: null });
});
test('одноцветная картинка остаётся целой', () => {
  assert.deepEqual(trimLogo(picture(20, 10, () => GREEN), 20, 10).box, { l: 0, t: 0, r: 20, b: 10 });
});
