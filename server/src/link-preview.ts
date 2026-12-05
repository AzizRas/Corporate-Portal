// Превью ссылок для чата: заголовок, описание, картинка и сайт из og:/twitter:/<title>.
// Сервер ходит во внешний интернет, поэтому защищён от SSRF: только http(s) на портах 80/443, адрес проверяется
// при КАЖДОМ соединении (свой lookup — подмена DNS не поможет), частные, локальные и служебные сети запрещены,
// редиректы — вручную и с той же проверкой, время и объём ответа ограничены.
import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';

export type LinkPreview = { url: string; site: string; title: string; description: string; image: string | null };

const MAX_BYTES = 512 * 1024, TIMEOUT_MS = 5000, MAX_REDIRECTS = 3;

/** Адрес из частной, локальной, служебной или зарезервированной сети — туда сервер не ходит */
export function blockedIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b, c] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0 && (c === 0 || c === 2))
      || (a === 198 && (b === 18 || b === 19)) || (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113);
  }
  if (net.isIPv6(ip)) {
    const v = ip.toLowerCase();
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v);
    if (mapped) return blockedIp(mapped[1]);
    return v === '::' || v === '::1' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe8') || v.startsWith('fe9')
      || v.startsWith('fea') || v.startsWith('feb') || v.startsWith('ff') || v.startsWith('64:ff9b') || v.startsWith('2001:db8');
  }
  return true;
}

const safeLookup: net.LookupFunction = (host, opts, cb) => {
  dns.lookup(host, { ...(opts as dns.LookupOptions), all: true }, (e, addrs) => {
    if (e) return (cb as any)(e);
    const list = (addrs as dns.LookupAddress[]).filter((a) => !blockedIp(a.address));
    if (!list.length || list.length !== (addrs as dns.LookupAddress[]).length) return (cb as any)(Object.assign(new Error('blocked address'), { code: 'EBLOCKED' }));
    if ((opts as any)?.all) return (cb as any)(null, list);
    (cb as any)(null, list[0].address, list[0].family);
  });
};

/** Ссылку можно открывать с сервера: http(s), стандартный порт, без логина/пароля в адресе, не IP из запрещённых сетей */
export function allowedUrl(raw: string): URL | null {
  let u: URL;
  try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (u.username || u.password) return null;
  if (u.port && !((u.protocol === 'http:' && u.port === '80') || (u.protocol === 'https:' && u.port === '443'))) return null;
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host) && blockedIp(host)) return null;
  if (/^(localhost|.*\.local|.*\.internal|.*\.localhost)$/i.test(host)) return null;
  return u;
}

function getOnce(u: URL): Promise<{ status: number; location?: string; type: string; body: string }> {
  return new Promise((resolve, reject) => {
    const mod = u.protocol === 'https:' ? https : http;
    const req = mod.get(u, { lookup: safeLookup, timeout: TIMEOUT_MS, headers: { 'user-agent': 'Mozilla/5.0 (compatible; PortalLinkPreview/1.0)', accept: 'text/html,application/xhtml+xml', 'accept-language': 'ru,uz;q=0.9,en;q=0.8' } }, (res) => {
      const status = res.statusCode ?? 0, type = String(res.headers['content-type'] ?? '');
      if (status >= 300 && status < 400) { res.resume(); return resolve({ status, location: String(res.headers.location ?? ''), type, body: '' }); }
      if (status !== 200 || !/text\/html|application\/xhtml/i.test(type)) { res.resume(); return resolve({ status, type, body: '' }); }
      const chunks: Buffer[] = []; let size = 0;
      res.on('data', (c: Buffer) => { size += c.length; chunks.push(c); if (size >= MAX_BYTES) { res.destroy(); } });
      const done = () => resolve({ status, type, body: Buffer.concat(chunks).subarray(0, MAX_BYTES).toString(/charset=windows-1251/i.test(type) ? 'latin1' : 'utf8') });
      res.on('end', done); res.on('close', done); res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

const decode = (s: string) => s.replace(/&(#x?[0-9a-f]+|amp|lt|gt|quot|apos|#39|nbsp);/gi, (m, e: string) => {
  const k = e.toLowerCase();
  if (k === 'amp') return '&'; if (k === 'lt') return '<'; if (k === 'gt') return '>'; if (k === 'quot') return '"';
  if (k === 'apos' || k === '#39') return "'"; if (k === 'nbsp') return ' ';
  const n = k.startsWith('#x') ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10);
  return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
}).replace(/\s+/g, ' ').trim();

export function parseMeta(html: string, pageUrl: URL): Omit<LinkPreview, 'url'> | null {
  const head = html.slice(0, 200_000);
  const meta = (names: string[]) => {
    for (const n of names) {
      const re = new RegExp(`<meta[^>]+(?:property|name)=["']${n}["'][^>]*>`, 'i');
      const tag = re.exec(head)?.[0];
      const content = tag && /content=["']([^"']*)["']/i.exec(tag)?.[1];
      if (content) return decode(content);
    }
    return '';
  };
  const title = (meta(['og:title', 'twitter:title']) || decode(/<title[^>]*>([^<]{1,300})<\/title>/i.exec(head)?.[1] ?? '')).slice(0, 200);
  const description = meta(['og:description', 'twitter:description', 'description']).slice(0, 300);
  if (!title && !description) return null;
  let image: string | null = null;
  const img = meta(['og:image:secure_url', 'og:image', 'twitter:image']);
  if (img) { try { const iu = new URL(img, pageUrl); if (iu.protocol === 'https:') image = iu.href.slice(0, 1000); } catch { /* битый адрес картинки */ } }
  const site = (meta(['og:site_name']) || pageUrl.hostname.replace(/^www\./, '')).slice(0, 80);
  return { site, title, description, image };
}

export async function fetchPreview(raw: string): Promise<LinkPreview | null> {
  let u = allowedUrl(raw);
  for (let i = 0; u && i <= MAX_REDIRECTS; i++) {
    const r = await getOnce(u).catch(() => null);
    if (!r) return null;
    if (r.location) { try { u = allowedUrl(new URL(r.location, u).href); } catch { return null; } continue; }
    if (!r.body) return null;
    const m = parseMeta(r.body, u);
    return m ? { url: raw, ...m } : null;
  }
  return null;
}
