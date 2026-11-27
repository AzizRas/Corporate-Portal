import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSingleApplication, parseApplications } from '../lib/parser.js';

const USER_SAMPLE = `1) 🚀 Yangi Ariza №22060
📂 Tur: G1
👤 Mijoz: Fazilat
📞 Telefon: 932814409
📦 Tovar: Пылесос  ZIFFLER FVC-R23PG
🛠 Xizmat: Диагностика | Вызов
👨🔧 Usta: Muzaffar Xorazm
🏢 Address: Xorazm viloyati Yangi ariq tumani Gulobod qishlogi
📝 Defect: Пылелос Kuchsiz tortyapti кизип ишляпти фильтр тоза
Причина
срочно?
Бренд менеджер в курсе?
✅ Принят мастером: USTA MUZAFFAR
🕒 Vaqt: 08:10`;

test('parseSingleApplication parses exact user sample', () => {
  const res = parseSingleApplication(USER_SAMPLE);
  assert.equal(res.ticket_no, '22060');
  assert.equal(res.type_code, 'G1');
  assert.equal(res.client_name, 'Fazilat');
  assert.equal(res.phone, '932814409');
  assert.equal(res.product, 'Пылесос ZIFFLER FVC-R23PG');
  assert.equal(res.service, 'Диагностика | Вызов');
  assert.equal(res.master, 'Muzaffar Xorazm');
  assert.equal(res.address, 'Xorazm viloyati Yangi ariq tumani Gulobod qishlogi');
  assert.equal(res.defect, 'Пылелос Kuchsiz tortyapti кизип ишляпти фильтр тоза');
  assert.equal(res.reason_text, '');
  assert.equal(res.is_urgent, false);
  assert.equal(res.brand_manager_aware, false);
  assert.equal(res.accepted_by, 'USTA MUZAFFAR');
  assert.equal(res.ticket_time, '08:10');
});

test('parseSingleApplication parses filled reason, urgent, brand_manager_aware', () => {
  const filled = `🚀 Yangi Ariza №22061
Tur: G2
Tovar: Кондиционер ZIFFLER
Причина: Сгорел компрессор, запчастей нет
срочно?: Да
Бренд менеджер в курсе?: Да
Vaqt: 14:25`;

  const res = parseSingleApplication(filled);
  assert.equal(res.ticket_no, '22061');
  assert.equal(res.type_code, 'G2');
  assert.equal(res.reason_text, 'Сгорел компрессор, запчастей нет');
  assert.equal(res.is_urgent, true);
  assert.equal(res.brand_manager_aware, true);
  assert.equal(res.ticket_time, '14:25');
});

test('parseApplications splits batch of multiple tickets', () => {
  const batch = `${USER_SAMPLE}\n\n2) 🚀 Yangi Ariza №22062\n📂 Tur: G2\n👤 Mijoz: Dilshod`;
  const items = parseApplications(batch);
  assert.equal(items.length, 2);
  assert.equal(items[0].ticket_no, '22060');
  assert.equal(items[1].ticket_no, '22062');
  assert.equal(items[1].client_name, 'Dilshod');
});
