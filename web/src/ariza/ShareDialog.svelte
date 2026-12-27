<script lang="ts">
  // «Поделиться»: живая карточка заявки уходит человеку или в чат, комментарий по желанию.
  import { api, ApiError } from '../lib/api';
  import { app } from '../lib/state.svelte';
  import { initials } from '../lib/format';
  import Avatar from '../components/Avatar.svelte';
  import Icon from '../components/Icon.svelte';
  import Modal from '../components/Modal.svelte';
  import { t, toast } from './core.svelte';
  let { id, onclose }: { id: string; onclose: () => void } = $props();
  type To = { key: string; name: string; sub: string; channel?: string; user?: any };
  let chats: any[] = $state([]), people: any[] = $state([]), q = $state(''), text = $state(''), to: To | null = $state(null), msg = $state(''), busy = $state(false), ready = $state(false);
  Promise.all([api.get('/api/chat/channels'), api.get('/api/people')]).then(([c, p]) => { chats = c.channels; people = p.people; }).catch(() => (msg = t('Не удалось загрузить список', 'Ro‘yxatni yuklab bo‘lmadi'))).finally(() => (ready = true));
  const ts = (c: any) => (c.last_at ? Date.parse(c.last_at) : 0);
  const canPost = (c: any) => !c.archived && (c.kind !== 'channel' || c.role === 'owner' || c.role === 'admin') && !(c.kind === 'dm' && c.peer && !c.peer.active);
  const all = $derived.by((): To[] => {
    const rows = chats.filter(canPost).sort((a, b) => ts(b) - ts(a)), dm = new Set(rows.map((c) => c.peer?.id).filter(Boolean));
    return [...rows.map((c) => ({ key: c.id, channel: c.id, name: (app.lang === 'uz' ? c.name_uz : c.name_ru) || c.name_ru, sub: c.kind === 'dm' ? t('личный чат', 'shaxsiy chat') : t('чат', 'chat'), user: c.kind === 'dm' ? c.peer : null })),
      ...people.filter((p) => p.id !== app.user!.id && !dm.has(p.id)).map((p) => ({ key: `u${p.id}`, name: p.name, sub: p.position ?? '', user: p }))];
  });
  const list = $derived(all.filter((x) => !q.trim() || x.name.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 60));
  async function send() {
    if (!to) return;
    busy = true; msg = '';
    try {
      const channel = to.channel ?? (await api.post('/api/chat/dm', { user_id: to.user.id })).channel;
      await api.post(`/api/chat/${encodeURIComponent(channel)}`, { ariza: id, body: text });
      toast(t(`Отправлено: ${to.name}`, `Yuborildi: ${to.name}`)); onclose();
    } catch (e) { msg = e instanceof ApiError && e.status === 403 ? t('В этот чат вы писать не можете', 'Bu chatga yoza olmaysiz') : t('Не отправилось. Попробуйте ещё раз.', 'Yuborilmadi. Qayta urinib ko‘ring.'); } finally { busy = false; }
  }
</script>

<Modal {onclose}>
  <div class="stack">
    <h2>{t(`Поделиться заявкой ${id}`, `Ariza ${id}ni ulashish`)}</h2>
    <input type="search" bind:value={q} placeholder={t('Человек или чат', 'Odam yoki chat')} aria-label={t('Кому', 'Kimga')} />
    <div class="to" role="radiogroup" aria-label={t('Кому', 'Kimga')}>
      {#each list as x (x.key)}<button type="button" role="radio" aria-checked={to?.key === x.key} class:on={to?.key === x.key} onclick={() => (to = x)}>
        {#if x.user}<Avatar u={{ id: x.user.id, name: x.name, avatar_v: x.user.avatar_v }} size={34} />{:else}<span class="ph">{initials(x.name)}</span>{/if}
        <span class="nm"><b>{x.name}</b><small>{x.sub}</small></span>{#if to?.key === x.key}<Icon name="check" inline />{/if}</button>
      {:else}<p class="muted">{ready ? t('Никого не нашли', 'Hech kim topilmadi') : t('Загружаем…', 'Yuklanmoqda…')}</p>{/each}
    </div>
    <input bind:value={text} maxlength="500" placeholder={t('Комментарий, если нужен', 'Izoh, kerak bo‘lsa')} aria-label={t('Комментарий', 'Izoh')} />
    <p class="muted small">{t('Кто не работает с заявками, увидит только короткую карточку: статус и срок.', 'Arizalar bilan ishlamaydiganlar faqat qisqa kartani ko‘radi: holati va muddati.')}</p>
    {#if msg}<p class="alert" role="alert">{msg}</p>{/if}
    <div class="row"><button type="button" class="btn" onclick={onclose}>{t('Отмена', 'Bekor qilish')}</button><button type="button" class="btn grad" disabled={busy || !to} onclick={send}>{t('Отправить', 'Yuborish')}</button></div>
  </div>
</Modal>

<style>
  .to { max-height: 300px; overflow-y: auto; display: flex; flex-direction: column; gap: 2px; }
  .to button { display: flex; align-items: center; gap: 10px; padding: 6px 8px; border: 1px solid transparent; border-radius: 12px; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
  .to button:hover { background: var(--card-2); } .to .on { border-color: var(--accent); background: var(--card-2); }
  .nm { flex: 1; min-width: 0; display: flex; flex-direction: column; } .nm b, .nm small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .nm small { color: var(--muted); font-size: 12.5px; }
  .ph { flex: none; display: grid; place-items: center; width: 34px; height: 34px; border-radius: 50%; background: var(--grad); color: var(--grad-ink); font-weight: 700; font-size: 13px; }
</style>
