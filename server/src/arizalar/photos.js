// Rasmlar portalning umumiy fayl omborida (disk yoki S3). Fayl nomi tasodifiy va havola bo'lib xizmat qiladi, brauzer JPEG qilib kichraytirib yuboradi.
import { randomBytes } from 'node:crypto';
import { deleteFile, getFile, putFile } from '../storage.js';
import { UserError } from './errors.js';

export const MAX_PHOTOS = 6;
export const MAX_BYTES = 1.5 * 1024 * 1024;
export const NAME = /^[a-f0-9]{32}\.jpg$/;
export const isJpeg = (buf) => buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
const key = (name) => `arizalar/${name}`;

export const photos = {
  async save(buf) {
    if (!isJpeg(buf)) throw new UserError('Rasm JPEG bo‘lishi kerak', 'Фото должно быть в формате JPEG');
    if (buf.length > MAX_BYTES) throw new UserError('Rasm juda katta (1,5 MB dan oshmasin)', 'Фото слишком большое (не больше 1,5 МБ)');
    const name = `${randomBytes(16).toString('hex')}.jpg`;
    await putFile(key(name), buf, 'image/jpeg');
    return name;
  },
  /** Ko'chirilgan rasm o'z nomi bilan saqlanadi: jadvaldagi va Excel dagi havolalar o'zgarmaydi. */
  async restore(name, buf) {
    if (!NAME.test(name) || !isJpeg(buf)) throw new Error('not a photo');
    await putFile(key(name), buf, 'image/jpeg');
  },
  remove: (names) => Promise.all(names.filter((n) => NAME.test(n)).map((n) => deleteFile(key(n)).catch(() => {}))),
  read: (name) => (NAME.test(name) ? getFile(key(name)) : Promise.resolve(null)),
};
