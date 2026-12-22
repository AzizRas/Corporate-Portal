<script lang="ts">
  // «Названия должностей»: какие названия в ходу, где вероятна опечатка или не та ступень, и исправление сразу у всех.
  import { api } from '../lib/api';
  import { app } from '../lib/state.svelte';
  import { friendlyError } from '../lib/errors';
  import Modal from '../components/Modal.svelte';
  import { countNames, posKey, positionIndex, type PosCode } from '../lib/positions';
  let { users, catalog, onclose, onchange }: { users: any[]; catalog: PosCode[]; onclose: () => void; onchange: () => Promise<unknown> } = $props();
  const uz = $derived(app.lang === 'uz');
  const t = (ru: string, z: string) => (uz ? z : ru);
  const people = $derived(users.filter((u) => !u.is_system && posKey(u.position)));
  const idx = $derived(positionIndex(countNames(people.filter((u) => u.active)), catalog));
  const codeName = (c: string | null) => { const p = catalog.find((x) => x.code === c); return p ? (uz ? p.uz : p.ru) : '—'; };
  interface R { key: string; label: string; n: number; gone: number; codes: string[]; fix: string | null; code: string | null }
  const rows = $derived.by(() => {
    const m = new Map<string, any[]>();
    for (const u of people) m.set(posKey(u.position), [...(m.get(posKey(u.position)) ?? []), u]);
    return [...m].map(([key, us]): R => {
      // разные написания одного названия: исправление — к принятому
      const spell = [...new Set(us.map((u) => u.position as string))], fix = spell.map((s) => idx.suggest(s)).find(Boolean) ?? null;
      const codes = [...new Set<string>(us.map((u) => u.position_code))], want = idx.code(fix ?? key);
      return { key, label: spell[0], n: us.filter((u) => u.active).length, gone: us.filter((u) => !u.active).length, codes, fix, code: want && codes.some((c) => c !== want) ? want : null };
    }).sort((a, b) => Number(!!(b.fix || b.code)) - Number(!!(a.fix || a.code)) || b.n - a.n || a.label.localeCompare(b.label, 'ru'));
  });
  let ed: null | { key: string; from: string; to: string; code: string; total: number } = $state(null), busy = $state(false), err = $state(''), done = $state('');
  function edit(r: R) { err = done = ''; const to = r.fix ?? r.label; ed = { key: r.key, from: r.label, to, code: idx.code(to) ?? '', total: r.n + r.gone }; }
  function retype() { if (ed) ed.code = idx.code(ed.to) ?? ''; }
  async function save(e: SubmitEvent) {
    e.preventDefault(); if (!ed || busy) return;
    busy = true; err = '';
    try {
      const r = await api.post('/api/admin/positions/rename', { from: ed.from, to: ed.to, code: ed.code || null });
      done = t(`Готово. Изменено сотрудников: ${r.users}, курсов: ${r.courses}.`, `Tayyor. O‘zgartirildi — xodimlar: ${r.users}, kurslar: ${r.courses}.`);
      ed = null; await onchange();
    } catch (x) { err = friendlyError(x, app.lang); } finally { busy = false; }
  }
</script>

<Modal {onclose} wide>
  <h2>{t('Названия должностей', 'Lavozim nomlari')}</h2>
  <p class="muted small">{t('Исправление применяется сразу ко всем с этим названием, в том числе уволенным, и к курсам, назначенным по должности.', 'Tuzatish shu nomdagi barcha xodimlarga, jumladan bo‘shatilganlarga, va lavozim bo‘yicha tayinlangan kurslarga birdan qo‘llanadi.')}</p>
  {#if done}<div class="alert ok" role="status">{done}</div>{/if}
  <ul class="pn">
    {#each rows as r (r.key)}
      <li>
        <div class="pn-row"><span class="pn-t"><b>{r.label}</b> <span class="muted xs">{r.n}{#if r.gone}&nbsp;+ {r.gone} {t('уволено', 'bo‘shatilgan')}{/if} · {r.codes.map(codeName).join(', ')}</span>
          {#if r.fix}<span class="pn-w xs">{t('Возможно', 'Ehtimol')}: «{r.fix}»</span>{/if}{#if r.code}<span class="pn-w xs">{t('Ступень должна быть', 'Daraja shunday bo‘lishi kerak')}: {codeName(r.code)}</span>{/if}</span>
          {#if ed?.key !== r.key}<button type="button" class="btn sm" onclick={() => edit(r)}>{r.fix || r.code ? t('Исправить…', 'Tuzatish…') : t('Изменить…', 'O‘zgartirish…')}</button>{/if}</div>
        {#if ed?.key === r.key}
          <form class="pn-ed" onsubmit={save}>
            <label class="f">{t('Новое название', 'Yangi nom')}<input bind:value={ed.to} list="pn-names" maxlength="120" required oninput={retype} /></label>
            <label class="f">{t('Ступень', 'Daraja')}<select bind:value={ed.code}><option value="">{t('не менять', 'o‘zgartirilmasin')}</option>{#each catalog as p (p.code)}<option value={p.code}>{uz ? p.uz : p.ru}</option>{/each}</select></label>
            {#if err}<div class="alert" role="alert">{err}</div>{/if}
            <div class="row"><button type="button" class="btn" disabled={busy} onclick={() => (ed = null)}>{t('Отмена', 'Bekor qilish')}</button><button class="btn grad" disabled={busy || !ed.to.trim()}>{t(`Применить (${ed.total})`, `Qo‘llash (${ed.total})`)}</button></div>
          </form>
        {/if}
      </li>
    {/each}
  </ul>
  <datalist id="pn-names">{#each idx.options as o (o)}<option value={o}></option>{/each}</datalist>
  <div class="row"><span class="sp"></span><button type="button" class="btn" onclick={onclose}>{t('Закрыть', 'Yopish')}</button></div>
</Modal>

<style>
  .pn { list-style: none; margin: var(--sp-3) 0; padding: 0; }
  .pn li { padding: var(--sp-2) 0; border-bottom: 1px solid var(--border); }
  .pn-row { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-3); }
  .pn-t { min-width: 0; overflow-wrap: anywhere; } .pn-w { display: block; color: var(--warning); }
  .pn-ed { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: var(--sp-3); align-items: end; margin-top: var(--sp-2); }
</style>
