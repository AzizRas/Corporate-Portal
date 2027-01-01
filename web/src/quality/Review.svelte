<script lang="ts">
  // Один звонок. Контролёр слушает и снимает баллы: момент записи ставится сам, всё сохраняется черновиком. Оператор видит готовую оценку и может возразить.
  import { onDestroy } from 'svelte';
  import { api, ApiError } from '../lib/api';
  import { fmtDateTime } from '../lib/format';
  import { confirmBox, promptBox } from '../lib/dialog.svelte';
  import ErrorState from '../components/ErrorState.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import Player from './Player.svelte';
  import Transcript from './Transcript.svelte';
  import { PASS, faultsOf, levelsOf, linesOf, mmss, num, scoreOf, type Criteria, type Criterion, type Mark, type Review, type Word } from './core';
  import { SKIP, callHref, flt, range, t, tx } from './state.svelte';
  let { brand, uuid }: { brand: string; uuid: string } = $props();
  type Dispute = { id: number; k: string; body: string; status: string; created_at: string; name: string | null };
  type D = { call: { op: string | null; ext: string; started: string; talk: number; outbound: boolean }; review: any; criteria: Criteria; text: { status: string; words: Word[] | null } | null; disputes: Dispute[]; quality: boolean };
  // svelte-ignore state_referenced_locally
  const path = `/api/quality/calls/${encodeURIComponent(brand)}/${encodeURIComponent(uuid)}`, wanted = Number(/[?&]t=(\d+)/.exec(location.hash)?.[1] ?? NaN);
  const start = Number.isFinite(wanted) ? Math.max(0, wanted - 10) : null;
  let d: D | null = $state(null), error: unknown = $state(null), msg = $state(''), busy = $state(false);
  let r: Review = $state({ type: null, marks: {}, zero: null, cut: false }), note = $state(''), status = $state('new'), skip: string | null = $state(null), rev = 0;
  let pos = $state(0), playing = $state(false), player: ReturnType<typeof Player> | undefined = $state(), open = $state(''), undo: string[] = $state([]), saved = $state(true), resume = false, pin = $state(200);

  const take = (v: any) => { r = v ? { type: v.type, marks: v.marks, zero: v.zero, cut: v.cut } : { type: null, marks: {}, zero: null, cut: false }; note = v?.note ?? ''; status = v?.status ?? 'new'; skip = v?.skip_reason ?? null; rev = v?.rev ?? 0; };
  const load = () => api.get(path).then((x: D) => { d = x; take(x.review); error = null; undo = []; saved = true; }).catch((e) => (error = e));

  /* ---------- текст: открытый звонок распознаётся без очереди и появляется сам; меняется только текст, оценка не трогается ---------- */
  let gone = false, textTimer: ReturnType<typeof setTimeout> | undefined;
  const waiting = () => !!d?.quality && (!d.text || d.text.status === 'queued' || d.text.status === 'running');
  async function askText() {
    if (gone || !waiting()) return;
    if (!document.hidden) {
      const text = await api.post(`${path}/text`, {}).then((x) => x.text as D['text'], () => undefined);   // нет связи — спросим в следующий раз
      if (gone || text === null) return;   // распознавание выключено, ждать нечего
      if (d && text) d.text = text;
    }
    if (waiting()) textTimer = setTimeout(askText, 4000);
  }
  onDestroy(() => { gone = true; clearTimeout(textTimer); });
  load().then(askText);

  /* ---------- сохранение: по одному запросу за раз, последний побеждает ---------- */
  let timer: ReturnType<typeof setTimeout> | undefined, chain: Promise<unknown> = Promise.resolve();
  const send = (st: string, reason: string | null = null) => {
    clearTimeout(timer); timer = undefined;
    const body = { status: st, skip_reason: reason, note, ...$state.snapshot(r) };
    const job = chain.then(async () => { const x = (await api.put(`${path}/review`, { ...body, rev })).review; rev = x.rev; if (!timer) saved = true; return x; });
    chain = job.catch(() => {});
    return job;
  };
  const failed = async (e: unknown) => {
    if (e instanceof ApiError && e.code === 'conflict') { msg = t('Этот звонок только что изменил другой контролёр. Показана его версия.', 'Bu qo‘ng‘iroqni hozirgina boshqa nazoratchi o‘zgartirdi. Uning varianti ko‘rsatildi.'); await load(); }
    else msg = t('Не сохранилось. Проверьте связь: попробуем при следующем изменении.', 'Saqlanmadi. Aloqani tekshiring: keyingi o‘zgarishda qayta uriniladi.');
  };
  const draft = () => { status = 'draft'; saved = false; msg = ''; clearTimeout(timer); timer = setTimeout(() => send('draft').catch(failed), 700); };
  onDestroy(() => { if (timer) void send('draft').catch(() => {}); });

  /* ---------- оценка ---------- */
  const locked = $derived(!d?.quality || status === 'done' || status === 'skip');
  const cr = $derived(d?.criteria), type = $derived(r.type === null || !cr ? null : cr.types[r.type]);
  const score = $derived(cr ? scoreOf(cr, r) : null), faults = $derived(cr && r.type !== null ? faultsOf(cr, r) : []);
  const now = () => Math.max(0, Math.floor(pos) - (playing ? 3 : 0));   // на ходу контролёр отмечает чуть позже самой ошибки
  const change = (fn: () => void) => { if (locked) return; undo.push(JSON.stringify([r, note])); if (undo.length > 100) undo.shift(); fn(); draft(); };
  const set = (k: string, c: Criterion, v: number | null) => change(() => { const m = r.marks[k]; if (v === c.max) delete r.marks[k]; else r.marks[k] = { v, t: m && m.v !== null ? m.t : now(), c: m?.c ?? '' }; });
  const back = () => { const u = undo.pop(); if (!u || locked) return; [r, note] = JSON.parse(u); draft(); };
  const pick = (i: number) => change(() => { if (i !== r.type) { for (const k of Object.keys(r.marks)) if (k[0] === 't') delete r.marks[k]; r.zero = null; } r.type = i; });
  const retype = () => change(() => { for (const k of Object.keys(r.marks)) if (k[0] === 't') delete r.marks[k]; r.zero = null; r.type = null; });
  const setCut = (on: boolean) => change(() => { r.cut = on; if (!on) for (const [k, m] of Object.entries(r.marks)) if (m.v === null) delete r.marks[k]; });
  async function run(fn: () => Promise<unknown>) { if (busy) return; busy = true; msg = ''; try { await fn(); } catch (e) { await failed(e); } finally { busy = false; } }
  const goNext = async () => {
    const n = (await api.get(`/api/quality/next?${range()}&who=${encodeURIComponent(flt.who)}&brand=${encodeURIComponent(brand)}&uuid=${encodeURIComponent(uuid)}`)).call;
    location.hash = n ? callHref(n.brand, n.uuid).slice(1) : '/quality';
  };
  const finish = () => { if (!locked && r.type !== null) void run(async () => { player?.pause(); take(await send('done')); await goNext(); }); };
  const doSkip = (why: string) => run(async () => { r.type = null; r.marks = {}; r.zero = null; take(await send('skip', why)); await goNext(); });
  const reopen = () => run(async () => { undo = []; take(await send('draft')); });
  const answer = (x: Dispute, accept: boolean) => run(async () => {
    if (await confirmBox(accept ? t('Принять возражение и вернуть баллы?', 'E’tiroz qabul qilinib, ball qaytarilsinmi?') : t('Отклонить возражение?', 'E’tiroz rad etilsinmi?'), { ok: accept ? t('Вернуть баллы', 'Ballni qaytarish') : t('Отклонить', 'Rad etish') })) { await api.post(`/api/quality/disputes/${x.id}`, { accept }); await load(); }
  });
  const object = (k: string) => run(async () => {
    const body = await promptBox(t('Почему вы не согласны? Контролёр увидит ваш ответ рядом с записью.', 'Nega rozi emassiz? Nazoratchi javobingizni yozuv yonida ko‘radi.'), { title: t('Возражение', 'E’tiroz'), ok: t('Отправить', 'Yuborish') });
    if (body?.trim()) { await api.post(`${path}/dispute`, { k, body }); await load(); }
  });
  const nameOf = (k: string) => (k === 'z' ? t('Грубая ошибка', 'Jiddiy xato') : cr ? tx(linesOf(cr, r.type).find((x) => x[0] === k)?.[1].name ?? { ru: k, uz: k }) : k);

  /* ---------- клавиатура ---------- */
  const KG = ['1', '2', '3', '4', '5'], KT = ['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O'];
  function key(e: KeyboardEvent) {
    if (!d || document.querySelector('[role=dialog],dialog[open]')) return;
    const el = e.target as HTMLElement, typing = /^(TEXTAREA|SELECT)$/.test(el.tagName) || (el.tagName === 'INPUT' && (el as HTMLInputElement).type !== 'checkbox') || el.isContentEditable, mod = e.ctrlKey || e.metaKey;
    if (mod && e.key === 'Enter' && d.quality) { e.preventDefault(); return finish(); }
    if (typing) { if (e.key === 'Enter' && el.tagName === 'INPUT') el.blur(); return; }
    if (mod) { if (e.code === 'KeyZ' && d.quality) { e.preventDefault(); back(); } return; }
    if (e.altKey || (e.repeat && !e.code.startsWith('Arrow'))) return;
    if (e.code === 'Space' && !/^(BUTTON|INPUT|SUMMARY|A)$/.test(el.tagName)) { e.preventDefault(); return player?.toggle(); }
    if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') { e.preventDefault(); return player?.by(e.code === 'ArrowLeft' ? -5 : 5); }
    if (locked || !cr || r.type === null) return;
    const g = KG.indexOf(e.code.replace('Digit', '')), q = KT.indexOf(e.code.replace('Key', '')), k = g >= 0 ? `g${g}` : q >= 0 ? `t${q}` : '', c = linesOf(cr, r.type).find((x) => x[0] === k)?.[1];
    if (!c || (k[0] === 't' && r.zero)) return;
    const l = levelsOf(c), v = r.marks[k] ? r.marks[k].v : c.max;
    set(k, c, l[(l.indexOf(v as number) + 1) % l.length]);
  }
  // после клика мышью фокус уходит с кнопки, иначе пробел нажимал бы её, а не «Слушать»
  const release = (e: MouseEvent) => { if (e.detail > 0 && document.activeElement?.tagName === 'BUTTON') (document.activeElement as HTMLElement).blur(); };
  const QUICK = [['Не спросил', 'So‘ramadi'], ['Не полностью', 'To‘liq emas'], ['Сказал неверно', 'Noto‘g‘ri aytdi']];
  const BAN = [['Это не ко мне, это не к нам', 'Bu menga emas, bu bizga emas'], ['Вы сами виноваты', 'O‘zingiz aybdorsiz'], ['Не знаю', 'Bilmayman'], ['Мастер приедет завтра утром', 'Usta ertaga ertalab keladi'], ['Вам поменяют технику, вернут деньги', 'Texnikangizni almashtirib berishadi, pulni qaytarishadi']];
</script>
<svelte:window onkeydown={key} onclick={release} />

{#snippet moment(m: { t: number; c: string }, id: string)}
  <div class="mis">
    <button class="btn sm" onclick={() => player?.seek(m.t, true)}>▶ {mmss(m.t)}</button>
    {#if !locked}<button class="chip" aria-label={t('На секунду раньше', '1 soniya oldinroq')} onclick={() => change(() => (m.t = Math.max(0, m.t - 1)))}>−1</button><button class="chip" aria-label={t('На секунду позже', '1 soniya keyinroq')} onclick={() => change(() => (m.t += 1))}>+1</button>
      {#each QUICK as w}<button class="chip" class:on={m.c === t(w[0], w[1])} onclick={() => change(() => (m.c = t(w[0], w[1])))}>{t(w[0], w[1])}</button>{/each}
      <input id="c-{id}" bind:value={m.c} oninput={draft} maxlength="500" placeholder={t('или свой комментарий', 'yoki izoh yozing')} aria-label={t('Комментарий', 'Izoh')} onfocus={() => { if (playing) { resume = true; player?.pause(); } }} onblur={() => { if (resume) { resume = false; player?.toggle(); } }} />
    {:else if m.c}<span>{m.c}</span>{/if}
  </div>
{/snippet}
{#snippet row(k: string, c: Criterion, hot: string, off: boolean)}
  {@const m = r.marks[k] as Mark | undefined}{@const v = m ? m.v : c.max}
  <div class="ln"><div class="lh"><kbd>{hot}</kbd><button class="nm" aria-expanded={open === k} onclick={() => (open = open === k ? '' : k)}>{tx(c.name)}</button>
    <div class="seg" role="group" aria-label="{tx(c.name)}: {t('балл', 'ball')}">{#each levelsOf(c) as a}<button disabled={off} aria-pressed={v === a} class:full={v === a && a === c.max} class:part={v === a && a > 0 && a < c.max} class:zero={v === a && a === 0} onclick={() => set(k, c, a)}>{num(a)}</button>{/each}{#if r.cut}<button disabled={off} aria-pressed={v === null} class:na={v === null} onclick={() => set(k, c, null)}>{t('Не успел', 'Ulgurmadi')}</button>{/if}</div></div>
    {#if open === k}<p class="say">{tx(c.say)}</p>{/if}
    {#if m && m.v !== null && !(off && !locked)}{@render moment(m, k)}{/if}</div>
{/snippet}

{#if error}<ErrorState {error} retry={load} />
{:else if !d || !cr || !score}<Skeleton card rows={8} />
{:else}
  <div class="stack" style:--pin="{pin}px">
    <section class="card pin" bind:offsetHeight={pin}>
      <div class="top"><a class="btn sm" href="#/quality" aria-label={t('К списку', 'Ro‘yxatga')}>←</a>
        <div class="who"><b>{d.call.op ?? t('Оператор не указан', 'Operator ko‘rsatilmagan')}</b><span class="muted small">{brand}, {fmtDateTime(d.call.started)}, {d.call.outbound ? t('исходящий', 'chiquvchi') : t('входящий', 'kiruvchi')}</span></div>
        {#if r.type !== null}<span class="muted small">{t('Ошибок', 'Xato')}: {faults.length}</span><b class="big" class:pill-bad={score.total < PASS} class:pill-ok={score.total >= PASS}>{num(score.total)}</b>{/if}
        {#if d.quality}<div class="acts">{#if locked}<span class="muted small">{status === 'done' ? t('Оценён', 'Baholangan') : `${t('Не оценивается', 'Baholanmaydi')}: ${skip ? t(...(SKIP[skip as keyof typeof SKIP] as unknown as [string, string])) : ''}`}</span><button class="btn" disabled={busy} onclick={reopen}>{t('Исправить', 'Qayta ochish')}</button><button class="btn grad" disabled={busy} onclick={() => run(goNext)}>{t('Следующий', 'Keyingisi')}</button>
          {:else}<span class="muted xs" role="status">{status === 'new' ? '' : saved ? t('Сохранено', 'Saqlandi') : t('Сохраняем…', 'Saqlanmoqda…')}</span><button class="btn" disabled={!undo.length} onclick={back}>{t('Отменить', 'Bekor qilish')}</button><button class="btn grad" disabled={busy || r.type === null} onclick={finish}>{t('Завершить', 'Yakunlash')}</button>{/if}</div>{/if}
      </div>
      <Player bind:this={player} bind:pos bind:playing url="{path}/audio" talk={d.call.talk} {faults} {start} />
    </section>
    {#if msg}<p class="alert" role="alert">{msg}</p>{/if}
    {#each d.disputes.filter((x) => x.status === 'open' && d!.quality) as x (x.id)}
      <section class="card stack disp"><p><b>{x.name}</b> {t('возражает', 'e’tiroz bildirdi')}: {nameOf(x.k)}{#if r.marks[x.k] || x.k === 'z'} <button class="btn sm" onclick={() => player?.seek((x.k === 'z' ? r.zero?.t : r.marks[x.k]?.t) ?? 0, true)}>▶ {mmss((x.k === 'z' ? r.zero?.t : r.marks[x.k]?.t) ?? 0)}</button>{/if}</p><p>«{x.body}»</p>
        <div class="row wrap"><button class="btn sm grad" disabled={busy} onclick={() => answer(x, true)}>{t('Принять, вернуть баллы', 'Qabul qilish, ballni qaytarish')}</button><button class="btn sm" disabled={busy} onclick={() => answer(x, false)}>{t('Отклонить', 'Rad etish')}</button></div></section>
    {/each}

    <div class="work">
      <section class="card txt"><Transcript words={d.text?.words ?? null} status={d.text?.status ?? null} {pos} {faults} onseek={(s) => player?.seek(s, true)} /></section>
      <div class="stack">
        {#if !d.quality}
          <section class="card stack"><h2>{type ? tx(type.name) : ''}</h2>
            {#each faults as f (f.k)}{@const x = d.disputes.find((q) => q.k === f.k)}
              <div class="ln"><p><b>{f.k === 'z' ? `${t('Грубая ошибка', 'Jiddiy xato')}: ` : ''}{tx(f.name)}</b> <span class="pill-bad">−{num(f.lost)}</span></p>{#if f.c}<p class="muted">{f.c}</p>{/if}
                <div class="row wrap mt"><button class="btn sm" onclick={() => player?.seek(Math.max(0, f.t - 5), true)}>▶ {mmss(f.t)}</button>
                  {#if x}<span class="muted small">{x.status === 'open' ? t('Возражение отправлено', 'E’tiroz yuborildi') : x.status === 'rejected' ? t('Возражение отклонено', 'E’tiroz rad etildi') : ''}</span>{:else}<button class="btn sm" disabled={busy} onclick={() => object(f.k)}>{t('Возразить', 'E’tiroz bildirish')}</button>{/if}</div></div>
            {:else}<p>{t('Ошибок нет.', 'Xato topilmadi.')}</p>{/each}
            {#if note}<p class="muted">{note}</p>{/if}</section>
        {:else if status === 'skip'}
          <section class="card"><p>{t('Этот звонок не оценивается и в средний балл не входит.', 'Bu qo‘ng‘iroq baholanmaydi va o‘rtacha ballga kirmaydi.')}</p></section>
        {:else if r.type === null || !type}
          <section class="card stack"><div><h2>{t('Зачем позвонил клиент?', 'Mijoz nima uchun qo‘ng‘iroq qildi?')}</h2><p class="muted small">{t('Выберите по ходу записи. Два вопроса — тот, которым оператор занимался дольше. Опасная ситуация всегда важнее.', 'Eshitib turib tanlang. Ikki savol bo‘lsa, operator ko‘proq shug‘ullangani. Xavfli vaziyat doim ustun.')}</p></div>
            <div class="pick">{#each cr.types as x, i}<button class:dan={x.danger} disabled={locked} onclick={() => pick(i)}>{i + 1}. {tx(x.name)}</button>{/each}</div>
            <div class="row wrap"><span class="muted small">{t('Или не оценивать:', 'Yoki baholanmaydi:')}</span>{#each Object.entries(SKIP) as [k, w]}<button class="chip" disabled={busy || locked} onclick={() => doSkip(k)}>{t(w[0], w[1])}</button>{/each}</div></section>
        {:else}
          <section class="card"><div class="blk"><h2>{r.type + 1}. {tx(type.name)}</h2>{#if !locked}<button class="btn sm" onclick={retype}>{t('Изменить вид', 'Turini o‘zgartirish')}</button>{/if}</div>
            <div class="blk sub"><h3>{t('По обращению', 'Murojaat bo‘yicha')}</h3><b>{num(score.special)} / {num(score.specialMax)}</b></div>
            {#each type.list as c, i}{@render row(`t${i}`, c, KT[i], locked || !!r.zero)}{/each}
            {#if type.zero}<label class="zero"><input type="checkbox" checked={!!r.zero} disabled={locked} onchange={(e) => { const on = e.currentTarget.checked; change(() => (r.zero = on ? { t: now(), c: '' } : null)); }} /><span><b>{t('Грубая ошибка, 0 за эту часть.', 'Jiddiy xato, bu qism 0 ball.')}</b> {tx(type.zero)}</span></label>{#if r.zero}{@render moment(r.zero, 'z')}{/if}{/if}</section>
          <section class="card"><div class="blk"><h3>{t('Общие критерии', 'Umumiy mezonlar')}</h3><b>{num(score.common)} / {num(score.commonMax)}</b></div>
            {#each cr.common as c, i}{@render row(`g${i}`, c, KG[i], locked)}{/each}
            <label class="zero plain"><input type="checkbox" checked={r.cut} disabled={locked} onchange={(e) => setCut(e.currentTarget.checked)} /><span>{t('Связь оборвалась: отметьте, чего оператор не успел, итог пересчитается на 100', 'Aloqa uzilgan: operator ulgurmaganini belgilang, ball 100 ga qayta hisoblanadi')}</span></label></section>
          <section class="card stack"><label for="q-note"><b>{t('Общий комментарий', 'Umumiy izoh')}</b></label><textarea id="q-note" rows="2" maxlength="2000" disabled={locked} bind:value={note} oninput={draft} placeholder={t('Необязательно', 'Shart emas')}></textarea>
            <details><summary>{t('Как нельзя отвечать', 'Taqiqlangan iboralar')}</summary>{#each BAN as b}<p>«{t(b[0], b[1])}»</p>{/each}<p class="muted small">{t('Балл снимается только в одном критерии.', 'Ball faqat bitta mezondan ayriladi.')}</p></details></section>
          {#if !locked}<p class="muted small keys"><kbd>{t('Пробел', 'Space')}</kbd> {t('слушать, пауза', 'eshitish, pauza')} <kbd>←</kbd><kbd>→</kbd> 5 {t('секунд', 'soniya')} <kbd>Q</kbd>–<kbd>O</kbd> <kbd>1</kbd>–<kbd>5</kbd> {t('снизить балл', 'ballni pasaytirish')} <kbd>Ctrl Z</kbd> {t('отменить', 'bekor qilish')} <kbd>Ctrl Enter</kbd> {t('завершить', 'yakunlash')}</p>{/if}
        {/if}
      </div>
    </div>
  </div>
{/if}

<style>
  .pin { position: sticky; top: calc(var(--hdr) + 8px); z-index: 5; padding: 16px 20px; }
  .top { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; }
  .who { display: flex; flex-direction: column; flex: 1 1 200px; min-width: 0; }
  .acts { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  .big { font-size: 28px; line-height: 1; font-variant-numeric: tabular-nums; }
  .work { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr); gap: 14px; align-items: start; }
  .txt { position: sticky; top: calc(var(--hdr) + var(--pin) + 22px); }
  .blk { display: flex; align-items: center; justify-content: space-between; gap: 12px; } .sub { margin-top: 14px; }
  .ln { padding: 10px 0; border-bottom: 1px solid var(--border); } .ln:last-of-type { border-bottom: 0; } .mt { margin-top: 8px; }
  .lh { display: flex; align-items: center; gap: 10px; }
  kbd { min-width: 24px; padding: 2px 6px; border: 1px solid var(--border); border-radius: 6px; background: var(--card-2); color: var(--muted); font: inherit; font-size: 12px; text-align: center; }
  .nm { flex: 1; min-width: 0; padding: 4px 0; border: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
  .seg { display: flex; padding: 3px; border-radius: 11px; background: var(--card-2); }
  .seg button { min-width: 40px; min-height: 34px; padding: 0 8px; border: 0; border-radius: 8px; background: none; color: var(--muted); font: inherit; font-weight: 600; font-variant-numeric: tabular-nums; cursor: pointer; } .seg button:disabled { cursor: default; }
  .seg .full { background: color-mix(in srgb, var(--good) 18%, var(--card)); color: var(--good); } .seg .part { background: color-mix(in srgb, var(--warn) 20%, var(--card)); color: var(--warn); } .seg .zero { background: color-mix(in srgb, var(--bad) 18%, var(--card)); color: var(--bad); } .seg .na { background: var(--card); color: var(--text); }
  .say { margin: 6px 0 2px 34px; color: var(--muted); font-size: 14px; }
  .mis { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin: 8px 0 2px 34px; } .mis .chip { padding: 5px 11px; font-size: 13px; } .mis input { flex: 1 1 170px; min-width: 0; }
  label.zero { display: flex; gap: 10px; align-items: flex-start; margin-top: 12px; color: var(--bad); cursor: pointer; } label.plain { color: inherit; }
  label.zero input { flex: none; margin-top: 3px; }
  .pick { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 8px; }
  .pick button { min-height: 48px; padding: 10px 14px; border: 1px solid var(--border); border-radius: 12px; background: var(--card); color: inherit; font: inherit; text-align: left; cursor: pointer; } .pick button:hover { border-color: var(--accent); } .pick .dan { border-color: var(--bad); color: var(--bad); }
  .disp { border-color: var(--warn); }
  .keys { line-height: 2.1; } details p { margin-top: 6px; } summary { cursor: pointer; }
  @media (max-width: 1080px) { .work { grid-template-columns: minmax(0, 1fr); } .txt { position: static; } }
  @media (max-width: 880px) { .pin { position: static; } .lh { flex-wrap: wrap; } .lh kbd, .keys { display: none; } .nm { flex-basis: 100%; } .mis, .say { margin-left: 0; } }
</style>
