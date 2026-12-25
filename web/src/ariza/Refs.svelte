<script lang="ts">
  // Регионы и бренды: названия, архив, логотипы. Архивные не показываются на страницах, прежние числа сохраняются.
  import { api } from '../lib/api';
  import ErrorState from '../components/ErrorState.svelte';
  import Filials from './Filials.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import { errText, st, t } from './core.svelte';
  type Kind = 'regions' | 'brands';
  type Row = { id: number | null; name: string; active: boolean; logo?: number | null; saved: string };
  let rows: Record<Kind, Row[]> | null = $state(null), error: unknown = $state(null), msg = $state(''), ok = $state(''), busy = $state(false);
  const ro = $derived(st.cur!.readOnly);
  const sign = (r: { name: string; active: boolean }) => `${r.active}|${r.name.trim()}`;
  /** kind — обновить один список: несохранённые правки в другом остаются. */
  async function load(kind?: Kind) {
    try {
      const d = await api.get('/api/ariza/settings'), of = (k: Kind): Row[] => [...d[k].map((r: any) => ({ ...r, saved: sign(r) })), { id: null, name: '', active: true, saved: 'true|' }];
      rows = { regions: kind === 'brands' && rows ? rows.regions : of('regions'), brands: kind === 'regions' && rows ? rows.brands : of('brands') };
      error = null;
    } catch (e) { if (rows) msg = errText(e); else error = e; }
  }
  let info: any = $state.raw(null);
  const loadInfo = async () => { try { info = await api.get('/api/ariza/imports'); } catch (e) { msg = errText(e); } };
  void load(); void loadInfo();
  async function act(work: () => Promise<unknown>) { busy = true; msg = ''; ok = ''; try { await work(); ok = t('Сохранено', 'Saqlandi'); } catch (e) { msg = e instanceof Error && e.name === 'Picture' ? e.message : errText(e); } finally { busy = false; } }
  const save = (kind: Kind, r: Row) => act(async () => { const b = { name: r.name, active: r.active }; await (r.id ? api.put(`/api/ariza/${kind}/${r.id}`, b) : api.post(`/api/ariza/${kind}`, b)); if (r.id) r.saved = sign(r); else await load(kind); });
  /** Вписываем в 320×160 с сохранением пропорций; PNG не теряет прозрачный фон. */
  async function shrink(file: File): Promise<Blob> {
    const image = await createImageBitmap(file).catch(() => null);
    if (!image) throw Object.assign(new Error(t('Картинка не открывается. Выберите PNG или JPG.', 'Rasm ochilmadi. PNG yoki JPG tanlang.')), { name: 'Picture' });
    const k = Math.min(1, 320 / image.width, 160 / image.height), c = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(image.width * k)), height: Math.max(1, Math.round(image.height * k)) });
    c.getContext('2d')!.drawImage(image, 0, 0, c.width, c.height);
    return new Promise((done) => c.toBlob((b) => done(b!), 'image/png'));
  }
  const logo = (r: Row, file: File | null) => act(async () => {
    if (!file) { await api.del(`/api/ariza/brands/${r.id}/logo`); r.logo = null; return; }
    const form = new FormData(); form.append('file', await shrink(file), 'logo.png');
    r.logo = (await api.upload<{ logo: number }>(`/api/ariza/brands/${r.id}/logo`, form)).logo;
  });
  const TITLE: Record<Kind, () => string> = { regions: () => t('Регионы', 'Hududlar'), brands: () => t('Бренды', 'Brendlar') };
</script>

{#if error}<ErrorState {error} retry={() => load()} />
{:else if !rows}<Skeleton card rows={8} />
{:else}
  <div class="stack">
    {#if msg}<p class="alert" role="alert">{msg}</p>{:else if ok}<p class="alert ok" role="status">{ok}</p>{/if}
    {#each ['regions', 'brands'] as const as kind (kind)}
      <section class="card stack"><h2>{TITLE[kind]()}</h2>
        {#each rows[kind].filter((r) => r.id || !ro) as r (r.id ?? 'new')}
          <form class="az-bar" onsubmit={(e) => { e.preventDefault(); void save(kind, r); }}>
            <input class="az-ref" bind:value={r.name} maxlength="100" required disabled={ro} placeholder={r.id ? '' : kind === 'regions' ? t('Новый регион', 'Yangi hudud') : t('Новый бренд', 'Yangi brend')} aria-label={kind === 'regions' ? t('Название региона', 'Hudud nomi') : t('Название бренда', 'Brend nomi')} />
            <label class="row"><input type="checkbox" bind:checked={r.active} disabled={ro} /> {t('Активен', 'Faol')}</label>
            {#if kind === 'brands' && r.id}
              {#if r.logo}<img class="az-logo" src="/api/ariza/brands/{r.id}/logo?v={r.logo}" alt={r.name} />{/if}
              {#if !ro}<label class="btn sm">{r.logo ? t('Заменить логотип', 'Logotipni almashtirish') : t('Добавить логотип', 'Logotip qo‘shish')}<input type="file" class="sr" accept="image/png,image/jpeg,image/webp" disabled={busy} onchange={(e) => { const f = e.currentTarget.files?.[0]; e.currentTarget.value = ''; if (f) void logo(r, f); }} /></label>
                {#if r.logo}<button type="button" class="btn sm" disabled={busy} onclick={() => logo(r, null)}>{t('Убрать', 'Olib tashlash')}</button>{/if}{/if}
            {/if}
            {#if !ro && sign(r) !== r.saved}<button class="btn sm grad" disabled={busy}>{r.id ? t('Сохранить', 'Saqlash') : t('Добавить', 'Qo‘shish')}</button>{/if}
          </form>
        {/each}
      </section>
    {/each}
    {#if info?.filials.length}<Filials all filials={info.filials} regions={info.regions} canEdit={info.canImport} saved={loadInfo} />{/if}
  </div>
{/if}
