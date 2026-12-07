// После сборки: рядом с каждым текстовым файлом кладём .br (Brotli, макс. сжатие) и .gz.
// Сервер (@fastify/static, preCompressed) отдаёт готовый файл по Accept-Encoding: процессор не тратится на сжатие
// при каждом запросе (важно под нагрузкой), а Brotli на ~15–20 % меньше gzip.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const dir = path.resolve(process.argv[2] ?? 'dist');
const EXT = /\.(js|css|html|svg|json|webmanifest|txt|map)$/i;
let n = 0, raw = 0, br = 0;
function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const f = path.join(d, e.name);
    if (e.isDirectory()) { walk(f); continue; }
    if (!EXT.test(f) || /\.map$/i.test(f)) continue;
    const buf = fs.readFileSync(f);
    if (buf.length < 1024) continue;                       // мелочь сжимать незачем
    const b = zlib.brotliCompressSync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: buf.length } });
    const g = zlib.gzipSync(buf, { level: 9 });
    fs.writeFileSync(f + '.br', b); fs.writeFileSync(f + '.gz', g);
    n++; raw += buf.length; br += b.length;
  }
}
walk(dir);
console.log(`precompress: ${n} files, ${(raw / 1024).toFixed(0)} KB → brotli ${(br / 1024).toFixed(0)} KB`);
