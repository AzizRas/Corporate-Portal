// Вопросы теста из Excel (кнопка «Импорт из Excel» в конструкторе теста) и шаблон для заполнения.
// Импорт ничего не сохраняет: вопросы возвращаются в редактор, автор проверяет их и сохраняет сам.
import ExcelJS from 'exceljs';

export const AREA_NAMES: Record<string, string[]> = {
  product: ['продукт и гарантия', 'продукт', 'гарантия', 'mahsulot'],
  crm: ['crm', 'срм'],
  safety: ['безопасность', 'xavfsizlik'],
  situation: ['ситуации', 'ситуация', 'vaziyatlar'],
  uz: ['узбекские фразы', 'o‘zbekcha iboralar', 'uzbek'],
};
const TYPE_NAMES: Record<string, string[]> = {
  one: ['один', 'один ответ', 'bitta', ''],
  multi: ['несколько', 'несколько ответов', 'bir nechta', 'много'],
  yesno: ['да / нет', 'да/нет', 'да-нет', 'да нет', 'ha / yo‘q', "ha/yo'q", 'ha-yo‘q'],
};
const norm = (s: string) => s.toLowerCase().replace(/ё/g, 'е').replace(/[ʻ'`’]/g, '‘').replace(/\s+/g, ' ').trim();
const find = (dict: Record<string, string[]>, v: string) => Object.keys(dict).find((k) => k === norm(v) || dict[k].map(norm).includes(norm(v)));

export const HEADERS = ['Вопрос (RU)', 'Вопрос (UZ)', 'Тип', 'Тема', 'Верный', 'Пояснение (RU)', 'Пояснение (UZ)', 'Вариант 1', 'Вариант 2', 'Вариант 3', 'Вариант 4', 'Вариант 5', 'Вариант 6'];

/** Шаблон: лист «Вопросы» с примерами и лист «Как заполнить». */
export async function quizTemplate(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Вопросы');
  ws.addRow(HEADERS).font = { bold: true };
  ws.addRow(['Клиент спрашивает, когда будет готов ремонт. Что ответить?', 'Mijoz ta’mir qachon tayyor bo‘lishini so‘rayapti. Nima deysiz?', 'один', 'Продукт и гарантия', '2',
    'Срок ставит сервисный центр — обещаем рамку и уведомление.', '', 'Через 3 дня | 3 kundan keyin', 'До 14 рабочих дней, точный срок пришлём | 14 ish kunigacha', 'Завтра | Ertaga']);
  ws.addRow(['Отметьте документы, по которым подтверждаем гарантию', '', 'несколько', 'Продукт и гарантия', '1, 3', 'Талон и чек.', '', 'Гарантийный талон', 'Паспорт клиента', 'Чек магазина']);
  ws.addRow(['Машину залило водой у соседей. Это гарантийный случай?', '', 'да / нет', 'Ситуации', 'нет', 'Залив водой — не гарантийный случай.']);
  ws.columns.forEach((c, i) => { c.width = i < 2 ? 48 : i < 5 ? 16 : 30; });
  const help = wb.addWorksheet('Как заполнить');
  for (const l of [
    'Одна строка — один вопрос. Первая строка — заголовки, не меняйте их.',
    'Тип: «один» (один верный), «несколько» (несколько верных), «да / нет». Пусто — «один».',
    'Тема: Продукт и гарантия, CRM, Безопасность, Ситуации, Узбекские фразы. Можно оставить пустой.',
    'Верный: номер варианта (2); для «несколько» — номера через запятую (1, 3); для «да / нет» — «да» или «нет».',
    'Варианты: от 2 до 6. Перевод на узбекский — в той же ячейке через «|»: «Завтра | Ertaga».',
    'Фото к вопросу и урок «что повторить» добавляются в конструкторе после импорта.',
  ]) help.addRow([l]);
  help.getColumn(1).width = 110;
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export interface ImportedQ { t: string; q_ru: string; q_uz: string; o_ru: string[]; o_uz: string[]; a: number; as?: number[]; area: string | null; e_ru: string; e_uz: string }
/** Разбор файла: вопросы и ошибки по строкам (строка с ошибкой пропускается). */
export async function parseQuizXlsx(buf: Buffer): Promise<{ questions: ImportedQ[]; errors: { row: number; error: string }[] }> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as any);
  const ws = wb.worksheets.find((w) => norm(w.getRow(1).getCell(1).text).startsWith('вопрос')) ?? wb.worksheets[0];
  if (!ws) return { questions: [], errors: [{ row: 0, error: 'Пустой файл' }] };
  // колонки по заголовкам, чтобы порядок не был важен
  const col: Record<string, number> = {};
  ws.getRow(1).eachCell((c, i) => { col[norm(c.text)] = i; });
  const at = (h: string) => col[norm(h)];
  if (!at('Вопрос (RU)')) return { questions: [], errors: [{ row: 1, error: 'Нет колонки «Вопрос (RU)» — скачайте шаблон' }] };
  const optCols = Object.entries(col).filter(([h]) => /^вариант \d+$/.test(h)).sort((p, q) => p[1] - q[1]).map(([, i]) => i);

  const questions: ImportedQ[] = [], errors: { row: number; error: string }[] = [];
  ws.eachRow((row, n) => {
    if (n === 1 || questions.length >= 60) return;
    const cell = (h: string) => (at(h) ? row.getCell(at(h)).text.trim() : '');
    const q_ru = cell('Вопрос (RU)').slice(0, 500);
    const opts = optCols.map((i) => row.getCell(i).text.trim()).filter(Boolean).slice(0, 6).map((v) => v.split('|').map((x) => x.trim()));
    if (!q_ru && !opts.length) return;   // пустая строка
    const typeRaw = cell('Тип'), t = find(TYPE_NAMES, typeRaw);
    if (!t) { errors.push({ row: n, error: `Непонятный тип «${typeRaw}»` }); return; }
    if (!q_ru) { errors.push({ row: n, error: 'Нет текста вопроса' }); return; }
    const areaRaw = cell('Тема'), area = areaRaw ? find(AREA_NAMES, areaRaw) ?? null : null;
    if (areaRaw && !area) { errors.push({ row: n, error: `Неизвестная тема «${areaRaw}»` }); return; }
    const right = norm(cell('Верный'));
    const base = { q_ru, q_uz: cell('Вопрос (UZ)').slice(0, 500), area, e_ru: cell('Пояснение (RU)').slice(0, 1500), e_uz: cell('Пояснение (UZ)').slice(0, 1500) };
    if (t === 'yesno') {
      const a = ['да', 'ha', '1', 'yes'].includes(right) ? 0 : ['нет', 'yo‘q', 'yoq', '2', 'no'].includes(right) ? 1 : -1;
      if (a < 0) { errors.push({ row: n, error: 'Для «да / нет» в колонке «Верный» — «да» или «нет»' }); return; }
      questions.push({ t, ...base, o_ru: ['Да', 'Нет'], o_uz: ['Ha', 'Yo‘q'], a });
      return;
    }
    if (opts.length < 2) { errors.push({ row: n, error: 'Нужно минимум 2 варианта' }); return; }
    const nums = right.split(/[,;\s]+/).filter(Boolean).map(Number);
    const ks = [...new Set(nums)].filter((k) => Number.isInteger(k) && k >= 1 && k <= opts.length).map((k) => k - 1).sort((p, q) => p - q);
    if (!ks.length || ks.length !== nums.length) { errors.push({ row: n, error: `В «Верный» — номер варианта от 1 до ${opts.length}` }); return; }
    if (t === 'one' && ks.length > 1) { errors.push({ row: n, error: 'У типа «один» — один верный вариант' }); return; }
    const o_ru = opts.map((o) => o[0].slice(0, 300)), o_uz = opts.map((o) => (o[1] ?? '').slice(0, 300));
    questions.push({ t, ...base, o_ru, o_uz: o_uz.every(Boolean) ? o_uz : [], a: ks[0], ...(t === 'multi' ? { as: ks } : {}) });
  });
  return { questions, errors };
}
