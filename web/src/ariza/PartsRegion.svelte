<script lang="ts">
  // Запчасти региона из карты: открытые заявки и «Списание», где менеджер что-то записал.
  import { api } from '../lib/api';
  import ErrorState from '../components/ErrorState.svelte';
  import EmptyState from '../components/EmptyState.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import Copy from './Copy.svelte';
  import { CHOICES, dmy, partStatus, partTitle, t } from './core.svelte';
  let { region, brand }: { region: number; brand: string } = $props();
  let rows: any[] | null = $state(null), error: unknown = $state(null), q = $state(''), kind = $state(''), status = $state(''), late = $state(false), p0 = $state(false);
  const load = () => api.get('/api/ariza/requests').then((r) => { rows = r.rows.filter((x: any) => x.region_id === region && x.items.length && (!brand || x.brand === brand)); error = null; }).catch((e) => (error = e));
  load();
  const words = $derived(q.trim().toLowerCase());
  const list = $derived((rows ?? []).filter((r) => (!words || r.id.includes(words) || r.items.some((i: any) => i.name.toLowerCase().includes(words))) && (!late || r.late > 0) && (!p0 || r.p0)
    && ((!kind && !status) || r.items.some((i: any) => (!kind || i.kind === kind) && (!status || (i.kind === 'part' && i.status === status))))));
</script>

{#if error}<ErrorState {error} retry={load} />
{:else if !rows}<Skeleton rows={6} />
{:else}
  <div class="stack">
    <div class="az-bar">
      <input type="search" bind:value={q} placeholder={t('Заявка или запчасть', 'ID yoki zapchast nomi')} aria-label={t('Заявка или запчасть', 'ID yoki zapchast nomi')} />
      <select bind:value={kind} aria-label={t('Вид', 'Turi')}><option value="">{t('Запчасти и прошивка', 'Zapchast va proshivka')}</option><option value="part">{t('Только запчасти', 'Faqat zapchast')}</option><option value="firmware">{t('Только прошивка', 'Faqat proshivka')}</option></select>
      <select bind:value={status} aria-label={t('Статус', 'Holat')}><option value="">{t('Все статусы', 'Barcha holatlar')}</option>{#each CHOICES as c (c)}<option value={c}>{partStatus(c)}</option>{/each}</select>
      <button class="chip" class:on={late} aria-pressed={late} onclick={() => (late = !late)}>{t('Срок прошёл', 'Muddati o‘tgan')}</button><button class="chip" class:on={p0} aria-pressed={p0} onclick={() => (p0 = !p0)}>P0</button>
      {#key list.length}<Copy text={list.map((r) => r.id).join('\n')} label={t('Скопировать ID', 'ID larni nusxalash')} />{/key}
    </div>
    <p class="muted">{t('Заявок', 'Arizalar')}: {list.length}</p>
    {#each list as r (r.id)}
      <div class="az-part"><div class="row wrap"><Copy text={r.id} />{#if r.p0}<span class="az-pill bad">P0</span>{/if}<span class="az-pill">{r.status}</span>{#if r.late > 0 && !r.written}<span class="az-pill bad">{r.late} {t('дн.', 'kun')}</span>{/if}<span class="az-sub">{r.filial} · {[r.brand, r.product, r.model].filter(Boolean).join(' · ')} · {t('принята', 'qabul')} {dmy(r.received)}</span></div>
        {#each r.items as i, n (n)}<div><b>{partTitle(i)}</b>{#if i.kind === 'part'}&nbsp;<span class="az-pill">{partStatus(i.status)}</span>{/if}{#if i.reason}<span class="az-sub">{i.reason}</span>{/if}{#if i.url}<a class="az-sub" href={i.url} target="_blank" rel="noopener noreferrer">{i.url}</a>{/if}</div>{/each}</div>
    {:else}<EmptyState title={t('Ничего не найдено', 'Hech narsa topilmadi')} hint={t('Измените фильтры.', 'Filtrlarni o‘zgartiring.')} />{/each}
  </div>
{/if}
