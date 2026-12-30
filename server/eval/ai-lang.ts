// Язык ответов «Спросить ИИ» на настоящей модели (несколько центов, в CI не входит): вопрос и интерфейс на разных языках. Запуск — как eval/ai-answers.ts.
import { langOf } from '../src/ai-lang.js';
const UZ = ['Sen kimsan?', 'e03 xato nma qilay', 'сен кимсан', 'музлатгич совутмаяпти нима қилай', 'kafolatga nimalar kirmaydi', 'bugun juda charchadim', 'zerikdim', 'mijozga kechirim so‘rab matn yozib ber', '15 foiz 240000 dan qancha', 'konditsioner suv oqyapti', 'kecha futbolni kim yutdi', 'f99 xatosi nima'];
const RU = ['кто ты', 'e03 ошибка чо делать', 'холодильник не морозит', 'что не входит в гарантию', 'я сегодня очень устал', 'мне скучно', 'составь клиенту текст с извинением', 'сколько будет 15 процентов от 240000', 'кондей течёт', 'кто вчера выиграл в футбол', 'что значит ошибка f99'];
const { migrate } = await import('../src/migrate.js'), seed = await import('../src/seed.js');
await migrate(false); await seed.ensureBase(); await seed.seedDemo(); await (await import('../src/modules/assist.js')).seedAssist(true);
const { pool } = await import('../src/db.js'), app = await (await import('../src/app.js')).buildApp();
const l = await app.inject({ method: 'POST', url: '/api/login', payload: { login: 'op1', password: 'demo12345' } }), cookies = Object.fromEntries(l.cookies.map((c: any) => [c.name, c.value]));
const post = async (url: string, payload: any) => { const r = await app.inject({ method: 'POST', url, payload, cookies }); if (r.statusCode !== 200) throw new Error(`${url} ${r.statusCode} ${r.body.slice(0, 200)}`); return r.json(); };
let ok = 0, n = 0;
for (const [ui, want, list] of [['ru', 'uz', UZ], ['uz', 'ru', RU]] as const) {
  await pool.query(`UPDATE users SET lang=$1 WHERE login='op1'`, [ui]);
  for (let i = 0; i < list.length; i += 6) await Promise.all(list.slice(i, i + 6).map(async (text) => {
    const r = await post('/api/search/chat/act', { text, before: [] });
    const a = r.act ? null : await post('/api/search/chat', { messages: [{ role: 'user', content: r.q ?? text }], find: r.find, said: text });
    const say = String(r.act ? r.act.text ?? r.act.body ?? '' : a.answer || a.kb?.answer || ''), good = langOf(say) === want && (want === 'ru' || !/[а-яё]{4,}.*[а-яё]{4,}.*[а-яё]{4,}.*[а-яё]{4,}/iu.test(say));
    n++; if (good) ok++;
    console.log(`${good ? '✔' : '✖'} [интерфейс ${ui}] ${text} → ${r.act?.kind ?? a.mode}: ${say.replace(/\s+/g, ' ').slice(0, good ? 110 : 600)}`);
  }));
}
console.log(`ИТОГ ${ok}/${n}`); await app.close(); await pool.end(); process.exit(0);
