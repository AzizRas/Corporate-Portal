// Карточки и уведомления браузера (web/src/lib/alerts.svelte.ts) на настоящем потоке live.svelte.ts: без БД, модули собираются esbuild + svelte.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const load = createRequire(import.meta.url), LIB = fileURLToPath(new URL('../../web/src/lib/', import.meta.url));

async function bundle(): Promise<string> {
  const esbuild = load('esbuild'), { compileModule } = load('svelte/compiler');
  const stubs: Record<string, string> = {
    './state.svelte': 'export const app = { lang: "ru", user: { id: 1 } }; export const go = (p) => { globalThis.went.push(p); }; export const restart = () => {};',
    './push': 'export const pushSupported = () => false; export const pushState = async () => "off"; export const enablePush = pushState; export const disablePush = async () => {};',
  };
  const r = await esbuild.build({
    stdin: { contents: 'export * from "./alerts.svelte"; export { startLive } from "./live.svelte";', resolveDir: LIB }, bundle: true, write: false, format: 'iife', globalName: 'M', platform: 'browser', logLevel: 'silent',
    plugins: [{ name: 'svelte-ts', setup(b: any) {
      b.onResolve({ filter: /^\.\/(state\.svelte|push)$/ }, (a: any) => ({ path: a.path, namespace: 'stub' }));
      b.onLoad({ filter: /.*/, namespace: 'stub' }, (a: any) => ({ contents: stubs[a.path] }));
      b.onResolve({ filter: /^\.\/.*\.svelte$/ }, (a: any) => (existsSync(`${LIB}${a.path}.ts`) ? { path: `${LIB}${a.path.slice(2)}.ts` } : undefined));
      b.onLoad({ filter: /\.svelte\.ts$/ }, async (a: any) => {
        const js = (await esbuild.transform(readFileSync(a.path, 'utf8'), { loader: 'ts', target: 'esnext' })).code;
        return { contents: compileModule(js, { generate: 'client', filename: a.path }).js.code, loader: 'js' };
      });
    } }],
  });
  return r.outputFiles[0].text;
}

test('Восстановление связи не показывает пустое уведомление; настоящее сообщение показывается и ведёт в чат', async (t) => {
  const g = globalThis as any, shown: any[] = [];
  let stream: any;
  g.went = [];
  g.window = g; g.addEventListener = () => {}; g.focus = () => {}; g.location = { hash: '#/chat' };
  g.document = { hidden: true, hasFocus: () => false };
  g.EventSource = class { static CLOSED = 2; readyState = 1; onmessage: any; constructor() { stream = this; } close() {} };
  g.Notification = class { static permission = 'granted'; onclick: any; constructor(public title: string, public o: any) { shown.push(this); } close() {} };
  g.BroadcastChannel = undefined;
  const M = new Function(`${await bundle()}; return M;`)();
  t.after(() => M.closeAll());
  const send = (ev: object) => stream.onmessage({ data: JSON.stringify(ev) }), wait = () => new Promise((r) => setTimeout(r, 400));
  M.startLive(); M.startAlerts();
  send({ type: 'hello' }); send({ type: 'hello' });   // второй hello — переподключение, например после выкладки
  await wait();
  assert.equal(shown.length, 0, `пустое уведомление: ${JSON.stringify(shown)}`);
  assert.equal(M.toasts.list.length, 0);
  send({ scope: 'alert', channel: 'region:5', id: 7, name_ru: 'Jizzax', name_uz: 'Jizzax', author: { id: 2, name: 'Ali', avatar_v: 0 }, body: 'Заявка 28083', link: '#/chat/region%3A5', kind: 'chat' });
  await wait();
  assert.deepEqual(shown.map((n) => [n.title, n.o.body]), [['Jizzax · Ali', 'Заявка 28083']]);
  assert.deepEqual(M.toasts.list.map((x: any) => x.title), ['Jizzax · Ali'], 'карточка ждёт возвращения: видно, из какого чата сообщение');
  shown[0].onclick();
  assert.deepEqual(g.went, ['#/chat/region%3A5']);
  assert.equal(M.toasts.list.length, 0, 'открыли из уведомления — карточка больше не нужна');
  g.location.hash = '#/chat/region%3A5';
  send({ scope: 'alert', channel: 'region:5', id: 8, name_ru: 'Jizzax', name_uz: 'Jizzax', author: null, body: 'x', link: '#/chat/region%3A5', kind: 'chat' });
  await wait();
  assert.equal(M.toasts.list.length, 0, 'этот чат открыт — карточки нет');
  // контролёру: «вернулся» заменяет «вышел», после проверки карточка уходит
  const br = (id: string, title: string) => send({ scope: 'alert', key: 'b5', id, title, body: 'Чай', link: '#/breaks', author: { id: 5, name: 'Ali', avatar_v: 0 }, kind: 'break' });
  const live = (item: object) => send({ scope: 'breaks', v: 1, people: [{ user_id: 5, items: [item] }] });
  shown.length = 0;
  br('1out', 'Ali: перерыв'); await wait(); live({ ended_at: null }); assert.equal(M.toasts.list.length, 1);
  br('1back', 'Проверьте: Ali на месте?'); await wait();
  assert.deepEqual(M.toasts.list.map((x: any) => x.title), ['Проверьте: Ali на месте?']);
  assert.deepEqual(shown.map((n) => n.o.tag), ['b5', 'b5']);
  live({ ended_at: 'x', check_state: 'pending' }); assert.equal(M.toasts.list.length, 1);
  live({ ended_at: 'x', check_state: 'ok' }); assert.equal(M.toasts.list.length, 0);
});

test('Установленная программа в фокусе: о сообщении в другом чате — и карточка, и уведомление системы; в обычной вкладке, открытом чате и при отключённом push — нет', async (t) => {
  const g = globalThis as any, shown: any[] = [], had = Object.getOwnPropertyDescriptor(g, 'navigator');
  let stream: any, app = true;
  g.window = g; g.addEventListener = () => {}; g.location = { hash: '#/breaks' };
  g.document = { hidden: false, hasFocus: () => true };
  g.matchMedia = (m: string) => ({ matches: app && m.includes('standalone') });
  g.localStorage = { getItem: () => '1', setItem: () => {} };
  g.EventSource = class { static CLOSED = 2; readyState = 1; onmessage: any; constructor() { stream = this; } close() {} };
  g.Notification = class { static permission = 'granted'; };
  g.BroadcastChannel = undefined;
  Object.defineProperty(g, 'navigator', { configurable: true, value: { serviceWorker: { addEventListener: () => {}, getRegistration: async () => ({ showNotification: async (title: string, o: any) => { shown.push({ title, ...o }); } }) } } });
  const code = await bundle(), M = new Function(`${code}; return M;`)();
  t.after(() => { M.closeAll(); delete g.matchMedia; delete g.localStorage; if (had) Object.defineProperty(g, 'navigator', had); else delete g.navigator; });
  const msg = async (id: number, more = {}) => { stream.onmessage({ data: JSON.stringify({ scope: 'alert', channel: 'dm:1:2', id, name_ru: '', name_uz: '', author: { id: 2, name: 'Ali', avatar_v: 0 }, body: 'Салом', link: '#/chat/dm%3A1%3A2', kind: 'chat', ...more }) }); await new Promise((r) => setTimeout(r, 20)); };
  M.startLive(); M.startAlerts();
  await msg(1);
  assert.equal(shown.length, 1); assert.equal(M.toasts.list.length, 1);
  assert.deepEqual([shown[0].title, shown[0].body, shown[0].tag, shown[0].data, shown[0].silent], ['Ali', 'Салом', '/#/chat/dm%3A1%3A2', { url: '/#/chat/dm%3A1%3A2', reply: { channel: 'dm:1:2', id: 1 } }, false]);
  await msg(2, { silent: true }); assert.deepEqual([shown[1].silent, shown[1].renotify], [true, false]);
  shown.length = 0;
  g.location.hash = '#/chat/dm%3A1%3A2'; await msg(3); assert.equal(shown.length, 0, 'этот чат открыт');
  const br = { scope: 'alert', key: 'b5', channel: undefined, link: '#/breaks', kind: 'break' };
  await msg(4, br); assert.equal(shown[0].tag, 'b5');
  g.location.hash = '#/breaks'; await msg(5, br); assert.equal(shown.length, 1, 'доска перерывов открыта');
  app = false; await msg(6); assert.equal(shown.length, 1, 'обычная вкладка — только карточка');
  app = true; await M.togglePush(false); await msg(7); assert.equal(shown.length, 1, 'push отключён на устройстве');
});
