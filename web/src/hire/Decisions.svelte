<script lang="ts">
  // «Mening qarorlarim»: everything waiting for this person's decision in one list — vacancy requests and candidates.
  // Pick an item, see what is needed to decide (request details, or HR conclusion + interviews + AI review + resume), approve or reject; the next item opens.
  import { onMount } from 'svelte';
  import { api, ApiError } from '../lib/api';
  import { app } from '../lib/state.svelte';
  import { errText, fmtD, fmtDT, fullName } from './store.svelte';
  import Icon from '../components/Icon.svelte';
  import { onHireChange } from './live.svelte';

  type AiResult = { score?: number; summary?: string; reason?: string; strengths?: string[]; gaps?: string[]; risks?: string[]; questions?: string[]; recommendation?: string };
  type RequestItem = { id: number; created_at: string; requester: string; dept_ru: string | null; dept_uz: string | null;
    data: { title?: string; quota?: number; description?: string; salary_range?: string; category?: string; opening_reason?: string; start_date?: string } };
  type CandidateItem = { approval_id: number; kind: 'hire' | 'resume'; pipeline_id: number; created_at: string; summary: string; submitted_name: string;
    first_name: string; last_name: string; title: string; guided: boolean;
    resume: { id: number; mime: string; filename: string } | null;
    snapshot: { interviews?: { kind: string; starts_at: string; outcome: string }[]; review?: { result?: AiResult } | null; profile?: { raw_text?: string } | null } };
  type Item = { kind: 'request'; key: string; at: string; r: RequestItem } | { kind: 'candidate'; key: string; at: string; c: CandidateItem };

  let { oncount }: { oncount?: (n: number) => void } = $props();
  const tr = (uz: string, ru: string) => (app.lang === 'uz' ? uz : ru);
  let data = $state<{ requests: RequestItem[]; candidates: CandidateItem[]; today: string } | null>(null);
  let error = $state(''), feedback = $state(''), busy = $state(false), selectedKey = $state('');
  let mode = $state<'' | 'approve' | 'reject'>(''), note = $state(''), startDate = $state('');

  const items = $derived<Item[]>(!data ? [] : [
    ...data.requests.map((r): Item => ({ kind: 'request', key: 'r' + r.id, at: r.created_at, r })),
    ...data.candidates.map((c): Item => ({ kind: 'candidate', key: 'c' + c.approval_id, at: c.created_at, c })),
  ].sort((a, b) => a.at.localeCompare(b.at)));
  const selected = $derived(items.find((i) => i.key === selectedKey));
  $effect(() => { oncount?.(items.length); });

  const waited = (at: string) => {
    const d = Math.floor((Date.now() - Date.parse(at)) / 86_400_000);
    return d < 1 ? tr('bugun', 'сегодня') : tr(`${d} kun kutmoqda`, `ждёт ${d} дн.`);
  };
  const interviewKind = (k: string) => ({ phone: tr('Telefon', 'Звонок'), office: tr('Ofisda', 'В офисе'), online: tr('Onlayn', 'Онлайн'), final: tr('Yakuniy', 'Финальное') }[k] ?? k);
  const recommendation = (r?: string) => ({ advance: tr('Keyingi bosqichga', 'Пригласить дальше'), reserve: tr('Rezervga', 'В резерв'), reject: tr('Rad etish', 'Не продолжать'), other_vacancy: tr('Boshqa vakansiya', 'Другая вакансия') }[r ?? ''] ?? '');

  async function load() {
    try { data = await api.get('/api/hire/decisions'); error = ''; }
    catch (e) { error = errText(e); }
    if (data && !items.some((i) => i.key === selectedKey)) select(items[0]?.key ?? '');
  }
  function select(key: string) { selectedKey = key; mode = ''; note = ''; startDate = ''; feedback = ''; }
  onMount(() => { void load(); const t = setInterval(() => { if (!busy && !mode) void load(); }, 60_000); return () => clearInterval(t); });
  onHireChange(() => { if (!busy && !mode) void load(); });

  async function decide(e: SubmitEvent) {
    e.preventDefault();
    if (!selected || !mode || busy) return;
    busy = true; error = '';
    const order = items.map((i) => i.key), at = order.indexOf(selected.key);
    try {
      if (selected.kind === 'request')
        await api.post(`/api/hire/requests/${selected.r.id}/approval`, { status: mode === 'approve' ? 'approved' : 'rejected', note });
      else
        await api.post(`/api/hire/approvals/${selected.c.approval_id}/decision`, { status: mode === 'approve' ? 'approved' : 'rejected', reason: note, start_date: startDate });
      const done = mode === 'approve' ? tr('Tasdiqlandi', 'Одобрено') : tr('Rad etildi', 'Отклонено');
      mode = '';
      await load();
      select(order.slice(at + 1).find((k) => items.some((i) => i.key === k)) ?? items[0]?.key ?? '');   // next one
      feedback = done;
    } catch (e) {
      const code = e instanceof ApiError ? e.code : '';
      error = code === 'invalid' ? tr('Sana va kiritilgan ma’lumotlarni tekshiring.', 'Проверьте дату и введённые данные.')
        : code === 'reason_required' ? tr('Sababini yozing.', 'Укажите причину.')
        : code === 'stale' || code === 'forbidden' ? tr('Bu qaror allaqachon qabul qilingan yoki o‘zgargan. Ro‘yxat yangilandi.', 'Решение уже принято или изменилось. Список обновлён.')
        : errText(e);
      if (code === 'stale' || code === 'forbidden') await load();
    } finally { busy = false; }
  }
</script>

<section class="decisions">
  <header class="head">
    <div><h1>{tr('Mening qarorlarim', 'Мои решения')}</h1>
      <p class="muted">{tr('Vakansiya arizalari va sizga yuborilgan nomzodlar — eng eskisi birinchi.', 'Заявки на вакансии и кандидаты, переданные вам, — самые давние сверху.')}</p></div>
  </header>
  {#if error}<p class="alert" role="alert">{error}</p>{/if}
  {#if feedback}<p class="ok" role="status">✓ {feedback}</p>{/if}
  {#if !data}<p class="muted">{tr('Yuklanmoqda…', 'Загрузка…')}</p>
  {:else if !items.length}<p class="card empty">{tr('Hozircha sizning qaroringizni kutayotgan narsa yo‘q.', 'Сейчас ничего не ждёт вашего решения.')}</p>
  {:else}
    <div class="body">
      <ul class="list">
        {#each items as i (i.key)}
          <li><button class="row" class:current={i.key === selectedKey} aria-pressed={i.key === selectedKey} onclick={() => select(i.key)}>
            <span class="ico" aria-hidden="true"><Icon inline name={i.kind === 'request' ? 'request' : i.c.kind === 'resume' ? 'file' : 'user'} /></span>
            <span class="txt">
              {#if i.kind === 'request'}<strong>{i.r.data.title || '#' + i.r.id}</strong><small>{tr('Vakansiya arizasi', 'Заявка на вакансию')} · {i.r.requester}</small>
              {:else}<strong>{fullName(i.c)}</strong><small>{i.c.kind === 'resume' ? tr('Rezyume', 'Резюме') + ' · ' : ''}{i.c.title}</small>{/if}
            </span>
            <small class="age">{waited(i.at)}</small>
          </button></li>
        {/each}
      </ul>

      {#if selected}
        <article class="panel">
          {#if selected.kind === 'request'}
            {@const r = selected.r}
            <h2>{r.data.title || '#' + r.id}</h2>
            <p class="muted">{tr('Vakansiya arizasi', 'Заявка на вакансию')} · {r.requester} · {fmtD(r.created_at)}</p>
            <dl>
              <dt>{tr('Nechta kishi', 'Сколько человек')}</dt><dd>{r.data.quota ?? 1}</dd>
              {#if r.dept_ru}<dt>{tr('Bo‘lim', 'Отдел')}</dt><dd>{app.lang === 'uz' ? r.dept_uz || r.dept_ru : r.dept_ru}</dd>{/if}
              {#if r.data.salary_range}<dt>{tr('Maosh', 'Зарплата')}</dt><dd>{r.data.salary_range}</dd>{/if}
              {#if r.data.category}<dt>{tr('Toifa', 'Категория')}</dt><dd>{r.data.category}</dd>{/if}
              {#if r.data.opening_reason}<dt>{tr('Ochilish sababi', 'Причина открытия')}</dt><dd>{r.data.opening_reason}</dd>{/if}
              {#if r.data.start_date}<dt>{tr('Qachon kerak', 'Когда нужен')}</dt><dd>{fmtD(r.data.start_date)}</dd>{/if}
            </dl>
            {#if r.data.description}<h3>{tr('Talablar va vazifalar', 'Требования и задачи')}</h3><p class="pre">{r.data.description}</p>{/if}
          {:else}
            {@const c = selected.c}
            {@const ai = c.snapshot?.review?.result}
            <h2>{fullName(c)}</h2>
            <p class="muted">{c.title} · {tr('Yubordi', 'Передал(а)')}: {c.submitted_name} · {fmtD(c.created_at)}</p>
            {#if c.kind === 'resume'}<p class="note">{tr('Rezyumeni ko‘rib chiqing: nomzodni suhbatga chaqiramizmi? Tasdiqlasangiz, HR qo‘ng‘iroq qiladi va suhbat belgilaydi; ishga olish bo‘yicha yakuniy qaror suhbatdan keyin yana sizda bo‘ladi.', 'Посмотрите резюме: приглашаем кандидата на собеседование? Если да — HR позвонит и назначит встречу; окончательное решение о найме после собеседования снова будет за вами.')}</p>{/if}
            <h3>{c.kind === 'resume' ? tr('HR izohi', 'Комментарий HR') : tr('HR xulosasi', 'Заключение HR')}</h3><p class="pre">{c.summary}</p>
            {#if c.snapshot?.interviews?.length}
              <h3>{tr('Suhbatlar', 'Собеседования')}</h3>
              {#each c.snapshot.interviews as m}<p class="pre"><b>{interviewKind(m.kind)} · {fmtDT(m.starts_at)}</b><br />{m.outcome}</p>{/each}
            {/if}
            {#if ai}
              <h3>{tr('AI baholashi', 'Оценка ИИ')} {#if ai.score != null}<span class="score">{ai.score}/100</span>{/if}{#if recommendation(ai.recommendation)} <span class="muted">· {recommendation(ai.recommendation)}</span>{/if}</h3>
              {#if ai.summary}<p>{ai.summary}</p>{/if}
              <div class="ai">
                {#each [['strengths', tr('Kuchli tomonlari', 'Сильные стороны')], ['gaps', tr('Yetishmaydi', 'Чего не хватает')], ['risks', tr('E’tibor bering', 'Обратить внимание')]] as [k, title]}
                  {#if (ai as any)[k]?.length}<div><b>{title}</b><ul>{#each (ai as any)[k] as x}<li>{x}</li>{/each}</ul></div>{/if}
                {/each}
              </div>
            {/if}
            {#if c.resume}
              <h3>{tr('Rezyume', 'Резюме')} <a class="small" href={'/api/hire/resumes/' + c.resume.id + '/file'} download>{c.resume.filename}</a></h3>
              {#if c.resume.mime === 'application/pdf'}{#key c.resume.id}<iframe title={c.resume.filename} src={'/api/hire/resumes/' + c.resume.id + '/file?inline=1'}></iframe>{/key}
              {:else if c.resume.mime.startsWith('image/')}<img class="resume" src={'/api/hire/resumes/' + c.resume.id + '/file?inline=1'} alt={c.resume.filename} />
              {:else if c.snapshot?.profile?.raw_text}<p class="pre resume-text">{c.snapshot.profile.raw_text}</p>{/if}
            {:else if c.snapshot?.profile?.raw_text}<h3>{tr('Rezyume', 'Резюме')}</h3><p class="pre resume-text">{c.snapshot.profile.raw_text}</p>{/if}
          {/if}

          <form class="decide" onsubmit={decide}>
            {#if !mode}
              <div class="buttons">
                <button type="button" class="btn grad" onclick={() => { mode = 'approve'; note = ''; }}>{selected.kind === 'candidate' && selected.c.kind === 'resume' ? tr('Suhbatga chaqirish', 'Пригласить на собеседование') : tr('Tasdiqlash', 'Одобрить')}</button>
                <button type="button" class="btn" onclick={() => { mode = 'reject'; note = ''; }}>{tr('Rad etish', 'Отклонить')}</button>
              </div>
            {:else}
              {#if mode === 'approve' && selected.kind === 'candidate' && selected.c.guided && selected.c.kind !== 'resume'}
                <label class="f">{tr('Nomzod ishni qaysi sanadan boshlaydi?', 'С какой даты кандидат выходит на работу?')}
                  <input type="date" required min={data.today} bind:value={startDate} /></label>
              {/if}
              <label class="f">{mode === 'reject' ? tr('Rad etish sababi', 'Причина отказа') : tr('Izoh (ixtiyoriy)', 'Комментарий (необязательно)')}
                <textarea rows="3" maxlength="2000" required={mode === 'reject'} bind:value={note}></textarea></label>
              <div class="buttons">
                <button class="btn" class:grad={mode === 'approve'} class:danger={mode === 'reject'} disabled={busy}>
                  {mode === 'approve' ? tr('Tasdiqlashni yuborish', 'Подтвердить одобрение') : tr('Rad etishni yuborish', 'Подтвердить отказ')}</button>
                <button type="button" class="btn" disabled={busy} onclick={() => (mode = '')}>{tr('Bekor qilish', 'Отмена')}</button>
              </div>
            {/if}
          </form>
        </article>
      {/if}
    </div>
  {/if}
</section>

<style>
  .decisions { display: grid; gap: 1rem; max-width: 100rem; margin: auto; }
  .decisions h1, .decisions h2, .decisions p { margin: 0; }
  .head { display: flex; justify-content: space-between; gap: 1rem; flex-wrap: wrap; }
  .ok { color: var(--good, #16a34a); }
  .empty { padding: 1.5rem; text-align: center; color: var(--muted); }
  .body { display: grid; gap: 1rem; grid-template-columns: minmax(15rem, 1fr) minmax(0, 2.2fr); align-items: start; }
  .list { list-style: none; margin: 0; padding: 0; border: 1px solid var(--border); border-radius: .9rem; overflow: auto; max-height: 75vh; background: var(--card); }
  .list li + li { border-top: 1px solid var(--border); }
  .row { display: flex; gap: .7rem; align-items: center; width: 100%; text-align: start; background: transparent; color: inherit; border: 0; padding: .8rem 1rem; cursor: pointer; font: inherit; }
  .row:hover, .row.current { background: color-mix(in srgb, var(--accent) 13%, var(--card)); }
  .txt { flex: 1; min-width: 0; }
  .txt small, .age { display: block; color: var(--muted); font-size: .82rem; }
  .ico { display: inline-flex; color: var(--accent); font-size: 1.25rem; }
  .panel { display: grid; gap: .7rem; padding: 1.1rem; border: 1px solid var(--border); border-radius: .9rem; background: var(--card); min-width: 0; overflow-wrap: anywhere; }
  .panel h3 { margin: .6rem 0 0; font-size: 1rem; }
  dl { display: grid; grid-template-columns: max-content 1fr; gap: .35rem 1rem; margin: 0; }
  dt { color: var(--muted); }
  dd { margin: 0; }
  .pre { white-space: pre-wrap; }
  .score { margin-inline-start: .4rem; padding: .1rem .5rem; border-radius: 1rem; background: color-mix(in srgb, var(--accent) 18%, var(--card)); font-size: .85rem; }
  .ai { display: grid; grid-template-columns: repeat(auto-fit, minmax(13rem, 1fr)); gap: .7rem; }
  .ai ul { margin: .3rem 0 0; padding-inline-start: 1.1rem; }
  iframe { width: 100%; height: min(60vh, 38rem); border: 1px solid var(--border); border-radius: .6rem; }
  .resume { max-width: 100%; max-height: 60vh; object-fit: contain; }
  .resume-text { max-height: 40vh; overflow: auto; }
  .small { font-size: .85rem; font-weight: 400; margin-inline-start: .5rem; }
  .decide { position: sticky; bottom: 0; display: grid; gap: .6rem; padding-top: .8rem; border-top: 1px solid var(--border); background: var(--card); }
  .buttons { display: flex; gap: .55rem; flex-wrap: wrap; }
  .danger { border-color: var(--bad); color: var(--bad); }
  @media (max-width: 850px) { .body { grid-template-columns: 1fr; } .list { max-height: 30vh; } }
  .note { padding: 10px 12px; border-radius: 12px; background: color-mix(in srgb, var(--accent) 10%, transparent); }
</style>
