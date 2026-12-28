<script lang="ts">
  import { userKey } from '../lib/user-key';
  import Icon from '../components/Icon.svelte';
  import { api } from '../lib/api';
  import { tt } from './tr18n';

  // «Справочник» (макет 11): поиск по урокам, скриптам тренажёра и ссылкам моих курсов; открыт и после обучения.
  // «Закреплено» — личный список в браузере.
  type Item = { type: 'lesson' | 'script' | 'link'; id: number; title: string; snippet?: string; day?: number; kind?: string; has_video?: boolean; course?: string; text?: string; url?: string; host?: string };
  let q = $state(''), items = $state<Item[]>([]), stems = $state<string[]>([]), busy = $state(false), loaded = $state(false), filter = $state<'all' | Item['type']>('all');
  let copied = $state<number | null>(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let seq = 0;

  async function load() {
    const my = ++seq; busy = true;
    try {
      const r = await api.get<{ items: Item[]; stems: string[] }>(`/api/training/reference?q=${encodeURIComponent(q.trim())}`);
      if (my === seq) { items = r.items; stems = r.stems; loaded = true; }
    } finally { if (my === seq) busy = false; }
  }
  load();
  function onInput() { clearTimeout(timer); timer = setTimeout(load, 250); }

  const count = (t: Item['type']) => items.filter((i) => i.type === t).length;
  const shown = $derived(filter === 'all' ? items : items.filter((i) => i.type === filter));
  const CHIPS = $derived([
    { k: 'all' as const, t: tt('ref_all'), n: items.length },
    { k: 'lesson' as const, t: tt('ref_lessons'), n: count('lesson') },
    { k: 'script' as const, t: tt('ref_scripts'), n: count('script') },
    { k: 'link' as const, t: tt('ref_links'), n: count('link') },
  ]);

  // подсветка: основа слова + окончание («вод» → «воды», «водой»)
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  function parts(text: string) {
    if (!stems.length || !text) return [{ t: text, m: false }];
    const re = new RegExp(`(${stems.map(esc).join('|')})[\\p{L}\\p{N}]*`, 'giu');
    const out: { t: string; m: boolean }[] = [];
    let last = 0;
    for (const m of text.matchAll(re)) { out.push({ t: text.slice(last, m.index), m: false }, { t: m[0], m: true }); last = m.index! + m[0].length; }
    out.push({ t: text.slice(last), m: false });
    return out;
  }

  const href = (i: Item) => (i.type === 'lesson' ? `#/training/lesson/${i.id}` : i.type === 'link' ? i.url! : null);
  async function copy(i: Item) {
    try { await navigator.clipboard.writeText(i.text ?? ''); copied = i.id; setTimeout(() => { if (copied === i.id) copied = null; }, 1600); } catch { /* буфер недоступен */ }
  }

  // закреплённое — в localStorage
  type Pin = { key: string; title: string; href: string; ext: boolean };
  const PK = userKey('tr_ref_pins');
  let pins = $state<Pin[]>((() => { try { return JSON.parse(localStorage.getItem(PK) ?? '[]'); } catch { return []; } })());
  const keyOf = (i: Item) => `${i.type}:${i.id}`;
  const pinned = (i: Item) => pins.some((p) => p.key === keyOf(i));
  function togglePin(i: Item) {
    pins = pinned(i) ? pins.filter((p) => p.key !== keyOf(i)) : [...pins, { key: keyOf(i), title: i.title, href: href(i) ?? `#/training/trainer`, ext: i.type === 'link' }];
    localStorage.setItem(PK, JSON.stringify(pins));
  }
  const ICON = { lesson: 'news', script: 'chat', link: 'link' } as const;
</script>

<header class="tr-chead"><p class="muted">{tt('ref_sub')}</p></header>

<label class="tr-search">
  <span class="tr-i sm" aria-hidden="true"><Icon name="search" /></span>
  <input type="search" bind:value={q} oninput={onInput} placeholder={tt('ref_ph')} aria-label={tt('ref_h')} />
  {#if busy}<span class="spin sm"></span>{/if}
</label>

<div class="tr-chips3" role="tablist">
  {#each CHIPS as c}
    <button type="button" role="tab" aria-selected={filter === c.k} class:on={filter === c.k} onclick={() => (filter = c.k)}>{c.t} · {c.n}</button>
  {/each}
</div>

<div class="tr-cols">
  <section class="card tr-reflist" aria-live="polite">
    {#if loaded && !shown.length}<p class="muted">{tt('ref_empty')}</p>{/if}
    {#each shown as i (keyOf(i))}
      <div class="tr-ref">
        <span class="tr-ref-i {i.type}" aria-hidden="true"><Icon name={ICON[i.type]} /></span>
        <span class="tr-ref-b">
          {#if href(i)}<a href={href(i)} target={i.type === 'link' ? '_blank' : undefined} rel={i.type === 'link' ? 'noopener noreferrer' : undefined}><b>{#each parts(i.title) as p}{#if p.m}<mark>{p.t}</mark>{:else}{p.t}{/if}{/each}</b></a>
          {:else}<b>{#each parts(i.title) as p}{#if p.m}<mark>{p.t}</mark>{:else}{p.t}{/if}{/each}</b>{/if}
          {#if i.snippet}<span class="tr-ref-s">{#each parts(i.snippet) as p}{#if p.m}<mark>{p.t}</mark>{:else}{p.t}{/if}{/each}</span>{/if}
          <small class="muted">{#if i.type === 'lesson'}{tt('ref_lesson_meta', { c: i.course ?? '', n: i.day ?? '' })}{#if i.has_video}{' · '}{tt('ref_video')}{/if}{:else if i.type === 'script'}{tt('ref_script_meta')}{:else}{tt('ref_link_meta', { h: i.host ?? '' })}{/if}</small>
        </span>
        <span class="tr-ref-a">
          {#if i.type === 'script'}<button class="btn sm" onclick={() => copy(i)}>{copied === i.id ? tt('ref_copied') : tt('ref_copy')}</button>{/if}
          <button class="tr-pin" class:on={pinned(i)} aria-pressed={pinned(i)} aria-label={pinned(i) ? tt('ref_unpin') : tt('ref_pin')} title={pinned(i) ? tt('ref_unpin') : tt('ref_pin')} onclick={() => togglePin(i)}><Icon name="pin" /></button>
        </span>
      </div>
    {/each}
  </section>
  <aside class="tr-side">
    <section class="card tr-pins">
      <h3>{tt('ref_pinned')}</h3>
      {#each pins as p (p.key)}<a href={p.href} target={p.ext ? '_blank' : undefined} rel={p.ext ? 'noopener noreferrer' : undefined}>{p.title}</a>
      {:else}<p class="muted small">{tt('ref_pin_none')}</p>{/each}
    </section>
  </aside>
</div>
