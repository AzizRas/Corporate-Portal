<script lang="ts">
  import { dtf } from '../lib/dtf';
  import HireToday from '../hire/Today.svelte';
  import { api } from '../lib/api';
  import { app, go, can, loadMe } from '../lib/state.svelte';
  import { t } from '../lib/i18n-core';
  import { fmtDate, fmtDay, fmtTime, monthLong } from '../lib/format';
  import { st } from '../lib/s18n-core';
  import Icon from '../components/Icon.svelte';
  import MoodCard from '../components/MoodCard.svelte';
  import Checklist from '../components/Checklist.svelte';
  import { wt } from '../lib/w18n-core';
  import { firstName } from '../lib/person-name';
  import { uploadCover } from '../lib/cover';
  import { loadAsks, type Ask } from '../lib/asks';
  import Skeleton from '../components/Skeleton.svelte';
  import ErrorState from '../components/ErrorState.svelte';
  import EmptyState from '../components/EmptyState.svelte';
  import TrainingCard from '../training/HomeCard.svelte';
  import './home.css';

  const T = (ru: string, uz: string) => (app.lang === 'uz' ? uz : ru);
  let pay: any = $state(null), path: any = $state(null), sched: any = $state(null), q = $state('');
  // у каждой карточки своё состояние: загрузка (серые полосы), ошибка (понятный текст и «Повторить»), готово
  let fail: { pay: unknown; path: unknown; sched: unknown; todo: unknown } = $state({ pay: null, path: null, sched: null, todo: null });
  let done = $state({ pay: false, path: false, todo: false });
  function loadPay() { fail.pay = null; done.pay = false; api.get('/api/payroll/me').then((r) => (pay = r)).catch((e) => (fail.pay = e)).finally(() => (done.pay = true)); }
  function loadPath() { fail.path = null; done.path = false; api.get('/api/path/me').then((r) => (path = r)).catch((e) => (fail.path = e)).finally(() => (done.path = true)); }

  /* ---- график: неделя с понедельника; если она заходит на соседний месяц, догружаем и его ---- */
  const add = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
  const dow = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay() || 7;
  let days: Record<string, any> = $state({}), picked = $state('');
  async function loadSched() {
    fail.sched = null;
    try {
      const r = await api.get('/api/schedule/me'), mon = add(r.today, 1 - dow(r.today)), all = [...r.days];
      for (const m of new Set([mon.slice(0, 7), add(mon, 6).slice(0, 7)])) if (m !== r.month) all.push(...(await api.get(`/api/schedule/me?month=${m}`)).days);
      days = Object.fromEntries(all.map((d: any) => [d.day, d])); picked = r.today; sched = r;
    } catch (e) { fail.sched = e; }
  }
  const week = $derived(sched ? Array.from({ length: 7 }, (_, i) => add(add(sched.today, 1 - dow(sched.today)), i)) : []);
  const isWork = (d: any) => d?.kind === 'work';
  const offText = (d: any) => (d?.source === 'leave' ? (d.leave_kind === 'sick' ? T('Больничный', 'Kasallik') : T('Отпуск', 'Ta’til')) : st('s_off'));
  const today = $derived(sched ? days[sched.today] : null), day = $derived(days[picked]);

  /* ---- отметка о приходе ---- */
  let ci: any = $state(null), came = $state(''), busy = $state(false), err = $state('');
  const loadMark = () => api.get('/api/attendance/state').then((r) => (came = r.today.find((m: any) => m.kind === 'in')?.at ?? '')).catch(() => {});
  api.get('/api/checkin/status').then((r) => { ci = r; if (r.marked) loadMark(); }).catch(() => {});
  async function mark() {
    if (!ci.simple) { go('/att'); return; }                 // нужны фото, место или QR — открываем страницу отметки
    busy = true; err = '';
    try { await api.post('/api/attendance/mark', { kind: 'in' }); ci = { ...ci, marked: true, needs: false }; await loadMark(); } catch { err = st('ci_err'); } finally { busy = false; }
  }

  /* ---- свой фон шапки ---- */
  let bgBusy = $state(false);
  async function changeBg(act: () => Promise<unknown>) {
    bgBusy = true; err = '';
    try { await act(); await loadMe(); } catch { err = T('Не удалось изменить фон. Попробуйте другое изображение: JPG, PNG или WebP.', 'Fonni o‘zgartirib bo‘lmadi. Boshqa rasmni sinab ko‘ring: JPG, PNG yoki WebP.'); } finally { bgBusy = false; }
  }
  async function pickBg(e: Event) {
    const input = e.currentTarget as HTMLInputElement, f = input.files?.[0]; if (!f) return;
    await changeBg(() => uploadCover(f)); input.value = '';
  }

  /* ---- задачи и заявки, которые ждут моего решения ---- */
  let todo: { key: string; icon: string; tone: number; title: string; sub: string; when: string; late: boolean }[] = $state([]);
  async function loadTodo() {
    fail.todo = null; done.todo = false;
    try {
      const [tk, asks] = await Promise.all([api.get('/api/tasks'), loadAsks()]);
      if (asks.failed && !asks.items.length) throw new Error('asks');
      todo = [
        ...tk.items.filter((x: any) => x.overdue && !x.done_at).map(task),
        ...asks.items.map((a: Ask) => ({ key: a.key, icon: a.icon, tone: a.tone, title: a.title, sub: a.name, when: a.sub.split(' – ')[0], late: false })),
        ...tk.items.filter((x: any) => !x.overdue && !x.done_at).map(task),
      ];
    } catch (e) { fail.todo = e; } finally { done.todo = true; }
  }
  const task = (x: any) => ({ key: `task-${x.id}`, icon: 'tasks', tone: 0, title: x.title, sub: [T('Поручение', 'Topshiriq'), x.by_name].filter(Boolean).join(' · '), when: x.due ? fmtDay(`${x.due}T12:00:00Z`) : '', late: x.overdue });

  // «Моя нагрузка»: сотрудник видит свой индекс и советы; для новичков и тех, кто в отпуске, карточки нет
  let mine: any = $state(null);
  api.get('/api/me/load').then((r) => (mine = r.skipped ? null : r)).catch(() => {});
  if (can('pay')) loadPay();
  void loadSched(); void loadTodo();
  if (can('path') || can('growth')) loadPath();           // закрытый раздел не запрашиваем
  const last = $derived(pay?.periods?.at(-1));
  const search = (e: Event) => { e.preventDefault(); go(`/kb?q=${encodeURIComponent(q)}`); };

  const nowHm = dtf('en-GB', { timeZone: 'Asia/Tashkent', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());
  const now = new Date(), hour = Number(dtf('en-GB', { timeZone: 'Asia/Tashkent', hour: '2-digit', hourCycle: 'h23' }).format(now));
  const hello = $derived(hour >= 5 && hour < 12 ? T('Доброе утро', 'Xayrli tong') : hour >= 12 && hour < 18 ? T('Добрый день', 'Xayrli kun') : T('Добрый вечер', 'Xayrli kech'));
  const UZ_DAYS = ['Dushanba', 'Seshanba', 'Chorshanba', 'Payshanba', 'Juma', 'Shanba', 'Yakshanba'], UZ_MON = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'];
  const iso = now.toLocaleDateString('sv-SE', { timeZone: 'Asia/Tashkent' });
  const ruDate = dtf('ru', { timeZone: 'Asia/Tashkent', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(now);
  const dateLine = $derived(T(ruDate[0].toUpperCase() + ruDate.slice(1), `${UZ_DAYS[dow(iso) - 1]}, ${Number(iso.slice(8))}-${UZ_MON[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`));
</script>

<section class="hm-hero" class:own={!!app.user?.cover_v} style:--cover={app.user?.cover_v ? `url("/api/me/cover?v=${app.user.cover_v}")` : null}>
  <div class="hm-bg">
    <label class="hm-bg-b" class:busy={bgBusy} title={T('Сменить фон', 'Fonni almashtirish')}><Icon name="image" /><span>{T('Сменить фон', 'Fonni almashtirish')}</span><input type="file" accept="image/*" class="sr" onchange={pickBg} disabled={bgBusy} /></label>
    {#if app.user?.cover_v}<button type="button" class="hm-bg-b" disabled={bgBusy} title={T('Вернуть стандартный фон', 'Standart fonni qaytarish')} aria-label={T('Вернуть стандартный фон', 'Standart fonni qaytarish')} onclick={() => changeBg(() => api.del('/api/me/cover'))}><Icon name="trash" /></button>{/if}
  </div>
  <div class="hm-eyeline"><Icon inline name="calendar" /> {dateLine}</div>
  <h1>{hello}, <span>{firstName(app.user?.name)}!</span></h1>
  <p class="hm-h-sub">{#if !today}&nbsp;{:else if isWork(today)}{ci?.marked && nowHm < today.shift_end ? T('Вы на смене', 'Smenangiz boshlandi') : T('Ваша смена сегодня', 'Bugungi smenangiz')} <b>{today.shift_start} – {today.shift_end}</b>{:else}{T('Сегодня', 'Bugun')} <b>{offText(today).toLowerCase()}</b>{/if}</p>
  <div class="hm-h-row">
    {#if ci?.marked}<a class="btn grad" href="#/att"><Icon inline name="check" /> {T('Вы отметились', 'Keldim')}{#if came}&nbsp;· {fmtTime(came)}{/if}</a>
    {:else if ci?.needs}<button class="btn grad" data-tour="checkin" disabled={busy} onclick={mark}><Icon inline name="check" /> {T('Я на работе', 'Ishga keldim')}</button>{/if}
    <a class="pk-lnk" href="#/schedule">{T('График работы', 'Ish jadvali')} →</a>
  </div>
  {#if err}<p class="alert hm-h-err">{err}</p>{/if}
</section>

<div class="hm-grid">
  <section class="card">
    <div class="pk-ct"><h2>{T('Дела на сегодня', 'Bugungi vazifalar')}{#if todo.length}<em>{todo.length}</em>{/if}</h2><a class="pk-lnk" href="#/inbox">{T('Все', 'Barchasi')} →</a></div>
    {#if fail.todo}<ErrorState error={fail.todo} retry={loadTodo} />
    {:else if !done.todo}<Skeleton rows={3} />
    {:else}
      {#each todo.slice(0, 3) as x (x.key)}
        <a class="hm-todo" href={`#/inbox?id=${x.key}`}><span class="pk-tile t{x.tone}"><Icon name={x.icon} /></span><span class="hm-todo-t"><b>{x.title}</b><small>{x.sub}</small></span><time class:late={x.late}>{x.when}</time><Icon name="chev" /></a>
      {:else}<EmptyState title={T('Всё сделано', 'Hammasi bajarildi')} hint={T('Новые поручения и заявки появятся здесь.', 'Yangi topshiriq va arizalar shu yerda ko‘rinadi.')} />{/each}
    {/if}
  </section>

  <section class="card hm-week">
    <div class="pk-ct"><h2>{T('График', 'Ish jadvali')}</h2><a class="pk-lnk" href="#/schedule">{sched ? monthLong(sched.month).split(' ')[0] : ''} →</a></div>
    {#if sched}
      <div class="hm-days">{#each week as d, i (d)}<button type="button" class:on={d === picked} aria-pressed={d === picked} aria-label={fmtDate(`${d}T12:00:00Z`)} onclick={() => (picked = d)}>{st('d' + (i + 1))}<strong>{Number(d.slice(8))}</strong><i class:work={isWork(days[d])}></i></button>{/each}</div>
      <a class="hm-shift" href="#/schedule"><span class="pk-tile"><Icon name={isWork(day) ? 'att' : 'sun'} /></span><span class="hm-todo-t"><b>{isWork(day) ? `${day.shift_start} – ${day.shift_end}` : offText(day)}</b><small>{isWork(day) ? T('Рабочий день', 'Ish kuni') : T('Смены нет', 'Ish rejalashtirilmagan')}</small></span><Icon name="chev" /></a>
    {:else if fail.sched}<ErrorState error={fail.sched} retry={loadSched} />
    {:else}<Skeleton lines={3} />{/if}
  </section>

  <TrainingCard />

  {#if can('path') || can('growth')}<section class="card">
    <div class="pk-ct"><h2>{T('Моё развитие', 'Rivojlanishim')}</h2><a class="pk-lnk" href="#/path">{T('Подробнее', 'Batafsil')} →</a></div>
    {#if path}
      <div class="hm-grow"><div class="hm-dial" style:--p={`${path.readiness}%`}><b>{path.readiness}%</b></div>
        <div><strong>{t('home_path')}</strong><small>{t('path_threshold')} {path.threshold}%</small>
          {#if path.delta_month}<span class="hm-trend" class:down={path.delta_month < 0}><Icon inline name="path" /> {path.delta_month > 0 ? '+' : ''}{path.delta_month}% {T('за месяц', 'shu oy')}</span>{/if}</div></div>
    {:else if fail.path}<ErrorState error={fail.path} retry={loadPath} />
    {:else}<Skeleton lines={2} />{/if}
  </section>{/if}

  {#if can('pay')}<section class="card">
    <div class="pk-ct"><h2>{t('home_pay')}</h2><a class="pk-lnk" href="#/profile/pay">{t('nav_pay')} →</a></div>
    {#if last}<a class="hm-shift" href="#/profile/pay"><span class="pk-tile t1"><Icon name="pay" /></span><span class="hm-todo-t"><b aria-label="••• •••">••• •••</b><small>{t('pay_net')} · {monthLong(last.month)}</small></span><Icon name="chev" /></a>
    {:else if fail.pay}<ErrorState error={fail.pay} retry={loadPay} />
    {:else if !done.pay}<Skeleton lines={2} />
    {:else}<EmptyState title={t('pay_none')} />{/if}
  </section>{/if}

  {#if mine && (mine.load.score > 0 || mine.load.reasons.length)}<section class="card">
    <div class="pk-ct"><h2>{wt('ld_title')}</h2><span class="pk-pill {mine.load.level === 'high' ? 'bad' : mine.load.level === 'mid' ? 'warn' : 'ok'}">{wt(`ld_${mine.load.level}`)}</span></div>
    <div class="ld-bar"><i class={mine.load.level} style:width={`${mine.load.score}%`}></i></div>
    {#if mine.load.reasons.length}<ul class="small ld-list">{#each mine.load.reasons as r}<li>{wt(`ldr_${r.code}`, { n: r.n })}</li>{/each}</ul>{/if}
    {#if mine.tips.length}<p class="small"><b>{wt('ld_tips')}</b> {mine.tips.map((x: string) => wt(`ldt_${x}`)).join(' ')}</p>{/if}
    <p class="muted xs mt-2">{wt('ld_note')}</p>
  </section>{/if}

  {#if can('kb')}<section class="card">
    <div class="pk-ct"><h2>{t('home_kb')}</h2>{#if can('assist')}<a class="pk-lnk" href="#/assist">{t('home_assist')} →</a>{/if}</div>
    <form class="hm-kbq" onsubmit={search}><input type="search" aria-label={t('home_kb')} placeholder={t('home_kb_ph')} bind:value={q} /><button class="btn">{t('search')}</button></form>
  </section>
  {:else if can('assist')}<a class="card" href="#/assist"><div class="pk-ct"><h2>{t('home_assist')}</h2></div><p class="muted">{t('home_assist_sub')}</p></a>{/if}
</div>

{#if app.user?.roles.some(r=>['hr','head','admin'].includes(r))}<HireToday />{/if}
<Checklist />
<MoodCard />
