<script lang="ts" module>
  import { fitLogo, type Fitted } from './brand-logo';
  // один бренд стоит в десятках карточек: картинку готовим один раз
  const ready = new Map<string, Promise<Fitted | null | undefined>>();
  const fit = (url: string) => { let p = ready.get(url); if (!p) ready.set(url, (p = Promise.resolve(fitLogo(url)).catch(() => null))); return p; };
</script>
<script lang="ts">
  // Бренд в карточке заявки: логотип из настроек заявок, название — в подсказке; без логотипа — первая буква и название.
  import { st } from './core.svelte';
  let { name }: { name: string } = $props();
  const logo = $derived(st.cur?.brands?.find((b) => b.name === name));
  const url = $derived(logo ? `/api/ariza/brands/${logo.id}/logo?v=${logo.logo}` : '');
  let broken = $state('');   // картинка не загрузилась — показываем название
  const show = $derived(!!url && broken !== url);
  let pic: Fitted | null = $state(null);
  $effect(() => { const u = url; pic = null; if (u) void fit(u).then((x) => { if (x && u === url) pic = x; }); });
</script>

<span class="br" title={show ? name : undefined}><span class="pl" class:pic={show} style:background={show ? pic?.bg : undefined} aria-hidden={!show}>{#if show}<img src={pic?.src ?? url} alt={name} onerror={() => (broken = url)} />{:else}{name.slice(0, 1).toUpperCase()}{/if}</span>{#if !show}<b>{name}</b>{/if}</span>

<style>
  .br { display: inline-flex; align-items: center; gap: 8px; min-width: 0; }
  .pl { flex: none; display: grid; grid-template: 100% / 100%; place-items: center; width: 26px; height: 26px; border-radius: 7px; background: var(--accent); color: var(--grad-ink); font-size: 13px; font-weight: 800; overflow: hidden; }
  .pl.pic { width: 54px; background: #fff; }
  img { display: block; width: 100%; height: 100%; object-fit: contain; }
</style>
