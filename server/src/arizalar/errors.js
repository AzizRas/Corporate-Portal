/** Matnini foydalanuvchiga ko'rsatsa bo'ladigan xato; ru — o'sha matn rus tilida (bo'lmasa birinchisi ko'rsatiladi). */
export class UserError extends Error {
  statusCode = 400;
  constructor(message, ru = message) {
    super(message);
    this.ru = ru;
  }
}
