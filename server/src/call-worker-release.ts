// Программа VoiceWorker, которую портал раздаёт офисным компьютерам. Файл подписан (call-worker/sign.mjs), закрытого ключа на сервере нет:
// чужой файл не примет ни портал, ни сама программа на компьютере.
import { createHash, createPublicKey, verify } from 'node:crypto';
import { deleteFile, getFile, putFile } from './storage.js';
import { getSetting, setSetting } from './settings.js';

const PUB = (process.env.NODE_TEST_CONTEXT && process.env.CALL_WORKER_PUBKEY) || 'c403e45aef95e528299d2bda649e9c84ac5b5351a3445d7ad0955066d234e91d';
const KEY = 'call_worker_release', MAGIC = 'VWSIGN1\0', TAIL = 8 + 16 + 64;
export const MAX_FILE = 300 * 1024 * 1024;
export interface Release { version: string; size: number; at: string; file: string }

export const release = () => getSetting<Release | null>(KEY, null);
export const releaseFile = async () => { const r = await release(), body = r && await getFile(r.file); return r && body ? { ...r, body } : null; };

/** a новее b. */
export const newer = (a: string, b: string) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > (y[i] ?? 0); return false; };

/** Версия из подписанного файла; null — подпись не наша или файл повреждён. */
export function signedVersion(f: Buffer): string | null {
  const n = f.length - TAIL;
  if (n < 1 || f.toString('latin1', n, n + 8) !== MAGIC) return null;
  const v = f.toString('latin1', n + 8, n + 24).replace(/\0+$/, '');
  if (!/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(v)) return null;
  const key = createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(PUB, 'hex')]), format: 'der', type: 'spki' });
  const hash = createHash('sha256').update(f.subarray(0, n)).digest('hex');
  return verify(null, Buffer.from(`VoiceWorker\n${v}\n${hash}`), key, f.subarray(n + 24)) ? v : null;
}
/** Новая программа. Ту же версию можно загрузить ещё раз, более старую — нет: компьютеры назад не откатываются. */
export async function saveRelease(f: Buffer): Promise<Release | 'signature' | 'old'> {
  const version = signedVersion(f);
  if (!version) return 'signature';
  const was = await release();
  if (was && newer(was.version, version)) return 'old';
  const next = { version, size: f.length, at: new Date().toISOString(), file: `call-worker/VoiceWorker-${version}.exe` };
  await putFile(next.file, f);
  await setSetting(KEY, next);
  if (was && was.file !== next.file) await deleteFile(was.file);
  return next;
}
