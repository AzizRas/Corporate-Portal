<script lang="ts">
  import { dtf } from '../lib/dtf';
  import { untrack } from 'svelte';
  import { api } from '../lib/api';
  import { app } from '../lib/state.svelte';
  import { fmtTime, fmtDate } from '../lib/format';
  import Avatar from '../components/Avatar.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import ErrorState from '../components/ErrorState.svelte';
  import EmptyState from '../components/EmptyState.svelte';
  import GiveTask from './GiveTask.svelte';
  import './team.css';

  const L = $derived(app.lang === 'uz'
    ? { direct: 'To‘g‘ridan-to‘g‘ri', all: 'Butun shoxobcha', search: 'Ism yoki lavozim', shift: 'Smena', off: 'Dam olish', leave: 'Ta’til', sick: 'Kasallik', pending: 'ariza', came: 'keldi', notCame: 'hali belgilanmagan', overdue: 'muddati o‘tgan vazifa', tests: 'test tayinlangan', talk: '1:1', noTalk: '1:1 bo‘lmagan', days: 'kun oldin', empty: 'Jamoangizda hali hech kim yo‘q', emptyHint: 'Tuzilmada sizni bo‘linma rahbari qilib tayinlashsa, xodimlar shu yerda ko‘rinadi.', people: 'kishi', of: 'dan', hr: 'HR ko‘rinishi: barcha xodimlar' }
    : { direct: 'Прямые', all: 'Вся ветка', search: 'Имя или должность', shift: 'Смена', off: 'Выходной', leave: 'Отпуск', sick: 'Больничный', pending: 'заявка', came: 'пришёл', notCame: 'ещё не отметился', overdue: 'просроченных задач', tests: 'тестов назначено', talk: '1:1', noTalk: 'бесед 1:1 не было', days: 'дн. назад', empty: 'В вашей команде пока никого', emptyHint: 'Когда в «Структуре» вас назначат руководителем узла, сотрудники появятся здесь.', people: 'чел.', of: 'из', hr: 'Вид HR: все сотрудники' });

  let { give = $bindable(false) }: { give?: boolean } = $props();   // открыто окно «Поручить» (кнопка — в полосе наверху)
  let more = $state(false), limit = $state(24), toast = $state('');
  let scope = $state<'direct' | 'all'>('all'), needle = $state(''), data: any = $state(null), err: unknown = $state(null);
  let tm: ReturnType<typeof setTimeout>;
  async function load() {
    err = null;
    try { data = await api.get(`/api/team/overview?scope=${scope}${needle.trim() ? `&q=${encodeURIComponent(needle.trim())}` : ''}`); } catch (e) { err = e; }
  }
  $effect(() => { scope; load(); });
  const onSearch = () => { clearTimeout(tm); tm = setTimeout(load, 300); };
  const ago = (d: string | null) => (d ? Math.max(0, Math.round((Date.now() - new Date(d).getTime()) / 86_400_000)) : null);
  // поручить можно любому из команды, а не только найденным поиском
  $effect(() => { if (give && untrack(() => needle)) { needle = ''; void load(); } });
  /* ---- кто где прямо сейчас ---- */
  const U = (ru: string, uz: string) => (app.lang === 'uz' ? uz : ru);
  const hm = dtf('en-GB', { timeZone: 'Asia/Tashkent', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());
  type St = 'in' | 'later' | 'none' | 'leave' | 'off';
  const stOf = (m: any): St => (m.today?.kind === 'leave' ? 'leave' : m.today?.marked_at ? 'in' : m.today?.kind !== 'work' ? 'off' : (m.today.shift ?? '').slice(0, 5) > hm ? 'later' : 'none');
  const ST: Record<St, () => string> = { in: () => U('Пришли', 'Ishda'), later: () => U('Позже', 'Keyinroq'), none: () => U('Нет отметки', 'Belgisi yo‘q'), leave: () => U('Отпуск, больничный', 'Ta’tilda'), off: () => U('Выходной', 'Dam olishda') };
  const ORDER: St[] = ['in', 'later', 'none', 'leave', 'off'];
  const members = $derived<any[]>([...(data?.members ?? [])].map((m: any) => ({ ...m, st: stOf(m) })).sort((a, b) => ORDER.indexOf(a.st) - ORDER.indexOf(b.st)));
  const count = $derived(Object.fromEntries(ORDER.map((s) => [s, members.filter((m) => m.st === s).length])) as Record<St, number>);
  const line = (m: any) => (m.st === 'in' ? `${U('Отметка', 'Keldi')} ${fmtTime(m.today.marked_at)}` : m.st === 'later' ? U(`Начнёт в ${m.today.shift.slice(0, 5)}`, `${m.today.shift.slice(0, 5)} da boshlaydi`) : m.st === 'none' ? U('Отметки нет', 'Belgisi yo‘q') : m.st === 'leave' ? (m.today.leave === 'sick' ? L.sick : L.leave) : L.off);
</script>

<section class="card tm">
  {#if err}<ErrorState error={err} retry={load} />
  {:else if !data}<Skeleton rows={6} />
  {:else}
    <div class="pk-ct"><h2>{U(`Сегодня пришли: ${count.in}`, `Bugun ${count.in} kishi ishda`)}</h2><span class="tm-links"><a class="pk-lnk" href="#/leaves">{U('Отпуска', 'Ta’tillar')}</a><a class="pk-lnk" href="#/schedule/team">{U('График', 'Jadval')} →</a></span></div>
    {#if members.length}
      <div class="tm-cover" aria-hidden="true">{#each ORDER as s}{#if count[s]}<i class={s} style:flex={count[s]}></i>{/if}{/each}</div>
      <div class="tm-key">{#each ORDER as s}{#if count[s]}<span><i class={s}></i>{ST[s]()} <b>{count[s]}</b></span>{/if}{/each}</div>
    {/if}
    <div class="tm-head">
      <input class="tm-q" type="search" placeholder={L.search} aria-label={L.search} bind:value={needle} oninput={onSearch} />
      <select aria-label={L.all} bind:value={scope}><option value="all">{L.all} ({data.total})</option><option value="direct">{L.direct} ({data.direct})</option></select>
      <button type="button" class="btn" aria-pressed={more} onclick={() => (more = !more)}>{more ? U('Скрыть детали', 'Yashirish') : U('Детали', 'Tafsilotlar')}</button>
    </div>
    {#if data.nodes.length || data.hr_view}<p class="muted small tm-nodes">{data.nodes.length ? data.nodes.map((n: any) => n.name).join(' · ') : L.hr}</p>{/if}
    {#if !members.length}<EmptyState title={needle.trim() ? U('Никого не нашли', 'Hech kim topilmadi') : L.empty} hint={needle.trim() ? '' : L.emptyHint} />{/if}
    <div class="tm-people">
      {#each members.slice(0, limit) as m (m.id)}
        <a class="tm-man" href="#/team/{m.id}" title={[m.position, m.node].filter(Boolean).join(' · ')}>
          <span class="tm-av"><Avatar u={{ id: m.id, name: m.name, avatar_v: m.avatar_v }} size={42} />{#if m.st === 'in'}<i></i>{/if}</span>
          <span class="tm-body"><b>{m.name}</b><small class="s-{m.st}">{line(m)}{#if m.today?.pending} <span class="warn-ink">· {L.pending}</span>{/if}</small>
            {#if more}<small>{m.position}{#if m.today?.shift} · {m.today.shift}{/if}</small>
              <span class="tm-flags">{#if m.tasks_overdue}<span class="tm-flag bad">{m.tasks_overdue} {L.overdue}</span>{/if}{#if m.tests_pending}<span class="tm-flag">{m.tests_pending} {L.tests}</span>{/if}<span class="tm-flag" class:bad={!m.last_talk || (ago(m.last_talk) ?? 0) > 45}>{m.last_talk ? `${L.talk}: ${ago(m.last_talk)} ${L.days}` : L.noTalk}</span></span>{/if}</span>
        </a>
      {/each}
    </div>
    {#if members.length > limit}<button type="button" class="btn" onclick={() => (limit += 48)}>{U('Показать ещё', 'Yana ko‘rsatish')} · {members.length - limit}</button>{/if}
  {/if}
</section>
{#if toast}<p class="tm-toast" role="status">{toast}</p>{/if}
{#if give && data}<GiveTask people={data.members} onclose={() => (give = false)} ondone={() => { give = false; toast = U('Поручение отправлено', 'Topshiriq yuborildi'); setTimeout(() => (toast = ''), 3500); void load(); }} />{/if}
