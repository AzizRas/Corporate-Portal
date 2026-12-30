// Проверка ответов «Спросить ИИ» на вопросы с опечатками и вперемешку на двух языках, на настоящей модели (стоит несколько центов). В CI не входит.
// Запуск из server/: DATABASE_URL=<пустая БД для проверки>, OPENROUTER_API_KEY или ANTHROPIC_API_KEY, MENTOR_MODEL=KB_MODEL=claude-haiku-5-5, npx tsx eval/ai-answers.ts. FULL=1 — печатать ответы целиком; FRESH=1 — контрольный набор.
// [вопрос, что должно быть в источниках (часть ссылки; '-' — ответа в базе нет), что должно быть в ответе]
export const ASKS: [string, RegExp | '-', RegExp?][] = [
  ['e03 ошибка чо делать', /codes\/wmT1A\/E03/, /фильтр|filtr|насос|nasos/i],
  ['Е-03 чиқяпти нима қилай', /codes\/wmT1A\/E03/], ['ео3 ашибка', /codes\/wmT1A\/E03/], ['э3 на стералке', /codes\/wm/, /люк|двер|замо|слив|фильтр|eshik|lyuk|qulf|filtr/i],
  ['kir moshina e3 korsatyapti nma qlay', /codes\/wm/], ['kandisaner e3 xatosi', /codes\/ac/, /датчик|datchi|sensor/i], ['кандиционер пишет е1 чо делать', /codes\/ac/], ['oshibka e4 konditsioner', /codes\/ac/],
  ['F05 kodi chiqyapti', /codes\/ac/], ['ошибка е 10 стиралка', /codes\/wm/], ['bac-m12 e6 xato', /codes\/acM\/E6/], ['что значит CL на кондиционере', /codes\/ac.*\/CL/, /очист|tozala/i],
  ['f99 ошибка', '-'], ['халадилник не марозит', /sym\/fridge/], ['muzlatgch sovutmayapti', /sym\/fridge/], ['стералка не сливаит воду', /sym\/washer/], ['kir moshina suv oqyapti', /sym\/washer/],
  ['телевизр не включаеться', /sym\/tv/], ['televizr yonmayapti', /sym\/tv/], ['кондей не холодит совсем', /sym\/ac/], ['gaz hidi kelyapti plitadan', /safe\/gas/, /104|кран|kran|jo‘mrak|jumrak/i], ['машинка бьет током', /safe\/shock/],
  ['garantiya necha yil 7tech', /warranty/, /1|2/], ['гарантя на эверал кандиционер скока', /warranty#everal/, /3/], ['что не входит в гарантию', /warranty/], ['клент спрашивает где мастир', /flow\/status/], ['usta kelmadi mijoz jahldor', /flow\//],
  ['samarqandda servis markazi qayerda', /sc\//], ['сервис центр в бухоре адрис', /sc\//], ['shourum qatta', /shops/],
];
export const FRESH: typeof ASKS = [
  ['стиралка е9 чё это', /codes\/wm/], ['е5 кондер', /codes\/ac/], ['E07 xatolik chiqdi kir yuvish mashinasida', /codes\/wm/], ['ashibka p4 kanditsaner', /codes\/ac/], ['хато е2 чикди кондиционерда', /codes\/ac/],
  ['посудамойка не сливаит воду', /sym\/dish/], ['mikravalnovka isitmayapti', /sym\/mw/], ['пылисос слабо сосет', /sym\/vac/], ['utyug suv oqizyapti', /sym\/iron/], ['холодилник шумит сильна', /sym\/fridge/], ['stiralka siqmayapti', /sym\/washer/],
  ['kafolatga nimalar kirmaydi', /warranty/], ['клиент хочет купить халадильник', /flow\//], ['fargonada servis bormi', /sc\//], ['духофка не печёт', /sym\/(oven|gasstove)/],
];
if (process.argv[1]?.endsWith('ai-answers.ts')) {
  const { migrate } = await import('../src/migrate.js'), seed = await import('../src/seed.js');
  await migrate(false); await seed.ensureBase(); await seed.seedDemo();
  await (await import('../src/modules/assist.js')).seedAssist(true);
  const { pool } = await import('../src/db.js'), { buildApp } = await import('../src/app.js');
  await pool.query(`UPDATE users SET lang=$1 WHERE login='op1'`, [process.env.UI ?? 'uz']);
  const app = await buildApp(), l = await app.inject({ method: 'POST', url: '/api/login', payload: { login: 'op1', password: 'demo12345' } });
  const cookies = Object.fromEntries(l.cookies.map((c: any) => [c.name, c.value]));
  const post = async (url: string, payload: any) => { const r = await app.inject({ method: 'POST', url, payload, cookies }); if (r.statusCode !== 200) throw new Error(`${url} ${r.statusCode} ${r.body.slice(0, 200)}`); return r.json(); };
  let ok = 0; const bad: string[] = [], set = process.env.FRESH ? FRESH : ASKS;
  const one = async ([text, src, say]: (typeof ASKS)[number]) => {
    const at = Date.now(), r = await post('/api/search/chat/act', { text, before: [] });
    if (r.act) { bad.push(`✖ ${text} — принято за команду ${r.act.kind}`); return `${text} → ${r.act.kind}`; }
    const a = await post('/api/search/chat', { messages: [{ role: 'user', content: r.q ?? text }], find: r.find }), links = (a.sources ?? []).map((s: any) => s.href ?? `kb/${s.id}`).join(' ');
    const good = src === '-' ? a.mode !== 'kb' || /нет|yo[‘’'`]?q/i.test(a.answer) : a.mode === 'kb' && src.test(links) && (!say || say.test(a.answer));
    if (good) ok++; else bad.push(`✖ ${text} [${r.find ?? ''}] → ${a.mode} ${links} «${String(a.answer ?? a.kb?.answer ?? '').slice(0, 200)}» ${a.mode === 'kb' ? '' : JSON.stringify(a.kb).slice(0, 500)}`);
    return `${good ? '✔' : '✖'} ${text} [${r.find ?? ''}] ${Date.now() - at} мс → ${a.mode} ${links}\n    ${String(a.answer ?? '').slice(0, process.env.FULL ? 3000 : 160)}`;
  };
  for (let i = 0; i < set.length; i += 6) console.log((await Promise.all(set.slice(i, i + 6).map(one))).join('\n'));
  const u = (await pool.query(`SELECT count(*)::int n, count(*) FILTER (WHERE NOT ok)::int bad, sum(cost)::float cost FROM ai_usage`)).rows[0];
  console.log(`\n${bad.join('\n')}\nИТОГ ${ok}/${set.length}; запросов ${u.n} (сбоев ${u.bad}), $${(u.cost ?? 0).toFixed(4)}`);
  await app.close(); await pool.end(); process.exit(0);
}
