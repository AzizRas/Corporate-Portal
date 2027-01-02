<script lang="ts">
  // Компьютеры для звонков на плане залов — том же, что у доски перерывов: состояние каждого стола, подключение, перестановка мышью.
  import '../breaks/plan.css';
  import { SIZE, SPOTS, drawRoom } from '../breaks/plan';
  import { bt } from '../breaks/b18n';
  import { shortName } from '../breaks/core';
  import { api } from '../lib/api';
  import { esc } from '../lib/esc';
  import { app } from '../lib/state.svelte';
  import { fmtDateTime, fmtTime } from '../lib/format';
  import { confirmBox, promptBox } from '../lib/dialog.svelte';
  import Icon from '../components/Icon.svelte';
  import { pcState, type PcState, type PlanSeat, type Worker } from './call-rooms';
  let { workers, seats, busy, act }: { workers: Worker[]; seats: PlanSeat[]; busy: boolean; act: (fn: () => Promise<unknown>) => Promise<void> } = $props();

  const uz = $derived(app.lang === 'uz'), t = (ru: string, z: string) => (uz ? z : ru);
  let pc: number | null = $state(null), desk: number | null = $state(null);   // выбран компьютер или пустой стол
  let edit = $state(false), only: PcState | '' = $state(''), fresh: { id: number; key: string } | null = $state(null), copied = $state(false);
  const bySeat = $derived(new Map(workers.filter((w) => w.seat_id).map((w) => [w.seat_id!, w])));
  const loose = $derived(workers.filter((w) => !w.seat_id));
  const cur = $derived(workers.find((w) => w.id === pc)), curSeat = $derived(seats.find((s) => s.id === (cur ? cur.seat_id : desk)));
  const art = $derived.by(() => { const l = { wardrobe: bt('wardrobe'), cooler: bt('cooler'), toRoom2: bt('toRoom2'), screen: bt('screen'), passage: bt('passage'), door: bt('door') }; return { 1: drawRoom(1, l), 2: drawRoom(2, l) } as Record<number, string>; });
  const count = (s: PcState) => seats.filter((x) => pcState(bySeat.get(x.id)) === s).length;
  const FILTERS = $derived(([['work', t('Работают', 'Ishlayapti')], ['idle', t('Ждут звонков', 'Kutyapti')], ['off', t('Нет связи', 'Aloqa yo‘q')], ['fresh', t('Не подключались', 'Hali ulanmagan')], ['none', t('Не установлено', 'O‘rnatilmagan')]] as [PcState, string][]).map(([id, label]) => ({ id, label, n: count(id) })).filter((f) => f.id !== 'fresh' || f.n));
  const word = (s: PcState) => ({ work: t('Превращает звонок в текст', 'Qo‘ng‘iroqni matnga aylantiryapti'), idle: t('На связи, ждёт звонков', 'Aloqada, qo‘ng‘iroq kutyapti'), off: t('Нет связи: спит или выключен', 'Aloqa yo‘q: uyquda yoki o‘chiq'), fresh: t('Программа ещё не подключалась', 'Dastur hali ulanmagan'), none: t('Программа не установлена', 'Dastur o‘rnatilmagan') })[s];
  const roomName = (r: number) => t(`Зал ${r}`, `${r}-xona`), seatNo = (n: number) => t(`место ${n}`, `${n}-joy`);
  const place = (s: PlanSeat) => `${roomName(s.room)}, ${seatNo(s.no)}`;
  const title = (w: Worker) => { const s = seats.find((x) => x.id === w.seat_id); return s ? place(s) : w.name; };
  const today = (iso: string) => new Date(iso).toDateString() === new Date().toDateString();
  const info = (w: Worker) => { const s = pcState(w); return s === 'fresh' ? t('ждём', 'kutilmoqda') : s === 'off' ? (today(w.seen_at!) ? fmtTime(w.seen_at!) : t('не на связи', 'aloqa yo‘q')) : `${w.done_today} ${t('зв.', 'ta')}`; };
  const dur = (s: number) => { const m = Math.round(s / 60), h = Math.floor(m / 60); return h ? `${h} ${t('ч', 'soat')} ${m % 60} ${t('мин', 'daq')}` : `${m} ${t('мин', 'daq')}`; };

  const clear = () => { pc = desk = null; };
  const ready = (w: { id: number; key: string }) => { fresh = { id: w.id, key: `${location.origin}#${w.key}` }; copied = false; pc = w.id; desk = null; };   // адрес портала и ключ одной строкой
  const addHere = (s: PlanSeat) => act(async () => ready(await api.post('/api/admin/call-workers', { seat_id: s.id })));
  async function addLoose() {
    const name = (await promptBox(t('Как назвать компьютер вне залов? Например: «Склад».', 'Xonalardan tashqaridagi kompyuterni qanday nomlaymiz? Masalan: «Ombor».'), { title: t('Новый компьютер', 'Yangi kompyuter'), ok: t('Получить код', 'Kod olish') }))?.trim();
    if (name) await act(async () => ready(await api.post('/api/admin/call-workers', { name })));
  }
  async function revoke(w: Worker) {
    if (await confirmBox(t(`Отключить «${title(w)}»? Его код перестанет работать, незаконченный звонок достанется другому компьютеру.`, `«${title(w)}» uzilsinmi? Uning kodi ishlamay qoladi, tugamagan qo‘ng‘iroq boshqa kompyuterga o‘tadi.`), { ok: t('Отключить', 'Uzish'), danger: true }))
      await act(async () => { await api.del(`/api/admin/call-workers/${w.id}`); if (fresh?.id === w.id) fresh = null; clear(); });
  }
  const copy = () => navigator.clipboard.writeText(fresh!.key).then(() => (copied = true)).catch(() => {});
  const move = (id: number, seat: number) => { if (busy || workers.find((w) => w.id === id)?.seat_id === seat) return; clear(); return act(() => api.put(`/api/admin/call-workers/${id}/seat`, { seat_id: seat })); };
  function pick(s: PlanSeat) {
    if (skipClick) return;
    const w = bySeat.get(s.id);
    if (edit && pc && w?.id !== pc) return void move(pc, s.id);
    if (w) { pc = w.id; desk = null; } else if (!edit) { desk = s.id; pc = null; }
  }

  /* перетаскивание */
  let press: { id: number; x: number; y: number; pointer: number } | null = null, skipClick = false;
  let drag: { id: number; x: number; y: number; over: number } | null = $state(null);
  const target = (e: PointerEvent) => Number(document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-pcseat]')?.getAttribute('data-pcseat')) || 0;
  const down = (e: PointerEvent, w?: Worker) => { if (edit && w && !busy && e.button === 0) press = { id: w.id, x: e.clientX, y: e.clientY, pointer: e.pointerId }; };
  function moved(e: PointerEvent) {
    if (!press || e.pointerId !== press.pointer || (!drag && Math.hypot(e.clientX - press.x, e.clientY - press.y) < 6)) return;
    drag = { id: press.id, x: e.clientX, y: e.clientY, over: target(e) };
  }
  function up(e: PointerEvent) {
    if (!press || e.pointerId !== press.pointer) return;
    const g = drag; press = null; drag = null;
    if (!g) return;
    skipClick = true; setTimeout(() => (skipClick = false));   // click после отпускания не должен выбрать стол
    const to = target(e); if (to) move(g.id, to);
  }
  const stop = () => { press = null; drag = null; };
</script>

<svelte:window onpointermove={moved} onpointerup={up} onpointercancel={stop} />

<div class="tools">
  <div class="chips" role="group" aria-label={t('Показать на плане', 'Xonada ko‘rsatish')}>
    {#each FILTERS as f (f.id)}<button class="chip-f" aria-pressed={only === f.id} onclick={() => (only = only === f.id ? '' : f.id)}><i class={f.id}></i>{f.label} <b>{f.n}</b></button>{/each}
  </div>
  <a class="btn" href="#/quality">{t('Оценка звонков', 'Qo‘ng‘iroqlarni baholash')}</a>
  <button class="btn" class:grad={edit} onclick={() => { edit = !edit; clear(); }}>{edit ? t('Готово', 'Tayyor') : t('Переставить', 'Joylarni o‘zgartirish')}</button>
</div>
{#if edit}<p class="alert info" role="status" use:esc={() => { if (drag) stop(); else edit = false; }}>{t('Перетащите компьютер на другой стол или нажмите на компьютер, а потом на стол. Если стол занят, компьютеры поменяются местами.', 'Kompyuterni boshqa stolga suring yoki avval kompyuterni, keyin stolni bosing. Stol band bo‘lsa, kompyuterlar joy almashadi.')}</p>{/if}

<div class="grid room-plan" class:edit class:dragging={!!drag}>
  <div class="rooms">
    {#each [1, 2] as r (r)}{@const list = seats.filter((s) => s.room === r)}
      <section class="room">
        <div class="rh"><h3>{roomName(r)}</h3><span class="muted small">{t('мест', 'joy')}: {list.length}, {t('компьютеров', 'kompyuter')}: {list.filter((s) => bySeat.has(s.id)).length}</span></div>
        <div class="scroll">
          <svg viewBox="0 0 {SIZE[r][0]} {SIZE[r][1]}" role="group" aria-label={roomName(r)}>
            {@html art[r]}
            {#each list as s (s.id)}{@const p = SPOTS[r][s.no - 1]}{@const w = bySeat.get(s.id)}{@const st = pcState(w)}
              {#if p}
                <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
                <g class="pc {st}" class:sel={w ? pc === w.id : desk === s.id} class:dim={only && only !== st} class:src={drag && drag.id === w?.id} class:target={drag?.over === s.id && drag.id !== w?.id} data-pcseat={s.id} transform="translate({p.x} {p.y})" role="button" tabindex="0"
                  aria-label="{place(s)}. {s.name ?? t('Место свободно', 'Joy bo‘sh')}. {word(st)}" onpointerdown={(e) => down(e, w)} onclick={() => pick(s)} onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(s); } }}>
                  <rect class="hit" x="-42" y={p.up ? -56 : -24} width="84" height={p.up ? 82 : 86} />
                  <rect class="ring" x="-29" y="-23" width="58" height="49" rx="10" />
                  <rect class="scr" x="-22" y="-17" width="44" height="29" rx="5" />
                  {#if w}<path class="leg" d="M-5 14h10v4h6v3h-22v-3h6z" />{/if}
                  <text class="no" y="3">{w ? s.no : '+'}</text>
                  {#if st === 'work'}<g class="wave"><rect x="27" y="-10" width="3.5" height="15" rx="1.7" /><rect x="33" y="-13" width="3.5" height="21" rx="1.7" /><rect x="39" y="-8" width="3.5" height="11" rx="1.7" /></g>{/if}
                  {#if w}<text class="nm" y={p.up ? -43 : 44}>{s.name ? shortName(s.name) : seatNo(s.no)}</text><text class="in" y={p.up ? -28 : 59}>{info(w)}</text>
                  {:else}<text class="nm" y={p.up ? -29 : 30}>{seatNo(s.no)}</text>{/if}
                </g>
              {/if}
            {/each}
          </svg>
        </div>
      </section>
    {/each}
  </div>

  <aside>
    <section class="card box" class:sheet={(cur || curSeat) && !edit} class:idlebox={!cur && !curSeat} aria-live="polite">
      {#if cur}{@const st = pcState(cur)}
        <div class="head" use:esc={clear}><div><h3>{title(cur)}</h3><b class="st {st}">{word(st)}</b></div><button class="btn sm" aria-label={t('Закрыть', 'Yopish')} onclick={clear}><Icon name="close" inline /></button></div>
        {#if fresh?.id === cur.id}
          <p class="small">{t('Вставьте этот код при установке VoiceWorker на этом компьютере. Больше он не покажется: потеряете — отключите компьютер и добавьте заново.', 'Shu kompyuterga VoiceWorker’ni o‘rnatishda bu kodni kiriting. Kod boshqa ko‘rsatilmaydi: yo‘qolsa, kompyuterni uzib, qaytadan qo‘shing.')}</p>
          <code class="key">{fresh.key}</code>
          <div class="acts"><button class="btn sm grad" onclick={copy}><Icon name="copy" inline /> {copied ? t('Скопировано', 'Nusxalandi') : t('Скопировать', 'Nusxalash')}</button><button class="btn sm" onclick={() => { fresh = null; clear(); }}>{t('Готово', 'Tayyor')}</button></div>
        {:else}
          <dl>
            {#if curSeat}<dt>{t('Чьё место', 'Joy egasi')}</dt><dd>{curSeat.name ? shortName(curSeat.name) : t('свободно', 'bo‘sh')}</dd>{/if}
            {#if cur.seen_at}<dt>{t('Был на связи', 'Oxirgi aloqa')}</dt><dd>{cur.online ? t('сейчас', 'hozir') : fmtDateTime(cur.seen_at)}</dd>{/if}
            <dt>{t('Звонков сегодня', 'Bugungi qo‘ng‘iroqlar')}</dt><dd>{cur.done_today}</dd>
            {#if cur.work_today > 0}<dt>{t('Разговоров', 'Suhbat vaqti')}</dt><dd>{dur(cur.audio_today)}</dd><dt>{t('Скорость', 'Tezligi')}</dt><dd>{t(`в ${Math.round(cur.audio_today / cur.work_today)} раз быстрее речи`, `nutqdan ${Math.round(cur.audio_today / cur.work_today)} barobar tez`)}</dd>{/if}
            {#if cur.version}<dt>{t('Программа', 'Dastur')}</dt><dd>VoiceWorker {cur.version}</dd>{/if}
          </dl>
          <div class="acts">{#if !edit}<button class="btn sm" onclick={() => (edit = true)}>{t('Переставить', 'Joyini o‘zgartirish')}</button>{/if}<button class="btn sm danger" disabled={busy} onclick={() => revoke(cur)}>{t('Отключить', 'Uzish')}</button></div>
        {/if}
      {:else if curSeat}
        <div class="head" use:esc={clear}><div><h3>{place(curSeat)}</h3><b class="st none">{word('none')}</b></div><button class="btn sm" aria-label={t('Закрыть', 'Yopish')} onclick={clear}><Icon name="close" inline /></button></div>
        <dl><dt>{t('Чьё место', 'Joy egasi')}</dt><dd>{curSeat.name ? shortName(curSeat.name) : t('свободно', 'bo‘sh')}</dd></dl>
        <div class="acts"><button class="btn grad" disabled={busy} onclick={() => addHere(curSeat)}>{t('Добавить компьютер', 'Kompyuter qo‘shish')}</button></div>
      {:else}
        <h3>{t('Выберите стол', 'Stolni tanlang')}</h3>
        <p class="muted small">{t('Стол с компьютером покажет его состояние. На стол со знаком «+» можно добавить новый.', 'Kompyuterli stol uning holatini ko‘rsatadi. «+» belgili stolga yangi kompyuter qo‘shiladi.')}</p>
      {/if}
    </section>
    <section class="card box">
      <h3>{t('Вне залов', 'Xonalardan tashqarida')}</h3>
      {#each loose as w (w.id)}{@const st = pcState(w)}
        <button class="loose" class:on={pc === w.id} onpointerdown={(e) => down(e, w)} onclick={() => { if (!skipClick) { pc = w.id; desk = null; } }}><b>{w.name}</b><span class="st small {st}">{word(st)}</span></button>
      {:else}<p class="muted small">{t('Все компьютеры стоят на своих столах.', 'Hamma kompyuter o‘z stolida.')}</p>{/each}
      <button class="btn sm" disabled={busy} onclick={addLoose}>{t('Добавить вне залов', 'Xonadan tashqariga qo‘shish')}</button>
    </section>
  </aside>
</div>
{#if drag}{@const w = workers.find((x) => x.id === drag!.id)}{#if w}<div class="ghost" style:left="{drag.x}px" style:top="{drag.y}px">{title(w)}</div>{/if}{/if}

<style>
  h3 { margin: 0; color: var(--text); font-size: 17px; font-weight: 800; } p { margin: 0; }
  .tools, .chips, .acts { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; } .chips { flex: 1 1 auto; }
  .chip-f { display: inline-flex; align-items: center; gap: 8px; min-height: 44px; padding: 8px 14px; border: 1px solid var(--border); border-radius: 12px; background: var(--card); color: var(--muted); font: inherit; font-weight: 700; cursor: pointer; } .chip-f b { color: var(--text); font-variant-numeric: tabular-nums; }
  .chip-f[aria-pressed='true'] { color: var(--text); box-shadow: inset 0 0 0 2px var(--accent); }
  .chip-f i { width: 18px; height: 13px; border: 2px solid var(--good); border-radius: 3px; } .chip-f .work { background: var(--good); } .chip-f .off { border-color: var(--pc-off); background: var(--pc-off); } .chip-f .fresh { border-color: var(--warn); } .chip-f .none { border: 2px dashed var(--muted); }
  .tools, .grid { --pc-off: color-mix(in srgb, var(--muted) 38%, var(--card)); }
  .grid { display: grid; grid-template-columns: minmax(0, 1fr) clamp(290px, 22vw, 380px); gap: 18px; align-items: start; }
  .rooms { display: grid; gap: 18px; min-width: 0; }
  .room { overflow: hidden; border: 1px solid var(--border); border-radius: 18px; background: var(--card); } .edit .room { border-color: var(--accent); }
  .rh { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 14px; padding: 12px 18px; }
  .scroll { overflow-x: auto; background: var(--floor); border-top: 1px solid var(--border); }
  svg { display: block; width: 100%; min-width: 820px; user-select: none; -webkit-user-select: none; }
  .pc { cursor: pointer; outline: none; transition: opacity .15s; } .pc text { text-anchor: middle; paint-order: stroke; stroke: var(--floor); stroke-width: 4px; stroke-linejoin: round; }
  .pc .no { stroke: none; font-size: 15px; font-weight: 800; } .nm { fill: var(--text); font-size: 13px; font-weight: 700; } .in { fill: var(--muted); font-size: 12px; font-weight: 600; }
  .hit { fill: transparent; } .ring { fill: none; stroke: none; stroke-width: 3; } .scr { fill: var(--floor); stroke-width: 2.5; }
  .pc.work .scr, .pc.work .leg { fill: var(--good); stroke: var(--good); } .pc.work .no { fill: var(--floor); } .wave rect { fill: var(--good); transform-box: fill-box; transform-origin: center; animation: wave 1s ease-in-out infinite alternate; } .wave rect:nth-child(2) { animation-delay: -.4s; } .wave rect:nth-child(3) { animation-delay: -.7s; }
  .pc.idle .scr { stroke: var(--good); } .pc.idle .leg, .pc.idle .no { fill: var(--good); } .pc.fresh .scr { stroke: var(--warn); } .pc.fresh .leg, .pc.fresh .no { fill: var(--warn); }
  .pc.off .scr, .pc.off .leg { fill: var(--pc-off); stroke: var(--pc-off); } .pc.off .no { fill: var(--text); }
  .pc.none .scr { stroke: var(--muted); stroke-width: 1.6; stroke-dasharray: 5 4; } .pc.none .no, .pc.none .nm { fill: var(--muted); } .pc.none:hover .scr { stroke: var(--accent); }
  .pc.sel .ring, .pc:focus-visible .ring, .pc.target .ring { stroke: var(--accent); } .pc.target .ring { stroke-width: 5; } .pc.dim { opacity: .18; } .pc.src { opacity: .35; }
  .edit .pc:not(.none), .edit .loose { cursor: grab; touch-action: none; } .dragging, .dragging .pc { cursor: grabbing !important; }
  aside { display: grid; gap: 18px; position: sticky; top: 16px; } .box { display: grid; gap: 12px; min-width: 0; }
  .head { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; } .st { color: var(--muted); } .st.work, .st.idle { color: var(--good); } .st.fresh { color: var(--warn); }
  dl { display: grid; grid-template-columns: auto 1fr; gap: 8px 16px; margin: 0; } dt { color: var(--muted); } dd { margin: 0; text-align: right; font-weight: 700; font-variant-numeric: tabular-nums; }
  .key { padding: 12px; border-radius: 10px; background: var(--card-2); overflow-wrap: anywhere; user-select: all; font-size: 14px; }
  .loose { display: grid; gap: 2px; padding: 10px 12px; border: 1px solid var(--border); border-radius: 12px; background: var(--card-2); color: var(--text); font: inherit; text-align: left; cursor: pointer; } .loose.on { border-color: var(--accent); box-shadow: inset 0 0 0 1px var(--accent); }
  .ghost { position: fixed; z-index: 1000; pointer-events: none; transform: translate(-50%, -120%); padding: 8px 14px; border: 2px solid var(--accent); border-radius: 12px; background: var(--card); color: var(--text); font-weight: 800; box-shadow: 0 10px 28px rgb(0 0 0 / .3); }
  @keyframes wave { from { transform: scaleY(.35); } }
  @media (prefers-reduced-motion: reduce) { .wave rect { animation: none; } }
  @media (max-width: 1080px) {
    .grid { grid-template-columns: minmax(0, 1fr); } aside { position: static; } .idlebox { display: none; }
    .sheet { position: fixed; z-index: 61; left: 0; right: 0; bottom: 0; max-height: 80dvh; overflow-y: auto; padding-bottom: calc(20px + env(safe-area-inset-bottom)); border-radius: 22px 22px 0 0; box-shadow: 0 -12px 40px rgb(0 0 0 / .35); }
  }
</style>
