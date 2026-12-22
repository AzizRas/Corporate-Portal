<script lang="ts">
  // «Поручить»: одна задача сразу нескольким сотрудникам своей команды.
  import { api, ApiError } from '../lib/api';
  import { app } from '../lib/state.svelte';
  import { pt } from './p18n';
  import Modal from '../components/Modal.svelte';
  import Avatar from '../components/Avatar.svelte';
  let { people, onclose, ondone }: { people: any[]; onclose: () => void; ondone: () => void } = $props();
  const T = (ru: string, uz: string) => (app.lang === 'uz' ? uz : ru);
  let ids: number[] = $state([]), q = $state(''), f = $state({ title: '', note: '', due: '' }), err = $state(''), busy = $state(false);
  const list = $derived(people.filter((p) => p.id !== app.user?.id && `${p.name} ${p.position ?? ''}`.toLowerCase().includes(q.trim().toLowerCase())));
  async function send(e: Event) {
    e.preventDefault();
    if (!f.title.trim()) { err = pt('p_task_name'); return; }
    if (!ids.length) { err = T('Выберите хотя бы одного сотрудника', 'Kamida bitta xodimni tanlang'); return; }
    busy = true; err = '';
    try { await api.post('/api/tasks', { user_ids: ids, title: f.title.trim(), note: f.note.trim(), due: f.due || null }); ondone(); }
    catch (x) { err = x instanceof ApiError && x.status === 403 ? pt('p_forbidden') : pt('p_task_err'); } finally { busy = false; }
  }
</script>

<Modal {onclose}>
  <form onsubmit={send}>
    <h2>{T('Новое поручение', 'Yangi topshiriq')}</h2>
    <label class="f">{T('Что сделать', 'Nima qilish kerak')}<input bind:value={f.title} maxlength="200" /></label>
    <label class="f">{T('Подробности', 'Tafsilotlar')}<textarea bind:value={f.note} rows="2"></textarea></label>
    <label class="f">{T('Срок', 'Muddat')}<input type="date" bind:value={f.due} /></label>
    <div class="gt-h"><b>{T('Кому', 'Kimga')}{#if ids.length} · {ids.length}{/if}</b><input type="search" placeholder={T('Имя или должность', 'Ism yoki lavozim')} aria-label={T('Имя или должность', 'Ism yoki lavozim')} bind:value={q} /></div>
    <div class="gt">{#each list as p (p.id)}<label class="chk"><input type="checkbox" value={p.id} bind:group={ids} /><Avatar u={{ id: p.id, name: p.name, avatar_v: p.avatar_v }} size={32} /><span>{p.name}<small class="muted">{p.position ?? ''}</small></span></label>{/each}</div>
    {#if err}<p class="alert">{err}</p>{/if}
    <div class="gt-a"><button type="button" class="btn" onclick={onclose}>{T('Отмена', 'Bekor qilish')}</button><button class="btn grad" disabled={busy}>{T('Поручить', 'Topshiriq berish')}</button></div>
  </form>
</Modal>

<style>
  .gt-h { display: flex; align-items: center; gap: 14px; } .gt-h b { flex: none; }
  .gt { display: grid; gap: 2px; max-height: 240px; margin: 10px 0 14px; overflow-y: auto; }
  .gt label { padding: 7px 8px; border-radius: 10px; } .gt label:hover { background: var(--nav-on); } .gt small { display: block; font-size: 12px; }
  .gt-a { display: flex; justify-content: flex-end; gap: 10px; margin-top: 14px; }
</style>
