<script lang="ts">
  // «Обучение — обзор» для HR (макет Dashboard): показатели стажировки, воронка, где чаще ошибаются, нужно внимание, группы, курсы.
  import { api } from '../../lib/api';
  import { audText } from './aud';

  let { onnew }: { onnew: () => void } = $props();
  let node = $state(''), days = $state('30');
  let d: any = $state(null), err = $state(''), busy = $state(false);

  async function load() {
    busy = true; err = '';
    try { d = await api.get(`/api/admin/training/overview?days=${days}${node ? `&node=${node}` : ''}`); }
    catch { err = 'Не удалось загрузить обзор'; } finally { busy = false; }
  }
  $effect(() => { void node; void days; load(); });

  // подразделения деревом: отступ по глубине
  const tree = $derived.by(() => {
    const ns: any[] = d?.nodes ?? [], out: { id: number; label: string }[] = [];
    const ids = new Set(ns.map((n) => n.id));
    const walk = (parent: number | null, depth: number) => {
      for (const n of ns.filter((x) => (ids.has(x.parent_id) ? x.parent_id : null) === parent)) { out.push({ id: n.id, label: `${'  '.repeat(depth)}${n.name_ru}` }); walk(n.id, depth + 1); }
    };
    walk(null, 0);
    return out;
  });

  const FUNNEL: Record<string, string> = { hired: 'Оформлены', learning: 'Обучение', interview: 'Интервью', cleared: 'Допуск на линию', probation: 'Испытательный срок' };
  const funnelMax = $derived(Math.max(1, ...(d?.funnel ?? []).map((f: any) => f.n)));
  const fmt1 = (x: number | null) => (x == null ? '—' : String(x).replace('.', ','));
  const sigText = (s: any) =>
    s.k === 'pulse' ? `опрос ${s.v}/5` : s.k === 'behind' ? `отстаёт ${s.v} дн.` : s.k === 'idle' ? `не заходил(а) ${s.v} дн.` : s.k === 'note_risk' ? 'наставник: риск ухода' : 'наставник: нужна помощь';
  const sigCls = (s: any) => (s.k === 'pulse' || s.k === 'note_risk' ? 'bad' : s.k === 'behind' || s.k === 'note_help' ? 'warn' : '');
  const pctCls = (p: number) => (p >= 40 ? 'bad' : p >= 25 ? 'warn' : '');
  const pulseCls = (v: number | null) => (v == null ? '' : v >= 4 ? 'good' : v >= 3 ? 'warn' : 'bad');
</script>

<div class="tro">
  <header class="tro-head">
    <div class="tro-title"><h2>Обучение — обзор</h2><span class="muted small">{node ? tree.find((t) => String(t.id) === node)?.label.trim() : 'вся компания'} · за {days === '90' ? 'квартал' : '30 дней'}</span></div>
    <label class="tro-f">Подразделение<select bind:value={node}><option value="">Все</option>{#each tree as t}<option value={String(t.id)}>{t.label}</option>{/each}</select></label>
    <label class="tro-f">Период<select bind:value={days}><option value="30">30 дней</option><option value="90">Квартал</option></select></label>
    <button class="btn grad" onclick={onnew}>+ Новый курс</button>
  </header>
  {#if err}<div class="alert">{err}</div>{/if}

  {#if !d}<span class="spin"></span>
  {:else}
    <section class="tro-kpis" aria-label="Показатели" class:dim={busy}>
      <div class="tro-kpi"><span>Стажёров на обучении</span><b>{d.kpi.learning}</b><small class="good">{d.kpi.on_plan} по плану</small>{#if d.kpi.upcoming}<small class="muted">ещё {d.kpi.upcoming} выходят</small>{/if}</div>
      <div class="tro-kpi"><span>Отстают от плана</span><b class:warn={d.kpi.behind > 0}>{d.kpi.behind}</b><small class="muted">на 2+ рабочих дня</small></div>
      <div class="tro-kpi"><span>До допуска на линию</span><b>{d.kpi.to_clear == null ? '—' : `${fmt1(d.kpi.to_clear)} дн.`}</b><small class="muted">{d.kpi.cleared ? `в среднем, план — ${d.kpi.plan_days}` : 'за период допусков нет'}</small></div>
      <div class="tro-kpi"><span>Тест с первой попытки</span><b>{d.kpi.first_try == null ? '—' : `${d.kpi.first_try}%`}</b><small class="muted">{d.kpi.passes ? `всех сдач: ${d.kpi.passes}` : 'сдач за период нет'}</small></div>
      <div class="tro-kpi"><span>Просрочено обязательных</span><b class:bad={d.kpi.overdue > 0}>{d.kpi.overdue}</b><small class="muted">{d.kpi.overdue ? `у ${d.kpi.overdue_people} сотр.` : 'всё в срок'}</small></div>
    </section>

    <div class="tro-row">
      <section class="card tro-card" aria-label="Воронка стажировки">
        <b>Стажировка: где сейчас люди</b>
        <div class="tro-funnel">
          {#each d.funnel as f (f.key)}
            <span>{FUNNEL[f.key]}</span><div class="tro-bar"><i style="width: {Math.round((f.n / funnelMax) * 100)}%"></i></div><b>{f.n}</b>
          {/each}
        </div>
        <small class="muted">Пришли за период и до какого этапа дошли.</small>
      </section>
      <section class="card tro-card" aria-label="Где чаще ошибаются">
        <b>Где чаще ошибаются</b>
        {#each d.hard as h}
          <div class="tro-line"><span><span>{h.q}</span><small class="muted"> · {h.lesson} · ответов: {h.n}</small></span><b class={pctCls(h.pct)}>{h.pct}%</b></div>
        {:else}<p class="muted small">Пока мало ответов: нужно хотя бы 3 ответа на вопрос за период.</p>{/each}
        <small class="muted">% неверных ответов · стоит дополнить урок</small>
      </section>
    </div>

    <div class="tro-row">
      <section class="card tro-card tro-att" class:on={d.attention.length > 0} aria-label="Нужно внимание">
        <b>Нужно внимание · {d.attention.length}</b>
        {#each d.attention as a (a.user.id)}
          <a class="tro-line" href="#/team/newbies?u={a.user.id}"><b class="tro-name">{a.user.name}</b><span class="tro-chips">{#each a.signals as s}<span class="tro-chip {sigCls(s)}">{sigText(s)}</span>{/each}</span></a>
        {:else}<p class="muted small">Тревожных сигналов нет.</p>{/each}
        <small class="muted">Сигналы: низкая оценка в пульс-опросе, отставание, нет входов 3+ дня, заметка наставника</small>
      </section>
      <section class="card tro-card" aria-label="По группам">
        <b>По группам</b>
        {#if d.groups.length}
          <div class="tro-grid">
            <span class="muted xs">Группа</span><span class="muted xs">Стажёров</span><span class="muted xs">Прогресс</span><span class="muted xs">Пульс</span><span class="muted xs">Отстают</span>
            {#each d.groups as g (g.node_id)}
              <span>{g.name_ru}</span><span>{g.interns}</span><b>{g.pct}%</b><b class={pulseCls(g.pulse)}>{fmt1(g.pulse)}</b><span class:warn={g.behind > 0}>{g.behind}</span>
            {/each}
          </div>
        {:else}<p class="muted small">Сейчас никто не на обучении.</p>{/if}
      </section>
    </div>

    <section class="card tro-card" aria-label="Курсы">
      <b>Курсы</b>
      <div class="tro-table">
        <table>
          <thead><tr><th>Курс</th><th>Для кого</th><th>Назначено</th><th>Завершили</th><th>Просрочено</th><th>Ср. балл</th></tr></thead>
          <tbody>
            {#each d.courses as c (c.id)}
              <tr><td><b>{c.title_ru}</b></td><td class="muted">{audText(c)}</td><td>{c.assigned}</td><td>{c.completed}</td><td class:warn={c.overdue > 0}>{c.overdue}</td><td>{c.score == null ? '—' : `${c.score}%`}</td></tr>
            {:else}<tr><td colspan="6" class="muted">Опубликованных курсов нет.</td></tr>{/each}
          </tbody>
        </table>
      </div>
    </section>
  {/if}
</div>
