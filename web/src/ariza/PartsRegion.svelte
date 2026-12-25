<script lang="ts">
  // Запчасти региона из карты: открытые заявки и «Списание», где менеджер что-то записал.
  import { api } from '../lib/api';
  import ErrorState from '../components/ErrorState.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import Copy from './Copy.svelte';
  import Group from './Group.svelte';
  import Parts from './Parts.svelte';
  import { CHOICES, partStatus, partTitle, regionName, requests, t } from './core.svelte';
  let { region, brand }: { region: number; brand: string } = $props();
  let rows: any[] | null = $state(null), error: unknown = $state(null), q = $state(''), kind = $state(''), status = $state(''), late = $state(false), p0 = $state(false);
  const load = () => api.get('/api/ariza/requests').then((r) => { rows = r.rows.filter((x: any) => x.region_id === region && x.items.length && (!brand || x.brand === brand)); error = null; }).catch((e) => (error = e));
  load();
  const words = $derived(q.trim().toLowerCase());
  const fits = (i: any) => (!kind || i.kind === kind) && (!status || (i.kind === 'part' && i.status === status));
  // в столбце — только выбранные вид и статус; в окне заявки — всё
  const list = $derived((rows ?? []).filter((r) => r.items.some(fits) && (!words || r.id.includes(words) || r.items.some((i: any) => partTitle(i).toLowerCase().includes(words))) && (!late || r.late > 0) && (!p0 || r.p0)).map((r) => ({ ...r, items: r.items.filter(fits) })));
  const qty = $derived(list.flatMap((r) => r.items).filter((i: any) => i.kind === 'part' && i.status !== 'cancelled').reduce((n: number, i: any) => n + i.qty, 0));
  let open: any = $state(null);
</script>

{#if error}<ErrorState {error} retry={load} />
{:else if !rows}<Skeleton rows={6} />
{:else}
  <div class="stack">
    <div class="az-bar">
      <input type="search" bind:value={q} placeholder={t('Заявка или запчасть', 'ID yoki zapchast nomi')} aria-label={t('Заявка или запчасть', 'ID yoki zapchast nomi')} />
      <select bind:value={kind} aria-label={t('Вид', 'Turi')}><option value="">{t('Запчасти и прошивка', 'Zapchast va proshivka')}</option><option value="part">{t('Только запчасти', 'Faqat zapchast')}</option><option value="firmware">{t('Только прошивка', 'Faqat proshivka')}</option></select>
      <select bind:value={status} aria-label={t('Статус', 'Holat')}><option value="">{t('Все статусы', 'Barcha holatlar')}</option>{#each CHOICES as c (c)}<option value={c}>{partStatus(c)}</option>{/each}</select>
      <button class="chip" class:on={late} aria-pressed={late} onclick={() => (late = !late)}>{t('Просроченные', 'Muddati o‘tgan')}</button><button class="chip" class:on={p0} aria-pressed={p0} onclick={() => (p0 = !p0)}>P0</button>
      {#key list.length}<Copy text={list.map((r) => r.id).join('\n')} label={t('Скопировать ID', 'ID larni nusxalash')} />{/key}
    </div>
    <p><b>{requests(list.length)} · {t(`запчастей: ${qty} шт.`, `${qty} dona zapchast`)}</b></p>
    {#if list.length}<Group g={{ name: list[0].manager || t('Менеджер не назначен', 'Menejer biriktirilmagan'), phone: list[0].managerPhone ?? '', regions: regionName(list[0]), n: list.length, rows: list }} onshow={(r) => (open = rows!.find((x) => x.id === r.id))} changed={load} />
    {:else}<p class="muted">{t('Ничего не найдено', 'Hech narsa topilmadi')}</p>{/if}
  </div>
{/if}
{#if open}{#key open.id}<Parts request={open} onclose={() => (open = null)} />{/key}{/if}
