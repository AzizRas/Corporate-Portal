<script lang="ts">
  import { dtf } from '../lib/dtf';
  import { onMount } from 'svelte';
  import { api } from '../lib/api';
  import { onHireChange } from './live.svelte';
  import { app } from '../lib/state.svelte';
  const fmtDT=(d:string)=>new Date(d).toLocaleString(app.lang==='uz'?'uz-UZ':'ru-RU',{timeZone:'Asia/Tashkent',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'});
  let items:any[]=$state([]),failed=$state(false);
  const tr=(a:string,b:string)=>app.lang==='uz'?a:b;
  async function load(){try{const d=await api.get('/api/hire/workflow');items=d.interviews.filter((i:any)=>i.status==='planned'&&(i.created_by===app.user?.id||app.user?.roles.includes('head'))&&dtf('en-CA',{timeZone:'Asia/Tashkent'}).format(new Date(i.starts_at))<=d.today);failed=false;}catch{failed=true;}}
  onMount(()=>{load();const t=setInterval(load,60000);return()=>clearInterval(t);});
  onHireChange(()=>void load());
</script>
<section class="card today-hire">
  <h2>{tr('Bugungi suhbatlar','Сегодняшние собеседования')}</h2>
  {#if failed}<p>{tr('Suhbatlar yuklanmadi.','Не удалось загрузить встречи.')} <button class="btn" onclick={load}>{tr('Qayta urinish','Повторить')}</button></p>
  {:else}{#each items as i}<p><b>{fmtDT(i.starts_at)} · {i.last_name} {i.first_name}</b><br/>{i.vacancy_title}{new Date(i.starts_at).getTime()<Date.now()?` · ${tr('Natijani kiriting','Запишите результат')}`:''}</p>{:else}<p class="muted">{tr('Bugunga belgilangan yoki natijasi kiritilmagan suhbat yo‘q.','На сегодня нет встреч и незаполненных результатов.')}</p>{/each}{/if}
  <a class="btn" href="#/team/hire?tab=interviews">{tr('Suhbatlarni ochish','Открыть собеседования')}</a>
</section>
<style>.today-hire{margin:1rem 0}.today-hire p{margin:.75rem 0}.today-hire h2{font-size:1.15rem}</style>
