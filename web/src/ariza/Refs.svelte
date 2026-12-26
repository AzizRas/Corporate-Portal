<script lang="ts">
  import WideScroll from '../components/WideScroll.svelte';
  // Регионы и бренды: названия, архив, логотипы. Архивные не показываются на страницах, прежние числа сохраняются.
  import { api } from '../lib/api';
  import ErrorState from '../components/ErrorState.svelte';
  import Filials from './Filials.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import { errText, t, toast, viewOnly } from './core.svelte';
  import { enter } from './motion';
  type Kind = 'regions' | 'brands';
  type Row = { id: number | null; name: string; active: boolean; logo?: number | null; saved: string };
  let rows: Record<Kind, Row[]> | null = $state(null), error: unknown = $state(null), msg = $state(''), busy = $state(false);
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
  async function act(work: () => Promise<unknown>) { if (viewOnly()) return; busy = true; msg = ''; try { await work(); toast(t('Сохранено', 'Saqlandi')); } catch (e) { msg = e instanceof Error && e.name === 'Picture' ? e.message : errText(e); } finally { busy = false; } }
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
  <div class="stack" use:enter>
    {#if msg}<p class="alert" role="alert">{msg}</p>{/if}
    {#each ['regions', 'brands'] as const as kind (kind)}
      <section class="card stack"><h2>{TITLE[kind]()}</h2>
        <WideScroll><table class="table az-refs"><thead><tr><th>{kind === 'regions' ? t('Регион', 'Hudud') : t('Бренд', 'Brend')}</th><th>{t('Активен', 'Faol')}</th>{#if kind === 'brands'}<th>{t('Логотип', 'Logotip')}</th>{/if}<th></th></tr></thead>
          <tbody>{#each rows[kind] as r (r.id ?? 'new')}<tr>
            <td><input bind:value={r.name} maxlength="100" placeholder={kind === 'regions' ? t('Название региона', 'Hudud nomi') : r.id ? t('Название бренда', 'Brend nomi') : t('Новый бренд', 'Yangi brend')} aria-label={kind === 'regions' ? t('Название региона', 'Hudud nomi') : t('Название бренда', 'Brend nomi')} onkeydown={(e) => { if (e.key === 'Enter' && r.name.trim()) void save(kind, r); }} /></td>
            <td><input type="checkbox" bind:checked={r.active} aria-label={t('Активен', 'Faol')} /></td>
            {#if kind === 'brands'}<td>{#if r.id}<div class="az-bar">{#if r.logo}<img class="az-logo" src="/api/ariza/brands/{r.id}/logo?v={r.logo}" alt={r.name} />{:else}<small class="muted">{t('нет', 'yo‘q')}</small>{/if}
              <label class="btn sm">{t('Выбрать логотип', 'Logotip tanlash')}<input type="file" class="sr" accept="image/png,image/jpeg,image/webp" disabled={busy} onchange={(e) => { const f = e.currentTarget.files?.[0]; e.currentTarget.value = ''; if (f) void logo(r, f); }} /></label>
              {#if r.logo}<button type="button" class="btn sm" disabled={busy} onclick={() => logo(r, null)}>{t('Убрать', 'Olib tashlash')}</button>{/if}</div>{:else}<small class="muted">{t('сначала добавьте бренд', 'avval brendni qo‘shing')}</small>{/if}</td>{/if}
            <td><button class="btn sm" disabled={busy || !r.name.trim()} onclick={() => save(kind, r)}>{r.id ? t('Сохранить', 'Saqlash') : t('Добавить', 'Qo‘shish')}</button></td>
          </tr>{/each}</tbody></table></WideScroll>
      </section>
    {/each}
    {#if info}<Filials filials={info.filials} regions={info.regions} canEdit={info.canImport} saved={loadInfo} />{/if}
  </div>
{/if}
