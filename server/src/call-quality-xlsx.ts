// Отчёт «Качество звонков» в Excel: ошибки со ссылкой на место в записи, все звонки, операторы (средние — формулами), критерии.
import type { Fault, Text2, scoreOf } from './call-score.js';
import { PASS } from './call-score.js';

export interface ReportRow {
  brand: string; uuid: string; started: Date; talk: number; op: string | null; user_id: number | null; reviewer: string | null; note: string; score: number;
  type: number; typeName: Text2; cut: boolean; parts: ReturnType<typeof scoreOf>; faults: Fault[];
}
interface Input { from: string; to: string; uz: boolean; rows: ReportRow[]; operators: { name: string; calls: number; done: number; faults: number; avg: number | null }[]; link: (r: ReportRow, t: number) => string }

const mmss = (t: number) => `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
export async function reportXlsx({ from, to, uz, rows, operators, link }: Input): Promise<Buffer> {
  const { default: ExcelJS } = await import('exceljs');
  const t = (ru: string, z: string) => (uz ? z : ru), n = (x: Text2) => (uz ? x.uz : x.ru), wb = new ExcelJS.Workbook();
  const dt = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Asia/Tashkent', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const when = (d: Date) => dt.format(d).replace(',', '');
  const sheet = (title: string, cols: [string, number, string?][]) => {
    const ws = wb.addWorksheet(title, { views: [{ state: 'frozen', ySplit: 1 }] });
    ws.columns = cols.map(([header, width, numFmt]) => ({ header, width, style: { font: { name: 'Arial', size: 10 }, alignment: { vertical: 'top', wrapText: true }, ...(numFmt ? { numFmt } : {}) } }));
    ws.getRow(1).font = { name: 'Arial', size: 10, bold: true };
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } };
    return ws;
  };
  const listen = (r: ReportRow, at: number) => ({ text: t('Слушать', 'Eshitish'), hyperlink: link(r, at) });
  const blue = { name: 'Arial', size: 10, color: { argb: 'FF0563C1' }, underline: true };

  const a = sheet(t('Ошибки', 'Xatoliklar'), [[t('Дата', 'Sana'), 17], [t('Оператор', 'Operator'), 26], [t('Бренд', 'Brend'), 12], [t('Вид обращения', 'Murojaat turi'), 34], [t('Критерий', 'Mezon'), 40], [t('Результат', 'Natija'), 14], [t('Комментарий', 'Izoh'), 40], [t('Время', 'Vaqt'), 9], [t('Аудио', 'Audio'), 11], [t('Снято', 'Ayrildi'), 9, '0.##'], [t('Итог звонка', 'Yakuniy ball'), 12, '0.00'], ['Call ID', 38]]);
  for (const r of rows) for (const f of r.faults) {
    const row = a.addRow([when(r.started), r.op ?? '—', r.brand, n(r.typeName), f.k === 'z' ? `${t('Грубая ошибка', 'Jiddiy xato')}: ${n(f.name)}` : n(f.name), f.v ? t('Частично', 'Qisman') : t('Не выполнено', 'Bajarilmadi'), f.c, mmss(f.t), listen(r, f.t), f.lost, r.score, r.uuid]);
    row.getCell(9).font = blue;
  }
  const b = sheet(t('Все звонки', 'Barcha suhbatlar'), [[t('Дата', 'Sana'), 17], [t('Оператор', 'Operator'), 26], [t('Бренд', 'Brend'), 12], [t('Вид обращения', 'Murojaat turi'), 34], [t('Длительность', 'Davomiyligi'), 13], [t('Общие', 'Umumiy'), 10, '0.##'], [t('По обращению', 'Murojaat bo‘yicha'), 13, '0.##'], [t('Ошибок', 'Xatolar'), 10], [t('Итог', 'Ball'), 9, '0.00'], [t('Результат', 'Natija'), 12], [t('Проверил', 'Tekshirdi'), 24], [t('Комментарий', 'Izoh'), 40], [t('Аудио', 'Audio'), 11], ['Call ID', 38]]);
  for (const r of rows) {
    const row = b.addRow([when(r.started), r.op ?? '—', r.brand, n(r.typeName), mmss(r.talk), r.parts.common, r.parts.special, r.faults.length, r.score, r.score >= PASS ? t('Пройден', 'O‘tdi') : t('Не пройден', 'O‘tmadi'), r.reviewer ?? '', r.note, listen(r, 0), r.uuid]);
    row.getCell(13).font = blue;
  }
  const c = sheet(t('Операторы', 'Operatorlar'), [[t('Оператор', 'Operator'), 30], [t('Разговоров', 'Suhbatlar'), 13], [t('Оценено', 'Baholangan'), 13], [t('Ошибок', 'Xatolar'), 11], [t('Средний балл', 'O‘rtacha ball'), 14, '0.00']]);
  const calls = `'${b.name}'`;
  operators.forEach((o, i) => {
    const at = i + 2;
    c.addRow([o.name, o.calls, { formula: `COUNTIF(${calls}!B:B,A${at})`, result: o.done }, { formula: `SUMIF(${calls}!B:B,A${at},${calls}!H:H)`, result: o.faults }, { formula: `IFERROR(AVERAGEIF(${calls}!B:B,A${at},${calls}!I:I),"—")`, result: o.avg ?? '—' }]);
  });
  const sum = new Map<string, { n: number; lost: number }>();
  for (const r of rows) for (const f of r.faults) { const k = f.k === 'z' ? `${t('Грубая ошибка', 'Jiddiy xato')}: ${n(f.name)}` : n(f.name), x = sum.get(k) ?? { n: 0, lost: 0 }; x.n++; x.lost += f.lost; sum.set(k, x); }
  const d = sheet(t('По критериям', 'Mezonlar bo‘yicha'), [[t('Критерий', 'Mezon'), 60], [t('Ошибок', 'Xatolar'), 11], [t('Снято баллов', 'Ayrilgan ball'), 14, '0.##']]);
  for (const [k, x] of [...sum].sort((p, q) => q[1].lost - p[1].lost)) d.addRow([k, x.n, x.lost]);
  d.addRow([]); d.addRow([`${t('Период', 'Davr')}: ${from.split('-').reverse().join('.')} – ${to.split('-').reverse().join('.')}`]);
  return Buffer.from(await wb.xlsx.writeBuffer());
}
