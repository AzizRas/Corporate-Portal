<script lang="ts">
  // «База кандидатов»: every resume ever uploaded — closed and deleted vacancies included — searchable by name, contacts
  // and the resume's own text, filtered by unit / vacancy / status. HR and every head see it.
  // The head of the candidate's unit archives them or moves them to the trash (30 days, restorable); HR and other heads ask that head.
  // A head proposes a candidate for their vacancy; HR takes them in. A candidate under no unit is handled by HR and by any head.
  import { api, ApiError } from '../lib/api';
  import { app } from '../lib/state.svelte';
  import { confirmBox } from '../lib/dialog.svelte';
  import Modal from '../components/Modal.svelte';
  import AddCandidate from './AddCandidate.svelte';
  import { hs, toast, errText, fmtD } from './store.svelte';
  import { onHireChange } from './live.svelte';

  let { hr, vacancies = [] }: { hr: boolean; vacancies?: any[] } = $props();
  const tr = (uz: string, ru: string) => (app.lang === 'uz' ? uz : ru);

  type Cand = { id: number; first_name: string; last_name: string; middle_name: string; position: string; company: string; phone: string; email: string;
    created_at: string; archived_at: string | null; deleted_at: string | null; do_not_contact: boolean; source: string | null; status: string; in_process: boolean;
    starred: boolean; resumes: { id: number; filename: string; mime?: string; photo?: boolean | null }[] | null; vacancies: { id: number; pid: number; title: string; state: string; step: string | null; stage: string; bucket: string | null }[] | null;
    gone: { title: string }[] | null; units: { id: number; name: string }[]; manage: boolean; open_asks: number };
  type Ask = { id: number; applicant_id: number; kind: 'archive' | 'delete' | 'propose'; text: string; created_at: string; done_at: string | null; outcome: string | null; answer: string | null;
    first_name: string; last_name: string; author: string; vacancy_id: number | null; vacancy_title: string | null; mine: boolean };

  let view = $state<'active' | 'archive' | 'trash'>('active'), q = $state(''), unit = $state(0), vacancy = $state(0), status = $state(''), starred = $state(false);
  let items: Cand[] = $state([]), total = $state(0), page = $state(1), loading = $state(true), failed = $state(false), asks: Ask[] = $state([]);
  let adding = $state(false), dialog = $state<null | { kind: 'propose' | 'attach' | 'archive' | 'delete' | 'dnc'; c: Cand }>(null), dText = $state(''), dVac = $state(0), busy = $state(false);
  let answering = $state(0), answerText = $state('');

  const qs = (p: number) => new URLSearchParams({ view, page: String(p), ...(q.trim() ? { q: q.trim() } : {}), ...(unit ? { node: String(unit) } : {}),
    ...(vacancy ? { vacancy: String(vacancy) } : {}), ...(status ? { status } : {}), ...(starred ? { starred: '1' } : {}) });
  let req = 0;
  async function load(more = false, quiet = false) {
    const n = ++req, p = more ? page + 1 : 1;
    if (!quiet && !more) loading = true;
    try {
      const [r, a] = await Promise.all([api.get<{ total: number; candidates: Cand[] }>(`/api/hire/base?${qs(quiet ? 1 : p)}`), api.get<{ asks: Ask[] }>('/api/hire/base-asks')]);
      if (n !== req) return;
      items = more ? [...items, ...r.candidates] : quiet && page > 1 ? [...r.candidates, ...items.slice(r.candidates.length)] : r.candidates;
      if (!quiet) page = p;
      total = r.total; asks = a.asks; failed = false;
    } catch { if (n === req && !quiet) failed = true; } finally { if (n === req) loading = false; }
  }
  // filters reload at once (the search waits for the typing to stop)
  let tm: ReturnType<typeof setTimeout> | undefined;
  $effect(() => { void view; void unit; void vacancy; void status; void starred; void load(); });
  const onq = () => { clearTimeout(tm); tm = setTimeout(() => load(), 300); };
  onHireChange(() => { if (!dialog && !adding && !answering) void load(false, true); });

  const toMe = $derived(asks.filter((k) => !k.done_at && !k.mine));
  const myAsks = $derived(asks.filter((k) => k.mine));
  const name = (c: { first_name: string; last_name: string }) => `${c.last_name} ${c.first_name}`.trim();
  const STATUS: Record<string, [string, string, string]> = {
    hired: ['Ishga olingan', 'Принят', 'ok'], process: ['Jarayonda', 'В процессе', 'acc'], match: ['Mos keladi', 'Подходит', 'ok'],
    reserve: ['Rezervda', 'В резерве', 'warn'], rejected: ['Rad etilgan', 'Отказ', 'bad'], active: ['Ko‘rib chiqilmoqda', 'На рассмотрении', 'acc'], none: ['Vakansiyasiz', 'Без вакансии', 'mut'],
  };
  const chips = $derived([['', tr('Barchasi', 'Все')], ['match', STATUS.match[app.lang === 'uz' ? 0 : 1]], ['reserve', STATUS.reserve[app.lang === 'uz' ? 0 : 1]],
    ['process', STATUS.process[app.lang === 'uz' ? 0 : 1]], ['rejected', STATUS.rejected[app.lang === 'uz' ? 0 : 1]], ['hired', tr('Ishga olinganlar', 'Принятые')], ['none', STATUS.none[app.lang === 'uz' ? 0 : 1]]]);
  const vacLabel = (v: NonNullable<Cand['vacancies']>[number]) => v.title + (v.step === 'rejected' || v.stage === 'rejected' ? tr(' · rad', ' · отказ')
    : v.step === 'hired' || v.stage === 'hired' ? tr(' · qabul', ' · принят') : v.state === 'closed' ? tr(' · yopilgan', ' · закрыта') : '');
  const unitShort = (s: string) => s.split(' / ').slice(-1)[0];
  const ext = (f: string) => (/\.([a-z0-9]{2,4})$/i.exec(f)?.[1] ?? 'file').toUpperCase();
  const PAL = ['#25CFE8', '#FFD95C', '#FF8E7D', '#B8A8FF', '#3CF686'];
  const tint = (n: number) => PAL[n % PAL.length];
  const initials = (c: Cand) => ((c.first_name ?? '').slice(0, 1) + (c.last_name ?? '').slice(0, 1)).toUpperCase() || '·';
  const purgeDay = (d: string) => fmtD(new Date(Date.parse(d) + 30 * 864e5).toISOString());
  // «⋯»: one menu open at a time; a click elsewhere, Escape, scrolling or a reload closes it; near the bottom it opens upwards
  let menu = $state<null | { id: number; up: boolean }>(null);
  function toggleMenu(e: MouseEvent, c: Cand) {
    if (menu?.id === c.id) { menu = null; return; }
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    menu = { id: c.id, up: innerHeight - r.bottom < 180 && r.top > 180 };
  }
  const closeMenu = (e: Event) => { if (menu && !(e.target as HTMLElement | null)?.closest?.('.menu')) menu = null; };
  $effect(() => { void view; menu = null; });
  $effect(() => { if (menu && !items.some((c) => c.id === menu!.id)) menu = null; });   // a live reload keeps it open while the row is there
  // the whole row opens the candidate; its own buttons, links and menu keep their clicks
  function rowClick(e: MouseEvent, c: Cand) {
    if ((e.target as HTMLElement).closest('a,button,details,input,select,label,.menu') || getSelection()?.toString()) return;
    location.hash = `#/team/hire?tab=candidates&applicant=${c.id}`;
  }
  const openVacs = $derived(vacancies.filter((v: any) => v.state === 'open'));

  async function star(c: Cand) {
    c.starred = !c.starred;
    try { await api.post(`/api/hire/base/${c.id}/star`, { on: c.starred }); } catch (x) { c.starred = !c.starred; toast(errText(x), true); }
  }
  async function act(c: Cand, a: 'archive' | 'unarchive' | 'trash' | 'restore' | 'purge') {
    if (a === 'trash' && !await confirmBox(tr(`${name(c)} savatga o‘tkazilsinmi? 30 kun ichida tiklash mumkin, keyin nomzod va rezyumelari butunlay o‘chadi.`,
      `Переместить ${name(c)} в корзину? 30 дней его можно восстановить, потом кандидат и резюме удалятся навсегда.`))) return;
    if (a === 'purge' && !await confirmBox(tr(`${name(c)} butunlay o‘chirilsinmi? Nomzod, rezyumelari va tarixi qaytarib bo‘lmaydigan qilib o‘chadi.`,
      `Удалить ${name(c)} навсегда? Кандидат, его резюме и история удалятся без возможности восстановления.`))) return;
    try {
      await api.post(`/api/hire/base/${c.id}/${a}`, {});
      toast({ archive: tr('Arxivga olindi.', 'В архиве.'), unarchive: tr('Arxivdan qaytarildi.', 'Возвращён из архива.'), trash: tr('Savatga o‘tkazildi.', 'В корзине.'), restore: tr('Tiklandi.', 'Восстановлен.'), purge: tr('Butunlay o‘chirildi.', 'Удалён навсегда.') }[a]);
    } catch (x) { toast(x instanceof ApiError && x.code === 'already_hired' ? tr('Nomzod xodim sifatida rasmiylashtirilgan — uni o‘chirib bo‘lmaydi.', 'Кандидат оформлен сотрудником — удалить его нельзя.') : x instanceof ApiError && x.code === 'in_process' ? tr('Nomzod jarayonda (suhbat, qaror yoki ishga qabul) — avval jarayonni yakunlang.', 'Кандидат в процессе (собеседование, решение или выход) — сначала завершите процесс.') : errText(x), true); }
    await load(false, true);
  }
  function open(kind: 'propose' | 'attach' | 'archive' | 'delete' | 'dnc', c: Cand) { dialog = { kind, c }; dText = ''; dVac = kind === 'attach' || kind === 'propose' ? (openVacs[0]?.id ?? 0) : 0; }
  async function submit(e: Event) {
    e.preventDefault(); const d = dialog; if (!d || busy) return; busy = true;
    try {
      if (d.kind === 'attach') { await api.post(`/api/hire/vacancies/${dVac}/applicants`, { applicant_id: d.c.id }); toast(tr('Vakansiyaga qo‘shildi.', 'Добавлен в вакансию.')); }
      // HR: a reserve candidate who must not be contacted again (the reason stays in the base)
      else if (d.kind === 'dnc') { const p = d.c.vacancies?.find((v) => v.bucket === 'reserve'); if (p) await api.post(`/api/hire/workflow/${p.pid}/do-not-contact`, { reason: dText.trim() }); toast(tr('Belgilandi: bog‘lanilmasin.', 'Отмечено: больше не связываться.')); }
      else { await api.post(`/api/hire/base/${d.c.id}/ask`, { kind: d.kind, text: dText.trim(), vacancy_id: d.kind === 'propose' && dVac ? dVac : undefined }); toast(tr('So‘rov yuborildi.', 'Просьба отправлена.')); }
      dialog = null;
    } catch (x) {
      const code = x instanceof ApiError ? x.code : '';
      toast(code === 'already_asked' ? tr('Bu so‘rov allaqachon yuborilgan.', 'Такая просьба уже отправлена.') : code === 'already' ? tr('Nomzod bu vakansiyada bor.', 'Кандидат уже в этой вакансии.')
        : code === 'no_head' ? tr('Bu nomzodning bo‘limi (yoki rahbari) yo‘q — uni HR o‘zi boshqaradi.', 'У кандидата нет подразделения (или руководителя) — им занимается HR.') : errText(x), true);
    } finally { busy = false; }
    await load(false, true);
  }
  // what is asked of me: do it, or say why not
  async function doAsk(k: Ask) {
    try {
      if (k.kind === 'propose') { if (!k.vacancy_id && !dVac) return; await api.post(`/api/hire/vacancies/${k.vacancy_id ?? dVac}/applicants`, { applicant_id: k.applicant_id }); toast(tr('Vakansiyaga qo‘shildi.', 'Добавлен в вакансию.')); }
      else { await api.post(`/api/hire/base/${k.applicant_id}/${k.kind === 'delete' ? 'trash' : 'archive'}`, {}); toast(k.kind === 'delete' ? tr('Savatga o‘tkazildi.', 'В корзине.') : tr('Arxivga olindi.', 'В архиве.')); }
    } catch (x) { toast(x instanceof ApiError && x.code === 'in_process' ? tr('Nomzod jarayonda — avval jarayonni yakunlang yoki rad eting.', 'Кандидат в процессе — сначала завершите процесс или откажите.') : errText(x), true); }
    await load(false, true);
  }
  async function decline(e: Event, k: Ask) {
    e.preventDefault();
    try { await api.post(`/api/hire/base-asks/${k.id}/answer`, { answer: answerText.trim() }); answering = 0; answerText = ''; } catch (x) { toast(errText(x), true); }
    await load(false, true);
  }
  const askWhat = (k: Ask) => k.kind === 'propose' ? tr('Vakansiyaga taklif qiladi', 'Предлагает в вакансию') + (k.vacancy_title ? ` «${k.vacancy_title}»` : '')
    : k.kind === 'delete' ? tr('O‘chirishni so‘raydi', 'Просит удалить') : tr('Arxivlashni so‘raydi', 'Просит архивировать');
</script>

<svelte:window onclick={closeMenu} onkeydown={(e) => e.key === 'Escape' && (menu = null)} onresize={() => (menu = null)} />
<section class="cb">
  <header class="cb-head">
    <h1 title={tr('Yuklangan barcha rezyumelar — yopilgan va o‘chirilgan vakansiyalarnikilari ham.', 'Все загруженные резюме — и из закрытых, и из удалённых вакансий.')}>{tr('Nomzodlar bazasi', 'База кандидатов')} <span class="muted">{total}</span></h1>
    <nav class="views" aria-label={tr('Bo‘lim', 'Раздел')}>
      {#each [['active', tr('Baza', 'База')], ['archive', tr('Arxiv', 'Архив')], ['trash', tr('Savat', 'Корзина')]] as [id, label] (id)}
        <button class:on={view === id} aria-pressed={view === id} onclick={() => (view = id as typeof view)}>{label}</button>{/each}
    </nav>
    {#if hr}<button class="btn grad sm up" onclick={() => (adding = true)}>+ {tr('Rezyume yuklash', 'Загрузить резюме')}</button>{/if}
  </header>

  {#if toMe.length}
    <section class="card asks">
      <h2>{tr('Sizdan so‘ralgan', 'Просьбы к вам')} <span class="n">{toMe.length}</span></h2>
      {#each toMe as k (k.id)}
        <div class="ask">
          <p><b>{k.author}</b> · {askWhat(k)}: <a href={`#/team/hire?tab=candidates&applicant=${k.applicant_id}`}>{name(k)}</a>{k.text ? ` — ${k.text}` : ''}</p>
          {#if answering === k.id}
            <form class="row wrap" onsubmit={(e) => decline(e, k)}>
              <input class="grow" required minlength="3" maxlength="1000" bind:value={answerText} placeholder={tr('Nega yo‘q — javobni ko‘radi', 'Почему нет — ответ увидят')} />
              <button class="btn danger">{tr('Rad etish', 'Отклонить')}</button><button type="button" class="btn" onclick={() => (answering = 0)}>{tr('Bekor qilish', 'Отмена')}</button>
            </form>
          {:else}
            <div class="row wrap">
              {#if k.kind === 'propose' && !k.vacancy_id}<select bind:value={dVac} aria-label={tr('Vakansiya', 'Вакансия')}><option value={0}>{tr('Vakansiyani tanlang', 'Выберите вакансию')}</option>{#each openVacs as v (v.id)}<option value={v.id}>{v.title}</option>{/each}</select>{/if}
              <button class="btn sm grad" onclick={() => doAsk(k)}>{k.kind === 'propose' ? tr('Vakansiyaga qo‘shish', 'Добавить в вакансию') : k.kind === 'delete' ? tr('Savatga o‘tkazish', 'Удалить в корзину') : tr('Arxivlash', 'Архивировать')}</button>
              <button class="btn sm" onclick={() => { answering = k.id; answerText = ''; }}>{tr('Rad etish', 'Отклонить')}</button>
            </div>
          {/if}
        </div>
      {/each}
    </section>
  {/if}
  {#if myAsks.some((k) => !k.done_at || k.outcome === 'declined')}
    <details class="card mine"><summary>{tr('Mening so‘rovlarim', 'Мои просьбы')} ({myAsks.filter((k) => !k.done_at).length} {tr('kutilmoqda', 'ждут')})</summary>
      {#each myAsks as k (k.id)}<p class:bad={k.outcome === 'declined'}>{askWhat(k)}: <b>{name(k)}</b> — {!k.done_at ? tr('javob kutilmoqda', 'ждёт ответа') : k.outcome === 'declined' ? tr(`rad etildi: ${k.answer ?? ''}`, `отклонено: ${k.answer ?? ''}`) : tr('bajarildi', 'выполнено')}</p>{/each}
    </details>
  {/if}

  <div class="filters">
    <input type="search" bind:value={q} oninput={onq} placeholder={tr('Ism, telefon, email yoki rezyumedagi so‘z: python, 1С, ingliz…', 'Имя, телефон, e-mail или слово из резюме: python, 1С, английский…')} aria-label={tr('Qidirish', 'Поиск')} />
    <select bind:value={unit} aria-label={tr('Bo‘linma', 'Подразделение')}><option value={0}>{tr('Barcha bo‘linmalar', 'Все подразделения')}</option>{#each hs.meta?.nodes ?? [] as n (n.id)}<option value={n.id}>{n.name}</option>{/each}</select>
    <select bind:value={vacancy} aria-label={tr('Vakansiya', 'Вакансия')}><option value={0}>{tr('Barcha vakansiyalar', 'Все вакансии')}</option>{#each vacancies as v (v.id)}<option value={v.id}>{v.title}{v.state === 'closed' ? tr(' · yopilgan', ' · закрыта') : ''}</option>{/each}</select>
    <button class="star-filter" class:on={starred} aria-pressed={starred} onclick={() => (starred = !starred)} title={tr('Belgilanganlar', 'Отмеченные')}>{starred ? '★' : '☆'} {tr('Belgilangan', 'Отмеченные')}</button>
  </div>
  <div class="chips" role="group" aria-label={tr('Holati', 'Статус')}>
    {#each chips as [id, label] (id)}<button class:on={status === id} aria-pressed={status === id} onclick={() => (status = id)}>{label}</button>{/each}
  </div>

  {#if failed}<p class="alert">{tr('Yuklab bo‘lmadi.', 'Не удалось загрузить.')} <button class="btn sm" onclick={() => load()}>{tr('Qayta urinish', 'Повторить')}</button></p>
  {:else if loading}<p class="muted"><span class="spin"></span></p>
  {:else if !items.length}<p class="card muted">{view === 'trash' ? tr('Savat bo‘sh.', 'Корзина пуста.') : view === 'archive' ? tr('Arxiv bo‘sh.', 'Архив пуст.') : tr('Nomzod topilmadi.', 'Кандидаты не найдены.')}</p>
  {:else}
    <div class="table">
      {#each items as c (c.id)}
        {@const st = STATUS[c.status] ?? STATUS.none}
        {@const res = c.resumes?.[0]}
        {@const where = [...(c.vacancies ?? []).map((v) => ({ k: `v${v.id}`, t: vacLabel(v), gone: false })), ...(c.gone ?? []).map((g, i) => ({ k: `g${i}`, t: g.title, gone: true }))]}
        <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -- the name link is the keyboard way in -->
        <article class="row-c" class:dnc={c.do_not_contact} onclick={(e) => rowClick(e, c)}>
          <button class="star" class:on={c.starred} aria-pressed={c.starred} onclick={() => star(c)} title={c.starred ? tr('Belgini olish', 'Снять отметку') : tr('Qiziq — belgilash', 'Интересен — отметить')}>{c.starred ? '★' : '☆'}</button>
          <span class="ava" style:background={tint(c.id)}>{initials(c)}{#if res && res.photo !== false && !String(res.mime ?? '').startsWith('image/')}<img src={`/api/hire/resumes/${res.id}/photo`} alt="" loading="lazy" onerror={(e) => { (e.currentTarget as HTMLImageElement).hidden = true; }} />{/if}</span>
          <div class="who">
            <div class="nm"><a href={`#/team/hire?tab=candidates&applicant=${c.id}`}>{name(c)}</a></div>
            <small>{[c.position, c.company, c.phone].filter(Boolean).join(' · ') || tr('Lavozim ko‘rsatilmagan', 'Должность не указана')}</small>
          </div>
          <div class="where">
            {#if c.units.length}<span class="unit" title={c.units.map((u) => u.name).join('\n')}>{unitShort(c.units[0].name)}{c.units.length > 1 ? ` +${c.units.length - 1}` : ''}</span>{/if}
            {#if where.length}<span class="vac" class:gone={where[0].gone} title={where.map((w) => w.t).join('\n')}>{where[0].t}{where.length > 1 ? ` +${where.length - 1}` : ''}</span>{/if}
            {#if !c.units.length && !where.length}<small class="muted">{tr('Bo‘limsiz', 'Без подразделения')}</small>{/if}
          </div>
          <span class="st {st[2]}">{tr(st[0], st[1])}{c.do_not_contact ? tr(' · bog‘lanilmasin', ' · не связываться') : ''}</span>
          <small class="date">{view === 'trash' && c.deleted_at ? tr(`${purgeDay(c.deleted_at)} o‘chadi`, `удалится ${purgeDay(c.deleted_at)}`) : fmtD(c.created_at)}</small>
          <div class="acts">
            {#if res}<a class="ib ext" href={`/api/hire/resumes/${res.id}/file`} target="_blank" rel="noopener" title={`${tr('Rezyume', 'Резюме')}: ${res.filename}`} aria-label={`${tr('Rezyume', 'Резюме')}: ${res.filename}`}>{ext(res.filename)}</a>{/if}
            {#if view === 'trash'}
              {#if c.manage || hr}<button class="btn sm" onclick={() => act(c, 'restore')}>{tr('Tiklash', 'Восстановить')}</button>
                <button class="btn sm danger" onclick={() => act(c, 'purge')}>{tr('Butunlay o‘chirish', 'Удалить навсегда')}</button>{/if}
            {:else}
              {#if hr && view === 'active' && !c.do_not_contact && openVacs.length}<button class="btn sm" onclick={() => open('attach', c)}>{tr('Vakansiyaga', 'В вакансию')}</button>
              {:else if !hr && view === 'active' && !c.do_not_contact}<button class="btn sm" onclick={() => open('propose', c)}>{tr('Taklif qilish', 'Предложить')}</button>{/if}
              {@const dnc = hr && view === 'active' && c.status === 'reserve' && !c.do_not_contact && c.vacancies?.some((v) => v.bucket === 'reserve')}
              {#if c.manage || c.units.length || dnc}
                <div class="menu">
                  <button class="ib" class:on={menu?.id === c.id} aria-label={tr('Yana', 'Ещё')} title={tr('Yana', 'Ещё')} aria-haspopup="menu" aria-expanded={menu?.id === c.id} onclick={(e) => toggleMenu(e, c)}>⋯</button>
                  {#if menu?.id === c.id}
                  <div class="pop" class:up={menu.up} role="menu" onclick={() => (menu = null)} onkeydown={() => {}} tabindex="-1">
                    {#if dnc}<button role="menuitem" class="bad" onclick={() => open('dnc', c)}>{tr('Boshqa bog‘lanilmasin', 'Больше не связываться')}</button>{/if}
                    {#if c.manage}
                      {#if view === 'archive'}<button role="menuitem" onclick={() => act(c, 'unarchive')}>{tr('Arxivdan qaytarish', 'Вернуть из архива')}</button>
                      {:else}<button role="menuitem" onclick={() => act(c, 'archive')}>{tr('Arxivga olish', 'В архив')}</button>{/if}
                      <button role="menuitem" class="bad" disabled={c.in_process} title={c.in_process ? tr('Nomzod jarayonda', 'Кандидат в процессе') : ''} onclick={() => act(c, 'trash')}>{tr('Savatga o‘tkazish', 'Удалить в корзину')}</button>
                    {:else if c.units.length}
                      <button role="menuitem" onclick={() => open('archive', c)}>{tr('Arxivlashni so‘rash', 'Попросить в архив')}</button>
                      <button role="menuitem" class="bad" onclick={() => open('delete', c)}>{tr('O‘chirishni so‘rash', 'Попросить удалить')}</button>
                    {/if}
                  </div>
                  {/if}
                </div>
              {/if}
            {/if}
          </div>
        </article>
      {/each}
    </div>
    {#if items.length < total}<button class="btn more" onclick={() => load(true)}>{tr(`Yana ko‘rsatish (${total - items.length})`, `Показать ещё (${total - items.length})`)}</button>{/if}
  {/if}
</section>

{#if adding}<AddCandidate onclose={() => (adding = false)} ondone={() => { adding = false; void load(); }} />{/if}
{#if dialog}
  <Modal onclose={() => (dialog = null)}>
    <form class="stack" onsubmit={submit}>
      <h2>{dialog.kind === 'attach' ? tr('Vakansiyaga qo‘shish', 'Добавить в вакансию') : dialog.kind === 'propose' ? tr('Vakansiyaga taklif qilish', 'Предложить в вакансию')
        : dialog.kind === 'delete' ? tr('O‘chirishni so‘rash', 'Попросить удалить') : dialog.kind === 'dnc' ? tr('Boshqa bog‘lanilmasin', 'Больше не связываться') : tr('Arxivlashni so‘rash', 'Попросить архивировать')}: {name(dialog.c)}</h2>
      {#if dialog.kind === 'attach' || dialog.kind === 'propose'}
        <label class="f">{tr('Vakansiya', 'Вакансия')}<select bind:value={dVac} required={dialog.kind === 'attach'}>
          {#if dialog.kind === 'propose'}<option value={0}>{tr('Aniq vakansiyasiz — HR o‘zi tanlaydi', 'Без конкретной вакансии — выберет HR')}</option>{/if}
          {#each openVacs as v (v.id)}<option value={v.id}>{v.title}</option>{/each}</select></label>
      {/if}
      {#if dialog.kind !== 'attach'}
        <p class="muted">{dialog.kind === 'dnc' ? tr('Nomzod rezervdan chiqadi va boshqa vakansiyaga qo‘shilmaydi. Sabab bazada saqlanadi.', 'Кандидат уйдёт из резерва, его нельзя будет добавить в другие вакансии. Причина сохранится в базе.') : dialog.kind === 'propose' ? tr('So‘rov HR’ga boradi: HR nomzodni vakansiyaga qo‘shadi yoki javob yozadi.', 'Просьба уйдёт HR: HR добавит кандидата в вакансию или ответит.')
          : tr('So‘rov nomzod bo‘limining rahbariga boradi — u arxivlaydi yoki o‘chiradi (savatda 30 kun turadi).', 'Просьба уйдёт руководителю подразделения кандидата — он архивирует или удалит (30 дней в корзине).')}</p>
        <textarea bind:value={dText} rows="3" maxlength="1000" required={dialog.kind !== 'propose'} minlength={dialog.kind !== 'propose' ? 3 : undefined} aria-label={tr('Izoh', 'Комментарий')}
          placeholder={dialog.kind === 'dnc' ? tr('Nega bog‘lanilmasin', 'Почему больше не связываться') : dialog.kind === 'propose' ? tr('Nega mos keladi (ixtiyoriy)', 'Почему подходит (необязательно)') : tr('Sabab: masalan, dublikat yoki eskirgan', 'Причина: например, дубль или устарело')}></textarea>
      {/if}
      <div class="row"><button class="btn grad" disabled={busy || (dialog.kind === 'attach' && !dVac)}>{dialog.kind === 'attach' ? tr('Qo‘shish', 'Добавить') : tr('Yuborish', 'Отправить')}</button>
        <button type="button" class="btn" onclick={() => (dialog = null)}>{tr('Bekor qilish', 'Отмена')}</button></div>
    </form>
  </Modal>
{/if}

<style>
  .cb { display: flex; flex-direction: column; gap: .6rem; padding: 1rem 0 2rem; }
  .cb-head { display: flex; align-items: center; gap: .8rem; flex-wrap: wrap; }
  .cb-head h1 { margin: 0; font-size: 1.6rem; margin-right: auto; }
  .cb-head h1 .muted { font-size: .6em; font-weight: 400; }
  .asks h2 { margin: 0 0 .5rem; font-size: 1rem; display: flex; gap: .5rem; align-items: center; }
  .n { min-width: 1.6em; padding: 0 .45em; border-radius: 999px; background: var(--bad); color: #fff; font-size: .8em; text-align: center; }
  .ask { padding: .5rem 0; border-top: 1px solid var(--border); display: flex; flex-direction: column; gap: .4rem; }
  .ask p { margin: 0; }
  .mine p { margin: .3rem 0; font-size: .9em; }
  .mine p.bad { color: var(--bad); }
  .views, .chips { display: flex; gap: 2px; padding: 3px; border: 1px solid var(--border); border-radius: 11px; background: var(--card-2); width: max-content; max-width: 100%; overflow-x: auto; }
  .views button, .chips button { border: 0; background: none; color: var(--muted); padding: .28rem .75rem; border-radius: 8px; font: inherit; font-size: .84rem; cursor: pointer; white-space: nowrap; }
  .views button.on, .chips button.on { background: var(--card); color: var(--text); box-shadow: 0 1px 3px #0003; }
  .filters { display: flex; gap: .5rem; flex-wrap: wrap; }
  .filters input { flex: 3 1 18rem; }
  .filters select { flex: 1 1 11rem; width: auto; }
  .filters input, .filters select { min-height: 40px; padding-block: .4rem; }
  .star-filter { border: 1px solid var(--border); background: var(--card); color: var(--muted); border-radius: 10px; padding: 0 .8rem; font: inherit; font-size: .88rem; cursor: pointer; }
  .star-filter.on { color: var(--warn, #d97706); border-color: currentColor; }
  .table { display: grid; grid-template-columns: calc(22px + .5rem) 40px minmax(200px, 2fr) minmax(140px, 1.2fr) auto auto auto; column-gap: .9rem; border: 1px solid var(--border); border-radius: 14px; background: var(--card); }
  /* subgrid: колонки одинаковые во всех строках, сколько бы кнопок ни было */
  .row-c { display: grid; grid-column: 1 / -1; grid-template-columns: subgrid; column-gap: .9rem; align-items: center;
    padding: .5rem 0; border-top: 1px solid var(--border); font-size: .9rem; cursor: pointer; }   /* поля по краям — в колонках: у subgrid padding съедает промежуток */
  .row-c:first-child { border-top: 0; }
  .row-c:hover { background: color-mix(in srgb, var(--accent) 5%, transparent); }
  .row-c.dnc { opacity: .6; }
  .ava { position: relative; width: 40px; height: 40px; border-radius: 50%; overflow: hidden; display: grid; place-items: center; font-size: .8rem; font-weight: 700; color: #10131a; }
  .ava img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; object-position: center 25%; }
  .who { min-width: 0; }
  .nm { display: flex; align-items: center; gap: .3rem; min-width: 0; }
  .nm a { font-weight: 600; color: var(--text); text-decoration: none; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .row-c:hover .nm a { color: var(--accent); }
  .star { margin-left: .5rem; width: 22px; height: 32px; border: 0; background: none; font-size: 17px; color: var(--muted); cursor: pointer; padding: 0; line-height: 1; opacity: .55; }
  .row-c:hover .star, .star.on { opacity: 1; }
  .star.on { color: var(--warn, #d97706); }
  .who small { display: block; color: var(--muted); font-size: .78rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .where { display: flex; flex-direction: column; gap: .15rem; min-width: 0; align-items: flex-start; }
  .where span { font-size: .74rem; padding: .08rem .5rem; border-radius: 99px; background: var(--card-2); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%; }
  .where .unit { font-weight: 600; }
  .where .vac.gone { text-decoration: line-through; color: var(--muted); }
  .where small { font-size: .76rem; }
  .st { font-size: .78rem; font-weight: 600; }
  .st.ok { color: var(--good, #16a34a); } .st.acc { color: var(--accent); } .st.warn { color: var(--warn, #d97706); } .st.bad { color: var(--bad); } .st.mut { color: var(--muted); }
  .date { color: var(--muted); font-size: .76rem; white-space: nowrap; }
  .acts { padding-right: .75rem; display: flex; gap: .3rem; justify-content: flex-end; align-items: center; }
  .ib { width: 32px; height: 32px; display: inline-grid; place-items: center; border-radius: 9px; border: 1px solid var(--border); background: var(--card-2); color: var(--text); cursor: pointer; list-style: none; font-size: 1rem; text-decoration: none; }
  .ib:hover { border-color: var(--accent); color: var(--accent); }
  .ib.ext { width: auto; padding: 0 .5rem; font-size: .68rem; font-weight: 700; letter-spacing: .03em; color: var(--muted); }
  .ib.on { border-color: var(--accent); color: var(--accent); }
  .menu { position: relative; }
  .pop { position: absolute; right: 0; top: calc(100% + 4px); z-index: 30; min-width: 210px; display: flex; flex-direction: column; padding: 4px; border: 1px solid var(--border); border-radius: 12px; background: var(--card); box-shadow: 0 10px 30px #0005; }
  .pop.up { top: auto; bottom: calc(100% + 4px); }
  .pop button { text-align: left; border: 0; background: none; color: var(--text); font: inherit; font-size: .86rem; padding: .5rem .7rem; border-radius: 8px; cursor: pointer; }
  .pop button:hover:not(:disabled) { background: var(--card-2); }
  .pop button.bad { color: var(--bad); }
  .pop button:disabled { opacity: .45; cursor: not-allowed; }
  .grow { flex: 1; min-width: 200px; }
  .more { align-self: center; }
  @media (max-width: 900px) {
    .table { grid-template-columns: calc(22px + .5rem) 40px 1fr auto; }
    .row-c > .where, .row-c > .date, .row-c > .st { display: none; }
  }
</style>
