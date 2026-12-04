<script lang="ts">
  import { onMount } from 'svelte';
  import { api, ApiError } from '../lib/api';
  import { app, has } from '../lib/state.svelte';
  import { confirmBox } from '../lib/dialog.svelte';
  import { pushState, enablePush } from '../lib/push';
  import { fmtDT, hs } from './store.svelte';
  import Vacancies from './Vacancies.svelte';
  import Requests from './Requests.svelte';
  import Onboard from './Onboard.svelte';
  import Modal from '../components/Modal.svelte';
  import AddCandidate from './AddCandidate.svelte';
  import Applicant from './Applicant.svelte';
  import Queue from './Queue.svelte';
  import Decisions from './Decisions.svelte';
  import Interviews from './Interviews.svelte';
  import NotifyBell from '../components/NotifyBell.svelte';
  import RequestsInbox from './RequestsInbox.svelte';
  import { notif, markRead } from '../lib/notify.svelte';
  import { onHireChange } from './live.svelte';
  const uz = $derived(app.lang==='uz');
  const tr=(a:string,b:string)=>uz?a:b;
  const hr=$derived(app.user?.roles.includes('hr')??false), admin=$derived(has('admin'));
  // a head opens on «Mening qarorlarim» (requests and candidates waiting for them); HR on the queue
  const initialTab = () => app.user?.roles.includes('hr') ? (app.route.split('?')[0] === '/team/hire' ? 'queue' : 'vacancies') : 'decisions';
  let tab=$state(new URLSearchParams(location.hash.split('?')[1]??'').get('tab')||initialTab()), applicantId=$state(Number(new URLSearchParams(location.hash.split('?')[1]??'').get('applicant'))||0);
  let data:any=$state(null), error=$state(''),busy=$state(false), modal:any=$state(null), note=$state(''),date=$state(''),reviewer=$state(0),onboard=$state(0), addVacancy=$state(0), vacancyFilter=$state(Number(new URLSearchParams(location.hash.split('?')[1]??'').get('vacancy'))||0),candidateGroup=$state('all');
  let form=$state({starts_local:'',kind:'office',place:'',link:'',people:[] as number[],duration_min:60});
  let push=$state('loading');
  let queue: ReturnType<typeof Queue> | undefined = $state();
  // «Новая заявка», or «Изменить» / «Подать снова» / «Повторить заявку» from «Мои заявки» (the form starts from that request)
  let reqPrefill: Record<string, any> | null = $state(null), reqEditId = $state(0);
  let newRequest = $state(false), toStage = $state(0), reasonId = $state(0);
  const stages = $derived(hs.meta?.statuses.filter(s => s.active) ?? []);
  const rejectionStage = $derived(stages.find(s => s.id === toStage)?.type === 'rejected');
  const standalone=$derived(app.route.split('?')[0]==='/team/hire');
  $effect(()=>{const params=new URLSearchParams(app.route.split('?')[1]??'');const chosen=params.get('tab');tab=chosen&&(['vacancies','requests','myrequests','candidates','interviews','ready','decisions'].includes(chosen)||(chosen==='queue'&&hr))?chosen:initialTab();applicantId=Number(params.get('applicant'))||0;vacancyFilter=Number(params.get('vacancy'))||0;});
  async function subscribe(){try{push=await enablePush();}catch{error=tr('Bildirishnomani yoqib bo‘lmadi. Sozlamalarni tekshiring.','Не удалось включить уведомления. Проверьте настройки.');}}
  const labels:Record<string,[string,string]>={interview_done:['Suhbat o‘tkazildi','Собеседование проведено'],resume:['Rezyume va AI tahlili','Резюме и анализ ИИ'],phone:['Telefon suhbati','Телефонный разговор'],interview:['Uchrashuv va xulosa','Встреча и заключение'],review:['Rezyume rahbarda: suhbatga chaqirish haqida qaror','Резюме у руководителя: решение о собеседовании'],decision:['Rahbar qarorini kutmoqda','Ожидает решения руководителя'],approved:['Ishga chiqish sanasini belgilang','Назначьте дату выхода'],ready:['Administrator rasmiylashtiradi','Ожидает оформления администратором'],hired:['Xodim rasmiylashtirildi','Сотрудник оформлен'],rejected:['Rad etildi','Отказ']};
  const label=(s:string)=>labels[s]?tr(...labels[s]):s;
  const name=(p:any)=>`${p.last_name} ${p.first_name}`.trim();
  const openInterviews=$derived((data?.interviews??[]).filter((i:any)=>i.status==='planned'));
  const calendarInterviews=$derived((data?.interviews??[]).map((i:any)=>({
    ...i, vacancy_id:data?.pipelines?.find((p:any)=>p.id===i.pipeline_id)?.vacancy_id??0,
    position:data?.pipelines?.find((p:any)=>p.id===i.pipeline_id)?.position??'',
    duration_min:i.duration_min??60, place:i.place??'', link:i.link??'', note:i.note??'', people:i.people??[]
  })));
  const calendarVacancies=$derived(Array.from(new Map([...(data?.vacancies??[]).map((v:any)=>[v.id,v]),...calendarInterviews.map((i:any)=>[i.vacancy_id,{id:i.vacancy_id,title:i.vacancy_title}])].filter(([id]:any)=>id)).values()) as {id:number;title:string}[]);
  const pending=(p:any)=>openInterviews.some((i:any)=>i.pipeline_id===p.id);
  const done=(p:any)=>(data?.interviews??[]).some((i:any)=>i.pipeline_id===p.id && i.kind!=='phone' && i.status==='done');
  const finalDone=(p:any)=>(data?.interviews??[]).some((i:any)=>i.pipeline_id===p.id && i.kind==='final' && i.status==='done');
  const choices=(p:any)=>(p.heads??data?.heads??[]).filter((h:any)=>p.head_ids?.includes(h.id) && h.id!==app.user?.id);
  const bucketOf=(p:any)=>p.guided_bucket||(p.ai_recommendation==='advance'?'match':p.ai_recommendation==='reserve'?'reserve':'');
  const candidatePipelines=$derived((data?.pipelines??[]).filter((p:any)=>
    (!vacancyFilter||p.vacancy_id===Number(vacancyFilter)) &&
    (candidateGroup==='all'||bucketOf(p)===candidateGroup)
  ));
  const candidateTabs=$derived([['match',tr('Mos keladiganlar','Подходящие')],['reserve',tr('Rezervdagilar','В резерве')],['all',tr('Barcha nomzodlar','Все кандидаты')]]);
  function goTab(next:string){tab=next;applicantId=0;const params=new URLSearchParams();if(next!=='requests'||hr)params.set('tab',next);if(vacancyFilter)params.set('vacancy',String(vacancyFilter));const hash=`#/team/hire${params.size?'?'+params:''}`;if(location.hash!==hash)location.hash=hash;}
  function addCandidateToVacancy(vacancyId:number){
    addVacancy=vacancyId;vacancyFilter=vacancyId;candidateGroup='all';goTab('candidates');
    modal={kind:'add',p:{id:vacancyId}};
  }
  function message(e:unknown) {
    const code=e instanceof ApiError?e.code:'';
    const messages:Record<string,[string,string]>={already_hired:['Bu nomzod allaqachon xodim sifatida rasmiylashtirilgan, uni o‘chirib bo‘lmaydi.','Кандидат уже оформлен сотрудником, удалить его нельзя.'],reason_required:['Xulosa yoki rad etish sababini yozing.','Укажите заключение или причину отказа.'],approval_ai_required:['Rezyumeni yuklang va yangi AI tahlilini bajaring.','Загрузите резюме и выполните актуальный анализ ИИ.'],approval_ai_stale:['Rezyume yangilangan. AI tahlilini qayta bajaring.','Резюме изменилось. Повторите анализ ИИ.'],interview_required:['Avval uchrashuvni o‘tkazing va xulosasini yozing.','Сначала завершите встречу и запишите заключение.'],interview_pending:['Avval belgilangan suhbatni yakunlang yoki bekor qiling.','Завершите или отмените уже назначенную встречу.'],invalid:['Sana va kiritilgan ma’lumotlarni tekshiring.','Проверьте дату и введённые данные.'],stale:['Holat o‘zgardi. Sahifani yangilang.','Состояние изменилось. Обновите страницу.']};
    return messages[code]?tr(...messages[code]):tr('Amal bajarilmadi. Qayta urinib ko‘ring.','Не удалось выполнить действие. Попробуйте ещё раз.');
  }
  async function load(){try{data=await api.get('/api/hire/workflow');error='';}catch(e){error=message(e);}}
  // live: any hiring change (here or by a colleague) — the tab counts and the open list follow at once
  onHireChange(()=>{countRequests();if(!modal&&!busy&&!ownList(tab))void load();});
  // the queue tab loads its own paged list (GET /api/hire/queue); the full workflow is loaded only for the other tabs
  const ownList=(t:string)=>t==='queue'||t==='decisions';      // these tabs load their own data
  onMount(()=>{pushState().then(s=>push=s).catch(()=>push='off');const timer=setInterval(()=>{if(!modal&&!busy&&!ownList(tab))load();},60000);return()=>clearInterval(timer);});
  $effect(()=>{if(!ownList(tab))void load();});     // on every switch to another tab: queue actions may have changed it
  function show(kind:string,p:any,interviewKind?:string){modal={kind,p};note='';date='';error='';toStage=0;reasonId=0;reviewer=choices(p)[0]?.id??0;form={starts_local:'',kind:interviewKind??(p.flow_step==='phone'?'phone':'office'),place:'',link:'',people:[],duration_min:60};}
  async function completed(advance: boolean) {
    modal = null;
    if (tab === 'queue') await queue?.refresh(advance,true);
    else await load();
  }
  async function action(p:any,action:string,advance=false){if(busy)return;busy=true;error='';try{await api.post(`/api/hire/workflow/${p.id}/action`,{action,note,start_date:date});await completed(advance);}catch(e){error=message(e);}finally{busy=false;}}
  async function setBucket(p:any,bucket:string|null){if(busy)return;busy=true;error='';try{await api.patch(`/api/hire/workflow/${p.id}/bucket`,{bucket});await load();}catch(e){error=message(e);}finally{busy=false;}}
  async function attachReserve(p:any){if(busy||!addVacancy)return;busy=true;error='';try{await api.post(`/api/hire/vacancies/${addVacancy}/applicants`,{applicant_id:p.applicant_id});await load();}catch(e){error=message(e);}finally{busy=false;}}
  async function deleteReserveCandidate(p:any){
    const prompt=tr(`${name(p)} nomzodini butunlay o‘chirasizmi? Uning barcha rezyumelari, vakansiyalardagi arizalari va tanlov tarixi ham o‘chadi. Bu amalni qaytarib bo‘lmaydi.`,`Удалить кандидата «${name(p)}» полностью? Все его резюме, заявки на вакансии и история подбора также будут удалены. Это действие нельзя отменить.`);
    if(!await confirmBox(prompt)||busy)return;busy=true;error='';
    try{await api.del(`/api/hire/applicants/${p.applicant_id}`);await load();}
    catch(e){error=message(e);}finally{busy=false;}
  }
  async function submit(e:SubmitEvent){e.preventDefault();if(busy)return;const {kind,p}=modal;
    const advance=(e.submitter as HTMLButtonElement | null)?.value==='next';
    if(['phone','call_result','reject','start','screen'].includes(kind))return action(p,kind,advance);
    busy=true;error='';try{
      if(kind==='schedule')await api.post(`/api/hire/pipeline/${p.id}/interviews`,form);
      if(kind==='reschedule')await api.patch(`/api/hire/interviews/${p.id}`,{starts_local:form.starts_local,status:'planned'});
      if(kind==='done'||kind==='absent'||kind==='cancel')await api.patch(`/api/hire/interviews/${p.id}`,{status:kind==='done'?'done':'cancelled',outcome:kind==='absent'?tr('Nomzod kelmadi: ','Кандидат не пришёл: ')+note:note});
      if(kind==='approval')await api.post(`/api/hire/pipeline/${p.id}/approval`,{reviewer_id:reviewer,summary:note});
      if(kind==='approve'||kind==='decline')await api.post(`/api/hire/approvals/${p.approval_id}/decision`,{status:kind==='approve'?'approved':'rejected',reason:note,start_date:date});
      if(kind==='do_not_contact')await api.post(`/api/hire/workflow/${p.id}/do-not-contact`,{reason:note});
      if(kind==='move')await api.post(`/api/hire/pipeline/${p.id}/move`,{from_status_id:p.status_id,to_status_id:toStage,reason_id:rejectionStage?reasonId:null,comment:note});
      if(kind==='note')await api.post(`/api/hire/applicants/${p.applicant_id}/notes`,{body:note});
      await completed(advance);
    }catch(e){error=message(e);}finally{busy=false;}
  }
  let decisionsCount=$state<number|null>(null);
  const decider=$derived(!hr||has('head'));
  const decisionsTab=$derived(decider?[['decisions',tr('Mening qarorlarim','Мои решения')]]:[]);
  // a department head (not HR) asks for people here; HR approves those requests in «Заявки на вакансию»
  const asker=$derived(!hr&&!!app.user?.roles.includes('head'));
  const myRequestsTab=$derived(asker?[['myrequests',tr('Mening arizalarim','Мои заявки')]]:[]);
  let inbox:RequestsInbox|undefined=$state();
  // HR: requests from department heads that wait for HR (shown on the «Вакансии» tab); refreshed when a notification arrives and every minute
  let reqCount=$state(0);
  // the head: HR approved / declined a request or opened a vacancy for them — unread notifications leading to «Мои заявки».
  // They show as a badge on the tab; opening the tab reads them and marks those requests «Новое»
  const myReqNotes=$derived(asker?notif.items.filter((n:any)=>!n.read&&String(n.link??'').includes('tab=myrequests')):[]);
  let freshSince=$state('');
  $effect(()=>{if(tab!=='myrequests'||!myReqNotes.length)return;const oldest=Math.min(...myReqNotes.map((n:any)=>Date.parse(n.created_at)));
    freshSince=new Date(oldest-60_000).toISOString();void markRead(myReqNotes.map((n:any)=>n.id));});
  const hrWaits=(r:any)=>r.data?.guided&&r.status==='new'&&(!r.approval_status||r.approval_status==='approved'||r.approval_status==='unassigned');
  async function countRequests(){if(!hr)return;try{const [r,a]=await Promise.all([api.get('/api/hire/requests'),api.get('/api/hire/asks')]);reqCount=r.requests.filter(hrWaits).length+a.asks.filter((x:any)=>!x.done_at).length;}catch{/* keep the last count */}}
  $effect(()=>{void notif.unread;void tab;countRequests();});
  // a new notification (a head's request, a decision): the open queue shows it without a reload
  let seenUnread=-1;
  $effect(()=>{const n=notif.unread;if(seenUnread>=0&&n>seenUnread&&tab==='queue')void queue?.refresh();seenUnread=n;});
  onMount(()=>{const t=setInterval(()=>{if(!document.hidden)countRequests();},60000);return()=>clearInterval(t);});
  const tabs=$derived(hr
    ? [...(standalone?[['queue',tr('Navbat','Очередь')]]:[]),...decisionsTab,['requests',tr('Vakansiya arizalari','Заявки на вакансию')],['vacancies',tr('Vakansiyalar','Вакансии')],['candidates',tr('Nomzodlar','Кандидаты')],['interviews',tr('Suhbatlar','Собеседования')],['ready',tr('Ishga chiqadiganlar','Выход на работу')]]
    : [...decisionsTab,...myRequestsTab,['vacancies',tr('Vakansiyalar','Вакансии')],['candidates',tr('Nomzodlar','Кандидаты')],['interviews',tr('Suhbatlar','Собеседования')],['ready',tr('Ishga chiqadiganlar','Выход на работу')]]);
  const modalTitle=()=>(({schedule:tr('Suhbat belgilash','Назначить собеседование'),reschedule:tr('Vaqtini o‘zgartirish','Перенести встречу'),done:tr('Suhbat xulosasi','Итоги собеседования'),absent:tr('Nomzod kelmadi','Кандидат не пришёл'),cancel:tr('Suhbatni bekor qilish','Отменить встречу'),approval:tr('Rahbarga qaror uchun yuborish','Отправить руководителю на решение'),approve:tr('Nomzodni tasdiqlash','Одобрить кандидата'),decline:tr('Nomzodni rad etish','Отклонить кандидата'),reject:tr('Nomzodni rad etish','Отклонить кандидата'),phone:tr('Telefon suhbati natijasi','Итог телефонного разговора'),call_result:tr('Telefon suhbati natijasi','Итог телефонного разговора'),move:tr('Bosqich va natija','Этап и результат'),note:tr('Izoh yozish','Добавить заметку'),start:tr('Ishga chiqish sanasi','Дата выхода'),do_not_contact:tr('Rezervdan chiqarish','Удалить из резерва')} as Record<string,string>)[modal?.kind as string]??tr('Keyingi qadam','Следующий шаг'));
</script>

{#if !standalone}<section class="card guide-intro">
  <h2>{tr('Har bir nomzod uchun keyingi qadam aniq','Следующий шаг для каждого кандидата')}</h2>
  <p>{hr?tr('Vakansiyani tasdiqlang, nomzod bilan suhbatlashing va rahbarga qaror uchun yuboring.','Одобрите вакансию, проведите собеседование и передайте кандидата руководителю.'):tr('Vakansiya yarating, jarayonni kuzating va sizga yuborilgan nomzod bo‘yicha qaror bering.','Создайте заявку, следите за подбором и принимайте решения по направленным вам кандидатам.')}</p>
  <details><summary>{tr('Suhbat eslatmalari','Напоминания о встречах')}</summary>
  <p class="muted">{tr('Suhbatlardan 1 kun va 30 daqiqa oldin avtomatik eslatma beriladi. Barcha vaqtlar Toshkent vaqti bilan.','Автоматические напоминания за день и за 30 минут. Всё время указано по Ташкенту.')}</p>
  {#if push==='on'}<p>{tr('Qurilma bildirishnomalari yoqilgan.','Уведомления устройства включены.')}</p>{:else if push==='idle'}<button class="btn" onclick={subscribe}>{tr('Qurilmaga eslatmalarni yoqish','Включить напоминания на устройстве')}</button>{:else if push==='denied'}<p>{tr('Brauzer bildirishnomalari bloklangan. Eslatmalar portal ichida saqlanadi.','Уведомления заблокированы браузером. Напоминания сохраняются в портале.')}</p>{:else if push==='off'}<p>{tr('Bu qurilmada push-eslatma mavjud emas. Eslatmalarni portalda ko‘rasiz.','Push на этом устройстве недоступен. Напоминания видны в портале.')}</p>{/if}
  <a href="#/profile/settings">{tr('Telefon va brauzer bildirishnomalarini sozlash','Настроить уведомления на устройстве')}</a>
  </details>
</section>{/if}
<nav class="guide-tabs" aria-label={tr('Ishga qabul qilish bo‘limlari','Разделы найма')}>
  {#if standalone}<a class="btn" href="#/team">← {tr('Mening jamoam','Моя команда')}</a>{/if}
  {#each tabs as t}<button class="btn" class:grad={tab===t[0]} aria-current={tab===t[0]?'page':undefined} onclick={()=>goTab(t[0])}>{t[1]}{t[0]==='interviews'&&data?` (${openInterviews.length})`:''}{t[0]==='decisions'&&decisionsCount?` (${decisionsCount})`:''}{#if t[0]==='myrequests'&&myReqNotes.length}<span class="req-badge" title={tr('HR javob berdi','Есть ответ HR')}>{myReqNotes.length}</span>{/if}{#if t[0]==='requests'&&hr&&reqCount}<span class="req-badge" title={tr('HR tasdig‘ini kutayotgan arizalar','Заявки, ожидающие HR')}>{reqCount}</span>{/if}</button>{/each}
  {#if standalone}<span class="team-bell"><NotifyBell /></span>{/if}
</nav>
{#if error&&!modal}<div class="alert" role="alert">{error} <button class="btn" onclick={load}>{tr('Qayta urinish','Повторить')}</button></div>{/if}
{#if tab==='queue' && hr}<Queue bind:this={queue} bind:vacancyId={vacancyFilter} onaction={show} onadd={id=>modal={kind:'add',p:{id}}} onrequest={()=>newRequest=true} onrequests={()=>goTab('requests')} />
{:else if tab==='decisions'}<Decisions oncount={n=>decisionsCount=n} />
{:else if tab==='vacancies'}<Vacancies immersive={standalone} bind:vacancyId={vacancyFilter} />
{:else if tab==='requests'&&hr}<RequestsInbox bind:this={inbox} mode="hr" onnew={()=>newRequest=true} oncount={n=>reqCount=n} />
{:else if tab==='myrequests'||tab==='requests'}<RequestsInbox bind:this={inbox} mode="head" {freshSince} onnew={()=>{reqPrefill=null;reqEditId=0;newRequest=true;}} onedit={(id,d)=>{reqPrefill=d;reqEditId=id;newRequest=true;}} onrepeat={(d)=>{reqPrefill=d;reqEditId=0;newRequest=true;}} />
{:else if !data}<p>{tr('Yuklanmoqda…','Загрузка…')}</p>
{:else if tab==='interviews'}
  {#if calendarVacancies.length}<label class="f interview-vacancy">{tr('Vakansiya','Вакансия')}<select bind:value={vacancyFilter}><option value={0}>{tr('Barcha vakansiyalar','Все вакансии')}</option>{#each calendarVacancies as v}<option value={v.id}>{v.title}</option>{/each}</select></label>{/if}
  <Interviews guidedEvents={calendarInterviews} selectedVacancyId={vacancyFilter} onGuidedAction={hr ? (kind,id)=>{const interview=data.interviews.find((i:any)=>i.id===id);if(interview)show(kind,interview);} : undefined} />
{:else if tab==='candidates'&&applicantId}
  <p><a class="btn" href="#/team/hire?tab=candidates">← {tr('Nomzodlar ro‘yxatiga qaytish','Вернуться к списку кандидатов')}</a></p>
  <Applicant id={applicantId}/>
{:else}
  {#if tab==='candidates'}
    <nav class="guide-tabs candidate-tabs" aria-label={tr('Nomzodlar toifasi','Категория кандидатов')}>
      {#each candidateTabs as t}<button class="btn" class:grad={candidateGroup===t[0]} aria-pressed={candidateGroup===t[0]} onclick={()=>candidateGroup=t[0]}>{t[1]}{t[0]==='match'?` (${data.pipelines.filter((p:any)=>bucketOf(p)==='match'&&(!vacancyFilter||p.vacancy_id===Number(vacancyFilter))).length})`:t[0]==='reserve'?` (${data.pipelines.filter((p:any)=>bucketOf(p)==='reserve'&&(!vacancyFilter||p.vacancy_id===Number(vacancyFilter))).length})`:''}</button>{/each}
    </nav>
    <div class="guide-actions candidate-filters">
      <label class="f">{tr('Vakansiya bo‘yicha','По вакансии')}<select bind:value={vacancyFilter}><option value={0}>{tr('Barcha vakansiyalar','Все вакансии')}</option>{#each data.vacancies as v}<option value={v.id}>{v.title}{v.state==='open'?'':` · ${label(v.state)}`}</option>{/each}</select></label>
      {#if hr}<label class="f">{tr('Nomzodni vakansiyaga qo‘shish','Добавить кандидата в вакансию')}<select bind:value={addVacancy}><option value={0}>{tr('Ochiq vakansiyani tanlang','Выберите открытую вакансию')}</option>{#each data.vacancies.filter((v:any)=>v.state==='open') as v}<option value={v.id}>{v.title}</option>{/each}</select></label>{#if addVacancy}<button class="btn grad add-candidate" onclick={()=>modal={kind:'add',p:{id:addVacancy}}}>{tr('Yangi nomzod tanlash','Добавить нового кандидата')}</button>{/if}{/if}
    </div>
  {/if}
  <div class="stack">
  {#each (tab==='candidates'?candidatePipelines:data.pipelines.filter((p:any)=>['approved','ready','hired'].includes(p.flow_step))) as p (p.id)}
    <article class="card stack">
      <div><h2>{name(p)}</h2><p class="muted">{p.title}</p></div>
      {#if p.phone}<p><b>{tr('Telefon','Телефон')}:</b> <a href={`tel:${p.phone}`}>{p.phone}</a></p>{/if}
      <p class="next">{label(p.flow_step)}{p.start_date?` · ${p.start_date}`:''}</p>
      {#if tab==='candidates'}<p class="muted">{tr('Toifa','Категория')}: {bucketOf(p)==='match'?tr('Mos keladi','Подходит'):bucketOf(p)==='reserve'?tr('Rezervda','В резерве'):tr('Hali belgilanmagan','Не определена')}</p>{/if}
      {#if p.flow_step==='resume'}<p>{tr('Rezyumeni yuklang, AI tahlilini ko‘ring, so‘ng telefon suhbatiga o‘ting.','Загрузите резюме, ознакомьтесь с анализом ИИ и переходите к звонку.')}</p>{/if}
      {#if p.phone_summary}<p><b>{tr('Telefon suhbati: ','Телефонный разговор: ')}</b>{p.phone_summary}</p>{/if}
      {#if p.approval_summary}<p><b>{tr('HR xulosasi: ','Заключение HR: ')}</b>{p.approval_summary}</p>{/if}
      {#if p.decision_reason || (p.flow_step==='rejected'&&p.comment)}<p>{p.decision_reason||p.comment}</p>{/if}
      <div class="guide-actions">
        {#if hr}<a class="btn" href={`#/team/hire?tab=candidates&applicant=${p.applicant_id}`}>{tr('Rezyume va AI tahlili','Резюме и анализ ИИ')}</a>{/if}
        {#if hr&&tab==='candidates'&&p.flow_step!=='rejected'&&p.flow_step!=='hired'}<button class="btn" disabled={busy||bucketOf(p)==='match'} onclick={()=>setBucket(p,'match')}>{tr('Mos keladiganlarga qo‘shish','В подходящие')}</button><button class="btn" disabled={busy||bucketOf(p)==='reserve'} onclick={()=>setBucket(p,'reserve')}>{tr('Rezervga olish','В резерв')}</button>{#if p.guided_bucket}<button class="btn" disabled={busy} onclick={()=>setBucket(p,null)}>{tr('Belgini olib tashlash','Снять отметку')}</button>{/if}{/if}
        {#if hr&&tab==='candidates'&&bucketOf(p)==='reserve'&&addVacancy&&p.vacancy_id!==Number(addVacancy)&&!data.pipelines.some((x:any)=>x.applicant_id===p.applicant_id&&x.vacancy_id===Number(addVacancy))}<button class="btn grad" disabled={busy} onclick={()=>attachReserve(p)}>{tr('Tanlangan vakansiyaga qo‘shish','Добавить в выбранную вакансию')}</button>{/if}
        {#if hr&&tab==='candidates'&&bucketOf(p)==='reserve'}<button class="btn danger" disabled={busy} onclick={()=>show('do_not_contact',p)}>{tr('Qayta murojaat qilinmasin','Больше не связываться')}</button><button class="btn danger" disabled={busy} onclick={()=>deleteReserveCandidate(p)}>{tr('Nomzod va rezyumelarni butunlay o‘chirish','Удалить кандидата и резюме полностью')}</button>{/if}
        {#if hr && p.vacancy_state==='open'}
          {#if p.flow_step==='resume'}<button class="btn grad" disabled={busy} onclick={()=>action(p,'call')}>{tr('Telefon suhbatini boshlash','Начать телефонный разговор')}</button>{#if p.has_resume}<button class="btn" disabled={busy||!p.has_ai} onclick={()=>action(p,'screen')}>{tr('AI tahlilidan keyin davom etish','Продолжить после анализа ИИ')}</button>{/if}{/if}
          {#if p.flow_step==='phone'&&!pending(p)}<button class="btn grad" onclick={()=>show('schedule',p)}>{tr('Telefon suhbatini belgilash','Назначить звонок')}</button>{/if}
          {#if p.flow_step==='interview'&&!done(p)&&!pending(p)}<button class="btn grad" onclick={()=>show('schedule',p)}>{tr('Uchrashuv belgilash','Назначить встречу')}</button>{/if}
          {#if p.flow_step==='phone'&&!pending(p)}<button class="btn" onclick={()=>show('phone',p)}>{tr('Telefon suhbati o‘tkazildi','Звонок уже состоялся')}</button>{/if}
          {#if p.flow_step==='interview'&&done(p)&&!pending(p)}
            <section class="next-step" aria-label={tr('Suhbatdan keyingi qadam','Следующий шаг после собеседования')}>
              <h3>{finalDone(p)?tr('Yakuniy suhbat tugadi. Qaror uchun yuboring:','Заключительная встреча завершена. Передайте кандидата на решение:'):tr('Uchrashuv yakunlandi. Keyingi qadamni tanlang:','Встреча завершена. Выберите следующий шаг:')}</h3>
              {#if !finalDone(p)}<p>{tr('Yakuniy suhbat o‘tkazish yoki nomzodni suhbat natijasi bilan vakansiyani yaratgan bo‘lim boshlig‘iga yuborish mumkin.','Можно провести заключительную встречу или отправить кандидата с итогом собеседования руководителю отдела, создавшему вакансию.')}</p><button class="btn" onclick={()=>show('schedule',p,'final')}>{tr('Yakuniy suhbat belgilash','Назначить заключительную встречу')}</button>{/if}
              {#if choices(p).length}<p class="muted">{tr('Qaror beruvchi bo‘lim boshlig‘i','Руководитель, принимающий решение')}: <b>{choices(p)[0].name}</b></p><button class="btn grad" onclick={()=>show('approval',p)}>{tr('Bo‘lim boshlig‘iga yuborish','Отправить руководителю отдела')}</button>
              {:else}<p class="muted">{tr('Vakansiyani yaratgan bo‘lim boshlig‘i topilmadi. HR vakansiya so‘rovini tekshirishi kerak.','Не найден руководитель, создавший вакансию. HR нужно проверить заявку на вакансию.')}</p>{/if}
              <button class="btn" onclick={()=>show('reject',p)}>{tr('Nomzodni rad etish','Отклонить кандидата')}</button>
            </section>
          {/if}
          {#if p.flow_step==='approved'}<button class="btn grad" onclick={()=>show('start',p)}>{tr('Ishga chiqish sanasini belgilash','Назначить дату выхода')}</button>{/if}
          {#if ['resume','phone'].includes(p.flow_step)||p.flow_step==='interview'&&!done(p)}<button class="btn" onclick={()=>show('reject',p)}>{tr('Rad etish','Отклонить')}</button>{/if}
        {/if}
        {#if p.flow_step==='decision'&&p.reviewer_id===app.user?.id}<button class="btn grad" onclick={()=>show('approve',p)}>{tr('Tasdiqlash','Одобрить')}</button><button class="btn" onclick={()=>show('decline',p)}>{tr('Rad etish','Отклонить')}</button>{/if}
        {#if admin&&p.flow_step==='ready'}<button class="btn grad" onclick={()=>onboard=p.id}>{tr('Xodimni rasmiylashtirish','Оформить сотрудника')}</button>{/if}
      </div>
      {#if pending(p)}<p>{tr('Suhbat belgilangan. Vaqti va amallar “Suhbatlar” bo‘limida.','Встреча назначена. Время и действия — в разделе «Собеседования».')}</p>{/if}
      {#if p.snapshot}<details><summary>{tr('Qaror uchun rezyume va AI xulosasi','Резюме и анализ ИИ для решения')}</summary><p>{p.snapshot.profile?.raw_text}</p>{#if p.snapshot.review?.result}{@const result=p.snapshot.review.result}<p><b>{tr('AI xulosasi','Заключение ИИ')}</b> · {result.score ?? '—'}/100</p><p>{result.summary}</p>{#if result.reason}<p>{result.reason}</p>{/if}{#each [['strengths',tr('Kuchli tomonlari','Сильные стороны')],['gaps',tr('Yetishmayotgan tajriba','Недостающий опыт')],['risks',tr('E’tibor beriladigan jihatlar','На что обратить внимание')]] as section}{#if result[section[0]]?.length}<h3>{section[1]}</h3><ul>{#each result[section[0]] as item}<li>{item}</li>{/each}</ul>{/if}{/each}<p class="muted">{tr('AI tavsiya beradi. Yakuniy qarorni rahbar qabul qiladi.','ИИ даёт рекомендацию. Решение принимает руководитель.')}</p>{/if}</details>{/if}
      <details><summary>{tr('Jarayon tarixi','История подбора')}</summary>{#each data.history.filter((h:any)=>h.pipeline_id===p.id) as h}<p><b>{h.author}</b> · {fmtDT(h.created_at)} · {label(h.step)}<br />{h.note}</p>{/each}{#each data.interviews.filter((i:any)=>i.pipeline_id===p.id&&i.outcome) as i}<p>{fmtDT(i.starts_at)} · {i.outcome}</p>{/each}</details>
    </article>
  {:else}<section class="card"><p>{tr(candidateGroup==='match'?'Mos keladigan nomzodlar hozircha yo‘q. Nomzod kartasida “Mos keladiganlarga qo‘shish” tugmasini bosing.':candidateGroup==='reserve'?'Rezervda nomzodlar hozircha yo‘q. Nomzod kartasida “Rezervga olish” tugmasini bosing.':'Hozircha nomzodlar yo‘q. Avval vakansiyani tanlab, nomzod qo‘shing.','Кандидатов в этой категории пока нет. Выберите вакансию и добавьте кандидата.')}</p></section>{/each}
  </div>
{/if}

{#if newRequest}<Requests guided modalOnly initialOpen direct prefill={reqPrefill} editId={reqEditId} onclose={()=>{newRequest=false;reqPrefill=null;reqEditId=0;void inbox?.load();void queue?.refresh();}} />{/if}
{#if modal?.kind==='add'}<AddCandidate vacancyId={modal.p.id} batchFirst={tab==='queue'} onclose={()=>{modal=null;void queue?.refresh();}} ondone={()=>{const vacancyId=modal.p.id;addVacancy=vacancyId;vacancyFilter=vacancyId;candidateGroup='all';void completed(false);}} />
{:else if modal}<Modal onclose={()=>{if(!busy){modal=null;error='';}}}>
  <form class="stack" onsubmit={submit}>
    <h2>{modalTitle()}</h2>{#if modal.p.first_name}<p>{name(modal.p)}</p>{/if}
    {#if modal.kind==='schedule'||modal.kind==='reschedule'}
      <label class="f">{tr('Sana va vaqt (Toshkent)','Дата и время (Ташкент)')}<input type="datetime-local" required bind:value={form.starts_local}/></label>
      {#if modal.kind==='schedule'}
        <label class="f">{tr('Suhbat turi','Вид встречи')}<select bind:value={form.kind}>{#if modal.p.flow_step==='phone'||modal.p.guided===false}<option value="phone">{tr('Telefon orqali','По телефону')}</option>{/if}{#if modal.p.flow_step!=='phone'||modal.p.guided===false}<option value="office">{tr('Ofisda','В офисе')}</option><option value="online">{tr('Onlayn','Онлайн')}</option><option value="final">{tr('Yakuniy uchrashuv','Заключительная встреча')}</option>{/if}</select></label>
        {#if form.kind!=='phone'}<label class="f">{tr('Joy','Место')}<input bind:value={form.place} maxlength="200" /></label><label class="f">{tr('Onlayn havola','Ссылка на встречу')}<input type="url" bind:value={form.link} required={form.kind==='online'}/></label>{/if}
        <label class="f">{tr('Davomiyligi (daqiqa)','Длительность (минут)')}<input type="number" min="5" max="600" bind:value={form.duration_min} required/></label>
        {#each choices(modal.p) as h}<label><input type="checkbox" bind:group={form.people} value={h.id}/> {h.name} · {tr('Bo‘lim boshlig‘i','Руководитель отдела')}</label>{/each}
      {/if}
      <p class="muted">{tr('Eslatmalar avtomatik: 1 kun va 30 daqiqa oldin. O‘tib ketgan eslatmalar yuborilmaydi.','Напоминания автоматически: за день и за 30 минут. Прошедшие напоминания не отправляются.')}</p>
    {:else if modal.kind==='start'}<label class="f">{tr('Ishga chiqish sanasi','Дата выхода')}<input type="date" min={data?.today} required bind:value={date}/></label><p>{tr('Administratorga rasmiylashtirish uchun xabar yuboriladi.','Администратор получит уведомление для оформления.')}</p>
    {:else if modal.kind==='move'}
      <label class="f">{tr('Keyingi bosqich','Следующий этап')}<select bind:value={toStage} required><option value={0} disabled>{tr('Bosqichni tanlang','Выберите этап')}</option>{#each stages.filter(s=>s.id!==modal.p.status_id) as s}<option value={s.id}>{(uz&&s.name_uz)||s.name}</option>{/each}</select></label>
      {#if rejectionStage}<label class="f">{tr('Rad etish sababi','Причина отказа')}<select bind:value={reasonId} required><option value={0} disabled>—</option>{#each hs.meta?.reasons.filter(r=>r.active) ?? [] as r}<option value={r.id}>{(uz&&r.name_uz)||r.name}</option>{/each}</select></label>{/if}
      <label class="f">{tr('Natija yoki izoh','Результат или заметка')}<textarea bind:value={note} maxlength="1000" rows="4"></textarea></label>
    {:else}
        {#if modal.kind==='approval'}<p>{tr('Vakansiyani yaratgan bo‘lim boshlig‘i','Руководитель отдела, создавший вакансию')}: <b>{choices(modal.p)[0]?.name}</b></p>{/if}
        {#if modal.kind==='approve'}<label class="f">{tr('Nomzod ishni qaysi sanadan boshlaydi?','С какой даты кандидат выходит на работу?')}<input type="date" min={data?.today} required bind:value={date}/></label><p class="muted">{tr('Tasdiqlangach, nomzod administratorga xodimlar bazasiga qo‘shish uchun yuboriladi.','После подтверждения кандидат будет передан администратору для оформления в базе сотрудников.')}</p>{/if}
      {#if modal.kind==='do_not_contact'}<p>{tr('Nomzod rezervdan olib tashlanadi va HR bu nomzodni boshqa vakansiyaga qo‘sha olmaydi. Sabab bazada saqlanadi.','Кандидат будет удалён из резерва. HR не сможет добавить его в другие вакансии. Причина сохранится в базе.')}</p>{/if}
      <label class="f">{tr(modal.kind==='do_not_contact'?'Nega qayta murojaat qilinmasin?':'Xulosa yoki sabab',modal.kind==='do_not_contact'?'Почему больше не связываться?':'Заключение или причина')}<textarea bind:value={note} required={modal.kind!=='approve'} maxlength="2000" rows="5"></textarea></label>
    {/if}
    {#if error}<p class="alert" role="alert">{error}</p>{/if}
    <div class="guide-actions">
      {#if tab==='queue'}<button class="btn grad" value="next" disabled={busy || (modal.kind==='move' && (!toStage || (rejectionStage && !reasonId)))}>{tr('Saqlash va keyingisi','Сохранить и открыть следующего')}</button>{/if}
      <button class="btn" class:grad={tab!=='queue'} disabled={busy || (modal.kind==='move' && (!toStage || (rejectionStage && !reasonId)))}>{busy?tr('Saqlanmoqda…','Сохранение…'):tr('Saqlash','Сохранить')}</button>
      <button type="button" class="btn" disabled={busy} onclick={()=>{modal=null;error='';}}>{tr('Yopish','Закрыть')}</button>
    </div>
  </form>
</Modal>{/if}
{#if onboard}<Onboard pipelineId={onboard} onclose={()=>onboard=0} ondone={load}/>{/if}
<style>
  .interview-vacancy { display:block; max-width:22rem; margin-bottom:1rem; }
  .guide-intro { margin-bottom: 1rem; } .guide-intro p { margin: .6rem 0; }
  .candidate-tabs { margin-bottom:.75rem; } .candidate-filters { align-items:end; margin-bottom:1rem; } .candidate-filters .f { min-width:min(20rem,100%); } .add-candidate { align-self:end; } .danger { color:var(--danger,#e66); }
  .next-step { display:grid; gap:.65rem; padding:1rem; border:1px solid var(--border); border-radius:.8rem; background:var(--card-2); } .next-step h3,.next-step p { margin:0; }
  .guide-tabs,.guide-actions { display:flex;flex-wrap:wrap;gap:.65rem; }
  .team-bell { margin-left:auto; display:inline-flex; align-items:center; }
  .req-badge { margin-left:.4rem; min-width:1.4em; padding:0 .4em; border-radius:999px; background:var(--bad); color:#fff; font-size:.8em; line-height:1.4em; display:inline-block; text-align:center; } .guide-tabs { margin:1rem 0 1.5rem; }
  .next { font-weight:650;background:var(--card-2);padding:.8rem 1rem;border-radius:.65rem;border-left:3px solid var(--accent); }
  summary { cursor:pointer;font-weight:600; } details { border-top:1px solid var(--border);padding-top:.8rem; }
  details p { white-space:pre-wrap; } p { overflow-wrap:anywhere; } h2 { font-size:1.2rem; }
  @media(max-width:600px){.guide-actions .btn{flex:1 1 100%;}.guide-tabs .btn{flex:1 1 40%;}}
</style>
