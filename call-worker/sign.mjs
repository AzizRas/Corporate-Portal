// Подпись программы: node sign.mjs <VoiceWorker.exe> <версия> <куда записать>. Компьютеры ставят только подписанное обновление.
// Закрытый ключ лежит вне репозитория (~/.config/voiceworker/sign.pem); node sign.mjs keygen создаёт его один раз и печатает открытый.
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const file = process.env.VOICE_WORKER_SIGN_KEY || path.join(os.homedir(), '.config/voiceworker/sign.pem');
const pub = (k) => createPublicKey(k).export({ type: 'spki', format: 'der' }).subarray(-32).toString('hex');
const [a, version, out] = process.argv.slice(2);
if (a === 'keygen') {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const { privateKey } = generateKeyPairSync('ed25519');
  fs.writeFileSync(file, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600, flag: 'wx' });   // wx: существующий ключ не затирается
  console.log(pub(privateKey));
} else if (a && /^\d+\.\d+\.\d+$/.test(version ?? '') && out) {
  const exe = fs.readFileSync(a), key = createPrivateKey(fs.readFileSync(file));
  const sig = sign(null, Buffer.from(`VoiceWorker\n${version}\n${createHash('sha256').update(exe).digest('hex')}`), key);
  fs.writeFileSync(out, Buffer.concat([exe, Buffer.from('VWSIGN1\0'), Buffer.from(version.padEnd(16, '\0')), sig]));
  console.log(`${out}: ${version}, ключ ${pub(key)}`);
} else { console.error('node sign.mjs keygen | <exe> <версия> <куда>'); process.exit(1); }
