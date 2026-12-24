// Mijoz telefoni bazaga yozilmaydi: faqat maxfiy kalit bilan olingan qaytarilmas kodi (HMAC) saqlanadi.
// Kalit faqat PHONE_KEY o‘zgaruvchisidan olinadi va dashboarddagi bilan bir xil bo‘lishi shart: aks holda ko‘chirilgan kodlar topilmaydi.
// Shuning uchun kalit bo‘lmasa yangisi yaratilmaydi, telefon bo‘yicha qidiruv o‘chiq turadi.
import { createHmac } from 'node:crypto';

export const phoneSearch = () => Boolean(process.env.PHONE_KEY);

/** Katakdagi barcha raqamlar, har biri oxirgi 9 xonasi bilan: «+998 (90) 111-22-33» → «901112233». */
export const phones = (s) => [...new Set(
  (String(s ?? '').match(/(?:\+?998[\s()-]*)?\d(?:[\s()-]*\d){8}/g) ?? []).map((m) => m.replace(/\D/g, '').slice(-9)),
)];

export const phoneHash = (phone) => createHmac('sha256', process.env.PHONE_KEY).update(phone).digest();
