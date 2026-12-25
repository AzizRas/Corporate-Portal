<script lang="ts" module>
  // выбор сохраняется, если уйти из раздела и вернуться
  const pick = $state({ period: 'month' as 'month' | 'prev' | 'all', brand: '' });
</script>

<script lang="ts">
  // «Отзывы клиентов»: баллы брендам за благодарности и рекомендации. Баллы вносит администратор заявок, видят все.
  import { onDestroy } from 'svelte';
  import { api } from '../lib/api';
  import { confirmBox } from '../lib/dialog.svelte';
  import ErrorState from '../components/ErrorState.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import { matchHistory, sideScore, SIDES, TEAM_BRANDS, type Side } from './rating-core';
  import { errText, role, t, viewOnly } from './core.svelte';

  let data: any = $state.raw(null), error: unknown = $state(null), msg = $state(''), ok = $state(''), busy = $state(false), seq = 0;
  let form = $state({ brand: '', points: 1, day: '', note: '' });
  const edit = $derived(role() === 'admin');
  async function load() {
    const mine = ++seq;
    try { const d = await api.get(`/api/ariza/feedback?period=${pick.period}&brand=${pick.brand}`); if (mine !== seq) return; data = d; error = null; form.day ||= d.today; }
    catch (e) { if (mine !== seq) return; if (data) msg = errText(e); else error = e; }
  }
  load();
  const poll = setInterval(() => { if (!document.hidden) void load(); }, 30_000);
  onDestroy(() => { seq++; clearInterval(poll); });

  async function act(work: () => Promise<unknown>, done: string) {
    if (viewOnly()) return false;
    busy = true; msg = ''; ok = '';
    try { await work(); ok = done; await load(); return true; } catch (e) { msg = errText(e); return false; } finally { busy = false; }
  }
  async function add(e: SubmitEvent) {
    e.preventDefault();
    if (await act(() => api.post('/api/ariza/feedback', { ...form, points: Number(form.points) }), t('Балл добавлен', 'Ball qo‘shildi'))) form.note = '';
  }
  async function remove(id: number) {
    if (viewOnly()) return;
    if (await confirmBox(t('Удалить этот балл? Вернуть его нельзя.', 'Bu ball o‘chirilsinmi? Qaytarib bo‘lmaydi.'))) await act(() => api.del(`/api/ariza/feedback/${id}`), t('Балл удалён', 'Ball o‘chirildi'));
  }
  const PERIODS = $derived([['month', t('Этот месяц', 'Shu oy')], ['prev', t('Прошлый месяц', 'O‘tgan oy')], ['all', t('Всё время', 'Hammasi')]] as const);
  const score = $derived(sideScore(data?.teams ?? [])), gap = $derived(Math.abs(score.A - score.B)), best = $derived<Side>(score.A > score.B ? 'A' : 'B');
  const width = $derived(score.A + score.B ? Math.round((score.A / (score.A + score.B)) * 100) : 50);
  const history = $derived(matchHistory(data?.months ?? [], (data?.today ?? '').slice(0, 7)));
  const left = $derived.by(() => { if (!data) return 0; const [y, m, d] = data.today.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate() - d; });
  const status = $derived(!gap ? t('Ничья', 'Hisob teng') : pick.period === 'prev' ? t(`Победила команда ${best}: +${gap}`, `${best} jamoa g‘olib: +${gap}`) : t(`Впереди команда ${best}: +${gap}`, `${best} jamoa oldinda: +${gap}`));
  const at = (v: string) => new Date(v).toLocaleString('ru-RU', { timeZone: 'Asia/Tashkent', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
</script>

{#snippet side(id: Side)}
  <div class="fb-side {id.toLowerCase()}" class:lead={gap > 0 && best === id}><span>{t(`Команда ${id}`, `${id} jamoa`)}</span><b>{score[id]}</b><small>{SIDES[id].map((b) => `${TEAM_BRANDS[b]}: ${data.teams.find((x: any) => x.brand === b)?.points ?? 0}`).join(' · ')}</small></div>
{/snippet}

{#if error}<ErrorState {error} retry={load} />
{:else if !data}<Skeleton card rows={6} />
{:else}
  <div class="tabs">{#each PERIODS as [id, name] (id)}<button class:on={pick.period === id} aria-pressed={pick.period === id} onclick={() => { pick.period = id; void load(); }}>{name}</button>{/each}</div>
  {#if edit}
    <form class="card fb-add" onsubmit={add}>
      <select bind:value={form.brand} required aria-label={t('Бренд', 'Brend')}><option value="">{t('Выберите бренд', 'Brendni tanlang')}</option>{#each Object.entries(TEAM_BRANDS) as [id, n] (id)}<option value={id}>{n}</option>{/each}</select>
      <select bind:value={form.points} aria-label={t('Вид балла', 'Ball turi')}><option value={1}>{t('Благодарность — 1 балл', 'Minnatdorchilik — 1 ball')}</option><option value={2}>{t('Рекомендация — 2 балла', 'Tavsiya — 2 ball')}</option></select>
      <input type="date" bind:value={form.day} max={data.today} required aria-label={t('Дата', 'Sana')} />
      <input class="note" bind:value={form.note} maxlength="500" autocomplete="off" placeholder={t('Комментарий (без имени и номера клиента)', 'Izoh (mijoz ismi va raqamisiz)')} aria-label={t('Комментарий', 'Izoh')} />
      <button class="btn grad" disabled={busy}>{t('Добавить балл', 'Ball qo‘shish')}</button>
    </form>
  {/if}
  {#if msg}<p class="alert" role="alert">{msg}</p>{:else if ok}<p class="alert ok" role="status">{ok}</p>{/if}
  <section class="card fb-match">
    <div class="score">{@render side('A')}<i>VS</i>{@render side('B')}</div>
    <svg class="bar" viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true"><rect class="b" width="100" height="4" /><rect class="a" {width} height="4" /></svg>
    <p><b>{status}</b>{#if pick.period === 'month'}{' · '}{t(`до конца месяца дней: ${left}`, `Oy tugashiga ${left} kun`)}{/if}</p>
    <p class="muted small">{t(`Выиграно месяцев: A — ${history.wins.A}, B — ${history.wins.B}`, `Yutilgan oylar: A — ${history.wins.A}, B — ${history.wins.B}`)}{#each history.list.slice(0, 6) as m (m.month)}{' '}<span class="past">{m.month.split('-').reverse().join('.')} · {m.A}:{m.B}</span>{/each}</p>
  </section>
  <div class="fb-brands">{#each data.teams as x, i (x.brand)}<button type="button" class="card" aria-pressed={pick.brand === x.brand} onclick={() => { pick.brand = pick.brand === x.brand ? '' : x.brand; void load(); }}><span>{i + 1}. {x.name}</span><b>{x.points}</b><small>{t(`Благодарности: ${x.thanks} · Рекомендации: ${x.advice}`, `Minnatdorchilik: ${x.thanks} · Tavsiya: ${x.advice}`)}</small></button>{/each}</div>
  <p class="muted small">{t('Благодарность — 1 балл, рекомендация другим — 2 балла. Баллы вносит администратор заявок.', 'Minnatdorchilik — 1 ball, boshqalarga tavsiya — 2 ball. Ballni admin kiritadi.')}</p>
  <ul class="card fb-list">{#each data.rows as r (r.id)}<li><b>+{r.points}</b><div><p>{r.text}</p><small>{TEAM_BRANDS[r.brand] ?? r.brand} · {at(r.at)}</small></div>
    {#if r.link && /^https:\/\//.test(r.link)}<a class="btn sm" href={r.link} target="_blank" rel="noopener noreferrer">{t('Открыть сообщение', 'Xabarni ochish')}</a>{/if}
    {#if edit}<button type="button" class="btn sm" disabled={busy} onclick={() => remove(r.id)}>{t('Удалить', 'O‘chirish')}</button>{/if}</li>{:else}<li class="muted">{t('За этот период баллов нет', 'Bu davrda ball yozilmagan')}</li>{/each}</ul>
{/if}
