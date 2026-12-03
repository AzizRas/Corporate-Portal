<script lang="ts">
  import { api, ApiError } from '../lib/api';
  import { confirmBox } from '../lib/dialog.svelte';
  import { app } from '../lib/state.svelte';
  import Modal from '../components/Modal.svelte';
  import { hs, toast, errText, ht, fullName, EXTRA_KINDS, extraLabel } from './store.svelte';

  // vacancyId = 0: кандидат создаётся в общей базе, без вакансии
  let { vacancyId = 0, onclose, ondone }: { vacancyId?: number; onclose: () => void; ondone: (applicantId?: number) => void } = $props();
  let tab = $state<'file' | 'batch' | 'new' | 'base'>('file'), q = $state(''), found: any[] = $state([]), dupes: any[] = $state([]), err = $state(''), busy = $state(false), force = $state(false);
  let f = $state({ first_name: '', last_name: '', middle_name: '', phone: '', email: '', position: '', company: '', birthday: '', salary_expect: '' as string | number, source_id: '' });
  let file: File | null = $state(null), reading = $state(false), imp: any = $state(null), drag = $state(false), attach = $state(true), pendingApplicantId = $state(0);
  let batchFiles: File[] = $state([]), batchBusy = $state(false), batchDone = $state(false), batchSource = $state(''), batchResults: { name: string; ok: boolean; message: string }[] = $state([]);
  let tm: ReturnType<typeof setTimeout>;
  // куски текста из файла: что узнали сами и что осталось; рекрутер выбирает, куда каждый положить
  let chunks: { text: string; target: string; auto: boolean }[] = $state([]);
  const FIELDS = ['first_name', 'last_name', 'middle_name', 'position', 'company'] as const;
  const fieldLabel = (k: string) => ht(({ first_name: 'hFirst', last_name: 'hLast', middle_name: 'hMiddle', position: 'hPosition', company: 'hCompany' } as Record<string, string>)[k]);
  const assign = (c: { text: string; target: string; auto: boolean }, t: string) => { c.target = t; if ((FIELDS as readonly string[]).includes(t)) (f as any)[t] = c.text; };
  const picked = $derived(chunks.filter((c) => c.target).length);
  const known = $derived(chunks.filter((c) => c.auto));
  const rest = $derived(chunks.filter((c) => !c.auto));

  async function search() { try { found = (await api.get(`/api/hire/applicants?q=${encodeURIComponent(q)}`)).applicants; } catch { found = []; } }
  const onq = () => { clearTimeout(tm); tm = setTimeout(search, 250); };
  $effect(() => { if (tab === 'base' && !found.length && !q) search(); });

  async function attachTo(aid: number) {
    if (!vacancyId) { ondone(aid); return; }
    try { await api.post(`/api/hire/vacancies/${vacancyId}/applicants`, { applicant_id: aid }); ondone(aid); }
    catch (e: any) { if (e?.code === 'already') ondone(aid); else toast(errText(e), true); }
  }

  async function removeFromBase(a: any) {
    const message = app.lang === 'uz'
      ? `${fullName(a)} nomzodini butunlay o‘chirasizmi? Barcha rezyumelari, vakansiyalardagi arizalari va tanlov tarixi ham o‘chadi. Bu amalni qaytarib bo‘lmaydi.`
      : `Удалить кандидата «${fullName(a)}» полностью? Все резюме, заявки на вакансии и история подбора также будут удалены. Это действие нельзя отменить.`;
    if (!await confirmBox(message)) return;
    busy = true; err = '';
    try { await api.del(`/api/hire/applicants/${a.id}`); found = found.filter((x) => x.id !== a.id); }
    catch (e) { err = e instanceof ApiError && e.code === 'already_hired'
      ? (app.lang === 'uz' ? 'Bu nomzod allaqachon xodim sifatida rasmiylashtirilgan, uni o‘chirib bo‘lmaydi.' : 'Кандидат уже оформлен сотрудником, удалить его нельзя.')
      : errText(e); }
    finally { busy = false; }
  }

  // файл → поля формы; ничего не сохраняется, пока рекрутер не нажмёт «Создать»
  async function readFile(fl: File | undefined | null) {
    if (!fl) return;
    file = fl; imp = null; err = ''; reading = true; dupes = []; force = false;
    if (fl.size > 5 * 1024 * 1024) { err = ht('iTooBig'); reading = false; file = null; return; }
    try {
      const fd = new FormData(); fd.append('file', fl);
      imp = await api.upload('/api/hire/import', fd);
      const x = imp.fields;
      f = { ...f, first_name: x.first_name, last_name: x.last_name, middle_name: x.middle_name, phone: x.phone, email: x.email, position: x.position, company: x.company, birthday: x.birthday ?? '', salary_expect: x.salary_expect ?? '' };
      if (imp.duplicates?.length) dupes = imp.duplicates;
      chunks = (x.chunks ?? []).map((c: any) => ({ text: c.text, target: c.target, auto: !!c.target }));
    } catch (e) {
      if (e instanceof ApiError && e.code === 'bad_type') err = ht('iBadType'); else if (e instanceof ApiError && e.code === 'too_big') err = ht('iTooBig'); else err = errText(e);
      file = null;
    } finally { reading = false; }
  }
  const onDrop = (e: DragEvent) => { e.preventDefault(); drag = false; readFile(e.dataTransfer?.files?.[0]); };
  const foundN = $derived(imp ? Object.entries(imp.fields).filter(([, v]) => v !== '' && v !== null).length : 0);

  async function create(e: Event) {
    e.preventDefault(); busy = true; err = '';
    try {
      const body = { ...f, birthday: f.birthday || null, salary_expect: f.salary_expect === '' ? null : Number(f.salary_expect), source_id: f.source_id || null, force, resume_text: tab === 'file' && imp ? imp.text : undefined,
        extras: chunks.filter((c) => (EXTRA_KINDS as readonly string[]).includes(c.target) && c.text.trim()).map((c) => ({ kind: c.target, value: c.text })),
        note: chunks.filter((c) => c.target === 'note').map((c) => c.text).join('\n\n') };
      if (!pendingApplicantId) pendingApplicantId = (await api.post('/api/hire/applicants', body)).applicant.id;
      if (tab === 'file' && file && attach) { const fd = new FormData(); fd.append('file', file); await api.upload(`/api/hire/applicants/${pendingApplicantId}/resume`, fd); }
      await attachTo(pendingApplicantId);
    } catch (x) { if (x instanceof ApiError && x.code === 'duplicates') { dupes = x.body.duplicates; force = true; } else if (x instanceof ApiError && x.code === 'do_not_contact') err = app.lang==='uz'?'Bu nomzod qayta murojaat qilinmasin deb belgilangan.':'С кандидатом решили больше не связываться.'; else err = errText(x); }
    finally { busy = false; }
  }

  function selectBatch(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const selected = Array.from(input.files ?? []);
    batchFiles = selected.slice(0, 20);
    batchResults = []; batchDone = false; err = '';
    if (selected.length > 20) err = app.lang === 'uz' ? 'Bir martada ko‘pi bilan 20 ta fayl tanlang.' : 'За один раз можно выбрать не больше 20 файлов.';
  }

  async function uploadBatch() {
    if (!vacancyId || !batchFiles.length) return;
    batchBusy = true; batchResults = []; batchDone = false;
    for (const fl of batchFiles) {
      try {
        if (fl.size > 5 * 1024 * 1024) throw new Error(app.lang === 'uz' ? 'Fayl 5 MB dan katta.' : 'Файл больше 5 МБ.');
        const form = new FormData(); form.append('file', fl);
        const imported = await api.upload('/api/hire/import', form);
        const x = imported.fields ?? {};
        const fallback = fl.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim().slice(0, 80) || fl.name.slice(0, 80);
        const created = await api.post('/api/hire/applicants', {
          first_name: x.first_name || fallback, last_name: x.last_name || '', middle_name: x.middle_name || '',
          phone: x.phone || '', email: x.email || '', position: x.position || '', company: x.company || '',
          birthday: x.birthday || null, salary_expect: x.salary_expect ?? null, source_id: batchSource || null,
          resume_text: imported.text || ''
        });
        const aid = created.applicant.id;
        const resume = new FormData(); resume.append('file', fl);
        await api.upload(`/api/hire/applicants/${aid}/resume`, resume);
        await api.post(`/api/hire/vacancies/${vacancyId}/applicants`, { applicant_id: aid });
        batchResults = [...batchResults, { name: fl.name, ok: true, message: app.lang === 'uz' ? 'Vakansiya nomzodlariga qo‘shildi' : 'Добавлен в кандидаты вакансии' }];
      } catch (e: any) {
        const message = e instanceof ApiError && e.code === 'duplicates'
          ? (app.lang === 'uz' ? 'Bazadagi nomzod bilan takrorlanishi mumkin; qo‘shilmadi.' : 'Возможный дубль; не добавлен.')
          : e instanceof ApiError && e.code === 'bad_type'
            ? (app.lang === 'uz' ? 'Fayl turi qo‘llab-quvvatlanmaydi.' : 'Тип файла не поддерживается.')
            : e instanceof ApiError && e.code === 'do_not_contact'
              ? (app.lang === 'uz' ? 'Qayta murojaat qilinmasin deb belgilangan.' : 'Для кандидата установлен запрет на связь.')
              : (e?.message || errText(e));
        batchResults = [...batchResults, { name: fl.name, ok: false, message }];
      }
    }
    batchBusy = false; batchDone = true;
    if (batchResults.some((x) => x.ok)) ondone();
  }
</script>

<Modal {onclose} wide>
  <div class="stack">
    <h2>{ht('hAddCand')}</h2>
    <div class="tabs u-ef0b7a1">
      <button type="button" class:on={tab === 'file'} onclick={() => (tab = 'file')}>{ht('iTab')}</button>
      {#if vacancyId}<button type="button" class:on={tab === 'batch'} onclick={() => (tab = 'batch')}>{app.lang === 'uz' ? 'Bir nechta rezyume' : 'Несколько резюме'}</button>{/if}
      <button type="button" class:on={tab === 'new'} onclick={() => (tab = 'new')}>{ht('hNew')}</button>
      {#if vacancyId}<button type="button" class:on={tab === 'base'} onclick={() => (tab = 'base')}>{ht('hFromBase')}</button>{/if}
    </div>

    {#if tab === 'base'}
      <input type="search" placeholder={ht('hSearchPh')} aria-label={ht('hSearchPh')} bind:value={q} oninput={onq} />
      <div class="stack u-e9953b7">
        {#each found as a (a.id)}
          <div class="row"><div class="u-97445a8"><b>{fullName(a)}</b><div class="muted small">{a.position}</div></div><button class="btn sm danger" disabled={busy} onclick={() => removeFromBase(a)}>{app.lang==='uz'?'Butunlay o‘chirish':'Удалить'}</button><button class="btn sm grad" disabled={busy} onclick={() => attachTo(a.id)}>{ht('hAdd')}</button></div>
        {:else}<p class="muted">{ht('hEmptyCand')}</p>{/each}
      </div>
      {#if err}<p class="alert" role="alert">{err}</p>{/if}
    {:else if tab === 'batch'}
      <div class="stack">
        <p class="muted">{app.lang === 'uz' ? 'Fayllar tanlangan vakansiyaga alohida nomzodlar sifatida qo‘shiladi. PDF, DOC yoki DOCX; har biri 5 MB gacha, bir martada 20 tagacha.' : 'Каждый файл будет добавлен отдельным кандидатом в выбранную вакансию. PDF, DOC или DOCX; до 5 МБ на файл, до 20 файлов за раз.'}</p>
        <label class="f">{ht('hSource')}<select bind:value={batchSource}><option value="">{ht('hNone')}</option>{#each hs.meta!.sources.filter((s) => s.active) as s}<option value={s.id}>{s.name}</option>{/each}</select></label>
        <label class="drop">
          <input type="file" multiple accept=".pdf,.doc,.docx,.odt,.rtf,.txt,.png,.jpg,.jpeg" class="sr" onchange={selectBatch} />
          <b>{app.lang === 'uz' ? 'Rezyumelarni tanlang' : 'Выберите резюме'}</b>
          <span class="muted small">{batchFiles.length ? (app.lang === 'uz' ? `${batchFiles.length} ta fayl tanlandi` : `Выбрано файлов: ${batchFiles.length}`) : (app.lang === 'uz' ? 'Bir nechta faylni birdan tanlashingiz mumkin' : 'Можно выбрать несколько файлов сразу')}</span>
          <span class="btn sm">{app.lang === 'uz' ? 'Fayllarni tanlash' : 'Выбрать файлы'}</span>
        </label>
        {#if err}<p class="alert">{err}</p>{/if}
        {#if batchFiles.length}<div class="batch-list">{#each batchFiles as fl, i (`${fl.name}-${fl.size}-${i}`)}<div class="row"><span>{fl.name}</span><span class="muted small">{(fl.size / 1024 / 1024).toFixed(2)} MB</span></div>{/each}</div>{/if}
        {#if batchResults.length}<div class="batch-list" aria-live="polite">{#each batchResults as result, i (`${result.name}-${i}`)}<div class="row"><span>{result.name}<small class:alert={!result.ok} class="muted small">{result.message}</small></span><b>{result.ok ? '✓' : '!'}</b></div>{/each}</div>{/if}
        {#if batchDone}<p class="muted">{app.lang === 'uz' ? `Tayyor: ${batchResults.filter((x) => x.ok).length} ta qo‘shildi, ${batchResults.filter((x) => !x.ok).length} ta qo‘shilmadi.` : `Готово: добавлено ${batchResults.filter((x) => x.ok).length}, не добавлено ${batchResults.filter((x) => !x.ok).length}.`}</p>{/if}
        <div class="row"><button class="btn grad" disabled={batchBusy || !batchFiles.length || batchDone} onclick={uploadBatch}>{batchBusy ? (app.lang === 'uz' ? 'Yuklanmoqda…' : 'Загрузка…') : (app.lang === 'uz' ? 'Vakansiyaga yuklash' : 'Загрузить в вакансию')}</button><button class="btn" onclick={onclose}>{ht('hCancel')}</button></div>
      </div>
    {:else}
      {#if tab === 'file' && !imp}
        <label class="drop" class:drag ondragover={(e) => { e.preventDefault(); drag = true; }} ondragleave={() => (drag = false)} ondrop={onDrop}>
          <input type="file" accept=".pdf,.doc,.docx,.odt,.rtf,.txt,application/pdf,text/plain" class="sr" onchange={(e) => readFile((e.currentTarget as HTMLInputElement).files?.[0])} />
          {#if reading}<span class="spin"></span><span>{ht('iReading')}</span>
          {:else}<b>{ht('iDrop')}</b><span class="muted small">{ht('iHint')}</span><span class="btn sm">{ht('iPick')}</span>{/if}
        </label>
        {#if err}<p class="alert">{err}</p>{/if}
      {:else}
        {#if tab === 'file' && imp}
          <div class="alert info row wrap u-f3d7ce7"><span class="u-97445a8">
            <b>{file?.name}</b><br />
            {#if imp.chars < 20}{ht('iNoText')}{:else}{ht('iFound', { n: foundN })}{#if imp.kind === 'doc'} {ht('iPartial')}{/if}{/if}</span>
            <button type="button" class="btn sm" onclick={() => { imp = null; file = null; }}>{ht('iAnother')}</button></div>
        {/if}
        <form class="stack" onsubmit={create}>
          <div class="g2">
            <label class="f">{ht('hLast')}<input bind:value={f.last_name} maxlength="80" /></label>
            <label class="f">{ht('hFirst')} *<input bind:value={f.first_name} required maxlength="80" /></label>
            <label class="f">{ht('hMiddle')}<input bind:value={f.middle_name} maxlength="80" /></label>
            <label class="f">{ht('hPosition')}<input bind:value={f.position} /></label>
            <label class="f">{ht('hPhone')}<input type="tel" bind:value={f.phone} /></label>
            <label class="f">{ht('hEmail')}<input type="email" bind:value={f.email} /></label>
            <label class="f">{ht('iSalary')}<input type="number" min="0" bind:value={f.salary_expect} /></label>
            <label class="f">{ht('hSource')}<select bind:value={f.source_id}><option value="">{ht('hNone')}</option>{#each hs.meta!.sources.filter((s) => s.active) as s}<option value={s.id}>{s.name}</option>{/each}</select></label>
          </div>
          {#snippet chunkRow(c: { text: string; target: string; auto: boolean })}
            <div class="cr">
              <input bind:value={c.text} maxlength="700" aria-label={ht('xRest')} />
              <select value={c.target} aria-label={ht('xExtra')} onchange={(e) => assign(c, e.currentTarget.value)}>
                <option value="">{ht('xSkip')}</option>
                <optgroup label={ht('xFields')}>{#each FIELDS as k}<option value={k}>{fieldLabel(k)}</option>{/each}</optgroup>
                <optgroup label={ht('xExtra')}>{#each EXTRA_KINDS as k}<option value={k}>{extraLabel(k)}</option>{/each}<option value="note">{ht('x_note')}</option></optgroup>
              </select>
            </div>
          {/snippet}
          {#if tab === 'file' && chunks.length}
            <div class="chunks">
              {#if known.length}<h4>{ht('xRecog')}</h4>{#each known as c}{@render chunkRow(c)}{/each}{/if}
              {#if rest.length}<h4>{ht('xRest')} <span class="muted xs">{ht('xRestHint')}</span></h4><div class="restbox">{#each rest as c}{@render chunkRow(c)}{/each}</div>{/if}
              <p class="muted xs">{ht('xCount', { n: picked })}</p>
            </div>
          {/if}
          {#if tab === 'file' && file}<label class="chk"><input type="checkbox" bind:checked={attach} /> {ht('vResumeFile')}: {file.name}</label>{/if}
          {#if dupes.length}
            <div class="alert info"><b>{ht('hDupes')}</b>
              {#each dupes as d}<div class="row u-fe7b497"><span class="u-97445a8">{fullName(d)}</span>{#if d.do_not_contact}<span class="muted small">{app.lang==='uz'?'Qayta murojaat qilmang':'Не связываться повторно'}</span>{:else}<button type="button" class="btn sm" onclick={() => attachTo(d.id)}>{ht('hAdd')}</button>{/if}</div>{/each}</div>
          {/if}
          {#if err}<p class="alert">{err}</p>{/if}
          <button class="btn grad" disabled={busy}>{force ? ht('hCreateAnyway') : ht('hCreate')}</button>
        </form>
      {/if}
    {/if}
    <div class="row u-455f8cc"><button class="btn" onclick={onclose}>{ht('hCancel')}</button></div>
  </div>
</Modal>

<style>
  .drop { border: 1.5px dashed var(--border); border-radius: 12px; padding: 36px 20px; display: flex; flex-direction: column; align-items: center; gap: 10px; text-align: center; cursor: pointer; }
  .drop:hover, .drop.drag { border-color: var(--accent); background: color-mix(in srgb, var(--accent) 7%, transparent); }
  .drop:focus-within { border-color: var(--accent); }
  .chunks h4 { margin: 14px 0 8px; font-size: 13px; color: var(--muted); font-weight: 600; }
  .restbox { max-height: 280px; overflow-y: auto; padding-right: 4px; }
  .cr { display: grid; grid-template-columns: 1fr 200px; gap: 8px; margin-bottom: 6px; }
  .cr input, .cr select { padding: 8px 10px; font-size: 14px; }
  .batch-list { display: grid; gap: 6px; max-height: 220px; overflow: auto; }
  .batch-list .row { justify-content: space-between; border: 1px solid var(--border); border-radius: 8px; padding: 8px 10px; gap: 12px; }
  .batch-list small { display: block; }
  @media (max-width: 880px) { .cr { grid-template-columns: 1fr; } }
  .g2 { display: grid; grid-template-columns: 1fr 1fr; gap: 0 14px; }
  @media (max-width: 880px) { .g2 { grid-template-columns: 1fr; } }
</style>
