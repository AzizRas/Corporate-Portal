<script lang="ts">
  // Администратор: чей внутренний номер АТС. Один список и одна кнопка «Сохранить»; отправляются только изменённые строки.
  import { api } from '../lib/api';
  import { confirmBox } from '../lib/dialog.svelte';
  import { suggestLogins, type Login } from './rating-core';
  import { errText, t, viewOnly } from './core.svelte';
  let { noPbx, onsaved }: { noPbx: string; onsaved: () => void } = $props();

  type Body = { brand: string; ext: string; name: string; userId: number | null; since: string; till: string };
  type Row = Body & { key: string; id: number | null; hint: boolean; saved: string };
  let teams: { brand: string; name: string }[] = $state.raw([]), users: Login[] = $state.raw([]), rows: Row[] = $state([]), ready = $state(false), busy = $state(false), msg = $state(''), ok = $state('');
  const empty = (): Body => ({ brand: teams[0]?.brand ?? '', ext: '', name: '', userId: null, since: '', till: '' });
  let extra: Body = $state({ brand: '', ext: '', name: '', userId: null, since: '', till: '' });
  const teamOf = (b: string) => teams.find((x) => x.brand === b)?.name ?? b;
  const body = (r: Body): Body => ({ brand: r.brand, ext: r.ext.trim(), name: r.name.trim(), userId: r.userId, since: r.since ?? '', till: r.till ?? '' });

  async function load() {
    try {
      const d = await api.get('/api/ariza/operators');
      teams = d.teams; users = d.users;
      // закреплённые записи и номера без имени — одним списком
      const list = [...d.operators, ...d.free.map((f: any) => ({ id: null, brand: f.brand, ext: f.ext, name: '', userId: null, since: '', till: '' }))]
        .map((o: any) => ({ id: o.id, brand: o.brand, ext: o.ext, name: o.name, userId: o.userId, since: o.since === '2000-01-01' ? '' : o.since ?? '', till: o.till ?? '' }))
        .sort((a, b) => teamOf(a.brand).localeCompare(teamOf(b.brand)) || a.ext.localeCompare(b.ext));
      const open = list.filter((o) => !o.till), found = suggestLogins(open, users), hints = new Map(open.map((o, i) => [o, found[i]]));
      rows = list.map((o, i) => { const hint = hints.get(o) ?? null; return { ...o, key: o.id ? `o${o.id}` : `f${i}${o.brand}${o.ext}`, hint: hint !== null, userId: o.userId ?? hint, saved: JSON.stringify(body(o)) }; });
      extra = empty(); ready = true;
    } catch (e) { msg = errText(e); }
  }
  void load();
  const named = (r: Body) => { const u = users.find((x) => x.id === r.userId); if (u && !r.name.trim()) r.name = u.name; };

  async function save(e: SubmitEvent) {
    e.preventDefault(); msg = ''; ok = '';
    if (viewOnly()) return;
    const changed = [...rows.filter((r) => (r.id ? JSON.stringify(body(r)) !== r.saved : r.name.trim())).map((r) => ({ id: r.id, body: body(r) })), ...(extra.name.trim() && extra.ext.trim() ? [{ id: null, body: body(extra) }] : [])];
    if (!changed.length) { ok = t('Изменений нет', 'O‘zgarish yo‘q'); return; }
    busy = true;
    let done = 0;
    try {
      for (const c of changed) { await (c.id ? api.put(`/api/ariza/operators/${c.id}`, c.body) : api.post('/api/ariza/operators', c.body)); done++; }
      await load(); ok = t(`Сохранено: ${done}`, `Saqlandi: ${done} ta`);
    } catch (e) { msg = errText(e); }
    busy = false; onsaved();
  }
  async function remove(id: number) {
    if (viewOnly()) return;
    if (!(await confirmBox(t('Удалить запись оператора? Номер уйдёт из рейтинга.', 'Operator yozuvi o‘chirilsinmi? Raqam reytingdan chiqadi.')))) return;
    msg = ''; ok = '';
    try { await api.del(`/api/ariza/operators/${id}`); await load(); onsaved(); } catch (e) { msg = errText(e); }
  }
</script>

{#snippet dates(r: Body)}<label>{t('с', 'dan')} <input type="date" data-range="from" bind:value={r.since} /></label><label>{t('по', 'gacha')} <input type="date" data-range="to" bind:value={r.till} /></label>{/snippet}
{#snippet person(r: Body)}<select bind:value={r.userId} onchange={() => named(r)} aria-label={t('Сотрудник', 'Xodim')}><option value={null}>{t('— выберите сотрудника —', '— xodimni tanlang —')}</option>{#each users as u (u.id)}<option value={u.id}>{u.name}</option>{/each}</select>{/snippet}

<section class="card op-edit">
  <div class="op-head"><h3>{t('Закрепить операторов', 'Operatorlarni biriktirish')}</h3>{#if teams.length}<small class="muted">{t('Сотрудник предлагается по имени. Проверьте и нажмите «Сохранить»', 'Xodim ismga qarab taklif qilinadi. Tekshirib, «Saqlash»ni bosing')}</small>{/if}</div>
  {#if ready && !teams.length}<p class="muted">{noPbx}</p>
  {:else if ready}
    <form onsubmit={save}>
      {#each [...new Set(rows.map((r) => r.brand))] as b (b)}<h4>{teamOf(b)}</h4>
        {#each rows as r (r.key)}{#if r.brand === b}<div class="op-row" class:hint={r.hint}>
          <b>{r.ext}</b><input bind:value={r.name} maxlength="80" placeholder={t('Введите имя', 'Ism kiriting')} aria-label={t('Имя', 'Ism')} />{@render person(r)}<small>{r.hint ? t('предложено', 'taklif') : ''}</small>
          {#if r.id}<details><summary>{t('Ещё', 'Ko‘proq')}</summary>{@render dates(r)}<button type="button" class="btn sm danger" onclick={() => remove(r.id!)}>{t('Удалить', 'O‘chirish')}</button></details>{:else}<details><summary>{t('Ещё', 'Ko‘proq')}</summary>{@render dates(r)}</details>{/if}
        </div>{/if}{/each}{/each}
      <details class="op-new"><summary>{t('Добавить другой номер', 'Boshqa raqam qo‘shish')}</summary><div class="op-row">
        <select bind:value={extra.brand} aria-label={t('Команда', 'Jamoa')}>{#each teams as x (x.brand)}<option value={x.brand}>{x.name}</option>{/each}</select>
        <input class="ext" bind:value={extra.ext} inputmode="numeric" placeholder={t('Номер', 'Raqam')} aria-label={t('Внутренний номер', 'Ichki raqam')} /><input bind:value={extra.name} maxlength="80" placeholder={t('Введите имя', 'Ism kiriting')} aria-label={t('Имя', 'Ism')} />{@render person(extra)}{@render dates(extra)}</div>
        <p class="muted small">{t('Номер раньше был у другого? Поставьте ему дату «по», а здесь укажите «с» — следующий день.', 'Raqam avval boshqa odamda bo‘lganmi? Unga «gacha» sanasini qo‘ying, bu yerda «dan»ga keyingi kunni yozing.')}</p></details>
      <button class="btn grad" disabled={busy}>{t('Сохранить', 'Saqlash')}</button>
    </form>
  {/if}
  {#if msg}<p class="alert" role="alert">{msg}</p>{:else if ok}<p class="alert ok" role="status">{ok}</p>{/if}
</section>
