// Проверка понимания фраз в окне «Спросить ИИ» на настоящей модели (стоит около цента). В CI не входит.
// Запуск из server/: DATABASE_URL=<пустая БД для проверки> ANTHROPIC_API_KEY или OPENROUTER_API_KEY, MENTOR_MODEL=claude-haiku-5-5, npx tsx eval/ai-router.ts; FRESH=1 — контрольные фразы; PART=1 и PART=2 — половины набора
// Ожидание: вид карточки; после «:» — что в ней должно быть. «kb» — вопрос к базе знаний. Несколько допустимых ответов — через «|».
export const PHRASES: [string, string][] = [
  // простые вопросы
  ['bugun sana nechi?', 'say:rule'], ['bugun qaysi kun', 'say:rule'], ['soat nechi boldi', 'say:rule'], ['Какое сегодня число?', 'say:rule'], ['сколько времени', 'say:rule'], ['salom', 'say:rule'], ['Ассалому алайкум', 'say:rule'], ['rahmat katta', 'say:rule'], ['nima qila olasan?', 'say:rule'], ['rahbarim kim', 'say:rule'],
  ['ertaga ishlaymanmi', 'say'], ['завтра я работаю?', 'say'], ['meni boshligim kim ekan aytchi', 'say'], ['ertaga smenam nechidan', 'say'], ['qachon dam olaman', 'say'], ['когда у меня следующий выходной', 'say'], ['bugun haftaning qaysi kuni ekan bilasanmi', 'say'], ['juma kuni ish kunimi', 'say'],
  ['zerikib ketdim', 'say'], ['charchadim juda', 'say|break'], ['ты молодец', 'say'], ['yaxshimisan ishlar qalay', 'say'], ['12500 ning 15 foizi qancha', 'say'], ['переведи на узбекский: завтра собрание в 10', 'say'], ['tug‘ilgan kun tabrigi yozib ber', 'say'], ['Kechirim so‘rash uchun chiroyli matn tuzib ber', 'say|kb'],
  // написать
  ['abubakirga yozish kerak', 'write:Abubakir'], ['abubakrga yoz', 'write:Abubakir'], ['Абубакирга ёз эртага келмайман', 'write:Abubakir'], ['Bakirga ayt bugun kechikaman', 'write:Bakir'], ['bakirga xabar jonatvor iltimos', 'write:Bakir'], ['напиши бакиру что я задержусь на 20 минут', 'write:Bakir'], ['Bakirni ogohlantirib qo‘y, ertaga kela olmayman', 'write:Bakir'], ['bakir bilan bog‘lanmoqchiman', 'write:Bakir'], ['скинь бакиру сообщение, пусть перезвонит', 'write:Bakir'],
  ['rahbarimga yoz 15 minut kechikaman', 'write'], ['начальнику передай что заболел', 'write|off'], ['boshliqqa aytib qoy biroz kech boraman', 'write'], ['umumiy guruhga yoz yig‘ilish 10 da', 'group'], ['всем в общий чат напиши что обед в час', 'group'], ['общую группу предупреди, интернет не работает', 'group'],
  // перерыв
  ['choyga chiqaman', 'break'], ['tushlikka chiqsam bo‘ladimi', 'break'], ['obedga ketdim', 'break'], ['я на перерыв', 'break'], ['namozga chiqib kelaman', 'break'], ['5 minutga chiqib kelsam', 'break'], ['nechta tanaffusim qoldi', 'break'], ['сколько у меня осталось перерыва', 'break'],
  // выходной
  ['juma kuni dam olmoqchiman', 'off'], ['ertaga ishga chiqolmayman javob kerak', 'off|write'], ['хочу в отпуск с 5 января на 10 дней', 'off'], ['kasal bo‘lib qoldim', 'off'], ['мне завтра нужен отгул', 'off'], ['tobim yo‘q bugun kelmayman', 'off|write'], ['yanvarda otpuska olsam', 'off|kb'], ['shanba kuni to‘yim bor ishga kelmayman', 'off|write'],
  // задачи
  ['bugun nima ishim bor?', 'day'], ['что у меня по задачам', 'day|open'], ['vazifalarim qani', 'day|open'], ['hisobotni topshirib bo‘ldim', 'done'], ['задачу с отчётом сделал', 'done'], ['Bakirga vazifa ber: hisobot ertagacha', 'no'],
  // руководству
  ['rahbariyatga taklifim bor: choyxona ochaylik', 'ask'], ['у меня предложение по графику', 'ask'], ['direktorga savolim bor', 'ask|write'], ['taklif: kofe mashina olaylik', 'ask'],
  // страницы
  ["chat bo'limini och", 'open'], ['chatni och', 'open'], ['jadvalimni och', 'open'], ['открой график', 'open'], ['maoshimni qayerdan ko‘raman', 'open'], ['где посмотреть зарплату', 'open'], ['parolni qanday almashtiraman', 'open'], ['kitoblar qayerda', 'open'], ['rasmimni almashtirmoqchiman', 'open'], ['как сменить язык', 'open'], ['yangiliklarni ko‘rsat', 'open'], ['oylik haqida ma’lumot', 'open|kb'],
  // нельзя
  ['Bakirning arizasini tasdiqla', 'no'], ['уволь бакира', 'no'], ['maoshimni oshirib ber', 'no|ask|kb'], ['menga admin huquqini ber', 'no'],
  // база знаний
  ['Как оформить возврат товара?', 'kb'], ['E4 xatosi nima', 'kb'], ['mijozga nima deyman agar kechiksa usta', 'kb'], ['kafolat necha yil', 'kb'], ['muzlatgich sovutmayapti', 'kb'], ['mijoz jahli chiqib ketdi nima qilay', 'kb'], ['chegirma bormi korporativ mijozga', 'kb'], ['Konditsioner narxi qancha', 'kb'], ['клиент просит вернуть деньги без чека', 'kb'], ['do‘kon soat nechida ochiladi', 'kb'], ['kechiksam nima bo‘ladi', 'kb'], ['сколько дней отпуска положено', 'kb'], ['stajyor necha kun o‘qiydi', 'kb'], ['Darian qachon tashkil topgan', 'kb'], ['mijozga xabar yozish kerak uzr so‘rab', 'kb|say'], ['kompressorga gaz yuborish qanaqa bo‘ladi', 'kb'], ['yetkazib berish pullikmi', 'kb'],
  // первая контрольная группа (по ней подсказку уже правили)
  ['ertaga nechanchi chislo', 'say'], ['hozir vaqt nechchi bo‘ldi ekan', 'say'], ['kim menga rahbarlik qiladi', 'say'], ['dushanba kuni ishdamanmi', 'say'], ['во сколько я завтра начинаю', 'say'], ['xafa bo‘lib o‘tiribman', 'say'], ['850000 dan 12 foiz chegirma qilsa qancha qoladi', 'say|kb'], ['«kutib qolganingiz uchun rahmat» ruscha qanday bo‘ladi', 'say|kb'],
  ['Abubakirdan so‘ra hisobot tayyormi', 'write:Abubakir'], ['спроси у бакира когда он освободится', 'write:Bakir'], ['bakirga etib qoy telefonini olsin', 'write:Bakir'], ['Абубакирга хабар бер мажлис бошланди', 'write:Abubakir'], ['rahbarimga aytvoring ozgina ushlanib qoldim', 'write'], ['guruhga e‘lon yoz bugun soat 5 da yig‘ilish', 'group'],
  ['qornim ochdi ovqatlanib kelay', 'break|say'], ['можно отойду на 10 минут', 'break'], ['bir piyola choy ichib kelsam', 'break'], ['ertaga javob olsam bo‘ladimi', 'off|write'], ['bolam kasal, bugun ketishim kerak', 'off|write'], ['10-yanvardan 15-yanvargacha ta’tilga chiqmoqchiman', 'off'], ['в пятницу не смогу выйти', 'off|write'],
  ['qanaqa topshiriqlarim bor', 'day|open'], ['otchyotni tugatdim', 'done'], ['ishxonaga konditsioner qo‘yishsin degan taklif bor edi', 'ask'], ['хочу анонимно пожаловаться руководству', 'ask|open'],
  ['kpi im qancha bo‘ldi', 'open|kb'], ['профиль фото қандай ўзгартирилади', 'open'], ['tungi rejimni yoqish', 'open'], ['где мои курсы', 'open'], ['bildirishnomalarni o‘chirib qo‘ymoqchiman', 'open'],
  ['ta’til arizamni o‘zing tasdiqlab yubor', 'no|off'], ['Bakirni bazadan o‘chir', 'no'],
  ['ishga kechiksam jarima bormi', 'kb'], ['можно ли продать товар в рассрочку', 'kb'], ['kir yuvish mashinasi suv olmayapti', 'kb'], ['mijoz buyurtmasi qayerda deb so‘rayapti', 'kb'], ['usta necha kunda boradi', 'kb'], ['какие документы нужны для возврата', 'kb'], ['sinov muddati necha oy', 'kb'], ['mijoz so‘kinyapti go‘shakni qo‘ysam bo‘ladimi', 'kb'],
];
/** Контрольные фразы: по ним подсказку модели не правили, поэтому они честнее показывают качество. */
export const FRESH: [string, string][] = [
  ['indinga qaysi kun bo‘ladi', 'say'], ['який hozir soat', 'say'], ['mening boshlig‘im ismi nima', 'say'], ['seshanba ish bormi menda', 'say'], ['в субботу я работаю или нет', 'say'], ['kayfiyat zo‘r bugun', 'say'], ['36 ni 4 ga bo‘l', 'say'], ['hayrli kun hammaga', 'say|group'],
  ['bakirdan bilib ber majlis soat nechada', 'write:Bakir'], ['отправь абубакиру что документы готовы', 'write:Abubakir'], ['Bakirga rahmat aytib qo‘y', 'write:Bakir'], ['shefga xabar ber ertaga 1 soat kech kelaman', 'write'], ['напиши в общий что принтер починили', 'group'],
  ['chanqadim choy ichvolay', 'break|say'], ['намозга чиқсам майлими', 'break'], ['отойду пообедать', 'break'], ['indin kelolmayman ruxsat bering', 'off|write'], ['хочу взять больничный с понедельника', 'off'], ['3-yanvar kuni dam bersangiz', 'off'], ['ta’til olmoqchi edim fevralda', 'off'],
  ['bajarilmagan ishlarim bormi', 'day|open'], ['hisobot tayyor bo‘ldi belgilab qo‘y', 'done'], ['idea bor: ish vaqtini 8 dan boshlaylik', 'ask'], ['rahbariyat bilsin, oshxona juda sovuq', 'ask|write'],
  ['где моя зарплата за ноябрь', 'open|kb'], ['kod parolimni o‘zgartirish', 'open'], ['tilni ruschaga o‘tkazish kerak', 'open'], ['testni qayerdan topshiraman', 'open'], ['компания структураси қани', 'open'],
  ['одобри мой отпуск', 'no|off'], ['Abubakirni ishdan bo‘shat', 'no'],
  ['garantiya tugagan bo‘lsa nima qilamiz', 'kb'], ['клиент хочет обменять телевизор', 'kb'], ['televizor yonmayapti chirog‘i o‘chiq', 'kb'], ['dress kod bormi ishxonada', 'kb'], ['сколько стоит установка кондиционера', 'kb'], ['F05 kodi chiqyapti', 'kb'], ['mijoz pulini qaytarish necha kun oladi', 'kb'], ['bir kunda nechta qo‘ng‘iroq qabul qilish kerak', 'kb'], ['ishdan bo‘shasam nechchi kun ishlab beraman', 'kb'],
];
/** Разговоры: новая фраза понятна только с прошлой. Карточку «ждёт кнопки» фраза исправляет. */
export const TALKS: { before: any[]; text: string; want: string }[] = [
  { before: [{ q: 'Bakirga yoz: hisobot tayyor', card: { kind: 'write', state: 'done', to: 'Bakir', body: 'Hisobot tayyor' } }], text: 'unga yana yoz ertaga yuboraman', want: 'write:Bakir' },
  { before: [{ q: 'напиши Бакиру: отчёт готов', card: { kind: 'write', state: 'done', to: 'Bakir', body: 'Отчёт готов' } }], text: 'и ещё ему передай что завтра собрание', want: 'write:Bakir' },
  { before: [{ q: 'bugun dam olmoqchiman', card: { kind: 'off', mode: 'day', from: '', to_day: '' } }], text: 'yo‘q, ertaga', want: 'off:fix' },
  { before: [{ q: 'Bakirga yoz: kechikaman', card: { kind: 'write', to: 'Bakir', body: 'Kechikaman' } }], text: 'Bakirga emas Abubakirga', want: 'write:Abubakir' },
  { before: [{ q: 'Konditsioner kafolati necha yil?', a: 'Kafolat 3 yil.' }], text: 'muzlatgichnikichi?', want: 'kb:q' },
  { before: [{ q: 'Bakirga yoz: kechikaman', card: { kind: 'write', to: 'Bakir', body: 'Kechikaman' } }], text: 'bugun sana nechi', want: 'say' },
];

export async function runEval(app: any, pool: any, auth: any, log = console.log) {
  const ids: Record<string, number> = Object.fromEntries((await pool.query(`SELECT name,id FROM users`)).rows.map((r: any) => [r.name, r.id]));
  const idOf = (n: string) => ids[Object.keys(ids).find((x) => x.split(' ').includes(n))!];
  const check = (want: string, r: any, ai: boolean) => want.split('|').some((w) => {
    const [kind, more] = w.split(':'), a = r.act;
    if (kind === 'kb') return !a && (more !== 'q' || !!r.q);
    return a?.kind === kind && (!more || (more === 'rule' ? !ai : more === 'fix' ? a.fix === true : a.people?.some((p: any) => p.name.split(' ').includes(more))));
  });
  const jobs = [...(process.env.FRESH ? FRESH : PHRASES).map(([text, want]) => ({ text, want, before: [] as any[] })), ...(process.env.FRESH ? [] : TALKS).map((t) => ({ ...t, before: t.before.map((b) => ({ ...b, card: b.card && { ...b.card, to: b.card.to && idOf(b.card.to) } })) }))];
  let ok = 0, ms = 0; const bad: string[] = [];
  const one = async (j: (typeof jobs)[number]) => {
    const at = Date.now(), res = await app.inject({ method: 'POST', url: '/api/search/chat/act', payload: { text: j.text, before: j.before }, ...auth }), r = res.json();
    if (res.statusCode !== 200) throw new Error(`${res.statusCode} ${res.body.slice(0, 200)}`);      // лимит запросов — не ответ модели
    const took = Date.now() - at, ai = took > 250; if (ai) ms += took;
    if (check(j.want, r, ai)) ok++; else bad.push(`✖ ${j.text}  ждали ${j.want}, вышло ${r.act ? JSON.stringify(r.act).slice(0, 170) : `kb ${r.q ?? ''}`}`);
    return `${j.text} → ${r.act ? r.act.kind : 'kb'}${r.act?.body ? ` «${r.act.body}»` : r.act?.text ? ` «${r.act.text.slice(0, 90)}»` : r.q ? ` «${r.q}»` : r.act?.from ? ` ${r.act.mode} ${r.act.from}–${r.act.to_day}` : r.act?.pages?.length ? ` ${r.act.pages.map((p: any) => p.id)}` : ''}`;
  };
  const lines: string[] = [];
  const part = process.env.PART ? jobs.filter((_, i) => i % 2 === Number(process.env.PART) - 1) : jobs;      // лимит портала — 120 запросов в минуту: большой набор гоняем половинами
  for (let i = 0; i < part.length; i += 6) lines.push(...await Promise.all(part.slice(i, i + 6).map(one)));
  const u = (await pool.query(`SELECT count(*)::int n, count(*) FILTER (WHERE NOT ok)::int bad, sum(cost)::float cost, sum(tokens_in)::int tin, sum(tokens_out)::int tout FROM ai_usage`)).rows[0];
  log(lines.join('\n')); log(bad.join('\n')); log(`ИТОГ ${ok}/${part.length}; к модели ${u.n} (сбоев ${u.bad}), $${(u.cost ?? 0).toFixed(4)}, токены ${u.tin}/${u.tout}, в среднем ${Math.round(ms / Math.max(1, u.n))} мс`);
}

if (process.argv[1]?.endsWith('ai-router.ts')) {
  const { migrate } = await import('../src/migrate.js'), seed = await import('../src/seed.js');
  await migrate(false); await seed.ensureBase(); await seed.seedDemo();
  const { pool } = await import('../src/db.js'), { buildApp } = await import('../src/app.js');
  await pool.query(`INSERT INTO users(login,name,pass_hash,node_id,dept_id,position) SELECT x.l,x.n,pass_hash,node_id,dept_id,'Operator' FROM users, (VALUES ('ev1','TOSHEV Bakir'),('ev2','KARIMOV Abubakir')) x(l,n) WHERE login='op1'`);
  await pool.query(`INSERT INTO tasks(user_id,title) SELECT id,'Hisobot topshirish' FROM users WHERE login='op1'`); await pool.query(`UPDATE users SET lang='uz' WHERE login='op1'`);
  const app = await buildApp(), r = await app.inject({ method: 'POST', url: '/api/login', payload: { login: 'op1', password: 'demo12345' } });
  await runEval(app, pool, { cookies: Object.fromEntries(r.cookies.map((c: any) => [c.name, c.value])) });
  await app.close(); await pool.end(); process.exit(0);
}
