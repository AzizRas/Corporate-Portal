/**
 * Парсер текста заявки (формата Telegram / Ariza) для системы учёта актов списания.
 */

const TRUTHY_RE = /^(да|yes|ha|ҳа|true|1|\+|в курсе|срочно|ok|окей)$/i;
const FALSY_RE = /^(нет|no|yo'q|yoq|йўқ|false|0|-|не в курсе)$/i;

function parseBoolValue(val) {
  if (!val) return false;
  const cleaned = val.trim().replace(/[✅❌❓!.,]+/g, '').trim();
  if (!cleaned) return false;
  if (TRUTHY_RE.test(cleaned)) return true;
  if (FALSY_RE.test(cleaned)) return false;
  if (/\b(да|ha|ҳа|в курсе|срочно|yes)\b/i.test(cleaned) && !/\b(нет|не|yo'q|йўқ|no)\b/i.test(cleaned)) {
    return true;
  }
  return false;
}

/**
 * Убирает ведущие эмодзи, нумерацию ("1)") и пробелы перед названием поля.
 */
function stripLeadingNoise(line) {
  return line
    .replace(/^\s*\d+\)\s*/, '')
    .replace(/^[\s\uFE0F\u200D\p{Emoji_Presentation}\p{Extended_Pictographic}✅❌🚀📂👤📞📦🛠👨🔧🏢📝🕒⚡🔥📌]+/gu, '')
    .trim();
}

const FIELD_PATTERNS = [
  { key: 'ticket_no', re: /^(?:yangi\s+)?(?:ariza|заявка|акт)\s*(?:№|#)?\s*[:\-]?\s*(.+)$/i },
  { key: 'type_code', re: /^(?:tur|тип)\s*[:\-]\s*(.*)$/i },
  { key: 'client_name', re: /^(?:mijoz|клиент)\s*[:\-]\s*(.*)$/i },
  { key: 'phone', re: /^(?:telefon|телефон|tel|тел)\s*[:\-]\s*(.*)$/i },
  { key: 'product', re: /^(?:tovar|товар|модель)\s*[:\-]\s*(.*)$/i },
  { key: 'service', re: /^(?:xizmat|услуга|сервис)\s*[:\-]\s*(.*)$/i },
  { key: 'master', re: /^(?:usta|мастер)\s*[:\-]\s*(.*)$/i },
  { key: 'address', re: /^(?:address|адрес|manzil)\s*[:\-]\s*(.*)$/i },
  { key: 'defect', re: /^(?:defect|дефект|неисправность)\s*[:\-]\s*(.*)$/i },
  { key: 'reason_text', re: /^(?:причина(?:\s+списания)?|sabab)\s*[:\-]?\s*(.*)$/i },
  { key: 'is_urgent', re: /^(?:срочно\??|shoshilinch\??)\s*[:\-]?\s*(.*)$/i },
  { key: 'brand_manager_aware', re: /^(?:бренд[\s\-]*менеджер\s+в\s+курсе\??|brend\s+menedjer\s+xabardormi\??)\s*[:\-]?\s*(.*)$/i },
  { key: 'accepted_by', re: /^(?:принят\s+мастером|мастер\s+принял|qabul\s+qildi)\s*[:\-]\s*(.*)$/i },
  { key: 'ticket_time', re: /^(?:vaqt|время)\s*[:\-]\s*(.*)$/i },
];

/**
 * Разбирает текст одной заявки в структурированный объект.
 */
export function parseSingleApplication(rawText) {
  const result = {
    ticket_no: '',
    type_code: '',
    client_name: '',
    phone: '',
    product: '',
    service: '',
    master: '',
    address: '',
    defect: '',
    reason_text: '',
    is_urgent: false,
    brand_manager_aware: false,
    accepted_by: '',
    ticket_time: '',
    raw_text: (rawText || '').trim(),
  };

  if (!rawText || typeof rawText !== 'string') return result;

  const lines = rawText.split(/\r?\n/);
  let currentKey = null;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    const clean = stripLeadingNoise(trimmed);
    let matched = false;

    for (const { key, re } of FIELD_PATTERNS) {
      const m = clean.match(re);
      if (m) {
        matched = true;
        currentKey = key;
        let val = (m[1] || '').trim();

        if (key === 'ticket_no') {
          val = val.replace(/^[№#\s]+/, '').trim();
          result.ticket_no = val;
        } else if (key === 'is_urgent') {
          result.is_urgent = parseBoolValue(val);
          currentKey = null;
        } else if (key === 'brand_manager_aware') {
          result.brand_manager_aware = parseBoolValue(val);
          currentKey = null;
        } else {
          result[key] = val.replace(/\s{2,}/g, ' ').trim();
        }
        break;
      }
    }

    // Многострочное продолжение (например, длинный Defect или Причина)
    if (!matched && currentKey && ['defect', 'reason_text', 'address', 'product'].includes(currentKey)) {
      result[currentKey] = result[currentKey]
        ? `${result[currentKey]}\n${trimmed}`
        : trimmed;
    }
  }

  return result;
}

/**
 * Разбирает текст, в котором может быть одна или несколько заявок (разделённых "1) ", "2) " или "Yangi Ariza").
 */
export function parseApplications(rawText) {
  if (!rawText || typeof rawText !== 'string') return [];
  const text = rawText.trim();
  if (!text) return [];

  // Пробуем разбить по началу новой заявки: строка, начинающаяся с "N) " перед Ariza или с "🚀 Yangi Ariza"
  const chunks = text
    .split(/(?=^\s*(?:\d+\)\s*)?(?:🚀\s*)?(?:yangi\s+)?(?:ariza|заявка)\s*(?:№|#))/gim)
    .map((c) => c.trim())
    .filter(Boolean);

  if (chunks.length <= 1) {
    return [parseSingleApplication(text)];
  }

  return chunks.map((chunk) => parseSingleApplication(chunk));
}
