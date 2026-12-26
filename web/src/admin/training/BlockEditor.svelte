<script lang="ts" module>
  // Редактируемый вид блоков: варианты «Проверь себя» — текстом по строке; на сохранение — обратно в массивы.
  export const BLOCK_TYPES: [string, string, string][] = [
    ['h', 'Заголовок', 'news'], ['text', 'Текст', 'pencil'], ['img', 'Фото', 'image'], ['video', 'YouTube', 'video'], ['vfile', 'Видео с компьютера', 'video'],
    ['file', 'Файл', 'file'], ['table', 'Таблица', 'table'], ['note', 'Важно', 'info'], ['check', 'Проверь себя', 'tests'],
  ];
  export const blockName = (t: string) => BLOCK_TYPES.find((x) => x[0] === t)?.[1] ?? t;
  const lines = (t: string) => (t ?? '').split('\n').map((s) => s.trim()).filter(Boolean);
  export const toEdit = (bs: any[]) => (bs ?? []).map((b) => (b.t === 'check' ? { ...b, o_ru: (b.o_ru ?? []).join('\n'), o_uz: (b.o_uz ?? []).join('\n') } : { ...b }));
  export const fromEdit = (bs: any[]) => bs.map((b) => {
    if (b.t === 'check') return { t: 'check', q_ru: b.q_ru, q_uz: b.q_uz, o_ru: lines(b.o_ru), o_uz: lines(b.o_uz), a: Number(b.a) || 0, e_ru: b.e_ru, e_uz: b.e_uz };
    if (b.t === 'vfile') return { t: 'vfile', file: b.file, cap_ru: b.cap_ru ?? '', cap_uz: b.cap_uz ?? '' };
    if (b.t === 'img') return { t: 'img', file: b.file, cap_ru: b.cap_ru ?? '', cap_uz: b.cap_uz ?? '' };
    if (b.t === 'file') return { t: 'file', file: b.file };
    if (b.t === 'table') return { t: 'table', ru: b.ru, uz: b.uz, cap_ru: b.cap_ru ?? '', cap_uz: b.cap_uz ?? '' };
    if (b.t === 'video') return { t: 'video', url: (b.url ?? '').trim(), cap_ru: b.cap_ru ?? '', cap_uz: b.cap_uz ?? '' };
    return { t: b.t, ru: b.ru ?? '', uz: b.uz ?? '' };
  });
  /** Для просмотра: блоки в виде, который отдаёт сервер сотруднику. */
  export const forView = (bs: any[]) => fromEdit(bs).map((b: any, i) => (bs[i].src ? { ...b, src: bs[i].src, name: bs[i].name, size: bs[i].size } : b))
    .filter((b: any) => !((b.t === 'img' || b.t === 'file' || b.t === 'vfile') && !b.src));
  /** Старый урок (текст + видео) — в блоки: открыть в редакторе и сохранить, ничего не потеряв. */
  export const legacyBlocks = (l: any) => [
    ...(l?.body_ru || l?.body_uz ? [{ t: 'text', ru: l.body_ru ?? '', uz: l.body_uz ?? '' }] : []),
    ...(l?.video_url ? [{ t: 'video', url: l.video_url, cap_ru: '', cap_uz: '' }] : []),
  ];
  export const isYoutube = (s: string) => /^https?:\/\/(www\.|m\.)?(youtube\.com\/(watch\?|shorts\/|embed\/|live\/)|youtu\.be\/)\S+$/i.test((s ?? '').trim());
</script>

<script lang="ts">
  import WideScroll from '../../components/WideScroll.svelte';
  // Шаг 3 «Программа»: урок собирается из блоков — добавить, переставить (перетаскиванием или стрелками), убрать.
  import { api, ApiError } from '../../lib/api';
  import Icon from '../../components/Icon.svelte';
  import Blocks from '../../training/Blocks.svelte';

  let { blocks = $bindable(), courseId }: { blocks: any[]; courseId: number } = $props();
  let preview = $state<'' | 'ru' | 'uz'>('');
  let upErr = $state(''), upBusy = $state(-1);

  const blank = (t: string): any => ({
    h: { t, ru: '', uz: '' }, text: { t, ru: '', uz: '' }, note: { t, ru: '', uz: '' },
    img: { t, file: 0, cap_ru: '', cap_uz: '' }, video: { t, url: '', cap_ru: '', cap_uz: '' }, vfile: { t, file: 0, cap_ru: '', cap_uz: '' }, file: { t, file: 0 },
    table: { t, ru: [['', ''], ['', '']], uz: [['', ''], ['', '']], cap_ru: '', cap_uz: '' },
    check: { t, q_ru: '', q_uz: '', o_ru: '', o_uz: '', a: 0, e_ru: '', e_uz: '' },
  })[t];
  let focusAt = $state(-1);
  function add(t: string, at = blocks.length) { blocks.splice(at, 0, blank(t)); focusAt = at; }
  function move(i: number, d: number) { const j = i + d; if (j < 0 || j >= blocks.length) return; const [b] = blocks.splice(i, 1); blocks.splice(j, 0, b); }
  const remove = (i: number) => blocks.splice(i, 1);
  // фокус на первое поле нового блока
  $effect(() => { if (focusAt >= 0) { const at = focusAt; focusAt = -1; queueMicrotask(() => (document.querySelector(`[data-blk="${at}"] input, [data-blk="${at}"] textarea, [data-blk="${at}"] button.trb-up`) as HTMLElement | null)?.focus()); } });

  // перетаскивание: за ручку, чтобы не мешать выделению текста в полях
  let armed = $state(-1), dragFrom = $state(-1), dragOver = $state(-1);
  function drop(i: number) { if (dragFrom >= 0 && dragFrom !== i) { const [b] = blocks.splice(dragFrom, 1); blocks.splice(i, 0, b); } dragFrom = dragOver = armed = -1; }

  async function upload(i: number, ev: Event) {
    const input = ev.currentTarget as HTMLInputElement, f = input.files?.[0];
    input.value = '';
    if (!f) return;
    const kind = blocks[i].t === 'img' ? 'img' : blocks[i].t === 'vfile' ? 'vid' : 'file';
    upErr = ''; upBusy = i;
    try {
      const fd = new FormData(); fd.append('file', f);
      const r = await api.upload(`/api/admin/training/courses/${courseId}/files?kind=${kind}`, fd);
      Object.assign(blocks[i], { file: r.file.id, src: r.file.src, name: r.file.name, size: r.file.size, mime: r.file.mime });
    } catch (e) {
      const c = e instanceof ApiError ? e.code : '';
      upErr = c === 'too_big' ? (kind === 'img' ? 'Фото больше 5 МБ' : kind === 'vid' ? 'Видео больше 200 МБ' : 'Файл больше 15 МБ') : c === 'bad_type' ? (kind === 'img' ? 'Нужна картинка JPG, PNG, WEBP или GIF' : kind === 'vid' ? 'Нужно видео MP4, WebM или MOV' : 'Подходят PDF, Word, Excel, PowerPoint, TXT, CSV и картинки') : c === 'video_hevc' ? 'Видео в HEVC (H.265) не у всех показывается: идёт только звук. Сохраните в MP4 с кодеком H.264 и загрузите снова.' : 'Не удалось загрузить файл';
    } finally { upBusy = -1; }
  }
  const sizeL = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} МБ` : `${Math.max(1, Math.round((n ?? 0) / 1024))} КБ`);
  const optLines = (t: string) => lines(t);
  // таблица: первая строка — шапка; русская и узбекская сетки одной формы
  let tlang = $state<'ru' | 'uz'>('ru');
  function tAddRow(b: any) { if (b.ru.length < 40) { b.ru.push(b.ru[0].map(() => '')); b.uz.push(b.ru[0].map(() => '')); } }
  function tAddCol(b: any) { if (b.ru[0].length < 8) for (const g of [b.ru, b.uz]) for (const r of g) r.push(''); }
  function tDelRow(b: any, i: number) { if (b.ru.length > 2) { b.ru.splice(i, 1); b.uz.splice(i, 1); } }
  function tDelCol(b: any, j: number) { if (b.ru[0].length > 1) for (const g of [b.ru, b.uz]) for (const r of g) r.splice(j, 1); }
</script>

<div class="trb-blk-head">
  <div><b>Содержание урока</b><span class="muted xs">Блоки идут сверху вниз, как их увидит сотрудник. Перетащите за ⠿ или используйте стрелки.</span></div>
  <div class="trb-seg" role="group" aria-label="Режим">
    <button type="button" class:on={!preview} aria-pressed={!preview} onclick={() => (preview = '')}>Редактор</button>
    <button type="button" class:on={preview === 'ru'} aria-pressed={preview === 'ru'} onclick={() => (preview = 'ru')}>Просмотр RU</button>
    <button type="button" class:on={preview === 'uz'} aria-pressed={preview === 'uz'} onclick={() => (preview = 'uz')}>Просмотр UZ</button>
  </div>
</div>

{#if preview}
  <div class="trb-prev">{#if blocks.length}<Blocks blocks={forView(blocks)} lang={preview} />{:else}<p class="muted">Пока пусто — добавьте блоки в редакторе.</p>{/if}</div>
{:else}
  {#if upErr}<div class="alert">{upErr}</div>{/if}
  <ol class="trb-blks">
    {#each blocks as b, i (b)}
      <li class="trb-blk" data-blk={i} class:drag={dragFrom === i} class:over={dragOver === i && dragFrom !== i}
        draggable={armed === i} ondragstart={(e) => { dragFrom = i; e.dataTransfer?.setData('text/plain', String(i)); }}
        ondragover={(e) => { if (dragFrom >= 0) { e.preventDefault(); dragOver = i; } }} ondrop={(e) => { e.preventDefault(); drop(i); }} ondragend={() => (dragFrom = dragOver = armed = -1)}>
        <div class="trb-blk-bar">
          <span class="trb-grip" title="Перетащить" aria-hidden="true" onpointerdown={() => (armed = i)} onpointerup={() => (armed = -1)}>⠿</span>
          <span class="trb-blk-t"><Icon name={BLOCK_TYPES.find((x) => x[0] === b.t)?.[2] ?? 'news'} inline /> {blockName(b.t)}</span>
          <span class="trb-sp"></span>
          <button type="button" class="tra-icon trb-up" title="Выше" aria-label="Блок {i + 1} выше" disabled={i === 0} onclick={() => move(i, -1)}>↑</button>
          <button type="button" class="tra-icon" title="Ниже" aria-label="Блок {i + 1} ниже" disabled={i === blocks.length - 1} onclick={() => move(i, 1)}>↓</button>
          <button type="button" class="tra-icon" title="Убрать блок" aria-label="Убрать блок {i + 1}" onclick={() => remove(i)}>✕</button>
        </div>

        {#if b.t === 'h'}
          <div class="tra-form"><label class="f">Заголовок (RU)<input bind:value={b.ru} maxlength="200" /></label><label class="f">Заголовок (UZ)<input bind:value={b.uz} maxlength="200" /></label></div>
        {:else if b.t === 'text' || b.t === 'note'}
          <div class="tra-form">
            <label class="f">{b.t === 'note' ? 'Важно (RU)' : 'Текст (RU)'}<textarea rows={b.t === 'note' ? 3 : 6} bind:value={b.ru}></textarea></label>
            <label class="f">{b.t === 'note' ? 'Важно (UZ)' : 'Текст (UZ, латиница)'}<textarea rows={b.t === 'note' ? 3 : 6} bind:value={b.uz}></textarea></label>
          </div>
          {#if b.t === 'text'}<p class="muted xs">Простой markdown: - список, 1. нумерация, **жирный**, &gt; цитата, ссылки.</p>{/if}
        {:else if b.t === 'img' || b.t === 'file' || b.t === 'vfile'}
          <div class="trb-up-row">
            {#if b.src}
              {#if b.t === 'img'}<img class="trb-thumb" src={b.src} alt="" />{:else}<span class="trb-fchip"><Icon name="file" inline /> {b.name} · {sizeL(b.size)}</span>{/if}
            {:else if b.file}<span class="trb-fchip">Файл №{b.file}</span>{/if}
            <label class="btn sm trb-pick" class:grad={!b.file}>
              {upBusy === i ? 'Загрузка…' : b.file ? 'Заменить' : b.t === 'img' ? 'Загрузить фото' : b.t === 'vfile' ? 'Загрузить видео' : 'Загрузить файл'}
              <input type="file" class="trb-file-in" accept={b.t === 'img' ? 'image/jpeg,image/png,image/webp,image/gif' : b.t === 'vfile' ? 'video/mp4,video/webm,video/quicktime,.mp4,.m4v,.webm,.mov' : '.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,image/*'} disabled={upBusy >= 0} onchange={(e) => upload(i, e)} />
            </label>
            <span class="muted xs">{b.t === 'img' ? 'JPG, PNG, WEBP, GIF — до 5 МБ' : b.t === 'vfile' ? 'MP4, WebM, MOV — до 200 МБ' : 'PDF, Word, Excel, PowerPoint, TXT, CSV — до 15 МБ'}</span>
          </div>
          {#if b.t === 'img' || b.t === 'vfile'}<div class="tra-form"><label class="f">Подпись (RU)<input bind:value={b.cap_ru} maxlength="300" /></label><label class="f">Подпись (UZ)<input bind:value={b.cap_uz} maxlength="300" /></label></div>{/if}
        {:else if b.t === 'table'}
          <div class="trb-tbl-bar">
            <div class="trb-seg" role="group" aria-label="Язык таблицы">
              <button type="button" class:on={tlang === 'ru'} aria-pressed={tlang === 'ru'} onclick={() => (tlang = 'ru')}>RU</button>
              <button type="button" class:on={tlang === 'uz'} aria-pressed={tlang === 'uz'} onclick={() => (tlang = 'uz')}>UZ</button>
            </div>
            <button type="button" class="btn sm" onclick={() => tAddRow(b)} disabled={b.ru.length >= 40}>+ Строка</button>
            <button type="button" class="btn sm" onclick={() => tAddCol(b)} disabled={b.ru[0].length >= 8}>+ Столбец</button>
            <span class="muted xs">Первая строка — шапка. {tlang === 'uz' ? 'Пустая ячейка UZ показывается по-русски.' : ''}</span>
          </div>
          <WideScroll class="trb-tbl-wrap">
            <table class="trb-tbl">
              <tbody>
                {#each b[tlang] as row, ri}
                  <tr class:head={ri === 0}>
                    {#each row as _, ci}
                      <td><input bind:value={b[tlang][ri][ci]} maxlength="300" aria-label="Строка {ri + 1}, столбец {ci + 1}" placeholder={tlang === 'uz' ? b.ru[ri][ci] : ''} /></td>
                    {/each}
                    <td class="trb-tbl-x"><button type="button" class="tra-icon" title="Убрать строку" aria-label="Убрать строку {ri + 1}" disabled={b.ru.length <= 2} onclick={() => tDelRow(b, ri)}>✕</button></td>
                  </tr>
                {/each}
                <tr class="trb-tbl-cx">
                  {#each b.ru[0] as _, ci}<td><button type="button" class="tra-icon" title="Убрать столбец" aria-label="Убрать столбец {ci + 1}" disabled={b.ru[0].length <= 1} onclick={() => tDelCol(b, ci)}>✕</button></td>{/each}
                  <td></td>
                </tr>
              </tbody>
            </table>
          </WideScroll>
          <div class="tra-form"><label class="f">Подпись (RU)<input bind:value={b.cap_ru} maxlength="300" /></label><label class="f">Подпись (UZ)<input bind:value={b.cap_uz} maxlength="300" /></label></div>
        {:else if b.t === 'video'}
          <div class="tra-form">
            <label class="f wide">Ссылка YouTube<input bind:value={b.url} placeholder="https://youtu.be/…" aria-invalid={!!b.url && !isYoutube(b.url)} /></label>
            {#if b.url && !isYoutube(b.url)}<p class="trb-bad wide">Видео — только ссылкой на YouTube (youtube.com/watch, youtu.be, shorts).</p>{/if}
            <label class="f">Подпись (RU)<input bind:value={b.cap_ru} maxlength="300" placeholder="Видео с YouTube — открывается прямо в уроке" /></label>
            <label class="f">Подпись (UZ)<input bind:value={b.cap_uz} maxlength="300" /></label>
          </div>
        {:else if b.t === 'check'}
          <div class="tra-form">
            <label class="f">Вопрос (RU)<input bind:value={b.q_ru} maxlength="500" /></label>
            <label class="f">Вопрос (UZ)<input bind:value={b.q_uz} maxlength="500" /></label>
            <label class="f">Варианты (RU), по строке<textarea rows="3" bind:value={b.o_ru}></textarea></label>
            <label class="f">Варианты (UZ), столько же строк<textarea rows="3" bind:value={b.o_uz}></textarea></label>
            <label class="f">Верный вариант<select bind:value={b.a}>{#each optLines(b.o_ru) as o, k}<option value={k}>{k + 1}. {o.slice(0, 60)}</option>{/each}</select></label>
            <span></span>
            <label class="f">Пояснение (RU)<input bind:value={b.e_ru} maxlength="1000" /></label>
            <label class="f">Пояснение (UZ)<input bind:value={b.e_uz} maxlength="1000" /></label>
          </div>
          <p class="muted xs">Вопрос для самопроверки внутри урока: на оценку не влияет. Для теста с баллом — урок типа «Тест».</p>
        {/if}
      </li>
    {/each}
  </ol>
  <div class="trb-add" role="group" aria-label="Добавить блок">
    {#each BLOCK_TYPES as [t, name, icon]}
      <button type="button" class="btn sm" onclick={() => add(t)}><Icon name={icon} inline /> {name}</button>
    {/each}
  </div>
{/if}
