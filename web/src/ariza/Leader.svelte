<script lang="ts">
  // «Руководителю» (только администратор): карта, файл бренда из amoCRM и ссылка для просмотра без входа.
  import { onDestroy, type Snippet } from 'svelte';
  import { api } from '../lib/api';
  import { confirmBox } from '../lib/dialog.svelte';
  import { useLive } from '../lib/live.svelte';
  import ErrorState from '../components/ErrorState.svelte';
  import Skeleton from '../components/Skeleton.svelte';
  import Copy from './Copy.svelte';
  import FilePick from './FilePick.svelte';
  import LeaderMap from './LeaderMap.svelte';
  import { leaderLink, type LeaderData } from './leader-core';
  import { errText, t } from './core.svelte';

  let { tabs }: { tabs: Snippet } = $props();
  let data: LeaderData | null = $state.raw(null), error: unknown = $state(null), brand = $state(0), busy = $state(false), msg = $state(''), done = $state('');
  async function load() {
    try { const d = await api.get<LeaderData>('/api/ariza/leader'); data = d; error = null; if (!d.brands.some((b) => b.id === brand)) brand = 0; }
    catch (e) { if (!data) error = e; }
  }
  load();
  let timer: ReturnType<typeof setTimeout> | undefined;
  useLive('ariza', (ev) => { if (ev.type === 'akt' || ev.type === 'eta') return; clearTimeout(timer); timer = setTimeout(load, 800); });
  onDestroy(() => clearTimeout(timer));

  async function upload(file: File) {
    busy = true; msg = done = '';
    try {
      const form = new FormData(); form.append('file', file);
      const r = await api.upload('/api/ariza/leader', form);
      await load();
      // новые заявки видны в кнопке самого бренда
      if (r.incoming !== undefined) { brand = data?.brands.find((b) => b.name === r.brand)?.id ?? brand; done = t(`${r.brand}: загружено новых заявок: ${r.incoming}. Прежние дни остались на месте`, `${r.brand}: ${r.incoming} ta yangi ariza yuklandi. Oldingi kunlar joyida qoldi`); }
      else done = t(`${r.brand} обновлён: в файле ${r.loaded}, открыто ${r.open}. Заявки, которых нет в файле, остались на месте`, `${r.brand} yangilandi: faylda ${r.loaded} ta, ochiq ${r.open} ta. Faylda yo‘q arizalar joyida qoldi`);
    } catch (e) { msg = errText(e); } finally { busy = false; }
  }
  async function renew() {
    if (data!.token && !(await confirmBox(t('Создать новую ссылку? Прежняя сразу перестанет работать.', 'Yangi havola yaratilsinmi? Eskisi shu zahoti ishlamay qoladi.')))) return;
    msg = done = '';
    try { const { token } = await api.post<{ token: string }>('/api/ariza/leader/link'); data = { ...data!, token }; } catch (e) { msg = errText(e); }
  }
</script>

{#snippet head()}
  {@render tabs()}
  <div class="row wrap"><FilePick label={t('Загрузить Excel', 'Excel yuklash')} hint={t('7Tech: файл amoCRM', '7Tech: amoCRM fayli')} {busy} onfile={upload} />
    {#if data?.token}<Copy text={leaderLink(data.token)} label={t('Скопировать ссылку', 'Havolani nusxalash')} /><button type="button" class="btn sm" onclick={renew}>{t('Обновить ссылку', 'Havolani yangilash')}</button>
    {:else if data}<button type="button" class="btn sm" onclick={renew}>{t('Создать ссылку', 'Havola yaratish')}</button>{/if}</div>
  {#if msg}<p class="alert" role="alert">{msg}</p>{/if}{#if done}<p class="alert ok" role="status">{done}</p>{/if}
{/snippet}

{#if error}{@render tabs()}<ErrorState {error} retry={load} />
{:else if !data}{@render tabs()}<Skeleton card rows={10} />
{:else}<LeaderMap {data} bind:brand {head} />{/if}
