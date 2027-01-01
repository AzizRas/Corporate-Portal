<script lang="ts">
  import { esc } from '../lib/esc';
  import Icon from './Icon.svelte';
  import AiFeedback from './AiFeedback.svelte';
  // Плавающее окно помощника оператора: ищет в базе знаний, иначе даёт готовый ответ ИИ, а нерешённое передаёт руководителю.
  import { tick, untrack } from 'svelte';
  import { api } from '../lib/api';
  import { visibleItems } from '../lib/nav';
  import { app, can } from '../lib/state.svelte';
  import { wt } from '../lib/w18n';
  import { firstName } from '../lib/person-name';
  import { ask, chat, reset, restore, toLeader } from '../lib/ai-chat.svelte';

  let open = $state(false), text = $state(''), copied = $state(-1);
  let start: { kind: 'asked' | 'topics'; items: string[] } | null = $state(null), fab: HTMLButtonElement | undefined = $state();
  let box: HTMLDivElement | undefined = $state(), inp: HTMLTextAreaElement | undefined = $state();
  // «Спросить ИИ» не показывается в мессенджере (/chat…): у него поле ввода на всю область, и плавающая кнопка могла бы закрыть «Отправить»
  const onChat = $derived(app.route.split('?')[0].split('/').filter(Boolean)[0] === 'chat');

  // идёт тест урока или проверка готовности: сервер ИИ не отвечает; закончился — окно откроется само
  const exam = $derived(chat.exam), busy = $derived(chat.busy), msgs = $derived(chat.msgs);
  $effect(() => { if (!open || !exam) return; const t = setInterval(loadStart, 20000); return () => clearInterval(t); });
  const list = $derived(exam && !busy ? [] : msgs);
  const hi = $derived(firstName(app.user?.name));

  restore();
  // окно видно — ответ прочитан; закрыли его или ушли в чаты — новый ответ отметит кнопку
  const shown = $derived(open && !onChat && !app.noAi);
  $effect(() => { chat.seen = shown; if (shown) { chat.fresh = false; untrack(down); } return () => { chat.seen = false; }; });
  $effect(() => { if (chat.rev) untrack(down); });
  let left = chat.leave;
  $effect(() => { if (chat.leave !== left) { left = chat.leave; open = false; } });
  // карточки команд грузятся, когда понадобились: стартовый файл не растёт
  let Card: typeof import('./AiAct.svelte').default | undefined = $state.raw();
  $effect(() => { if (!Card && msgs.some((m) => m.act)) import('./AiAct.svelte').then((x) => (Card = x.default)).catch(() => { /* нет сети — появится при следующем открытии */ }); });
  const tries = $derived(['ac_try4', visibleItems().some((i) => i.id === 'breaks') && 'ac_try1', can('chat') && 'ac_try2', can('schedule') && 'ac_try3'].filter(Boolean) as string[]);

  function show() {
    open = true;
    setTimeout(() => inp?.focus(), 50);
    loadStart();
  }
  const loadStart = () => { api.get('/api/search/chat/start').then((r) => { chat.exam = r.kind === 'exam'; if (!chat.exam) start = r; }).catch(() => { /* подсказки не обязательны */ }); };
  async function hide() { open = false; await tick(); fab?.focus(); }
  function fresh() { if (busy) return; reset(); loadStart(); inp?.focus(); }
  function pick(t: string) { text = t; send(); }
  /** Первая фраза ответа крупно, остальное — обычным текстом. Номера ссылок [1] убираем: статьи и так стоят под ответом. */
  function lead(answer: string): [string, string] {
    const a = answer.replace(/[ \t]*\[\d+\]/g, ''), m = /^([^\n]{10,140}?[.!?:])(?:\s+)(?=\S)([\s\S]+)$/.exec(a.trim());
    return m && !/^(\d+[.)]|•)/.test(m[1]) ? [m[1], m[2]] : ['', a];
  }
  async function down() {   // показываем начало последнего ответа, а не его конец
    await tick();
    const mine = box?.querySelectorAll<HTMLElement>('.me'), el = mine?.[mine.length - 1];
    box?.scrollTo({ top: el ? Math.max(0, el.offsetTop - 8) : 0, behavior: 'smooth' });
  }

  function send() {
    const t = text.trim();
    if (t.length < 3 || busy || exam) return;
    text = '';
    ask(t);
  }
  // голос: распознанный текст ложится в поле, отправляет его сам человек
  let stop: (() => void) | null = $state(null), micErr = $state('');
  async function mic() {
    if (stop) { stop(); return; }
    micErr = '';
    const { listen } = await import('../lib/speech');
    stop = listen(app.lang === 'uz' ? 'uz' : 'ru', { text: (s) => { text = s.slice(0, 600); }, end: (e) => { stop = null; if (e && e !== 'aborted') micErr = wt(e === 'not-allowed' || e === 'service-not-allowed' ? 'ac_mic_no' : e === 'no-speech' ? 'ac_mic_q' : 'ac_mic_err'); else inp?.focus(); } });
  }
  const canMic = typeof window !== 'undefined' && ('SpeechRecognition' in window || 'webkitSpeechRecognition' in window);
  $effect(() => { if (!open && stop) stop(); });
  async function copy(s: string, i: number) {
    try { await navigator.clipboard.writeText(s); copied = i; setTimeout(() => (copied = -1), 1500); } catch { /* буфер недоступен */ }
  }
  const key = (e: KeyboardEvent) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } };
</script>

{#snippet steps(done: number)}
  <div class="steps" role="status">
    {#each ['ac_st1', 'ac_st2'] as k, n}<div class:off={n > done}><i class:ok={n < done} class:now={n === done}>{#if n < done}<Icon inline name="check" />{/if}</i>{wt(k)}</div>{/each}
  </div>
{/snippet}

{#if app.user && !app.user.external && !onChat && !app.noAi}
  {#if open}
    <section class="ac card" use:esc={hide} aria-label={wt('ac_title')} data-tour="assist-chat">
      <!-- горы и солнце: на старте высокая шапка, пока ИИ отвечает — солнце поднимается, с ответом шапка сжимается и отдаёт место тексту -->
      <header class:tall={!msgs.length || busy} class:busy>
        <span class="sun"></span>
        <svg class="hills" viewBox="0 0 428 148" preserveAspectRatio="none" aria-hidden="true"><path class="h1" d="M0 114L52 82L88 102L150 56L196 94L232 76L290 110L352 64L392 96L428 78V148H0Z" /><path class="h2" d="M0 134L66 104L118 128L186 96L250 132L316 108L372 130L428 112V148H0Z" /><path class="h3" d="M0 148L40 138L120 146L210 132L300 145L380 135L428 144V148Z" /></svg>
        <b>{msgs.length ? wt('ac_title') : ''}</b>
        {#if msgs.length}<button class="ib" onclick={fresh} disabled={busy} title={wt('ac_new')} aria-label={wt('ac_new')}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg></button>{/if}
        <button class="ib" onclick={hide} title={wt('nt_close')} aria-label={wt('nt_close')}><Icon inline name="close" /></button>
      </header>
      <div class="body" bind:this={box}>
        {#if exam}
          <div class="hello" role="status"><h2>{wt('ac_exam')}</h2><p>{wt('ac_exam_s')}</p></div>
        {:else if !msgs.length}
          <div class="hello"><h2>{wt('ac_hi', { name: hi })}</h2><p>{wt('ac_lead')}</p></div>
          {#if start && start.items.length}
            <div><h3>{wt(start.kind === 'asked' ? 'ac_asked' : 'ac_topics')}</h3>
              {#each start.items as t}<button class="ask" onclick={() => pick(t)}><span>{t}</span><Icon inline name="chev" /></button>{/each}</div>
          {/if}
          <div><h3>{wt('ac_try')}</h3>{#each tries as k}<button class="ask" onclick={() => pick(wt(k))}><span>{wt(k)}</span><Icon inline name="chev" /></button>{/each}</div>
        {/if}
        {#each list as m, i}
          {#if m.role === 'user'}
            <div class="me">{m.content}</div>
          {:else if m.act}
            {#if Card}<Card bind:act={m.act} question={msgs[i - 1]?.content ?? ''} />{/if}
          {:else}
            {@const kb = m.kb}
            {@const ai = m.ai}
            {@const pf = kb?.platform}
            <div class="bot">
              {#if m.aiBusy}{@render steps(m.kbBusy ? 0 : 1)}{/if}
              <!-- быстрый список статей — пока ИИ готовит ответ; когда ответ пришёл из базы, его источники стоят под ответом -->
              {#if kb?.guide?.length && ai?.mode !== 'kb'}
                <span class="from">{wt('ac_from_as')}</span>
                {#each kb.guide as g}<a class="art" href={g.href}><Icon inline name="kb" /><span><b>{g.title}</b><small>{g.sub}</small></span><Icon inline name="chev" /></a>{/each}
              {/if}
              {#if kb?.articles?.length && ai?.mode !== 'kb'}
                <span class="from">{wt('ac_from_kb')}</span>
                {#each kb.articles.slice(0, 3) as a}<a class="art" href="#/kb/{a.id}"><Icon inline name="kb" /><span><b>{a.title}</b><small>{a.snippet}</small></span><Icon inline name="chev" /></a>{/each}
              {/if}
              {#if pf}
                {#if pf.intent === 'denied'}<p class="note">{wt('ac_denied')}</p>{/if}
                {#each pf.directory as d}<p><b>{d.name}</b> — {d.position}{d.node ? `, ${d.node}` : ''}{d.manager ? ` · ${wt('ac_head')}: ${d.manager}` : ''}</p>{/each}
                {#if pf.facts?.length}
                  <span class="from data">{wt('ac_data')}</span>
                  {#if pf.summary}<p class="note">{wt('ac_summary', { n: pf.summary.people, r: pf.summary.readers, z: pf.summary.none, a: pf.summary.avg })}</p>{/if}
                  {#each pf.facts as f}
                    <div class="fact"><b>{f.self ? wt('ac_you') : f.name}</b><span class="muted small"> {f.position}</span>
                      <div class="small">{wt('ac_books')} {f.books90} · {wt('ac_other')} {f.other90}{f.reading ? ` · ${wt('ac_now')} ${f.reading}` : ''} · {wt('ac_act')} {f.activity[0]} ({f.activity[1]})</div>
                      {#if f.tags.length}<div class="src">{#each f.tags as g}<span class="chip tg" class:risk={['overload', 'mood_down', 'talk'].includes(g)}>{wt('tg_' + g)}</span>{/each}</div>{/if}
                    </div>
                  {/each}
                  {#if pf.library?.length}<p class="note">{wt('ac_lib')}: {pf.library.slice(0, 5).join('; ')}</p>{/if}
                {/if}
              {/if}
              {#if ai && !m.aiBusy}
                {#if ai.mode === 'kb' || ai.mode === 'general' || ai.mode === 'data'}
                  {@const [head, rest] = lead(ai.answer)}
                  <div class="ans">
                    {#if ai.mode !== 'kb'}<span class="from" class:warn={ai.mode === 'general'} class:data={ai.mode === 'data'}>{wt(ai.mode === 'data' ? 'ac_from_data' : 'ac_general')}</span>{/if}
                    {#if head}<p class="lead">{head}</p>{/if}<p>{rest}</p>
                  </div>
                  {#each ai.sources ?? [] as s}<a class="art" href={s.href ?? `#/kb/${s.id}`}><Icon inline name="kb" /><span><b>{s.title}</b><small>{wt(s.href ? 'ac_from_as' : 'ac_art')}</small></span><Icon inline name="chev" /></a>{/each}
                  {#if ai.reply}
                    <div class="rep"><h3>{wt('ac_reply')}</h3><p>{ai.reply}</p>
                      <button class="btn copy" onclick={() => copy(ai.reply, i)} aria-live="polite"><Icon inline name={copied === i ? 'check' : 'copy'} />{wt(copied === i ? 'ac_copied' : 'ac_copy')}</button></div>
                  {/if}
                  {#if ai.mode === 'kb' && ai.ai && ai.kb?.grounded}<div class="fb"><AiFeedback role="search" refId={'kb:' + ai.kb.id} /></div>{/if}
                {:else if ai.mode === 'err'}
                  <p>{wt('ac_err')}</p>
                {:else if ai.queued || (ai.can_ask && !kb?.articles?.length)}
                  <div><p class="lead">{wt('ac_none_h')}</p><p class="note">{wt('ac_none_p')}</p></div>
                {:else if !kb?.articles?.length && !pf?.facts?.length && !pf?.directory?.length && pf?.intent !== 'denied'}
                  <p>{wt('ac_none')}</p>
                {/if}
                {#if ai.queued}
                  <ol class="way">
                    <li><Icon inline name="check" /><span>{wt(ai.dup ? 'ac_queued_dup' : 'ac_q1')}</span></li>
                    <li><i class="now"></i><span><b>{wt('ac_q2')}</b><small>{wt('ac_q2s')}</small></span></li>
                    <li class="off"><i></i><span>{wt('ac_q3')}</span></li>
                  </ol>
                {/if}
                {#if ai.can_ask && !ai.queued}
                  <div class="toboss"><button class="btn" disabled={m.asking} onclick={() => toLeader(m)}><Icon inline name="send" />{wt('ac_boss')}</button><p class="note">{wt(m.askErr ? 'ac_err' : 'ac_boss_s')}</p></div>
                {/if}
                {#if ai.limit}<p class="note">{wt('ac_limit')}</p>{/if}
                {#if ai.error}<p class="small u-83ef854">{ai.error}</p>{/if}
              {/if}
            </div>
          {/if}
        {/each}
      </div>
      <footer>
        <div class="box">
          <textarea bind:this={inp} bind:value={text} onkeydown={key} rows="1" placeholder={wt(msgs.length ? 'ac_ph2' : 'ac_ph')} aria-label={wt('ac_ph')} maxlength="600" disabled={exam}></textarea>
          {#if canMic}<button class="ib mic" class:on={stop} onclick={mic} disabled={exam || busy} aria-pressed={!!stop} title={wt(stop ? 'ac_mic_s' : 'ac_mic')} aria-label={wt(stop ? 'ac_mic_s' : 'ac_mic')}><Icon inline name="mic" /></button>{/if}
          <button class="go" onclick={send} disabled={busy || exam || text.trim().length < 3} aria-label={wt('ac_send')}><Icon inline name="send" /></button>
        </div>
        <p class="priv" class:bad={micErr} role={micErr || stop ? 'status' : undefined}>{micErr || wt(stop ? 'ac_mic_on' : 'ac_priv')}</p>
      </footer>
    </section>
  {:else}
    <!-- на компьютере «таблетка» со значком и подписью, на телефоне круг 52 px (подпись — в aria-label); при открытом окне кнопки нет: она закрывала бы страницу -->
    <button bind:this={fab} class="ac-fab" class:mini={/^\/(breaks|quality)/.test(app.route)} title={wt('ac_title')} onclick={show} aria-label={wt('ac_title')} aria-expanded="false" data-tour="assist-fab"><Icon name="spark" /><span class="ac-fab-t">{wt('ac_title')}</span>{#if chat.fresh}<i class="new" role="status" aria-label={wt('ac_ready')}></i>{/if}</button>
  {/if}
{/if}

<style>
  .ac-fab { position: fixed; right: 20px; bottom: 20px; z-index: 40; height: 48px; padding: 0 var(--sp-4); border-radius: 999px; border: 0; background: var(--grad); color: var(--grad-ink); display: inline-flex; align-items: center; justify-content: center; gap: var(--sp-2); font: inherit; font-size: var(--fs-2); font-weight: 600; box-shadow: 0 6px 20px rgba(0, 0, 0, .35); cursor: pointer; }
  .ac-fab :global(svg) { width: 20px; height: 20px; flex: none; stroke: currentColor; fill: none; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
  .new { position: absolute; top: -2px; right: -2px; width: 14px; height: 14px; border-radius: 50%; background: #ffc27a; border: 2px solid var(--bg); }
  .ac-fab.mini { width: 48px; padding: 0; } .ac-fab.mini .ac-fab-t { display: none; }   /* доска перерывов и оценка звонка: подпись закрывала содержимое */
  .ac.card { --sun: #ffc27a; position: fixed; right: 20px; bottom: 20px; z-index: 40; width: 428px; height: min(760px, calc(100vh - 40px)); display: flex; flex-direction: column; padding: 0; overflow: hidden; border-radius: 20px; box-shadow: 0 16px 50px rgba(0, 0, 0, .4); animation: up .22s ease-out; }
  @keyframes up { from { opacity: 0; transform: translateY(12px); } }
  .ac :global(svg) { width: 20px; height: 20px; flex: none; }
  header { position: relative; flex: none; height: 76px; display: flex; align-items: flex-start; padding: 8px 8px 0 24px; overflow: hidden; background: var(--art-bg); transition: height .45s cubic-bezier(.3, .7, .3, 1); }
  header.tall { height: 148px; }
  header b { position: relative; flex: 1; font-size: 17px; line-height: 44px; }
  .ac .hills { position: absolute; inset: 0; width: 100%; height: 100%; }
  .h1 { fill: color-mix(in srgb, var(--soft) 75%, var(--art-bg)); } .h2 { fill: var(--nav-on); } .h3 { fill: var(--card); }
  .sun { position: absolute; left: 50%; top: 12px; width: 22px; height: 22px; border-radius: 50%; background: var(--sun); transition: width .45s, height .45s, top .45s; }
  .tall .sun { top: 26px; width: 50px; height: 50px; }
  .busy .sun { animation: rise 6s cubic-bezier(.2, .6, .3, 1) both; }
  @keyframes rise { from { transform: translateY(84px); } }
  .ib { position: relative; width: 44px; height: 44px; display: grid; place-items: center; border: 0; border-radius: 12px; background: none; color: var(--text); cursor: pointer; }
  .ib:hover { background: var(--card-2); } .ib:disabled { opacity: .4; cursor: default; }
  .ib svg { fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; }
  .body { position: relative; flex: 1; min-height: 0; overflow-y: auto; padding: 12px 20px 20px; display: flex; flex-direction: column; gap: 16px; font-size: 15px; line-height: 1.5; }
  .body p, .body h2, .body h3 { margin: 0; }
  .hello h2 { font-size: 24px; font-weight: 800; line-height: 1.25; letter-spacing: -.02em; text-wrap: balance; } .hello p { margin-top: 4px; color: var(--muted); }
  h3 { font-size: 13px; font-weight: 700; color: var(--muted); }
  .ask { width: calc(100% + 24px); min-height: 52px; margin: 0 -12px; padding: 8px 12px; display: flex; align-items: center; gap: 12px; border: 0; border-radius: 12px; background: none; color: var(--text); font: inherit; text-align: left; cursor: pointer; }
  .ask span { flex: 1; } .ask:hover, .art:hover { background: var(--card-2); }
  .ask :global(svg), .art > :global(svg:last-child) { width: 18px; height: 18px; color: var(--muted); }
  .me { align-self: flex-end; max-width: 86%; padding: 10px 14px; border-radius: 16px 16px 4px 16px; background: var(--nav-on); color: var(--text); white-space: pre-wrap; word-break: break-word; }
  .bot { display: flex; flex-direction: column; gap: 14px; word-break: break-word; }
  .ans p { white-space: pre-line; } .ac .lead { margin-bottom: 6px; font-size: 17px; font-weight: 700; line-height: 1.4; }
  .from { font-size: 13px; font-weight: 700; color: var(--good); } .from.warn { color: var(--warn); } .from.data { color: var(--accent-ink); }
  .steps { display: flex; flex-direction: column; gap: 12px; } .steps div { display: flex; align-items: center; gap: 10px; }
  .steps i { width: 22px; height: 22px; display: grid; place-items: center; border-radius: 50%; background: var(--border); color: var(--card); } .steps i :global(svg) { width: 14px; height: 14px; }
  .steps i.ok { background: var(--good); } .steps i.now { background: var(--sun); animation: pulse 1.4s ease-in-out infinite; }
  @keyframes pulse { 50% { opacity: .45; } }
  .off { color: var(--muted); }
  .art { min-height: 56px; padding: 10px 12px; display: flex; align-items: center; gap: 12px; border: 1px solid var(--border); border-radius: 12px; color: var(--text); text-decoration: none; }
  .art > :global(svg:first-child) { color: var(--accent-ink); } .art span { flex: 1; min-width: 0; font-size: 14px; }
  small { display: block; color: var(--muted); font-size: 13px; }
  .art small { overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; }
  .rep { padding: 16px; border-radius: 16px; background: var(--card-2); } .rep h3 { margin-bottom: 6px; color: var(--text); font-size: 14px; }
  .copy { width: 100%; min-height: 44px; margin-top: 14px; display: inline-flex; align-items: center; justify-content: center; gap: 8px; border: 0; background: var(--grad); color: var(--grad-ink); font-size: 15px; font-weight: 700; }
  .fb :global(.aif button) { min-height: 44px; padding: 0 14px; border-radius: 12px; font-size: 14px; font-weight: 600; color: var(--text); background: none; display: inline-flex; align-items: center; gap: 8px; }
  .toboss { display: flex; flex-direction: column; gap: 8px; } .toboss .btn { width: 100%; min-height: 44px; display: inline-flex; align-items: center; justify-content: center; gap: 8px; } .toboss p { margin: 0; }
  .way { margin: 0; padding: 16px; list-style: none; display: flex; flex-direction: column; gap: 14px; border-radius: 16px; background: var(--card-2); line-height: 1.4; }
  .way li { display: flex; gap: 12px; } .way li > :global(svg) { color: var(--good); }
  .way i { flex: none; width: 12px; height: 12px; margin: 4px; border-radius: 50%; border: 2px solid var(--muted); } .way i.now { border-color: var(--sun); background: var(--sun); }
  .fact { padding: 8px 10px; background: var(--card-2); border-radius: 10px; }
  .tg { font-size: 12px; padding: 2px 8px; } .tg.risk { background: var(--pink-tag-bg); }
  .src { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 4px; }
  .note { color: var(--muted); font-size: 14px; }
  footer { flex: none; padding: 0 16px 12px; }
  .box { display: flex; align-items: flex-end; gap: 8px; padding: 5px 5px 5px 14px; border: 1.5px solid var(--border); border-radius: 16px; background: var(--card-2); } .box:focus-within { border-color: var(--accent); }
  .box textarea { flex: 1; min-width: 0; height: 44px; min-height: 44px; max-height: 120px; field-sizing: content; box-sizing: border-box; resize: none; padding: 10px 0; border: 0; outline: none; background: none; color: var(--text); font: inherit; font-size: 15px; line-height: 1.5; }
  .box textarea:focus { outline: none; box-shadow: none; }
  @supports (field-sizing: content) { .box textarea { height: auto; } }
  .go { flex: none; width: 44px; height: 44px; display: grid; place-items: center; border: 0; border-radius: 12px; background: var(--grad); color: var(--grad-ink); cursor: pointer; }
  .go:disabled { opacity: .4; }
  .mic { flex: none; } .mic.on { background: var(--sun); color: #2a1a00; animation: pulse 1.4s ease-in-out infinite; } .priv.bad { color: var(--danger); }
  .priv { margin: 8px 4px 0; font-size: 13px; color: var(--muted); }
  @media (max-width: 760px) {
    .ac-fab { right: 14px; bottom: calc(96px + env(safe-area-inset-bottom)); width: 52px; height: 52px; padding: 0; }
    .ac-fab-t { display: none; }
    .ac-fab :global(svg) { width: 24px; height: 24px; }
    .ac.card { inset: auto 0 0; width: auto; height: calc(100dvh - 44px - env(safe-area-inset-top)); z-index: 60; border-radius: 24px 24px 0 0; }
    footer { padding-bottom: calc(14px + env(safe-area-inset-bottom)); }
    .box textarea { font-size: 16px; }
  }
</style>
