<script lang="ts">
  // Под картой, только руководству: ответы вам, контроль запросов, рейтинг региональных менеджеров и таблица.
  import { fmt, LATE_HOURS, managerStats, PERIOD, ranked, share, WINDOW, type Only, type Row } from './map-core';
  import { dmy, place, t } from './core.svelte';
  let { regions, speed, totals, inbox, etas, terms, onregion, ononly, onlist, oncard }: { regions: Row[]; speed: Map<string, any>; totals: Record<Only, number>; inbox: any[]; etas: boolean; terms: any[]; onregion: (id: number) => void; ononly: (k: Only) => void; onlist: (ids: number[]) => void; oncard: (r: any) => void } = $props();

  const managers = $derived(ranked(managerStats(regions)));
  const table = $derived([...regions].sort((a, b) => (a.days ?? Infinity) === (b.days ?? Infinity) ? 0 : (a.days ?? Infinity) - (b.days ?? Infinity)));
  const control = $derived(regions.filter((s) => s.etas || s.broken).sort((a, b) => b.late - a.late || b.broken - a.broken || b.etas - a.etas));
  const hours = (h: number) => (h < 1 ? t('меньше часа', '1 soatdan kam') : h < 48 ? `${Math.round(h)} ${t('ч', 'soat')}` : `${Math.round(h / 24)} ${t('дн.', 'kun')}`);
  const quick = (name: string) => { const v = speed.get(name.trim().toLowerCase()); return v ? `${hours(v.hours)} · ${t('ответов', 'javoblar')}: ${v.answered}` : '—'; };
  const ONLY: [Only, () => string][] = [['all', () => t('Ждут ответа', 'Javob kutmoqda')], ['late', () => t(`Дольше ${LATE_HOURS} часов`, `${LATE_HOURS} soatdan oshgan`)], ['broken', () => t('Обещание нарушено', 'Va’da buzilgan')], ['urgent', () => t('Срочные', 'Juda zarur')]];
  /** Последнее сказанное: комментарий, если он позже ответа. */
  const said = (r: any): [string, string] => {
    const last = r.comments.at(-1);
    return last && (!r.answeredAt || Date.parse(last.at) > Date.parse(r.answeredAt)) ? [last.author, last.text] : [r.manager || r.answeredBy || r.requestedBy, r.promisedDate ? `${t('срок', 'muddat')} ${dmy(r.promisedDate)}${r.replyNote ? ` · ${r.replyNote}` : ''}` : r.note];
  };
  /** Очередь сегодня против среднего за период: разница больше 10% — растёт или убывает. */
  const queue = (s: { open: number; openDays: number }) => { const avg = s.openDays / PERIOD; return s.open > avg * 1.1 ? 1 : s.open < avg * 0.9 ? -1 : 0; };
  const term = (id: number) => { const x = terms.find((r) => r.region_id === id && r.filial === null); return x ? `${x.days} ${t('дн.', 'kun')}` : '—'; };
</script>

{#if etas}
  {#if inbox.length}<section class="card stack"><h3>{t('Вам ответили', 'Sizga javob keldi')} · {inbox.length}</h3><div class="etainbox">{#each inbox as r (r.id)}{@const [who, what] = said(r)}
    <button type="button" onclick={() => oncard(r)}><b>{t('Заявка', 'Ariza')} {r.request}</b><span><b>{who}:</b> {what}</span><small>{r.regionId ? place(r.region) : t('Без региона', 'Hududsiz')}</small></button>{/each}</div></section>{/if}
  <section class="card stack">
    <div class="etasum">{#each ONLY as [k, name] (k)}<button type="button" class:bad={k !== 'all' && totals[k] > 0} onclick={() => ononly(k)}><b>{totals[k]}</b><small>{name()}</small></button>{/each}</div>
    {#if control.length}<div class="scroll-x"><table class="table"><thead><tr><th>{t('Менеджер и регион', 'Menejer va hudud')}</th><th class="n">{t('Ждут', 'Kutmoqda')}</th><th class="n">{t(`Дольше ${LATE_HOURS} ч`, `${LATE_HOURS} soatdan oshgan`)}</th><th class="n">{t('Обещание нарушено', 'Va’da buzilgan')}</th><th>{t('Скорость ответа, 90 дней', 'Javob tezligi, 90 kun')}</th></tr></thead>
      <tbody>{#each control as s (s.id)}<tr><td><button class="az-link" onclick={() => onregion(s.id)}><b>{s.manager || t('Менеджер не назначен', 'Menejer biriktirilmagan')}</b></button><span class="az-sub">{place(s.name)}</span></td><td class="n">{s.etas}</td><td class="n" class:worse={!!s.late}>{s.late}</td><td class="n" class:worse={!!s.broken}>{s.broken}</td><td>{s.manager ? quick(s.manager) : '—'}</td></tr>{/each}</tbody></table></div>
    {:else}<p class="muted">{t('Нет запросов без ответа и нарушенных обещаний.', 'Kutayotgan yoki va’dasi buzilgan so‘rov yo‘q.')}</p>{/if}
  </section>
{/if}

<section class="card stack">
  <div><h3>{t('Рейтинг региональных менеджеров', 'Region menejerlar reytingi')}</h3><p class="muted small">{t(`1-е место — самый быстрый: за сколько дней закрыта половина заявок, принятых за ${WINDOW} дней (медиана)`, `1-o‘rin — eng tez: ${WINDOW} kunda kelgan arizalarning yarmi necha kunda yopilgani (mediana)`)}</p></div>
  {#if managers.length}<div class="managers">{#each managers as m, i (m.name)}{@const q = queue(m)}
    <div class="mgr" class:good={i === 0} class:bad={i > 0 && i === managers.length - 1}>
      <div class="row"><i>{i + 1}</i><b>{m.name}</b></div>
      <p class="score">{fmt(m.days!)} {t('дн.', 'kun')}<small>{t('медиана закрытия', 'yopilish medianasi')}</small></p>
      <dl><dt>{t(`В среднем открыто, ${PERIOD} дней`, `O‘rtacha ochiq, ${PERIOD} kun`)}</dt><dd>{Math.round(m.openDays / PERIOD)}</dd>
        <dt>{t('Закрывает в день', 'Kuniga yopadi')}</dt><dd>{fmt(m.done / PERIOD)}</dd>
        <dt class="sep">{t('Открыто сегодня', 'Bugun ochiq')}</dt><dd class="sep">{m.open}<small class:worse={q > 0} class:better={q < 0}>{q > 0 ? t('↑ очередь растёт', '↑ navbat o‘syapti') : q < 0 ? t('↓ очередь убывает', '↓ navbat kamayyapti') : t('без изменений', 'barqaror')}</small></dd>
        <dt>{t('Просрочено', 'Muddati o‘tgan')}</dt><dd>{m.overdue}<small>{m.open ? Math.round((100 * m.overdue) / m.open) : 0}% {t('открытых', 'ochiqlardan')}</small></dd>
        <dt>{t('Открытых P0', 'P0 ochiq')}</dt><dd>{m.p0}</dd><dt>{t('Закрыл за 3 дня', '3 kunda yopgani')}</dt><dd>{share(m)}%</dd>
        <dt>{t('Отвечает на запросы', 'So‘rovga javob tezligi')}</dt><dd>{quick(m.name)}</dd></dl>
      <p class="muted small">{m.regions.map(place).join(', ')}</p>
      {#if m.overdue}<button class="btn sm" onclick={() => onlist(m.ids)}>{t('Просроченные заявки', 'Kechikkan arizalar')}</button>{/if}
    </div>{/each}</div>
  {:else}<p class="muted">{t('Пока некого сравнивать: менеджеры не назначены или за неделю мало заявок.', 'Hozircha solishtirib bo‘lmaydi: menejer biriktirilmagan yoki haftada ariza kam.')}</p>{/if}
</section>

<section class="card"><details><summary>{t('Показать таблицей', 'Jadval ko‘rinishi')}</summary><div class="scroll-x"><table class="table"><thead><tr><th>{t('Регион', 'Hudud')}</th><th>{t('Менеджер', 'Menejer')}</th><th class="n">{t('Медиана, дней', 'Mediana, kun')}</th><th class="n">{t('За 3 дня', '3 kunda')}</th><th class="n">{t('Пришло', 'Kelgan')}</th><th class="n">{t('Открыто', 'Ochiq')}</th><th class="n">{t('Просрочено', 'Muddati o‘tgan')}</th><th class="n">{t('Из 100 заявок', '100 arizaga')}</th><th class="n">P0</th><th class="n">{t('Срок', 'Muddat')}</th></tr></thead>
  <tbody>{#each table as s (s.id)}<tr><td>{place(s.name)}</td><td>{s.manager || '—'}</td><td class="n">{s.days === null ? '—' : fmt(s.days)}</td><td class="n">{s.fast} / {s.n}</td><td class="n">{s.total}</td><td class="n">{s.open}</td><td class="n">{s.overdue}</td><td class="n">{fmt(s.total ? (100 * s.overdue) / s.total : 0)}</td><td class="n">{s.p0}</td><td class="n">{term(s.id)}</td></tr>{/each}</tbody></table></div></details></section>
