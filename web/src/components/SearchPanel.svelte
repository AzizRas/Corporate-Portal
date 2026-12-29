<script lang="ts">
  // Окно поиска: результаты, справка «как …?», ответ по базе знаний. Отдельный кусок кода — грузится при первом открытии (Search.svelte).
  import { esc } from '../lib/esc';
  import { api, ApiError } from '../lib/api';
  import { openColleague, app, can, go } from '../lib/state.svelte';
  import { visibleItems, hubLabel, fillPaths } from '../lib/nav';
  import { hubOfItem } from '../lib/nav-core';
  import { st } from '../lib/s18n';
  import { wt } from '../lib/w18n';
  import { portal } from '../lib/portal';
  import Icon from './Icon.svelte';
  import { personName } from '../lib/deleted';
  import { helpData, loadHelp } from '../lib/help-load.svelte';
  import { ui } from './Search.svelte';
  import { pointAt, visitSearch } from '../lib/tour.svelte';
  import Avatar from './Avatar.svelte';
  import AiFeedback from './AiFeedback.svelte';
  import Lazy from './Lazy.svelte';

  let q = $state(''), sel = $state(0), res: any = $state(null), busy = $state(false);
  const open = $derived(ui.open);
  let asking = $state(false), helpHit: any = $state(null), ans: any = $state(null), input: HTMLInputElement | undefined = $state();
  let seq = 0, timer: ReturnType<typeof setTimeout> | undefined;
  const lang = $derived(app.lang);
  const tr = (r: any, k: string) => (lang === 'uz' && r[`${k}_uz`]) || r[`${k}_ru`];

  let request = $state('');   // заявка, открытая из результатов: окно «Подробнее» поверх текущей страницы
  const detailsLoader = () => import('../ariza/Details.svelte');
  // «Помощник оператора» ищет по своему справочнику прямо в браузере; грузится при первом открытии поиска и только тем, кому раздел открыт
  let assistant: typeof import('../assist/store.svelte') | null = $state(null);
  async function loadAssistant() {
    if (assistant || app.user?.external || !can('assist')) return;
    try { const m = await import('../assist/store.svelte'); await m.loadAssist(); if (m.searchIndex()) assistant = m; } catch { /* остальной поиск работает и без него */ }
  }

  const hide = () => { ui.open = false; };
  // при открытии поле очищается и получает фокус (откуда бы ни открыли), при закрытии отложенный запрос отменяется
  let wasOpen = false;   // панель создаётся уже открытой: первый проход эффекта тоже готовит поле
  $effect(() => {
    if (ui.open === wasOpen) return;
    wasOpen = ui.open;
    if (ui.open) { q = ''; res = null; ans = null; sel = 0; visitSearch(); void loadHelp(); void loadAssistant(); setTimeout(() => input?.focus(), 30); }
    else clearTimeout(timer);
  });

  // поиск с задержкой; устаревшие ответы отбрасываем
  $effect(() => {
    const text = q.trim();
    ans = null; helpHit = null; sel = 0; clearTimeout(timer);
    if (text.length < 2) { res = null; busy = false; return; }
    busy = true;
    const my = ++seq;
    timer = setTimeout(async () => {
      try { const r = await api.post('/api/search', { q: text }); if (my === seq) res = r; } catch { if (my === seq) res = null; }
      // вопрос вида «как …?» — сначала показываем инструкцию из справки с подсветкой нужной кнопки
      if (my === seq && /^(как|где|что делать|куда|qanday|qayerda|nima qilish|qayerga)(?=\s|$)/i.test(text)) {
        try { const h = await api.post('/api/help/ask', { query: text }); if (my === seq) helpHit = h.topic ? { help: h } : null; } catch { /* без подсказки */ }
      }
      if (my === seq) busy = false;
    }, 220);
  });

  type Row = { key: string; group: string; label: string; sub?: string; href?: string; person?: any; request?: string };
  const rows = $derived.by<Row[]>(() => {
    const text = q.trim().toLowerCase();
    if (text.length < 2) return [];
    const out: Row[] = [];
    for (const i of visibleItems()) if (i.label().toLowerCase().includes(text)) out.push({ key: `s${i.id}`, group: wt('sr_sections'), label: i.label(), sub: hubLabel(hubOfItem(i.id) ?? i.hub), href: i.href });
    const own = (...r: string[]) => r.some((x) => (app.user!.roles as string[]).includes(x)), dot = (...x: unknown[]) => x.filter(Boolean).join(' · ');
    const recruit = own('admin', 'recruiter');   // остальным подбор открыт в «Моей команде»
    if (res) {
      for (const z of res.ariza) out.push({ key: `z${z.id}`, group: wt('sr_ariza'), label: `№ ${z.id}`, sub: dot(z.status, z.brand, z.product, z.filial), ...(app.user!.arizalar_role === 'brand' ? { href: '/ariza/day' } : { request: z.id }) });
      for (const z of res.drafts) out.push({ key: `d${z.id}`, group: wt('sr_drafts'), label: `№ ${z.id}`, sub: dot(z.status, z.brand, z.group, z.model), href: `/ariza/drafts/${z.id}` });
      for (const a of res.kb) out.push({ key: `k${a.id}`, group: wt('sr_kb'), label: tr(a, 'title'), sub: (lang === 'uz' && a.snippet_uz ? a.snippet_uz : a.snippet_ru)?.slice(0, 90), href: `/kb/${a.id}` });
      for (const x of res.tests) out.push({ key: `t${x.slug}`, group: wt('sr_tests'), label: tr(x, 'title'), href: `/tests/${x.slug}` });
      for (const b of res.library) out.push({ key: `l${b.id}`, group: wt('sr_library'), label: b.title, sub: b.author, href: '/library' });
      for (const c of res.candidates ?? []) out.push({ key: `a${c.id}`, group: wt('sr_cands'), label: `${c.last_name ?? ''} ${c.first_name}`.trim(), sub: c.position, href: recruit ? `/hire/a/${c.id}` : `/team/hire?tab=candidates&applicant=${c.id}` });
      for (const p of res.people) out.push({ key: `p${p.id}`, group: wt('sr_people'), label: p.name, sub: p.position, person: p, href: `/people/${p.id}?tab=profile` });
      for (const c of res.chats.channels) out.push({ key: `c${c.id}`, group: wt('sr_chats'), label: tr(c, 'name'), href: `/chat/${encodeURIComponent(c.id)}` });
      for (const m of res.chats.messages) out.push({ key: `m${m.id}`, group: wt('sr_chats'), label: m.snippet, sub: `${personName(m.author)} · ${wt('sr_msg_in')} ${m.channel === 'general' ? st('c_channels') : m.channel.replace('dept:', '')}`, href: `/chat/${encodeURIComponent(m.channel)}?message=${m.id}` });
      for (const x of res.tasks) out.push({ key: `j${x.id}`, group: wt('sr_tasks'), label: x.title, sub: x.due ? x.due.split('-').reverse().join('.') : '', href: `/inbox?id=task-${x.id}` });
      for (const x of res.posts) out.push({ key: `n${x.id}`, group: wt('sr_news'), label: x.body, sub: x.author, href: `/news?post=${x.id}` });
      for (const x of res.courses) out.push({ key: `u${x.id}`, group: wt('sr_courses'), label: tr(x, 'title'), href: `/training/course/${x.id}` });
      for (const x of res.lessons) out.push({ key: `y${x.id}`, group: wt('sr_courses'), label: tr(x, 'title'), sub: tr(x, 'c'), href: `/training/lesson/${x.id}` });
      for (const x of res.nodes) out.push({ key: `o${x.id}`, group: wt('sr_nodes'), label: tr(x, 'name'), sub: x.head ?? '', href: own('admin') ? `/admin/org?node=${x.id}` : '/people?view=chart' });
      for (const x of res.vacancies) out.push({ key: `v${x.id}`, group: wt('sr_vac'), label: x.title, href: recruit ? `/hire/v/${x.id}` : `/team/hire?tab=vacancies&open=${x.id}` });
      for (const x of res.questions) out.push({ key: `q${x.id}`, group: wt('sr_questions'), label: x.body, href: !x.queue ? '/requests' : own('admin', 'editor') ? '/admin/questions' : '/inbox?type=question' });
    }
    // справочник угадывает и по созвучию; здесь — только то, где слова запроса действительно есть (похожее — в самом «Помощнике»)
    const stems = text.split(/\s+/).map((w) => w.slice(0, 5));
    if (assistant) for (const h of assistant.searchIndex()!.search(q.trim(), { brandId: assistant.A.brandId }).hits.filter((x) => stems.every((w) => `${x.title} ${x.sub ?? ''}`.toLowerCase().includes(w))).slice(0, 5)) out.push({ key: `h${h.id}`, group: wt('sr_assist'), label: h.title, sub: h.sub, href: `/assist/${h.to}` });
    return out;
  });

  function pick(r: Row) {
    if (r.request) { hide(); request = r.request; return; }
    if (r.href) {
      hide();
      if (r.person) openColleague(r.person.id);
      else go(r.href);
    }
  }
  // шаги справки с путями из реестра меню ({path:<пункт>} → «Раздел → вкладка»)
  const stepsOf = (id: string): string[] => (helpData.HELP?.[id]?.[app.lang] ?? helpData.HELP?.[id]?.ru ?? []).map(fillPaths);
  function showHelp(t: any) {
    const targets = t.target ? [t.target, 'tab-' + t.target.replace(/^nav-/, ''), 'tab-more'] : [];
    hide(); go(t.route);
    setTimeout(() => pointAt(targets, t.title[app.lang], stepsOf(t.id)[0] ?? '', t.group), 450);
  }
  let sent = $state(false);        // вопрос руководителю отправлен
  // ответ базы знаний показываем простым текстом (в режиме extract это кусок статьи в markdown): без маркеров заголовков, жирного и ссылок
  const plain = (s: string) => s.replace(/^#{1,6}\s+/gm, '').replace(/\*\*|`/g, '').replace(/!?\[([^\]]*)\]\([^)\s]*\)/g, '$1').replace(/^\s*[-*]\s+/gm, '• ').trim();
  async function ask() {
    const text = q.trim();
    if (text.length < 3 || asking) return;
    asking = true; ans = null; sent = false;
    try {
      // сначала «как это сделать в портале»: подсказка со шагами и подсветкой кнопки; если такой темы нет — ответ по базе знаний (RAG: ответ только по статьям, со ссылками на них)
      const h = await api.post('/api/help/ask', { query: text });
      if (h.topic) { ans = { help: h }; return; }
      ans = { kb: await api.post('/api/kb/ask', { question: text }) };
    }
    catch (e) { ans = { error: e instanceof ApiError ? e.code : 'error' }; }
    finally { asking = false; }
  }
  // ответа в базе нет — человек сам решает, задать ли вопрос руководителю; ответ он увидит в «Заявках»
  async function toLeader() {
    try { await api.post('/api/questions', { body: q.trim() }); sent = true; }
    catch (e) { ans = { error: e instanceof ApiError ? e.code : 'error' }; }
  }
  function key(e: KeyboardEvent) {
    if (!open) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(sel + 1, rows.length - 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(sel - 1, 0); }
    else if (e.key === 'Enter') { e.preventDefault(); if (rows[sel]) pick(rows[sel]); else if (!busy) ask(); }
  }
  const qhash = (s: string) => { try { return btoa(unescape(encodeURIComponent(s.trim().toLowerCase()))).replace(/[^A-Za-z0-9]/g, '').slice(0, 24); } catch { return 'q'; } };
  const empty = $derived(q.trim().length >= 2 && !busy && res && rows.length === 0);
</script>

<svelte:window onkeydown={key} />

{#if request}{#key request}<Lazy load={detailsLoader} id={request} onuser={(id: number) => openColleague(id)} onclose={() => (request = '')} />{/key}{/if}

{#snippet helpCard(h: any)}
  {@const t = h.topic}
  {#if h.answer}<p class="small">{h.ai ? '' : ''}{h.answer}</p>{/if}
  <b>{t.title[app.lang]}</b>
  <ol class="u-ba31dbb">{#each stepsOf(t.id) as step}<li>{step}</li>{/each}</ol>
  <div class="row wrap u-f6c3b0c">
    <button class="btn grad sm" onclick={() => showHelp(t)}>{wt('hp_show')}</button>
    <a class="btn sm" href={'#' + t.route} onclick={hide}>{wt('hp_where')}</a>
  </div>
{/snippet}

{#if open}
  <div use:portal class="sr-layer">
    <div class="sr-back" role="presentation" onclick={hide}></div>
    <div class="sr-box card" use:esc={hide} role="dialog" aria-label={wt('sr_open')}>
      <div class="sr-in">
        <i><Icon name="search" /></i>
        <input bind:this={input} bind:value={q} placeholder={wt('sr_ph')} autocomplete="off" aria-label={wt('sr_open')} />
        {#if busy}<span class="spin"></span>{/if}
        <button class="sr-x" aria-label={st('c_cancel')} onclick={hide}><Icon name="close" /></button>
      </div>
      <div class="sr-list">
        {#if helpHit}<div class="sr-ans u-d462248">{@render helpCard(helpHit.help)}</div>{/if}
        {#each rows as r, i (r.key)}
          {#if i === 0 || rows[i - 1].group !== r.group}<div class="sr-group">{r.group}</div>{/if}
          <button class="sr-row" class:on={i === sel} onmouseenter={() => (sel = i)} onclick={() => pick(r)}>
            {#if r.person}<Avatar u={{ ...r.person, bday: false }} size={32} />{/if}
            <span class="u-3922d32"><b class="clip1 u-27aeb61">{r.label}</b>{#if r.sub}<span class="muted xs clip1 u-dd471cb">{r.sub}</span>{/if}</span>
          </button>
        {/each}

        {#if empty}
          <div class="sr-empty">
            <p class="muted">{wt('sr_none')}</p>
            {#if !ans && !asking}<button class="btn sm grad" onclick={ask}>{wt('sr_ask')}</button><p class="muted xs">{wt('sr_ask_hint')}</p>{/if}
          </div>
        {/if}
        {#if asking}<div class="sr-empty"><span class="spin"></span> <span class="muted small">{wt('sr_asking')}</span></div>{/if}
        {#if ans}
          <div class="sr-ans">
            {#if ans.help}
              {@render helpCard(ans.help)}
            {:else if ans.kb}
              {@const k = ans.kb}
              <div class="muted xs">{wt('sr_answer')}</div>
              <p class="u-94badf9 sr-txt">{plain(k.answer)}</p>
              {#if k.mode === 'extract'}<p class="muted xs">{wt('sr_ai_off')}</p>{/if}
              {#if k.citations?.length}
                <div class="muted xs u-fe7b497">{wt('sr_sources')}</div>
                <div class="row wrap u-c231079">{#each k.citations as c}<a class="chip" href="#/kb/{c.article_id}" onclick={hide}>{c.title}</a>{/each}</div>
              {/if}
              {#if k.grounded}
                <div class="u-d2c171b"><AiFeedback role="search" refId={'search:' + qhash(q)} /></div>
              {:else if sent}
                <p class="small">{wt('sr_sent')}</p>
              {:else}
                <button class="btn sm grad" onclick={toLeader}>{wt('sr_to_leader')}</button>
              {/if}
            {:else}
              <p class="small">{wt('sr_none')}</p>
              {#if ans.error}<p class="xs u-ae5afff">{wt('sr_err')}: {ans.error}</p>{/if}
            {/if}
          </div>
        {/if}
      </div>
      <div class="sr-foot muted xs">{wt('sr_hint_keys')}</div>
    </div>
  </div>
{/if}

<style>
  .sr-in :global(svg), .sr-x :global(svg) { width: 22px; height: 22px; stroke: currentColor; fill: none; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
  :global(.sr-layer) { position: fixed; inset: 0; z-index: 2100; }
  :global(.sr-back) { position: absolute; inset: 0; background: rgba(0, 0, 0, .45); backdrop-filter: blur(3px); }
  :global(.sr-box) { position: absolute; top: 12vh; left: 50%; transform: translateX(-50%); width: min(640px, calc(100vw - 24px)); max-height: 76vh; display: flex; flex-direction: column; padding: 10px; box-shadow: 0 30px 80px rgba(0, 0, 0, .55); overflow: hidden; }
  :global(.sr-in) { display: flex; align-items: center; gap: 10px; padding: 8px 10px; border-bottom: 1px solid var(--border); flex: none; }
  :global(.sr-in i) { width: 22px; height: 22px; flex: none; color: var(--muted); }
  :global(.sr-in input) { flex: 1; min-width: 0; border: 0; background: none; box-shadow: none; padding: 8px 0; font-size: 17px; color: var(--text); outline: none; }
  :global(.sr-x) { border: 0; background: none; color: var(--muted); cursor: pointer; width: 32px; height: 32px; border-radius: 50%; display: grid; place-items: center; flex: none; }
  :global(.sr-x svg) { width: 18px; height: 18px; }
  :global(.sr-list) { overflow-y: auto; min-height: 0; padding: 6px 0; }
  :global(.sr-group) { font-size: 11px; letter-spacing: .08em; text-transform: uppercase; color: var(--muted); padding: 10px 12px 4px; }
  :global(.sr-row) { display: flex; align-items: center; gap: 12px; width: 100%; border: 0; background: none; color: inherit; text-align: left; padding: 9px 12px; border-radius: 12px; cursor: pointer; }
  :global(.sr-row.on) { background: var(--nav-on); }
  :global(.sr-empty) { padding: 18px 14px; display: flex; flex-direction: column; align-items: flex-start; gap: 8px; }
  :global(.sr-ans) { margin: 8px 8px 4px; padding: 14px; border-radius: 14px; background: var(--card-2); }
  .sr-txt { white-space: pre-line; }
  :global(.sr-foot) { flex: none; padding: 8px 12px 2px; border-top: 1px solid var(--border); }
  @media (max-width: 880px) { :global(.sr-box) { top: 8px; max-height: calc(100vh - 16px); } :global(.sr-foot) { display: none; } }
</style>
