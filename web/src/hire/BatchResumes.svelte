<script lang="ts">
  import { api, ApiError } from '../lib/api';
  import { app } from '../lib/state.svelte';
  import { errText, fullName, hs, ht } from './store.svelte';

  type Item = {
    file: File; state: 'pending' | 'done' | 'review' | 'failed'; message: string;
    fields: Record<string, any> | null; text: string; duplicates: any[]; applicantId: number; uploaded: boolean;
  };
  let { vacancyId, onbusy, onadded, onfinish }: { vacancyId: number; onbusy: (busy: boolean) => void; onadded: () => void; onfinish: () => void } = $props();
  const tr = (uz: string, ru: string) => app.lang === 'uz' ? uz : ru;
  let items = $state<Item[]>([]), busy = $state(false), done = $state(false);
  let source = $state<number | null>(null), dragging = $state(false), error = $state('');
  const added = $derived(items.filter(item => item.state === 'done').length);

  function pick(files: FileList | null | undefined) {
    if (busy || done) return;
    const selected = Array.from(files ?? []);
    error = selected.length > 20 ? tr('Bir martada 20 tagacha fayl tanlang.', 'Выберите до 20 файлов за раз.') : '';
    items = selected.length > 20 ? [] : selected.map(file => ({ file, state:'pending', message:'', fields:null, text:'', duplicates:[], applicantId:0, uploaded:false }));
  }
  async function save(item: Item, reviewed = false, existingId = 0) {
    try {
      if (item.file.size > 5 * 1024 * 1024) {
        item.state = 'failed'; item.message = ht('iTooBig'); return;
      }
      if (!item.fields) {
        const form = new FormData(); form.append('file', item.file);
        const imported = await api.upload('/api/hire/import', form);
        const fields = imported.fields ?? {};
        item.fields = { ...fields, first_name: fields.first_name ?? '', last_name: fields.last_name ?? '', phone: fields.phone ?? '', email: fields.email ?? '' };
        item.text = imported.text || '';
        item.duplicates = imported.duplicates ?? [];
      }
      const fields = item.fields!;
      if (!existingId && !item.applicantId && (!fields.first_name.trim() || (!reviewed && (item.duplicates.length || (!fields.phone && !fields.email))))) {
        item.state = 'review';
        item.message = item.duplicates.length ? ht('hDupes') : tr('Ism yoki aloqa ma’lumotini tekshiring.', 'Проверьте имя или контактные данные.');
        return;
      }
      if (!existingId && !item.applicantId) {
        const created = await api.post('/api/hire/applicants', {
          first_name: fields.first_name, last_name: fields.last_name, middle_name: fields.middle_name,
          phone: fields.phone, email: fields.email, position: fields.position, company: fields.company,
          birthday: fields.birthday || null, salary_expect: fields.salary_expect ?? null, source_id: source,
          resume_text: item.text, force: reviewed && item.duplicates.length > 0,
        });
        item.applicantId = created.applicant.id;
      }
      if (!existingId && !item.uploaded) {
        const form = new FormData(); form.append('file', item.file);
        await api.upload('/api/hire/applicants/' + item.applicantId + '/resume', form);
        item.uploaded = true;
      }
      try {
        await api.post('/api/hire/vacancies/' + vacancyId + '/applicants', { applicant_id: existingId || item.applicantId });
        item.message = tr('Vakansiyaga qo‘shildi', 'Добавлен в вакансию');
      } catch (e) {
        if (!(e instanceof ApiError && e.code === 'already')) throw e;
        item.message = tr('Vakansiyada allaqachon bor', 'Уже в этой вакансии');
      }
      item.state = 'done';
      onadded();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'duplicates') {
        item.duplicates = e.body.duplicates;
        item.state = 'review';
        item.message = ht('hDupes');
      } else {
        item.state = 'failed';
        item.message = e instanceof ApiError && e.code === 'bad_type' ? ht('iBadType')
          : e instanceof ApiError && e.code === 'do_not_contact' ? tr('Qayta murojaat qilish taqiqlangan.', 'Установлен запрет на связь.')
          : errText(e);
      }
    }
  }

  async function run(item?: Item, reviewed = false, existingId = 0) {
    if (busy) return;
    busy = true;
    onbusy(true);
    try {
      if (item) await save(item, reviewed, existingId);
      else for (const entry of items) await save(entry);
    } finally {
      done = true;
      busy = false;
      onbusy(false);
    }
  }
</script>

<section class="stack">
  {#if !done}
    <p class="muted">{tr('Bir martada 20 tagacha fayl, har biri 5 MB gacha.', 'До 20 файлов за раз, до 5 МБ на файл.')}</p>
    <label class="f">{ht('hSource')}<select bind:value={source} disabled={busy}><option value={null}>{ht('hNone')}</option>{#each hs.meta?.sources.filter(s => s.active) ?? [] as s}<option value={s.id}>{s.name}</option>{/each}</select></label>
    <label class="drop" class:dragging ondragover={e => { e.preventDefault(); dragging = true; }} ondragleave={() => dragging = false} ondrop={e => { e.preventDefault(); dragging = false; pick(e.dataTransfer?.files); }}>
      <input type="file" multiple accept=".pdf,.doc,.docx,.odt,.rtf,.txt,.png,.jpg,.jpeg" class="sr" disabled={busy} onchange={e => pick(e.currentTarget.files)} />
      {tr('Rezyumelarni tashlang yoki tanlang', 'Перетащите или выберите резюме')}
    </label>
    {#if error}<p class="alert" role="alert">{error}</p>{/if}
  {:else}
    <p role="status">{added} {tr('ta tayyor', 'готово')} · {items.length - added} {tr('ta tekshirish kerak', 'нужно проверить')}</p>
  {/if}
  <div class="file-list">
    {#each items as item, index (index)}
      <section class="item">
        <strong>{item.file.name}</strong>
        {#if item.message}<small class="muted">{item.message}</small>{/if}
        {#if done && item.state === 'review' && item.fields}
          {#each item.duplicates as d (d.id)}
            <div class="row"><span>{fullName(d)}</span>{#if !d.do_not_contact}<button class="btn sm" disabled={busy} onclick={() => run(item,true,d.id)}>{tr('Bazadagi nomzodni qo‘shish', 'Добавить из базы')}</button>{/if}</div>
          {/each}
          <form class="stack" onsubmit={e => { e.preventDefault(); void run(item,true); }}>
            <div class="row wrap">
              <label class="f">{ht('hFirst')}<input bind:value={item.fields.first_name} required maxlength="80" disabled={busy} /></label>
              <label class="f">{ht('hLast')}<input bind:value={item.fields.last_name} maxlength="80" disabled={busy} /></label>
              <label class="f">{ht('hPhone')}<input type="tel" bind:value={item.fields.phone} disabled={busy} /></label>
              <label class="f">Email<input type="email" bind:value={item.fields.email} disabled={busy} /></label>
            </div>
            <div><button class="btn sm" disabled={busy}>{item.duplicates.length ? tr('Alohida nomzod qo‘shish', 'Добавить отдельного кандидата') : tr('Tekshirdim, qo‘shish', 'Проверено, добавить')}</button></div>
          </form>
        {:else if done && item.state === 'failed'}
          <div><button class="btn sm" disabled={busy} onclick={() => run(item)}>{tr('Qayta urinish', 'Повторить')}</button></div>
        {/if}
      </section>
    {/each}
  </div>
  {#if done}<button class="btn grad" disabled={busy} onclick={onfinish}>{tr('Tayyor', 'Готово')}</button>
  {:else}<button class="btn grad" disabled={busy || !items.length} onclick={() => run()}>{busy ? tr('Yuklanmoqda…', 'Загрузка…') : tr('Vakansiyaga yuklash', 'Загрузить в вакансию')}</button>{/if}
</section>

<style>
  .drop { display: block; padding: 1.75rem 1rem; border: 1px dashed var(--border); border-radius: .8rem; text-align: center; cursor: pointer; }
  .drop:focus-within, .dragging { border-color: var(--accent); background: var(--card-2); }
  .file-list { max-height: 45vh; overflow: auto; }
  .item { display: grid; gap: .45rem; padding: .65rem .25rem; border-bottom: 1px solid var(--border); overflow-wrap: anywhere; }
</style>
