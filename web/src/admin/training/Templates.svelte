<script lang="ts">
  // Экран 12 «Новый курс: шаблоны»: начать с готовой программы (копия в черновик) или собрать с нуля.
  import { api, ApiError } from '../../lib/api';
  import Icon from '../../components/Icon.svelte';
  import Modal from '../../components/Modal.svelte';

  let { oncreated, oncancel }: { oncreated: (courseId: number) => void; oncancel: () => void } = $props();
  let list: any[] | null = $state(null), err = $state('');
  api.get('/api/admin/training/builder/templates').then((r) => (list = r.templates)).catch(() => { list = []; err = 'Не удалось загрузить шаблоны'; });

  const plural = (n: number, one: string, few: string, many: string) => {
    const m10 = n % 10, m100 = n % 100;
    return `${n} ${m10 === 1 && m100 !== 11 ? one : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? few : many}`;
  };

  let pick: any = $state(null), title = $state(''), busy = $state(false), mErr = $state('');
  function choose(t: any | null) { pick = t ?? { id: 0 }; title = t ? t.title_ru : ''; mErr = ''; }
  async function create() {
    if (!title.trim()) return;
    busy = true; mErr = '';
    try {
      const r = await api.post('/api/admin/training/builder/courses', { title_ru: title.trim(), ...(pick.id ? { template_id: pick.id } : {}) });
      oncreated(r.course.id);
    } catch (e) { mErr = e instanceof ApiError && e.code === 'template' ? 'Шаблон больше недоступен' : 'Не удалось создать курс'; }
    finally { busy = false; }
  }
</script>

<header class="trt-head">
  <button class="trb-link" onclick={oncancel}>← Все курсы</button>
  <h2>Новый курс</h2>
  <p class="muted">Начните с готовой программы и поменяйте под себя — или соберите с нуля.</p>
</header>
{#if err}<div class="alert">{err}</div>{/if}

{#if !list}<span class="spin"></span>
{:else}
  <div class="trt-grid">
    {#each list as t (t.id)}
      <button class="trt-card" class:rec={t.is_default} onclick={() => choose(t)}>
        <span class="trt-top">
          <span class="tr-i lg c-{t.color ?? 'cyan'}" aria-hidden="true"><Icon name={t.icon ?? 'training'} /></span>
          <b>{t.title_ru}</b>
          {#if t.is_default}<span class="trt-tag on">рекомендуем</span>{/if}
        </span>
        {#if t.descr_ru}<span class="trt-d">{t.descr_ru}</span>{/if}
        <span class="trt-tags">
          {#if t.days}<span class="trt-tag">{plural(t.days, 'день', 'дня', 'дней')}</span>{/if}
          <span class="trt-tag">{plural(t.lessons, 'урок', 'урока', 'уроков')}</span>
          {#if t.questions}<span class="trt-tag">{plural(t.questions, 'вопрос', 'вопроса', 'вопросов')}</span>{/if}
        </span>
        {#if t.is_default}<small class="muted">программа стажёра компании</small>{:else if t.author}<small class="muted">шаблон · {t.author}</small>{/if}
      </button>
    {/each}
    <button class="trt-card new" onclick={() => choose(null)}>
      <span class="trt-plus" aria-hidden="true">+</span>
      <b>С нуля</b><span class="muted">пустой курс</span>
    </button>
  </div>
  <div class="trt-note">
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 4H5v16h14V4h-3M8 4h8v3H8z"></path></svg>
    <span>Шаблон копируется в черновик — исходник не меняется. Свой готовый курс тоже можно сохранить как шаблон для других отделов: шаг «Публикация» → «Сохранить как шаблон».</span>
  </div>
{/if}

{#if pick}
  <Modal onclose={() => (pick = null)}>
    <h2>{pick.id ? `Новый курс из шаблона` : 'Новый курс с нуля'}</h2>
    {#if pick.id}<p class="muted small">Скопируются все уроки, тесты, фото и файлы «{pick.title_ru}». «Для кого» и срок настроите заново.</p>{/if}
    <label class="f">Название (RU)<input bind:value={title} /></label>
    <p class="muted xs">Курс создастся черновиком — его никто не увидит до публикации.</p>
    {#if mErr}<div class="alert">{mErr}</div>{/if}
    <div class="tra-modal-foot"><button class="btn" onclick={() => (pick = null)}>Отмена</button>
      <button class="btn grad" disabled={busy || !title.trim()} onclick={create}>{busy ? (pick.id ? 'Копирую…' : 'Создаю…') : 'Создать и продолжить'}</button></div>
  </Modal>
{/if}
