// Список «Кадры → Учёт сотрудников» (web/src/admin/users-list.ts): вкладки, поиск, фильтры, сортировка, адрес.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as L from '../../web/src/admin/users-list.ts';
import { positionIndex } from '../../web/src/lib/positions.ts';

let id = 0;
const u = (o: Partial<L.Row>): L.Row => ({ id: ++id, name: 'Тест', login: 'test', tab_number: null, position: 'Оператор', phone: null, node_id: null, dept_id: null, employment: 'staff', is_system: false, active: true, hired_at: null, roles: ['employee'], probation: null, ...o });
const names = (r: L.Row[]) => r.map((x) => x.name);

test('Вкладки: уволенные и служебные не смешиваются с работающими', () => {
  const all = [u({ name: 'штат' }), u({ name: 'стажёр', employment: 'intern', probation: { ends_on: '2027-01-01', status: 'active' } }), u({ name: 'прошёл', probation: { ends_on: '2026-01-01', status: 'passed' } }),
    u({ name: 'повтор', employment: 'retraining' }), u({ name: 'уволен', active: false, employment: 'dismissed', probation: { ends_on: '2027-01-01', status: 'active' } }), u({ name: 'бот', is_system: true }), u({ name: 'бот выкл', is_system: true, active: false })];
  assert.deepEqual(L.countTabs(all), { active: 4, intern: 1, probation: 1, retraining: 1, dismissed: 1, system: 2 });
  assert.deepEqual(names(all.filter((x) => L.inTab(x, 'dismissed'))), ['уволен']);
});

test('Поиск: кириллица = латиница, апострофы, варианты написания, телефон, несколько слов', () => {
  const a = u({ name: "ABDULLAYEV O'TKIR XASAN O'G'LI", login: 'abdullaev.nuraziz', phone: '+998 (90) 123-45-67', tab_number: '0042', position: 'Старший оператор' });
  for (const q of ['', 'абдуллаев', 'Abdullaev', 'abdullay', 'ўткир', 'уткир', 'o‘tkir', 'otkir', 'hasan', 'Ҳасан', 'xasan abdul', 'оператор', 'operator', '@abdullaev.nur', '901234567', '90 123-45', '+99890', '0042'])
    assert.equal(L.matches(a, q), true, `«${q}» находит`);
  for (const q of ['karimov', 'abdullayev karim', '555', '+']) assert.equal(L.matches(a, q), false, `«${q}» не находит`);
  // каждая следующая буква имени не теряет человека
  const full = 'abdullayev'; for (let i = 1; i <= full.length; i++) assert.ok(L.matches(a, full.slice(0, i)), full.slice(0, i));
});

test('Фильтры: отдел вместе с группами, должность без учёта регистра, роль', () => {
  const nodes = [{ id: 1, parent_id: null }, { id: 4, parent_id: 3 }, { id: 3, parent_id: 1 }, { id: 5, parent_id: 1 }];
  const all = [u({ name: 'отдел', node_id: 3 }), u({ name: 'группа', node_id: 4, position: ' оператор ' }), u({ name: 'другой', node_id: 5, roles: ['employee', 'mentor'], position: 'Мастер' }), u({ name: 'нигде' })];
  const f = (o: Partial<L.View>) => names(L.filterRows(all, { ...L.defaultView(), ...o }, nodes));
  assert.deepEqual(f({ node: 3 }), ['отдел', 'группа']); assert.deepEqual(f({ pos: 'оператор', node: 4 }), ['группа']);
  assert.deepEqual(f({ role: 'mentor' }), ['другой']); assert.equal(f({}).length, 4);
  assert.deepEqual(L.positionsOf(all), [{ key: 'мастер', label: 'Мастер' }, { key: 'оператор', label: 'Оператор' }]);
});

test('Сортировка: пустые в конце в обе стороны', () => {
  const all = [u({ name: 'В', hired_at: '2026-01-02' }), u({ name: 'Б' }), u({ name: 'А', hired_at: '2025-05-05' })];
  const s = (sort: L.Sort, desc: boolean) => names(L.sortRows(all, { sort, desc }, () => '')).join('');
  assert.equal(s('name', false), 'АБВ'); assert.equal(s('name', true), 'ВБА'); assert.equal(s('hired', false), 'АВБ'); assert.equal(s('hired', true), 'ВАБ');
});

test('Адрес: вид восстанавливается, по умолчанию чистый, мусор отбрасывается', () => {
  const v: L.View = { tab: 'dismissed', q: 'Ўткир & co', node: 7, pos: 'старший оператор', role: 'hr', issue: 'phone', sort: 'hired', desc: true };
  assert.deepEqual(L.readView(L.writeView(v)), v); assert.equal(L.writeView(L.defaultView()), '');
  assert.deepEqual(L.readView('tab=x&sort=y&node=-1&issue=z'), L.defaultView());
});

test('Требуют внимания: каждая причина отдельно; уволенных и служебных не касается', () => {
  const cat = [{ code: 'op', ru: 'Оператор', uz: 'Operator' }, { code: 'rm', ru: 'Региональный менеджер', uz: 'Hududiy menejer' }], pos = positionIndex([], cat);
  const good = { phone: '+998', node_id: 1, manager_id: 2, position_code: 'op' }, is = (o: Partial<L.Row>) => L.issuesOf(u({ ...good, ...o }), '2026-12-22', pos);
  assert.deepEqual(is({}), []); assert.deepEqual(is({ phone: ' ' }), ['phone']); assert.deepEqual(is({ node_id: null, manager_id: null }), ['place']);
  assert.deepEqual(is({ manager_id: null }), ['manager']); assert.deepEqual(is({ manager_id: null, roles: ['head'] }), []);
  assert.deepEqual(is({ employment: 'intern' }), ['mentor']); assert.deepEqual(is({ employment: 'intern', mentor_name: 'А' }), []);
  const p = (ends_on: string, status = 'active') => is({ probation: { ends_on, status } });
  assert.deepEqual([p('2027-01-05'), p('2027-01-06'), p('2026-12-01'), p('2026-12-01', 'passed')], [['probation'], [], ['probation'], []]);
  assert.deepEqual(is({ position: 'Ркгиональный менеджер', position_code: 'rm' }), ['position']); assert.deepEqual(is({ position: '' }), ['position']);
  assert.deepEqual(is({ position: 'Региональный менеджер' }), ['position'], 'ступень «Оператор» у менеджера');
  assert.deepEqual(is({ phone: null, active: false }), []); assert.deepEqual(is({ phone: null, is_system: true }), []);
});

test('Удаления в списке нет, имя для подтверждения вводится руками', () => {
  const web = (f: string) => fs.readFileSync(new URL(`../../web/src/admin/${f}`, import.meta.url), 'utf8');
  assert.doesNotMatch(web('UsersTable.svelte'), /\/delete|'Удалить/);
  assert.doesNotMatch(web('Users.svelte'), /confirm_name: \w+\.name/);
});
