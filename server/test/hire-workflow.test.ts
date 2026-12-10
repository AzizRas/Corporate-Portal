import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createDb } from './helpers.js';
const base=process.env.TEST_DATABASE_URL||'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL=`${base}/portal_test_hire_workflow`;
process.env.ADMIN_PASSWORD='admin-test-1';
process.env.UPLOAD_DIR='/tmp/portal-test-hire-workflow';
let app:any,pool:pg.Pool,hr:string,head:string,otherHead:string,admin:string,op:string,manager:string;
let pid:number,aid:number,vid:number,hrid:number,headid:number,nodeid:number;
const state=async(id:number)=>(await pool.query('SELECT flow_step,waiting_on,due_at,step_entered_at,ai_state FROM hire_pipeline WHERE id=$1',[id])).rows[0];
const call=(cookie:string,method:string,url:string,payload?:any)=>app.inject({method,url,headers:{cookie},payload});
async function login(login:string,password='demo12345') {const r=await app.inject({method:'POST',url:'/api/login',payload:{login,password}});assert.equal(r.statusCode,200,r.body);return r.headers['set-cookie'].split(';')[0];}
before(async()=>{
 const c=new pg.Client({connectionString:`${base}/postgres`});await c.connect();await c.query('DROP DATABASE IF EXISTS portal_test_hire_workflow WITH (FORCE)');await createDb(c,'portal_test_hire_workflow');await c.end();
 await (await import('../src/migrate.js')).migrate(false);const seed=await import('../src/seed.js');await seed.ensureBase();await seed.seedDemo();
 pool=(await import('../src/db.js')).pool;
 await pool.query("INSERT INTO user_roles(user_id,role) SELECT id,'head' FROM users WHERE login='op2' ON CONFLICT DO NOTHING");
 app=await(await import('../src/app.js')).buildApp();
 hr=await login('hr');head=await login('head');otherHead=await login('op2');op=await login('op1');manager=await login('rustam');admin=await login('admin','admin-test-1');
 hrid=(await pool.query("SELECT id FROM users WHERE login='hr'")).rows[0].id;headid=(await pool.query("SELECT id FROM users WHERE login='head'")).rows[0].id;nodeid=(await pool.query("SELECT id FROM org_nodes WHERE head_user_id=$1 ORDER BY id LIMIT 1",[headid])).rows[0].id;
});
after(async()=>{await app?.close();await pool?.end();});
test('guided portal rejects employees and supervisors; accepts HR and department head',async()=>{
 for(const cookie of [op,manager])assert.equal((await call(cookie,'GET','/api/hire/workflow')).statusCode,403);
 for(const cookie of [hr,head,admin])assert.equal((await call(cookie,'GET','/api/hire/workflow')).statusCode,200);
});
test('vacancy approval is atomic, rejection reason required, candidates cannot skip stages',async()=>{
 const r=await call(head,'POST','/api/hire/requests',{guided:true,data:{title:'Workflow test',description:'Sales experience, two years at least',quota:1}});assert.equal(r.statusCode,200,r.body);
 const rid=r.json().request.id;
 const other=await call(otherHead,'POST','/api/hire/requests',{guided:true,data:{title:'Other department',description:'Separate request for another department',quota:1}});assert.equal(other.statusCode,200,other.body);
 const own=(await call(head,'GET','/api/hire/requests')).json().requests;
 assert.deepEqual(own.map((x:any)=>x.id),[rid],'a head request goes to HR, not to another head for approval');
 assert.deepEqual((await call(otherHead,'GET','/api/hire/requests')).json().requests.map((x:any)=>x.id),[other.json().request.id],'another department head sees only their own request');
 const all=(await call(hr,'GET','/api/hire/requests')).json().requests.map((x:any)=>x.id);
 assert.ok(all.includes(rid)&&all.includes(other.json().request.id),'HR sees requests from all departments');
 assert.deepEqual((await call(admin,'GET','/api/hire/requests')).json().requests,[],'admin without HR role does not see hiring request history');
 assert.equal((await call(hr,'POST',`/api/hire/requests/${rid}/decline`,{note:' '})).statusCode,400);
 const accepts=await Promise.all([call(hr,'POST',`/api/hire/requests/${rid}/accept`,{}),call(hr,'POST',`/api/hire/requests/${rid}/accept`,{})]);
 assert.deepEqual(accepts.map(r=>r.statusCode).sort(),[200,409]);vid=accepts.find(r=>r.statusCode===200).json().vacancy.id;
 assert.ok((await call(hr,'GET','/api/hire/workflow')).json().vacancies.some((v:any)=>v.id===vid),'HR can select the newly approved vacancy when adding the first candidate');
 assert.deepEqual((await call(head,'GET','/api/hire/workflow')).json().vacancies,[],'department head does not get HR vacancy controls');
 const a=await call(hr,'POST','/api/hire/applicants',{first_name:'Workflow',last_name:'Candidate',phone:'+998901110999'});assert.equal(a.statusCode,200,a.body);aid=a.json().applicant.id;
 const p=await call(hr,'POST',`/api/hire/vacancies/${vid}/applicants`,{applicant_id:aid});assert.equal(p.statusCode,200,p.body);pid=p.json().pipeline.id;
 assert.equal((await pool.query('SELECT hiring_manager_id FROM hire_vacancies WHERE id=$1',[vid])).rows[0].hiring_manager_id,headid,'the head who asked for the vacancy decides on its candidates');
 let st=await state(pid);
 assert.equal(st.waiting_on,'hr');assert.equal(st.ai_state,'none');assert.ok(st.due_at>st.step_entered_at,'new candidate gets a deadline');
 assert.equal((await call(hr,'POST',`/api/hire/workflow/${pid}/action`,{action:'screen'})).statusCode,409);
 assert.equal((await call(hr,'POST',`/api/hire/workflow/${pid}/action`,{action:'start',start_date:'2031-01-01'})).statusCode,409);
 const hired=(await pool.query("SELECT id FROM hire_statuses WHERE type='hired' LIMIT 1")).rows[0].id;
 assert.equal((await call(hr,'POST',`/api/hire/pipeline/${pid}/move`,{to_status_id:hired})).statusCode,409);
 assert.equal((await call(admin,'POST',`/api/hire/pipeline/${pid}/onboard`,{})).statusCode,409);
 await pool.query(`INSERT INTO hire_resumes(applicant_id,filename,mime,size,data,created_by) VALUES($1,'cv.txt','text/plain',2,$2,$3)`,[aid,Buffer.from('CV'),hrid]);
 await pool.query(`INSERT INTO hire_applicant_profile(applicant_id,data,raw_text,source,updated_by) VALUES($1,'{}','Sales experience','manual',$2)`,[aid,hrid]);
 await pool.query(`INSERT INTO hire_ai_reviews(pipeline_id,applicant_id,result,model,created_by) VALUES($1,$2,'{"summary":"Suitable","score":80}','test',$3)`,[pid,aid,hrid]);
 assert.equal((await state(pid)).ai_state,'fresh');
 await pool.query(`UPDATE hire_applicant_profile SET updated_at=now()+interval '1 second' WHERE applicant_id=$1`,[aid]);
 assert.equal((await state(pid)).ai_state,'stale','profile edited after the review');
 assert.equal((await call(hr,'POST',`/api/hire/workflow/${pid}/action`,{action:'screen'})).json().error,'approval_ai_required');
 await pool.query(`INSERT INTO hire_ai_reviews(pipeline_id,applicant_id,result,model,created_by,created_at) VALUES($1,$2,'{"summary":"Suitable","score":80}','test',$3,now()+interval '2 seconds')`,[pid,aid,hrid]);
 assert.equal((await state(pid)).ai_state,'fresh');
 assert.ok((await call(hr,'GET','/api/hire/workflow')).json().pipelines.find((x:any)=>x.id===pid).has_ai);
 const before=await state(pid);
 assert.equal((await call(hr,'POST',`/api/hire/workflow/${pid}/action`,{action:'screen'})).statusCode,200);
 assert.equal((await call(hr,'POST',`/api/hire/workflow/${pid}/action`,{action:'phone',note:' '})).statusCode,409);
 assert.equal((await call(hr,'POST',`/api/hire/workflow/${pid}/action`,{action:'phone',note:'Phone screening passed'})).statusCode,200);
 st=await state(pid);
 assert.equal(st.flow_step,'interview');assert.equal(st.waiting_on,'hr');assert.ok(st.step_entered_at>before.step_entered_at,'entering a step restarts its clock');
});
test('interview reminders survive repeats, rescheduling and cancellation; conclusions required',async()=>{
 const {interviewReminders}=await import('../src/hire-reminders.js');
 const r=await call(hr,'POST',`/api/hire/pipeline/${pid}/interviews`,{starts_local:'2031-05-12T10:00',people:[headid],kind:'office'});assert.equal(r.statusCode,200,r.body);const i=r.json().interview;
 await pool.query("UPDATE hire_interviews SET scheduled_at='2031-05-10T00:00Z' WHERE id=$1",[i.id]);
 await interviewReminders(new Date('2031-05-11T05:00Z'));await interviewReminders(new Date('2031-05-11T05:00Z'));
 assert.equal((await pool.query('SELECT count(*)::int AS n FROM hire_interview_reminders WHERE interview_id=$1',[i.id])).rows[0].n,1);
 const notices=(await pool.query("SELECT user_id FROM notifications WHERE title IN ('Suhbatni unutmang','Напоминание о собеседовании')")).rows;
 assert.deepEqual(notices.map(r=>r.user_id).sort(),[headid,hrid].sort());
 assert.equal((await call(hr,'PATCH',`/api/hire/interviews/${i.id}`,{starts_local:'2031-05-13T10:00'})).statusCode,200);
 await interviewReminders(new Date('2031-05-12T04:30Z'));
 assert.equal((await pool.query('SELECT count(*)::int AS n FROM hire_interview_reminders WHERE interview_id=$1',[i.id])).rows[0].n,1,'old time must not send');
 await interviewReminders(new Date('2031-05-12T05:00Z'));
 assert.equal((await pool.query('SELECT count(*)::int AS n FROM hire_interview_reminders WHERE interview_id=$1',[i.id])).rows[0].n,2);
 assert.equal((await call(hr,'PATCH',`/api/hire/interviews/${i.id}`,{status:'done'})).statusCode,409);
 assert.equal((await call(hr,'PATCH',`/api/hire/interviews/${i.id}`,{status:'cancelled',outcome:'Rescheduled'})).statusCode,200);
 await interviewReminders(new Date('2031-05-13T04:30Z'));
 assert.equal((await pool.query('SELECT count(*)::int AS n FROM hire_interview_reminders WHERE interview_id=$1',[i.id])).rows[0].n,2);
 const next=await call(hr,'POST',`/api/hire/pipeline/${pid}/interviews`,{starts_local:'2031-05-14T10:00',people:[headid]});assert.equal(next.statusCode,200,next.body);
 assert.equal((await call(hr,'PATCH',`/api/hire/interviews/${next.json().interview.id}`,{status:'done',outcome:'Good interview'})).statusCode,200);
});
test('department head makes decision and sends approved candidate to admin for onboarding',async()=>{
 const r=await call(hr,'POST',`/api/hire/pipeline/${pid}/approval`,{reviewer_id:headid,summary:'Recommend hiring'});assert.equal(r.statusCode,200,r.body);
 const approval=r.json().approval.id;
 const mine=(await call(head,'GET','/api/hire/decisions')).json();
 const item=mine.candidates.find((c:any)=>c.approval_id===approval);
 assert.ok(item,'the head sees the candidate in «Mening qarorlarim»');
 assert.equal(item.summary,'Recommend hiring');assert.ok(item.snapshot.interviews.length,'with the interview conclusions');
 assert.ok(!(await call(otherHead,'GET','/api/hire/decisions')).json().candidates.some((c:any)=>c.approval_id===approval),'another head does not');
 assert.equal((await call(op,'GET','/api/hire/decisions')).statusCode,403,'an operator has no decisions');
 for(const action of ['approve','decline','onboard','submit']){
  const bypass=await call(hr,'POST',`/api/hire/workflow/${pid}/action`,{action,start_date:'2031-05-20',note:'skip head'});
  assert.equal(bypass.statusCode,409,bypass.body);assert.equal(bypass.json().error,'stale',`HR cannot ${action} through the action endpoint`);
 }
 assert.equal((await pool.query('SELECT flow_step FROM hire_pipeline WHERE id=$1',[pid])).rows[0].flow_step,'decision');
 assert.equal((await state(pid)).waiting_on,'head','the decision is now waiting for the head');
 assert.equal((await call(hr,'POST',`/api/hire/approvals/${approval}/decision`,{status:'approved'})).statusCode,404);
 assert.equal((await call(head,'POST',`/api/hire/approvals/${approval}/decision`,{status:'rejected',reason:''})).statusCode,400);
 assert.equal((await call(head,'POST',`/api/hire/approvals/${approval}/decision`,{status:'approved'})).statusCode,400,'approval requires a valid start date');
 assert.equal((await call(head,'POST',`/api/hire/approvals/${approval}/decision`,{status:'approved',start_date:'2031-05-20'})).statusCode,200);
 assert.ok(!(await call(head,'GET','/api/hire/decisions')).json().candidates.some((c:any)=>c.approval_id===approval),'decided — gone from the list');
 assert.equal((await pool.query('SELECT flow_step,start_date FROM hire_pipeline WHERE id=$1',[pid])).rows[0].flow_step,'ready');
 assert.equal((await state(pid)).waiting_on,'admin');
 assert.equal((await pool.query('SELECT start_date::text FROM hire_pipeline WHERE id=$1',[pid])).rows[0].start_date,'2031-05-20');
 assert.equal((await call(hr,'POST',`/api/hire/pipeline/${pid}/onboard`,{})).statusCode,403);
 // another start date: the step stays, the log keeps both dates, onboarding is not late before the new day
 assert.equal((await call(head,'POST',`/api/hire/workflow/${pid}/action`,{action:'postpone',start_date:'2031-05-27'})).statusCode,403);
 assert.equal((await call(hr,'POST',`/api/hire/workflow/${pid}/action`,{action:'postpone',start_date:'2020-01-01'})).json().error,'invalid');
 const moved=await call(hr,'POST',`/api/hire/workflow/${pid}/action`,{action:'postpone',start_date:'2031-05-27'});assert.equal(moved.statusCode,200,moved.body);
 const later=await state(pid);assert.equal(later.flow_step,'ready');assert.equal(later.due_at.toISOString(),'2031-05-27T13:00:00.000Z');
 assert.match((await pool.query('SELECT note FROM hire_flow_log WHERE pipeline_id=$1 ORDER BY id DESC LIMIT 1',[pid])).rows[0].note,/2031-05-20 → 2031-05-27/);
 const meta=(await call(admin,'GET',`/api/hire/pipeline/${pid}/onboard`)).json();
 const node=meta.nodes[0].id;
 const onboard=await call(admin,'POST',`/api/hire/pipeline/${pid}/onboard`,{...meta.prefill,node_id:node,course_id:null});assert.equal(onboard.statusCode,200,onboard.body);
 assert.ok((await call(head,'GET','/api/hire/workflow')).json().pipelines.some((p:any)=>p.id===pid),'head still sees the hired person');
 assert.equal((await pool.query('SELECT flow_step FROM hire_pipeline WHERE id=$1',[pid])).rows[0].flow_step,'hired');
 const done=await state(pid);assert.equal(done.waiting_on,null);assert.equal(done.due_at,null);
 assert.equal((await call(admin,'POST',`/api/hire/pipeline/${pid}/onboard`,{...meta.prefill,node_id:node})).statusCode,409);
});

test('an approved person who did not come leaves the onboarding list, even when the vacancy is on hold',async()=>{
 const a=await call(hr,'POST','/api/hire/applicants',{first_name:'No',last_name:'Show',phone:'+998901110777'});assert.equal(a.statusCode,200,a.body);
 const p=await call(hr,'POST',`/api/hire/vacancies/${vid}/applicants`,{applicant_id:a.json().applicant.id});assert.equal(p.statusCode,200,p.body);
 const id=p.json().pipeline.id;
 await pool.query("UPDATE hire_pipeline SET flow_step='ready',start_date='2031-05-20' WHERE id=$1",[id]);
 const was=(await pool.query('SELECT state FROM hire_vacancies WHERE id=$1',[vid])).rows[0].state;
 await pool.query("UPDATE hire_vacancies SET state='hold' WHERE id=$1",[vid]);
 assert.equal((await call(hr,'POST',`/api/hire/workflow/${id}/action`,{action:'no_show'})).json().error,'reason_required');
 const r=await call(admin,'POST',`/api/hire/workflow/${id}/action`,{action:'no_show',note:'Did not come'});assert.equal(r.statusCode,200,r.body);
 const st=await state(id);assert.equal(st.flow_step,'rejected');assert.equal(st.waiting_on,null);assert.equal(st.due_at,null);
 assert.equal((await pool.query("SELECT count(*)::int AS n FROM notifications WHERE user_id=$1 AND title LIKE '%не вышел%'",[headid])).rows[0].n,1);
 await pool.query('UPDATE hire_vacancies SET state=$2 WHERE id=$1',[vid,was]);
});

test('short-notice scheduling skips elapsed reminder thresholds',async()=>{
 const {reminderDue}=await import('../src/hire-reminders.js');
 const start=new Date('2031-05-12T05:00Z');
 assert.equal(reminderDue(start,new Date('2031-05-12T04:00Z'),new Date('2031-05-12T04:30Z'),1440),false);
 assert.equal(reminderDue(start,new Date('2031-05-12T04:00Z'),new Date('2031-05-12T04:30Z'),30),true);
 assert.equal(reminderDue(start,new Date('2031-05-12T04:45Z'),new Date('2031-05-12T04:50Z'),30),false);
 assert.equal(reminderDue(start,new Date('2031-05-10T04:00Z'),start,30),false);
});

test('anonymization also clears new decision snapshots, phone notes and interview conclusions',async()=>{
 const r=await call(admin,'POST',`/api/hire/applicants/${aid}/anonymize`,{});assert.equal(r.statusCode,200,r.body);
 assert.equal((await pool.query('SELECT count(*)::int AS n FROM hire_approvals WHERE pipeline_id=$1',[pid])).rows[0].n,0);
 assert.equal((await pool.query('SELECT count(*)::int AS n FROM hire_flow_log WHERE pipeline_id=$1',[pid])).rows[0].n,0);
 assert.equal((await pool.query('SELECT phone_summary FROM hire_pipeline WHERE id=$1',[pid])).rows[0].phone_summary,'');
 assert.ok((await pool.query('SELECT outcome FROM hire_interviews WHERE pipeline_id=$1',[pid])).rows.every(r=>r.outcome===''));
 assert.ok(!(await call(hr,'GET','/api/hire/workflow')).json().pipelines.some((p:any)=>p.id===pid));
});

test('HR opens a vacancy at once and tells the head; a head request is approved by HR', async () => {
 const deptId = (await pool.query('SELECT dept_id FROM org_nodes WHERE head_user_id=$1 AND dept_id IS NOT NULL ORDER BY id LIMIT 1', [headid])).rows[0].dept_id;
 const request = (title: string) => call(hr, 'POST', '/api/hire/requests', { guided: true, data: { title, description: 'Customer support', dept_id: deptId, quota: 2 } });
 const submitted = await request('Queue vacancy');
 assert.equal(submitted.statusCode, 200, submitted.body);
 const rid = submitted.json().request.id, vac = submitted.json().vacancy;
 // no approval: the vacancy is open, the department head decides on its candidates and is only told
 assert.equal(vac.state, 'open'); assert.equal(vac.guided, true); assert.equal(vac.hiring_manager_id, headid);
 assert.ok(!(await call(head, 'GET', '/api/hire/decisions')).json().requests.some((r: any) => r.id === rid), 'nothing to approve');
 const note = (await pool.query(`SELECT title,link FROM notifications WHERE user_id=$1 AND title LIKE '%Queue vacancy%' ORDER BY id DESC LIMIT 1`, [headid])).rows[0];
 assert.ok(note?.title.startsWith('HR открыл вакансию')); assert.equal(note.link, '#/team/hire?tab=myrequests');
 assert.equal((await pool.query('SELECT count(*)::int AS n FROM hire_request_approvals WHERE request_id=$1', [rid])).rows[0].n, 0);
 const requests = () => call(hr, 'GET', '/api/hire/requests').then(response => response.json().requests);
 const opened = (await requests()).find((r: any) => r.id === rid);
 assert.equal(opened.status, 'accepted'); assert.equal(opened.vacancy_state, 'open'); assert.equal(opened.vacancy_id, vac.id);
 assert.equal((await call(hr, 'POST', `/api/hire/requests/${rid}/accept`, {})).statusCode, 409, 'already open');
 // «Новая вакансия» in «Моя команда» tells the head too
 const direct = (await call(hr, 'POST', '/api/hire/vacancies', { title: 'Direct told', guided: true, hiring_manager_id: headid, node_id: nodeid })).json().vacancy.id;
 assert.ok(direct && (await pool.query(`SELECT 1 FROM notifications WHERE user_id=$1 AND title='HR открыл вакансию: Direct told'`, [headid])).rows.length);

 // a head asks: the request goes to HR (no other head approves it); HR approves → vacancy where this head decides
 const asked = await call(head, 'POST', '/api/hire/requests', { guided: true, data: { title: 'Head asks', description: 'Two operators for incoming calls', quota: 2, start_date: '2031-03-15' } });
 assert.equal(asked.statusCode, 200, asked.body); assert.equal(asked.json().vacancy, undefined);
 const hid = asked.json().request.id;
 assert.ok((await pool.query(`SELECT 1 FROM notifications WHERE user_id=$1 AND title LIKE '%Head asks%' AND link='#/team/hire?tab=requests'`, [hrid])).rows.length, 'HR is asked');
 assert.ok(!(await call(otherHead, 'GET', '/api/hire/decisions')).json().requests.some((r: any) => r.id === hid));
 assert.equal((await call(head, 'POST', `/api/hire/requests/${hid}/accept`, {})).statusCode, 403, 'only HR approves');
 const acc = await call(hr, 'POST', `/api/hire/requests/${hid}/accept`, {});
 assert.equal(acc.statusCode, 200, acc.body); assert.equal(acc.json().vacancy.hiring_manager_id, headid); assert.equal(acc.json().vacancy.guided, true);
 assert.equal(acc.json().vacancy.needed_by, '2031-03-15', '«Когда нужен» becomes the vacancy target date');
 const declined = (await call(head, 'POST', '/api/hire/requests', { guided: true, data: { title: 'Head asks again', description: 'One more operator for the evening shift', quota: 1 } })).json().request.id;
 assert.equal((await call(hr, 'POST', `/api/hire/requests/${declined}/decline`, { note: 'No budget' })).statusCode, 200);
 const gone = (await requests()).find((r: any) => r.id === declined);
 assert.equal(gone.vacancy_id, null); assert.equal(gone.status, 'declined'); assert.equal(gone.note, 'No budget'); assert.ok(gone.decided_by_name, 'who declined is shown');
 // «Мои заявки»: the head sees the reason; the request links to the head's tab
 const mine = (await call(head, 'GET', '/api/hire/requests')).json().requests;
 assert.equal(mine.find((r: any) => r.id === declined).note, 'No budget');
 assert.equal(mine.find((r: any) => r.id === hid).vacancy_title, 'Head asks');
 assert.ok((await pool.query(`SELECT 1 FROM notifications WHERE user_id=$1 AND title='Заявка отклонена' AND link='#/team/hire?tab=myrequests'`, [headid])).rows.length);
 // vacancies HR opened for the head without the head's own request
 const forMe = await call(head, 'GET', '/api/hire/requests/opened-for-me');
 assert.equal(forMe.statusCode, 200, forMe.body);
 const titles = forMe.json().vacancies.map((v: any) => v.title);
 assert.ok(titles.includes('Queue vacancy') && titles.includes('Direct told'), titles.join());
 assert.ok(!titles.includes('Head asks'), 'own requests are in the history, not here');
 assert.ok(!(await call(otherHead, 'GET', '/api/hire/requests/opened-for-me')).json().vacancies.some((v: any) => v.title === 'Direct told'));
 // the head of a vacancy HR opened directly sees its candidates and the interview plan, even without being invited to the meeting
 const dc = (await call(hr, 'POST', '/api/hire/applicants', { first_name: 'Direct Plan', email: 'direct-plan@example.test' })).json().applicant.id;
 const dp = (await call(hr, 'POST', `/api/hire/vacancies/${direct}/applicants`, { applicant_id: dc })).json().pipeline.id;
 assert.equal((await call(hr, 'POST', `/api/hire/workflow/${dp}/action`, { action: 'call_result', note: 'Ready to meet' })).statusCode, 200);
 const planned = await call(hr, 'POST', `/api/hire/pipeline/${dp}/interviews`, { starts_local: '2031-06-02T11:00', people: [], kind: 'office' });
 assert.equal(planned.statusCode, 200, planned.body);
 const seen = (await call(head, 'GET', '/api/hire/workflow')).json();
 assert.ok(seen.pipelines.some((p: any) => p.id === dp), 'head sees the candidate');
 assert.ok(seen.interviews.some((i: any) => i.id === planned.json().interview.id), 'head sees the interview plan');
 assert.ok(!(await call(otherHead, 'GET', '/api/hire/workflow')).json().interviews.some((i: any) => i.id === planned.json().interview.id), 'another head does not');
 assert.equal((await call(hr, 'PATCH', `/api/hire/interviews/${planned.json().interview.id}`, { status: 'cancelled' })).statusCode, 200);
 const withHead = await call(hr, 'POST', `/api/hire/pipeline/${dp}/interviews`, { starts_local: '2031-06-03T11:00', people: [headid], kind: 'final' });
 assert.equal(withHead.statusCode, 200, 'HR can invite the deciding head: ' + withHead.body);

 // the board's move to «Собеседование» books the meeting in the same step; a bad date moves nothing
 const bc = (await call(hr, 'POST', '/api/hire/applicants', { first_name: 'Board Meet', email: 'board-meet@example.test' })).json().applicant.id;
 const bp = (await call(hr, 'POST', `/api/hire/vacancies/${direct}/applicants`, { applicant_id: bc })).json().pipeline.id;
 const past = await call(hr, 'POST', `/api/hire/workflow/${bp}/action`, { action: 'call_result', note: 'Ok', interview: { starts_local: '2020-01-01T10:00' } });
 assert.equal(past.statusCode, 400);
 assert.equal((await pool.query('SELECT flow_step FROM hire_pipeline WHERE id=$1', [bp])).rows[0].flow_step, 'resume', 'not moved');
 const booked = await call(hr, 'POST', `/api/hire/workflow/${bp}/action`, { action: 'call_result', note: 'Ready', interview: { starts_local: '2031-07-01T10:00', kind: 'office', place: 'Room 3', duration_min: 45, with_head: true } });
 assert.equal(booked.statusCode, 200, booked.body); assert.equal(booked.json().interview, true);
 const iv = (await pool.query(`SELECT i.id,i.place,i.duration_min,i.status,array_agg(ip.user_id ORDER BY ip.user_id) AS people FROM hire_interviews i
   JOIN hire_interview_people ip ON ip.interview_id=i.id WHERE i.pipeline_id=$1 GROUP BY i.id`, [bp])).rows;
 assert.equal(iv.length, 1); assert.equal(iv[0].place, 'Room 3'); assert.equal(iv[0].duration_min, 45); assert.equal(iv[0].status, 'planned');
 assert.deepEqual(iv[0].people, [hrid, headid].sort((x, y) => x - y), 'HR and the vacancy head');
 // from the board straight to «Решение руководителя»: the interview outcome goes in the same form and marks the meeting held
 assert.equal((await call(hr, 'POST', `/api/hire/pipeline/${bp}/approval`, { reviewer_id: headid, summary: 'Strong', kind: 'hire' })).statusCode, 409, 'no outcome yet');
 const sent = await call(hr, 'POST', `/api/hire/pipeline/${bp}/approval`, { reviewer_id: headid, summary: 'Strong', kind: 'hire', interview_outcome: 'Knows SQL, calm, good answers' });
 assert.equal(sent.statusCode, 200, sent.body);
 assert.equal((await pool.query('SELECT flow_step FROM hire_pipeline WHERE id=$1', [bp])).rows[0].flow_step, 'decision');
 assert.deepEqual((await pool.query('SELECT status,outcome FROM hire_interviews WHERE pipeline_id=$1', [bp])).rows, [{ status: 'done', outcome: 'Knows SQL, calm, good answers' }]);
 assert.equal(sent.json().approval.snapshot.interviews[0].outcome, 'Knows SQL, calm, good answers', 'the head sees it');

 // «Убрать из вакансии»: HR only; the candidate stays in the base with the vacancy remembered; meetings go; can be added back
 const rc = (await call(hr, 'POST', '/api/hire/applicants', { first_name: 'Take Off', email: 'take-off@example.test' })).json().applicant.id;
 const rp = (await call(hr, 'POST', `/api/hire/vacancies/${direct}/applicants`, { applicant_id: rc })).json().pipeline.id;
 await call(hr, 'POST', `/api/hire/workflow/${rp}/action`, { action: 'call_result', note: 'Ok', interview: { starts_local: '2031-08-01T10:00', with_head: true } });
 assert.equal((await call(head, 'DELETE', `/api/hire/pipeline/${rp}`)).statusCode, 403, 'not a head');
 const off = await call(hr, 'DELETE', `/api/hire/pipeline/${rp}?reason=${encodeURIComponent('Wrong vacancy')}`);
 assert.equal(off.statusCode, 200, off.body);
 assert.equal((await pool.query('SELECT count(*)::int n FROM hire_pipeline WHERE id=$1', [rp])).rows[0].n, 0);
 assert.equal((await pool.query('SELECT count(*)::int n FROM hire_applicants WHERE id=$1 AND deleted_at IS NULL', [rc])).rows[0].n, 1, 'still in the base');
 assert.ok((await pool.query(`SELECT 1 FROM hire_logs WHERE applicant_id=$1 AND body LIKE 'Убран из вакансии%Wrong vacancy'`, [rc])).rows.length, 'history keeps why');
 assert.equal((await call(hr, 'POST', `/api/hire/vacancies/${direct}/applicants`, { applicant_id: rc })).statusCode, 200, 'can be added back');
 const hp2 = (await pool.query('SELECT id FROM hire_pipeline WHERE applicant_id=$1', [rc])).rows[0].id;
 await pool.query(`UPDATE hire_pipeline SET flow_step='hired' WHERE id=$1`, [hp2]);
 assert.equal((await call(hr, 'DELETE', `/api/hire/pipeline/${hp2}`)).statusCode, 409, 'a hired one stays');

 const candidate = await call(hr, 'POST', '/api/hire/applicants', { first_name: 'Queue Tester', email: 'test-queue@example.test' });
 const assigned = await call(hr, 'POST', `/api/hire/vacancies/${opened.vacancy_id}/applicants`, { applicant_id: candidate.json().applicant.id });
 assert.equal(assigned.statusCode, 200, assigned.body);
 const pipelineId = assigned.json().pipeline.id;
 const action = await call(hr, 'POST', `/api/hire/workflow/${pipelineId}/action`, { action: 'call_result', note: 'Available this week' });
 assert.equal(action.statusCode, 200, action.body);
 assert.equal((await call(hr, 'PATCH', `/api/hire/workflow/${pipelineId}/snooze`, { snooze: true })).statusCode, 200);
 assert.equal((await call(hr, 'PATCH', `/api/hire/vacancies/${opened.vacancy_id}/posting-link`, { url: 'https://hh.uz/vacancy/123' })).statusCode, 200);
 const queueResponse = await call(hr, 'GET', '/api/hire/workflow?scope=queue');
 assert.equal(queueResponse.statusCode, 200, queueResponse.body);
 const queue = queueResponse.json(), row = queue.pipelines.find((p: any) => p.id === pipelineId);
 assert.equal(row.flow_step, 'interview');
 assert.equal(row.waiting_on, 'hr');
 assert.deepEqual(row.head_ids, [headid]);
 assert.ok(row.queue_date > queue.today);
 assert.equal(queue.vacancies.find((v: any) => v.id === opened.vacancy_id).hh_url, 'https://hh.uz/vacancy/123');
});

test('HR queue: server buckets, deadlines, paging and morning reminders', async () => {
 const deptId = (await pool.query('SELECT dept_id FROM org_nodes WHERE head_user_id=$1 AND dept_id IS NOT NULL ORDER BY id LIMIT 1', [headid])).rows[0].dept_id;
 const req = await call(hr, 'POST', '/api/hire/requests', { guided: true, data: { title: 'Queue paging', description: 'Calls', dept_id: deptId, quota: 3 } });
 const vac = req.json().vacancy.id;              // HR opens it at once
 const ids: number[] = [];
 for (let i = 0; i < 5; i++) {
  const a = await call(hr, 'POST', '/api/hire/applicants', { first_name: `Paged${i}`, phone: `+99890555000${i}` });
  const p = await call(hr, 'POST', `/api/hire/vacancies/${vac}/applicants`, { applicant_id: a.json().applicant.id });
  ids.push(p.json().pipeline.id);
 }
 // two late, one waiting for the head
 await pool.query(`UPDATE hire_pipeline SET due_at=now()-interval '3 days' WHERE id=ANY($1::int[])`, [ids.slice(0, 2)]);
 await pool.query(`UPDATE hire_pipeline SET flow_step='decision',waiting_on='head' WHERE id=$1`, [ids[2]]);
 await pool.query(`INSERT INTO hire_resumes(applicant_id,filename,mime,size,data,created_by) SELECT applicant_id,'cv.txt','text/plain',2,'\\x4356',$2 FROM hire_pipeline WHERE id=ANY($1::int[])`, [ids, hrid]);

 assert.equal((await call(head, 'GET', '/api/hire/queue')).statusCode, 403, 'the queue is HR work');
 const all = (await call(hr, 'GET', `/api/hire/queue?vacancy=${vac}`)).json();
 assert.equal(all.total, 5);
 assert.deepEqual([all.counts.overdue, all.counts.waiting, all.counts.new], [2, 1, 2]);
 assert.deepEqual(all.pipelines.slice(0, 2).map((p: any) => p.bucket), ['overdue', 'overdue'], 'late candidates first');
 assert.equal(all.pipelines.at(-1).bucket, 'waiting');
 assert.ok(all.pipelines.every((p: any) => Array.isArray(p.outcomes) && 'meeting' in p && 'heads' in p));
 assert.deepEqual(all.pipelines.find((p: any) => p.id === ids[2]).heads.map((h: any) => h.id), [headid]);
 const late = (await call(hr, 'GET', `/api/hire/queue?vacancy=${vac}&bucket=overdue`)).json();
 assert.deepEqual(late.pipelines.map((p: any) => p.id).sort(), ids.slice(0, 2).sort());
 assert.equal(late.total, 5, 'counts stay for the whole vacancy');
 const page1 = (await call(hr, 'GET', `/api/hire/queue?vacancy=${vac}&limit=2`)).json();
 assert.equal(page1.pipelines.length, 2); assert.equal(page1.next_offset, 2);
 const page3 = (await call(hr, 'GET', `/api/hire/queue?vacancy=${vac}&limit=2&offset=4`)).json();
 assert.equal(page3.pipelines.length, 1); assert.equal(page3.next_offset, null);
 assert.equal((await call(hr, 'GET', `/api/hire/queue?vacancy=${vac}&bucket=nope`)).json().pipelines.length, 5, 'unknown bucket means all');

 // board of a guided vacancy: columns are the workflow steps, cards sit in their step, late = past due_at
 const board = (await call(hr, 'GET', `/api/hire/vacancies/${vac}`)).json();
 assert.deepEqual(board.columns.map((c: any) => c.id), ['resume', 'match', 'phone', 'interview', 'decision', 'ready', 'hired', 'rejected'], 'approved only when someone is there');
 assert.ok(board.columns.every((c: any) => c.name && c.name_uz && c.color));
 assert.equal(board.cards.find((c: any) => c.id === ids[2]).col, 'decision');
 assert.equal(board.head?.id, headid, 'the head who decides: a drop on «Решение руководителя» goes to them');
 assert.ok(board.cards.find((c: any) => c.id === ids[0]).late >= 1, 'two days past the deadline');
 assert.deepEqual(board.moves.find((m: any) => m.from === 'resume' && m.to === 'phone').action, 'call');
 assert.ok(!board.moves.some((m: any) => m.to === 'decision' || m.to === 'hired'), 'the head and onboarding are not a drag');
 // undo a plain board move: own move, within a minute; the step and its deadline come back
 const ua = await call(hr, 'POST', '/api/hire/applicants', { first_name: 'Undo', phone: '+998905550077' });
 const u = (await call(hr, 'POST', `/api/hire/vacancies/${vac}/applicants`, { applicant_id: ua.json().applicant.id })).json().pipeline.id;
 const ub = (await pool.query("SELECT due_at,step_entered_at FROM hire_pipeline WHERE id=$1", [u])).rows[0];
 const mv = (await call(hr, 'POST', `/api/hire/workflow/${u}/action`, { action: 'call' })).json();
 assert.ok(mv.log_id > 0); assert.equal(mv.undo, 60);
 assert.equal((await call(admin, 'POST', `/api/hire/workflow/${u}/undo`, { log_id: mv.log_id })).statusCode, 409, 'only who moved it');
 assert.equal((await call(hr, 'PATCH', `/api/hire/workflow/${u}/log/${mv.log_id}`, { note: 'Договорились на звонок в 15:00' })).statusCode, 200);
 assert.equal((await call(hr, 'PATCH', `/api/hire/workflow/${u}/log/${mv.log_id}`, { note: 'ещё раз' })).statusCode, 409, 'a note is added once');
 const un = await call(hr, 'POST', `/api/hire/workflow/${u}/undo`, { log_id: mv.log_id });
 assert.equal(un.statusCode, 200); assert.equal(un.json().step, 'resume');
 const ua2 = (await pool.query("SELECT flow_step,due_at,step_entered_at FROM hire_pipeline WHERE id=$1", [u])).rows[0];
 assert.equal(ua2.flow_step, 'resume');
 assert.equal(ua2.step_entered_at.getTime(), ub.step_entered_at.getTime(), 'time in step restored');
 assert.equal(ua2.due_at?.getTime(), ub.due_at?.getTime(), 'deadline restored');
 assert.equal((await call(hr, 'POST', `/api/hire/workflow/${u}/undo`, { log_id: mv.log_id })).statusCode, 409, 'not twice');
 const mv2 = (await call(hr, 'POST', `/api/hire/workflow/${u}/action`, { action: 'call' })).json();
 await pool.query("UPDATE hire_flow_log SET created_at=now()-interval '2 minutes' WHERE id=$1", [mv2.log_id]);
 assert.equal((await call(hr, 'POST', `/api/hire/workflow/${u}/undo`, { log_id: mv2.log_id })).statusCode, 409, 'too late');
 const mv3 = (await call(hr, 'POST', `/api/hire/workflow/${u}/action`, { action: 'phone', note: 'Хороший звонок' })).json();
 assert.equal(mv3.undo, 0, 'a move with a note is not undone');
 assert.equal((await call(hr, 'POST', `/api/hire/workflow/${u}/undo`, { log_id: mv3.log_id })).statusCode, 409);

 // reject from the board: reason from the list is kept for reports
 const reason = (await pool.query('SELECT id FROM hire_reject_reasons WHERE active ORDER BY id LIMIT 1')).rows[0].id;
 assert.equal((await call(hr, 'POST', `/api/hire/workflow/${ids[4]}/action`, { action: 'reject', note: 'Не вышел на связь', reason_id: reason })).statusCode, 200);
 const rej = (await pool.query('SELECT flow_step,reason_id,comment FROM hire_pipeline WHERE id=$1', [ids[4]])).rows[0];
 assert.deepEqual([rej.flow_step, rej.reason_id, rej.comment], ['rejected', reason, 'Не вышел на связь']);
 const lv = (await call(hr, 'POST', '/api/hire/vacancies', { title: 'Board vacancy' })).json().vacancy.id;
 const la = (await call(hr, 'POST', '/api/hire/applicants', { first_name: 'Board', phone: '+998905550099' })).json().applicant.id;
 assert.equal((await call(hr, 'POST', `/api/hire/vacancies/${lv}/applicants`, { applicant_id: la })).statusCode, 200);
 const legacy = (await call(hr, 'GET', `/api/hire/vacancies/${lv}`)).json();
 assert.equal(legacy.cards.length, 1);
 assert.equal(legacy.moves, null); assert.deepEqual(legacy.columns.map((c: any) => c.id), legacy.statuses.map((s: any) => s.id), 'board vacancies keep their stages');
 assert.ok(legacy.cards.every((c: any) => c.col === c.status_id));

 // morning reminder: not before 9:00, once a day; HR owner — late work, head — decisions waiting
 const { hireSlaDigest } = await import('../src/modules/hire-workflow.js');
 await pool.query("DELETE FROM notifications WHERE kind='hire'");
 await pool.query("DELETE FROM settings WHERE key='hire_sla_digest_day'");
 assert.equal(await hireSlaDigest(new Date('2031-06-02T07:00:00+05:00')), 0, 'too early');
 assert.ok(await hireSlaDigest(new Date('2031-06-02T09:30:00+05:00')) >= 2);
 assert.equal(await hireSlaDigest(new Date('2031-06-02T15:00:00+05:00')), 0, 'once a day');
 const got = (await pool.query("SELECT user_id,title FROM notifications WHERE kind='hire'")).rows;
 assert.ok(got.some((n) => n.user_id === hrid && /Очередь подбора/.test(n.title)));
 assert.ok(got.some((n) => n.user_id === headid && /решение ждут/.test(n.title)));

 // step deadlines are a setting; saving recomputes open candidates
 assert.equal((await call(admin, 'PATCH', '/api/hire/settings', { sla: { resume: 99 } })).statusCode, 400);
 assert.equal((await call(hr, 'PATCH', '/api/hire/settings', { sla: { resume: 3 } })).statusCode, 403);
 const before = (await pool.query('SELECT due_at FROM hire_pipeline WHERE id=$1', [ids[3]])).rows[0].due_at;
 assert.equal((await call(admin, 'PATCH', '/api/hire/settings', { sla: { resume: 10, hired: 5 } })).statusCode, 200);
 const after = (await pool.query('SELECT due_at FROM hire_pipeline WHERE id=$1', [ids[3]])).rows[0].due_at;
 assert.ok(after > before, 'a longer SLA moves the deadline');
 assert.equal((await call(admin, 'GET', '/api/hire/meta')).json().settings.sla.resume, 10);
 assert.equal((await call(admin, 'GET', '/api/hire/meta')).json().settings.sla.hired, null, 'final steps have no deadline');
});

test('«Моя команда» creates guided vacancies; a board vacancy can be moved to the workflow', async () => {
 // the deciders list holds department heads only
 const ds = (await call(hr, 'GET', '/api/hire/deciders')).json().deciders.map((d: any) => d.id);
 assert.ok(ds.includes(headid)); assert.ok(!ds.includes(hrid));
 assert.equal((await call(hr, 'POST', '/api/hire/vacancies', { title: 'Guided no head', guided: true })).statusCode, 400);
 assert.equal((await call(hr, 'POST', '/api/hire/vacancies', { title: 'Guided HR head', guided: true, hiring_manager_id: hrid })).statusCode, 400, 'not a head');
 const g = (await call(hr, 'POST', '/api/hire/vacancies', { title: 'Guided direct', guided: true, hiring_manager_id: headid, node_id: nodeid })).json().vacancy;
 assert.equal(g.guided, true); assert.equal(g.hiring_manager_id, headid);
 const ga = (await call(hr, 'POST', '/api/hire/applicants', { first_name: 'Direct', phone: '+998905550111' })).json().applicant.id;
 const gp = (await call(hr, 'POST', `/api/hire/vacancies/${g.id}/applicants`, { applicant_id: ga })).json().pipeline.id;
 assert.deepEqual(Object.values((await pool.query('SELECT flow_step,waiting_on FROM hire_pipeline WHERE id=$1', [gp])).rows[0]), ['resume', 'hr']);
 const legacyDefault = (await call(hr, 'POST', '/api/hire/vacancies', { title: 'Board as before' })).json().vacancy;
 assert.equal(legacyDefault.guided, false, 'the old screen keeps board vacancies');

 // convert: each candidate lands in the step that matches its stage
 const lv = legacyDefault.id, st = (await pool.query('SELECT id,type FROM hire_statuses WHERE active ORDER BY ord,id')).rows;
 const sid = (t: string) => st.find((s: any) => s.type === t).id;
 const pids: Record<string, number> = {};
 for (const [i, t] of ['new', 'work', 'interview', 'offer', 'rejected'].entries()) {
  const a = (await call(hr, 'POST', '/api/hire/applicants', { first_name: `Conv${t}`, phone: `+99890555020${i}` })).json().applicant.id;
  pids[t] = (await call(hr, 'POST', `/api/hire/vacancies/${lv}/applicants`, { applicant_id: a })).json().pipeline.id;
  await pool.query(`UPDATE hire_pipeline SET status_id=$2,status_changed_at=now()-interval '4 days' WHERE id=$1`, [pids[t], sid(t)]);
 }
 assert.equal((await call(hr, 'POST', `/api/hire/vacancies/${lv}/guided`, {})).statusCode, 400, 'head required');
 assert.equal((await call(op, 'POST', `/api/hire/vacancies/${lv}/guided`, { hiring_manager_id: headid })).statusCode, 403);
 const cv = await call(hr, 'POST', `/api/hire/vacancies/${lv}/guided`, { hiring_manager_id: headid });
 assert.equal(cv.statusCode, 200, cv.body); assert.equal(cv.json().vacancy.guided, true);
 const got = Object.fromEntries((await pool.query('SELECT id,flow_step,waiting_on,due_at FROM hire_pipeline WHERE vacancy_id=$1', [lv])).rows.map((r: any) => [r.id, r]));
 assert.deepEqual(['new', 'work', 'interview', 'offer', 'rejected'].map((t) => got[pids[t]].flow_step), ['resume', 'phone', 'interview', 'approved', 'rejected']);
 assert.equal(got[pids.new].waiting_on, 'hr'); assert.equal(got[pids.rejected].waiting_on, null);
 // the deadline counts from the time already spent in the stage (4 days ago), not from the conversion
 const sla = (await call(hr, 'GET', '/api/hire/meta')).json().settings.sla.resume;
 const due = (await pool.query(`SELECT due_at, status_changed_at FROM hire_pipeline WHERE id=$1`, [pids.new])).rows[0];
 assert.ok(due.due_at.getTime() - due.status_changed_at.getTime() <= (sla + 4) * 864e5, `due from the stage time (sla ${sla})`);
 assert.ok(due.due_at.getTime() >= due.status_changed_at.getTime() + sla * 864e5 - 1000);
 assert.equal((await call(hr, 'POST', `/api/hire/vacancies/${lv}/guided`, { hiring_manager_id: headid })).statusCode, 409, 'once');
 // the board now shows the workflow columns and the head sees the vacancy's decisions
 const b = (await call(hr, 'GET', `/api/hire/vacancies/${lv}`)).json();
 assert.ok(b.moves); assert.equal(b.cards.find((c: any) => c.id === pids.offer).col, 'approved');
});

test('«Подходят» on the board; the head looks at a resume before the interview', async () => {
 const vac = (await call(hr, 'POST', '/api/hire/vacancies', { title: 'Match column', guided: true, hiring_manager_id: headid, node_id: nodeid })).json().vacancy.id;
 const pid: number[] = [];
 for (let i = 0; i < 3; i++) {
  const a = (await call(hr, 'POST', '/api/hire/applicants', { first_name: `Match${i}`, phone: `+99890555030${i}` })).json().applicant.id;
  pid.push((await call(hr, 'POST', `/api/hire/vacancies/${vac}/applicants`, { applicant_id: a })).json().pipeline.id);
 }
 // AI: 0 advance (match), 1 reject; 2 no review but HR marks it as matching
 for (const [i, rec] of [[0, 'advance'], [1, 'reject']] as const)
  await pool.query(`INSERT INTO hire_ai_reviews(pipeline_id,applicant_id,result,model) SELECT $1,applicant_id,$2,'test' FROM hire_pipeline WHERE id=$1`, [pid[i], JSON.stringify({ recommendation: rec, score: rec === 'advance' ? 85 : 20, verdict: rec === 'advance' ? 'fit' : 'no_fit', summary: 'x' })]);
 assert.equal((await call(hr, 'PATCH', `/api/hire/workflow/${pid[2]}/bucket`, { bucket: 'match' })).statusCode, 200);
 const cols = async () => Object.fromEntries((await call(hr, 'GET', `/api/hire/vacancies/${vac}`)).json().cards.map((c: any) => [c.id, c.col]));
 assert.deepEqual(Object.values(await cols()).sort(), ['match', 'match', 'resume']);
 assert.equal((await cols())[pid[1]], 'resume');
 // from «Подходят» to the head: a resume look, no interview needed
 const sent = await call(hr, 'POST', `/api/hire/pipeline/${pid[0]}/approval`, { reviewer_id: headid, summary: 'Опыт подходит, посмотрите', kind: 'resume' });
 assert.equal(sent.statusCode, 200, sent.body); assert.equal(sent.json().approval.kind, 'resume');
 const st = async (id: number) => (await pool.query('SELECT flow_step,waiting_on FROM hire_pipeline WHERE id=$1', [id])).rows[0];
 assert.deepEqual(Object.values(await st(pid[0])), ['review', 'head']);
 assert.equal((await cols())[pid[0]], 'decision', 'sits in «Решение руководителя»');
 assert.equal((await call(hr, 'POST', `/api/hire/pipeline/${pid[0]}/approval`, { reviewer_id: headid, summary: 'again', kind: 'resume' })).statusCode, 409);
 const dec = (await call(head, 'GET', '/api/hire/decisions')).json().candidates.find((c: any) => c.pipeline_id === pid[0]);
 assert.equal(dec.kind, 'resume');
 // invited: no start date needed → «Звонок», HR is told
 assert.equal((await call(head, 'POST', `/api/hire/approvals/${dec.approval_id}/decision`, { status: 'approved', reason: '' })).statusCode, 200);
 assert.deepEqual(Object.values(await st(pid[0])), ['phone', 'hr']);
 assert.ok((await pool.query(`SELECT 1 FROM notifications WHERE user_id=$1 AND title LIKE '%пригласить на собеседование%'`, [hrid])).rows.length);
 // later the final decision after the interview is still possible (the resume approval does not block it)
 await call(hr, 'POST', `/api/hire/workflow/${pid[0]}/action`, { action: 'phone', note: 'Созвонились' });
 await pool.query(`INSERT INTO hire_interviews(pipeline_id,starts_at,status,kind,outcome,created_by) VALUES($1,now()-interval '1 hour','done','office','Хорошо',$2)`, [pid[0], hrid]);
 const fin = await call(hr, 'POST', `/api/hire/pipeline/${pid[0]}/approval`, { reviewer_id: headid, summary: 'Рекомендую' });
 assert.equal(fin.statusCode, 200, fin.body); assert.equal((await st(pid[0])).flow_step, 'decision');
 // not invited: reason required → «Отказ»
 const s2 = (await call(hr, 'POST', `/api/hire/pipeline/${pid[2]}/approval`, { reviewer_id: headid, summary: 'Посмотрите', kind: 'resume' })).json().approval.id;
 assert.equal((await call(head, 'POST', `/api/hire/approvals/${s2}/decision`, { status: 'rejected', reason: '' })).statusCode, 400);
 assert.equal((await call(head, 'POST', `/api/hire/approvals/${s2}/decision`, { status: 'rejected', reason: 'Нет опыта склада' })).statusCode, 200);
 assert.equal((await st(pid[2])).flow_step, 'rejected');
 // a resume look only from «Резюме»: not from «Звонок»
 assert.equal((await call(hr, 'POST', `/api/hire/pipeline/${pid[0]}/approval`, { reviewer_id: headid, summary: 'x', kind: 'resume' })).statusCode, 409);
});

test('a department head who is also an admin cannot open a vacancy at once; the request goes to HR', async () => {
 await pool.query(`INSERT INTO user_roles(user_id,role) VALUES($1,'admin') ON CONFLICT DO NOTHING`, [headid]);
 try {
  const headAdmin = await login('head');
  assert.equal((await call(headAdmin, 'POST', '/api/hire/vacancies', { title: 'Admin head direct', guided: true, hiring_manager_id: headid, node_id: nodeid })).statusCode, 403);
  assert.equal((await call(admin, 'POST', '/api/hire/vacancies', { title: 'Admin direct', guided: true, hiring_manager_id: headid, node_id: nodeid })).statusCode, 403, 'admin is not HR here');
  const r = await call(headAdmin, 'POST', '/api/hire/requests', { guided: true, data: { title: 'Admin head asks', description: 'Someone for the warehouse, forklift license', quota: 1 } });
  assert.equal(r.statusCode, 200, r.body); assert.equal(r.json().vacancy, undefined, 'not opened');
  assert.equal(r.json().request.status, 'new');
  assert.equal((await call(hr, 'POST', `/api/hire/vacancies`, { title: 'HR direct still fine', guided: true, hiring_manager_id: headid, node_id: nodeid })).statusCode, 200);
 } finally {
  await pool.query(`DELETE FROM user_roles WHERE user_id=$1 AND role='admin'`, [headid]);
 }
});

test('new vacancy form: a unit brings its head; «Заполнить с ИИ» drafts the description', async () => {
 // the unit's own head, or the nearest head above it
 const nodes = (await call(hr, 'GET', '/api/hire/meta')).json().nodes as { id: number; head_id: number | null }[];
 const own = (await pool.query('SELECT id FROM org_nodes WHERE head_user_id=$1 AND NOT archived ORDER BY id LIMIT 1', [headid])).rows[0].id;
 assert.equal(nodes.find((n) => n.id === own)?.head_id, headid);
 const child = (await pool.query(`SELECT c.id, p.head_user_id FROM org_nodes c JOIN org_nodes p ON p.id=c.parent_id
   WHERE c.head_user_id IS NULL AND p.head_user_id IS NOT NULL AND NOT c.archived AND c.kind<>'root' LIMIT 1`)).rows[0];
 if (child) assert.equal(nodes.find((n) => n.id === child.id)?.head_id, child.head_user_id, 'a unit without a head takes the head above');

 assert.equal((await call(hr, 'POST', '/api/hire/vacancies/draft', { title: '' })).statusCode, 400, 'a title is needed');
 assert.equal((await call(op, 'POST', '/api/hire/vacancies/draft', { title: 'Оператор' })).statusCode, 403, 'HR, recruiters and heads only');
 const keys = ['OPENAI_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'ANTHROPIC_API_KEY', 'OPENROUTER_API_KEY', 'HIRE_LOCAL_MODEL'], saved = keys.map((k) => process.env[k]);
 keys.forEach((k) => delete process.env[k]);
 try {
   const r = await call(hr, 'POST', '/api/hire/vacancies/draft', { title: 'Оператор колл-центра' });
   assert.equal(r.statusCode, 503, r.body); assert.equal(r.json().error, 'ai_unavailable');
   // with a provider: the answer comes back cleaned, and the prompt carries the title and the unit
   process.env.ANTHROPIC_API_KEY = 'test-key';
   const realFetch = globalThis.fetch, asked: any[] = [];
   globalThis.fetch = (async (url: any, init: any) => {
     if (!String(url).includes('anthropic.com')) return realFetch(url, init);
     asked.push(JSON.parse(init.body));
     return { ok: true, status: 200, json: async () => ({ content: [{ type: 'text', text: '## Обязанности:\n- **Принимать** входящие звонки клиентов\n- Оформлять заявки в CRM\nТребования:\n- Грамотная речь, обязательно\nУсловия:\n- График 5/2' }], usage: { input_tokens: 10, output_tokens: 10 } }) } as any;
   }) as any;
   try {
     const ok = await call(hr, 'POST', '/api/hire/vacancies/draft', { title: 'Оператор колл-центра', node_id: own, salary_range: '6–8 млн', quota: 3 });
     assert.equal(ok.statusCode, 200, ok.body);
     assert.match(ok.json().description, /^Обязанности:\n- Принимать входящие/);
     const prompt = JSON.stringify(asked.at(-1)?.messages ?? '');
     assert.match(prompt, /Оператор колл-центра/); assert.match(prompt, /6–8 млн/);
   } finally { globalThis.fetch = realFetch; }
 } finally { keys.forEach((k, i) => { if (saved[i] !== undefined) process.env[k] = saved[i]; else delete process.env[k]; }); }

 const { cleanDraft } = await import('../src/hire-ai.js');
 assert.equal(cleanDraft('```\n## Обязанности:\n- **звонки**\n\n\n\nТребования:\n- опыт\n```'), 'Обязанности:\n- звонки\n\nТребования:\n- опыт');
});

test('a head\'s request: own unit and department, reason with who is replaced, requirements required', async () => {
 const form = (await call(head, 'GET', '/api/hire/requests/form')).json();
 const mine = (await pool.query('SELECT id,dept_id FROM org_nodes WHERE head_user_id=$1 AND NOT archived ORDER BY id', [headid])).rows;
 assert.deepEqual(form.nodes.map((n: any) => n.id).sort(), mine.map((n: any) => n.id).sort());
 assert.ok(form.team.length > 0, 'the head has a team to pick «кого заменяем» from');
 const who = form.team[0].id;
 const ask = (data: any, extra: any = {}) => call(head, 'POST', '/api/hire/requests', { guided: true, data: { title: 'Form check', quota: 1, description: 'Calls, CRM, Russian and Uzbek languages', ...data }, ...extra });

 assert.equal((await ask({ description: 'short' })).statusCode, 400, 'requirements are required');
 assert.equal((await ask({}, { node_id: 999999 })).statusCode, 400, 'only a unit the head runs');
 const stranger = (await pool.query(`SELECT id FROM users WHERE id<>ALL($1::int[]) AND NOT is_system ORDER BY id DESC LIMIT 1`, [[headid, ...form.team.map((t: any) => t.id)]])).rows[0].id;
 assert.equal((await ask({ opening_reason: 'Замена ушедшего сотрудника', replaces_id: stranger })).statusCode, 400, 'only someone from the team');

 const ok = await ask({ opening_reason: 'Замена ушедшего сотрудника', replaces_id: who, category: 'ignored', dept_id: 424242 }, { node_id: mine[0].id });
 assert.equal(ok.statusCode, 200, ok.body);
 const d = ok.json().request.data;
 assert.equal(d.replaces_id, who); assert.equal(d.category, undefined, 'no category in a head request');
 assert.equal(d.dept_id ?? null, mine[0].dept_id ?? null, 'the department comes from the unit, not from the form');
 assert.equal(ok.json().request.node_id, mine[0].id);
 const listed = (await call(hr, 'GET', '/api/hire/requests')).json().requests.find((r: any) => r.id === ok.json().request.id);
 assert.equal(listed.replaces_name, form.team[0].name, 'HR sees who is replaced');

 const fresh = await ask({ opening_reason: 'Новое место', reason_note: 'Calls grew by a third' });
 assert.equal(fresh.statusCode, 200, fresh.body); assert.equal(fresh.json().request.data.reason_note, 'Calls grew by a third');
 assert.equal((await call(op, 'GET', '/api/hire/requests/form')).statusCode, 403);
});

test('closing a guided vacancy with places left needs a reason, and the head is told', async () => {
 const v = (await call(hr, 'POST', '/api/hire/vacancies', { title: 'Close me', guided: true, hiring_manager_id: headid, node_id: nodeid, quota: 3, description: 'Warehouse work, forklift' })).json().vacancy.id;
 const no = await call(hr, 'POST', `/api/hire/vacancies/${v}/state`, { action: 'close', reason: 'cancelled' });
 assert.equal(no.statusCode, 400); assert.equal(no.json().error, 'close_note_required'); assert.equal(no.json().remaining, 3);
 assert.equal((await call(head, 'POST', `/api/hire/vacancies/${v}/state`, { action: 'close', note: 'x' })).statusCode, 403, 'only HR closes');
 const ok = await call(hr, 'POST', `/api/hire/vacancies/${v}/state`, { action: 'close', reason: 'cancelled', note: 'Budget cut' });
 assert.equal(ok.statusCode, 200, ok.body); assert.equal(ok.json().vacancy.state, 'closed');
 const told = (await pool.query(`SELECT body,link FROM notifications WHERE user_id=$1 AND title='Вакансия закрыта: Close me'`, [headid])).rows[0];
 assert.ok(told, 'the head is told'); assert.match(told.body, /Budget cut/); assert.equal(told.link, '#/team/hire?tab=myrequests');
});

test('the head writes to HR or asks to pause / close; HR sees it and closing answers it', async () => {
 const v = (await call(hr, 'POST', '/api/hire/vacancies', { title: 'Ask HR', guided: true, hiring_manager_id: headid, node_id: nodeid, quota: 1, description: 'Calls and CRM' })).json().vacancy.id;
 assert.equal((await call(otherHead, 'POST', `/api/hire/vacancies/${v}/ask`, { kind: 'close', text: 'Not mine' })).statusCode, 403, 'only the deciding head');
 assert.equal((await call(head, 'POST', `/api/hire/vacancies/${v}/ask`, { kind: 'close', text: '' })).statusCode, 400, 'a reason is needed');
 assert.equal((await call(head, 'POST', `/api/hire/vacancies/${v}/ask`, { kind: 'destroy', text: 'xxx' })).statusCode, 400);
 const note = await call(head, 'POST', `/api/hire/vacancies/${v}/ask`, { kind: 'note', text: 'Russian is not required' });
 assert.equal(note.statusCode, 200, note.body);
 const close = await call(head, 'POST', `/api/hire/vacancies/${v}/ask`, { kind: 'close', text: 'Found someone inside' });
 assert.equal(close.statusCode, 200, close.body);
 const told = (await pool.query(`SELECT link FROM notifications WHERE user_id=$1 AND title='Руководитель просит закрыть вакансию: Ask HR'`, [hrid])).rows[0];
 assert.equal(told?.link, `#/team/hire?tab=vacancies&open=${v}`, 'HR is told and the link opens the vacancy');

 const listed = (await call(hr, 'GET', '/api/hire/vacancies')).json().vacancies.find((x: any) => x.id === v);
 assert.equal(listed.open_asks, 2);
 const board = (await call(hr, 'GET', `/api/hire/vacancies/${v}`)).json();
 assert.deepEqual(board.asks.map((a: any) => a.kind).sort(), ['close', 'note']);
 assert.equal((await call(head, 'POST', `/api/hire/vacancies/${v}/asks/${note.json().ask.id}/done`, {})).statusCode, 403, 'HR marks done');
 assert.equal((await call(hr, 'POST', `/api/hire/vacancies/${v}/asks/${note.json().ask.id}/done`, {})).statusCode, 200);
 // HR closes it: the «close» ask is answered by itself
 assert.equal((await call(hr, 'POST', `/api/hire/vacancies/${v}/state`, { action: 'close', reason: 'cancelled', note: 'Found inside' })).statusCode, 200);
 const after = (await call(head, 'GET', `/api/hire/vacancies/${v}`)).json().asks;
 assert.ok(after.every((a: any) => a.done_at), 'both answered');
 assert.equal((await call(head, 'POST', `/api/hire/vacancies/${v}/ask`, { kind: 'note', text: 'Too late' })).statusCode, 409, 'nothing to ask on a closed vacancy');
});

test('the head\'s vacancy list shows decisions waiting for them', async () => {
 const v = (await call(hr, 'POST', '/api/hire/vacancies', { title: 'Awaiting me', guided: true, hiring_manager_id: headid, node_id: nodeid, quota: 1, description: 'Calls and CRM' })).json().vacancy.id;
 const a = (await call(hr, 'POST', '/api/hire/applicants', { first_name: 'Await Me', email: 'await-me@example.test' })).json().applicant.id;
 const pid = (await call(hr, 'POST', `/api/hire/vacancies/${v}/applicants`, { applicant_id: a })).json().pipeline.id;
 await pool.query(`UPDATE hire_pipeline SET flow_step='review',waiting_on='head' WHERE id=$1`, [pid]);
 const mine = (await call(head, 'GET', '/api/hire/vacancies')).json().vacancies.find((x: any) => x.id === v);
 assert.equal(mine.awaiting_me, 1);
 assert.equal((await call(hr, 'GET', '/api/hire/vacancies')).json().vacancies.find((x: any) => x.id === v).awaiting_me, 0, 'counted for the deciding head only');
});

test('a request shows its vacancy closed, with the reason', async () => {
 const asked = (await call(head, 'POST', '/api/hire/requests', { guided: true, data: { title: 'Closed later', description: 'Night shift operator for calls', quota: 2 } })).json().request.id;
 const vid = (await call(hr, 'POST', `/api/hire/requests/${asked}/accept`, {})).json().vacancy.id;
 assert.equal((await call(hr, 'POST', `/api/hire/vacancies/${vid}/state`, { action: 'close', reason: 'cancelled', note: 'Night shift cancelled' })).statusCode, 200);
 const r = (await call(head, 'GET', '/api/hire/requests')).json().requests.find((x: any) => x.id === asked);
 assert.equal(r.status, 'accepted'); assert.equal(r.vacancy_state, 'closed');
 assert.equal(r.vacancy_close_reason, 'cancelled'); assert.equal(r.vacancy_close_note, 'Night shift cancelled'); assert.ok(r.vacancy_closed_at);
});

test('«Мои заявки»: edit and withdraw a waiting request; ask to reopen / delete; HR deletes at any time', async () => {
 const desc = 'Incoming calls, CRM, Russian and Uzbek';
 const mk = async (title: string) => (await call(head, 'POST', '/api/hire/requests', { guided: true, data: { title, quota: 1, description: desc } })).json().request.id;
 // edit while HR has not decided
 const w = await mk('Edit me');
 assert.equal((await call(otherHead, 'PATCH', `/api/hire/requests/${w}`, { data: { title: 'x', quota: 1, description: desc } })).statusCode, 403);
 assert.equal((await call(head, 'PATCH', `/api/hire/requests/${w}`, { data: { title: 'Edited', quota: 2, description: 'short' } })).statusCode, 400);
 const ed = await call(head, 'PATCH', `/api/hire/requests/${w}`, { data: { title: 'Edited', quota: 2, description: desc } });
 assert.equal(ed.statusCode, 200, ed.body); assert.equal(ed.json().request.data.title, 'Edited'); assert.equal(ed.json().request.data.quota, 2);
 // withdraw
 const wd = await call(head, 'POST', `/api/hire/requests/${w}/withdraw`, {});
 assert.equal(wd.statusCode, 200, wd.body); assert.equal(wd.json().request.status, 'withdrawn');
 assert.equal((await call(head, 'POST', `/api/hire/requests/${w}/withdraw`, {})).statusCode, 409, 'already withdrawn');
 assert.equal((await call(head, 'PATCH', `/api/hire/requests/${w}`, { data: { title: 'Again', quota: 1, description: desc } })).statusCode, 409, 'no edits after');
 assert.equal((await call(hr, 'POST', `/api/hire/requests/${w}/accept`, {})).statusCode, 409, 'HR cannot approve a withdrawn request');

 // ask to delete a request without a vacancy; HR declines, then deletes anyway
 const del = await call(head, 'POST', `/api/hire/requests/${w}/ask`, { kind: 'delete', text: 'Created by mistake' });
 assert.equal(del.statusCode, 200, del.body);
 assert.equal((await call(head, 'POST', `/api/hire/requests/${w}/ask`, { kind: 'delete', text: 'Again please' })).statusCode, 409, 'one open ask of a kind');
 const hrAsks = (await call(hr, 'GET', '/api/hire/asks')).json().asks;
 assert.ok(hrAsks.some((a: any) => a.id === del.json().ask.id && a.title === 'Edited' && !a.done_at));
 assert.ok(!(await call(otherHead, 'GET', '/api/hire/asks')).json().asks.some((a: any) => a.id === del.json().ask.id), 'a head sees only their own');
 assert.equal((await call(hr, 'POST', `/api/hire/asks/${del.json().ask.id}/answer`, { outcome: 'declined' })).statusCode, 400, 'a declined ask needs an answer');
 assert.equal((await call(hr, 'POST', `/api/hire/asks/${del.json().ask.id}/answer`, { outcome: 'declined', answer: 'Keep it for the report' })).statusCode, 200);
 assert.ok((await pool.query(`SELECT 1 FROM notifications WHERE user_id=$1 AND title='HR отклонил просьбу: Edited' AND body='Keep it for the report'`, [headid])).rows.length);
 assert.equal((await call(head, 'DELETE', `/api/hire/requests/${w}`)).statusCode, 403, 'only HR deletes');
 assert.equal((await call(hr, 'DELETE', `/api/hire/requests/${w}`)).statusCode, 200);
 assert.equal((await pool.query('SELECT count(*)::int AS n FROM hire_requests WHERE id=$1', [w])).rows[0].n, 0);
 assert.ok((await pool.query(`SELECT 1 FROM notifications WHERE user_id=$1 AND title='HR удалил: Edited'`, [headid])).rows.length, 'the head is told');

 // a closed vacancy: ask to reopen; HR reopens → answered, the head told; resume does not fit an open vacancy
 const r2 = await mk('Reopen me');
 const vid = (await call(hr, 'POST', `/api/hire/requests/${r2}/accept`, {})).json().vacancy.id;
 assert.equal((await call(head, 'POST', `/api/hire/vacancies/${vid}/ask`, { kind: 'reopen', text: 'Need again' })).statusCode, 409, 'it is open');
 await call(hr, 'POST', `/api/hire/vacancies/${vid}/state`, { action: 'close', reason: 'cancelled', note: 'Paused budget' });
 const ro = await call(head, 'POST', `/api/hire/vacancies/${vid}/ask`, { kind: 'reopen', text: 'Budget is back' });
 assert.equal(ro.statusCode, 200, ro.body);
 assert.equal((await call(hr, 'POST', `/api/hire/vacancies/${vid}/state`, { action: 'reopen' })).statusCode, 200);
 const mine = (await call(head, 'GET', '/api/hire/asks')).json().asks.find((a: any) => a.id === ro.json().ask.id);
 assert.equal(mine.outcome, 'done'); assert.ok(mine.done_at);
 assert.ok((await pool.query(`SELECT 1 FROM notifications WHERE user_id=$1 AND title='Вакансия снова открыта: Reopen me'`, [headid])).rows.length);
 assert.equal((await call(head, 'POST', `/api/hire/vacancies/${vid}/ask`, { kind: 'resume', text: 'Go on' })).statusCode, 409, 'not paused');

 // ask to delete a vacancy; HR deletes it: the vacancy, its request and the candidates' way through it go, the candidate stays
 const app1 = (await call(hr, 'POST', '/api/hire/applicants', { first_name: 'Stays In Base', email: 'stays@example.test' })).json().applicant.id;
 const pid = (await call(hr, 'POST', `/api/hire/vacancies/${vid}/applicants`, { applicant_id: app1 })).json().pipeline.id;
 assert.equal((await call(head, 'POST', `/api/hire/vacancies/${vid}/ask`, { kind: 'delete', text: 'Opened twice' })).statusCode, 200);
 assert.equal((await call(head, 'DELETE', `/api/hire/vacancies/${vid}`)).statusCode, 403);
 assert.equal((await call(hr, 'DELETE', `/api/hire/vacancies/${vid}`)).statusCode, 200);
 const left = (await pool.query(`SELECT (SELECT count(*)::int FROM hire_vacancies WHERE id=$1) AS v, (SELECT count(*)::int FROM hire_requests WHERE id=$2) AS r,
   (SELECT count(*)::int FROM hire_pipeline WHERE id=$3) AS p, (SELECT count(*)::int FROM hire_applicants WHERE id=$4) AS a, (SELECT count(*)::int FROM hire_vacancy_asks WHERE vacancy_id=$1) AS asks`, [vid, r2, pid, app1])).rows[0];
 assert.deepEqual(left, { v: 0, r: 0, p: 0, a: 1, asks: 0 });
 assert.equal((await call(hr, 'DELETE', `/api/hire/vacancies/${vid}`)).statusCode, 404);
});

test('the priority flag: HR puts a vacancy on top and takes it off; a head cannot', async () => {
 const v = (await call(hr, 'POST', '/api/hire/vacancies', { title: 'Priority one', quota: 1, guided: true, hiring_manager_id: headid, node_id: nodeid, description: 'Incoming calls, CRM, Russian and Uzbek' })).json().vacancy;
 assert.equal((await call(head, 'POST', `/api/hire/vacancies/${v.id}/priority`, { on: true })).statusCode, 403);
 const on = await call(hr, 'POST', `/api/hire/vacancies/${v.id}/priority`, { on: true });
 assert.equal(on.statusCode, 200, on.body); assert.ok(on.json().priority_at);
 const again = await call(hr, 'POST', `/api/hire/vacancies/${v.id}/priority`, { on: true });
 assert.equal(again.json().priority_at, on.json().priority_at, 'flagging twice keeps its place');
 assert.ok((await call(hr, 'GET', '/api/hire/vacancies')).json().vacancies.find((x: any) => x.id === v.id).priority_at);
 assert.equal((await call(hr, 'POST', `/api/hire/vacancies/${v.id}/priority`, { on: false })).json().priority_at, null);
 assert.equal((await call(hr, 'POST', '/api/hire/vacancies/999999/priority', { on: true })).statusCode, 404);
});

test('live hiring screens: a successful write under /api/hire pings the stream; reads and refusals do not', async () => {
 const { hireBus } = await import('../src/live.js');
 let n = 0; const on = () => { n++; }; hireBus.on('change', on);
 try {
  await call(hr, 'GET', '/api/hire/vacancies');
  assert.equal(n, 0, 'a read changes nothing');
  assert.equal((await call(head, 'POST', '/api/hire/vacancies/1/priority', { on: true })).statusCode, 403);
  assert.equal(n, 0, 'a refused write changes nothing');
  const v = (await call(hr, 'POST', '/api/hire/vacancies', { title: 'Live one', quota: 1, guided: true, hiring_manager_id: headid, node_id: nodeid, description: 'Incoming calls, CRM, Russian and Uzbek' })).json().vacancy;
  assert.equal(n, 1, 'created');
  await call(hr, 'DELETE', `/api/hire/vacancies/${v.id}`);
  assert.equal(n, 2, 'deleted');
 } finally { hireBus.off('change', on); }
});

test('the unit: required for a guided vacancy, HR fixes it, the candidates keep the units they applied to', async () => {
 const desc = 'Incoming calls, CRM, Russian and Uzbek';
 const noUnit = await call(hr, 'POST', '/api/hire/vacancies', { title: 'No unit', guided: true, hiring_manager_id: headid, description: desc });
 assert.equal(noUnit.statusCode, 400); assert.equal(noUnit.json().error, 'node_required');
 assert.equal((await call(hr, 'POST', '/api/hire/vacancies', { title: 'Bad unit', guided: true, hiring_manager_id: headid, node_id: 999999, description: desc })).statusCode, 400);
 const other = (await pool.query(`INSERT INTO org_nodes(parent_id,kind,name_ru,name_uz) SELECT id,'dept','IT','IT' FROM org_nodes WHERE kind='root' RETURNING id`)).rows[0].id;
 (await import('../src/org-core.js')).invalidateOrg();   // the unit was added straight into the table
 const v = (await call(hr, 'POST', '/api/hire/vacancies', { title: 'Unit check', guided: true, hiring_manager_id: headid, node_id: nodeid, description: desc })).json().vacancy;
 assert.equal(v.node_id, nodeid); assert.ok(v.node_name, 'the unit name comes with it');
 const app1 = (await call(hr, 'POST', '/api/hire/applicants', { first_name: 'Unit Person', email: 'unit.person@example.test' })).json().applicant.id;
 await call(hr, 'POST', `/api/hire/vacancies/${v.id}/applicants`, { applicant_id: app1 });
 const units = async () => (await pool.query('SELECT node_id,vacancy_id,vacancy_title FROM hire_applicant_units WHERE applicant_id=$1 ORDER BY created_at', [app1])).rows;
 assert.deepEqual(await units(), [{ node_id: nodeid, vacancy_id: v.id, vacancy_title: 'Unit check' }], 'joining the vacancy files the candidate under its unit');
 // HR puts the vacancy in the right unit: its candidates follow; a guided vacancy cannot be left without one
 assert.equal((await call(hr, 'PATCH', `/api/hire/vacancies/${v.id}`, { node_id: null })).statusCode, 400);
 assert.equal((await call(head, 'PATCH', `/api/hire/vacancies/${v.id}`, { node_id: other })).statusCode, 403, 'only HR');
 const moved = await call(hr, 'PATCH', `/api/hire/vacancies/${v.id}`, { node_id: other });
 assert.equal(moved.statusCode, 200, moved.body); assert.equal(moved.json().vacancy.node_id, other); assert.equal(moved.json().vacancy.node_name, 'IT');
 assert.deepEqual(await units(), [{ node_id: other, vacancy_id: v.id, vacancy_title: 'Unit check' }]);
 // the vacancy is deleted: the candidate stays in the base, still filed under IT with what they applied for
 await call(hr, 'DELETE', `/api/hire/vacancies/${v.id}`);
 assert.deepEqual(await units(), [{ node_id: other, vacancy_id: null, vacancy_title: 'Unit check' }]);
});

test('«База кандидатов»: every head sees it; the unit\'s head archives / trashes; HR asks; a head proposes; the trash empties after 30 days', async () => {
 const org = await import('../src/org-core.js');
 const op2id = (await pool.query("SELECT id FROM users WHERE login='op2'")).rows[0].id;
 const store = (await pool.query(`INSERT INTO org_nodes(parent_id,kind,name_ru,name_uz,head_user_id) SELECT id,'dept','Склад','Ombor',$1 FROM org_nodes WHERE kind='root' RETURNING id`, [op2id])).rows[0].id;
 org.invalidateOrg();
 try {
  // HR puts a resume straight into the base, for the head's unit
  const cv = 'Senior engineer. Kubernetes, PostgreSQL, Go. Seven years of experience in fintech and logistics.';
  const c1 = (await call(hr, 'POST', '/api/hire/applicants', { first_name: 'Base', last_name: 'Kube', phone: '+998901112233', node_id: nodeid, resume_text: cv })).json().applicant.id;
  const find = async (who: string, qs = '') => (await call(who, 'GET', `/api/hire/base?${qs}`)).json().candidates.find((c: any) => c.id === c1);
  const mine = await find(head, 'q=kubernetes');
  assert.ok(mine, 'found by the resume text'); assert.equal(mine.manage, true); assert.equal(mine.phone, '', 'no contacts for a head');
  assert.equal(mine.status, 'none'); assert.ok(mine.units.length);
  const theirs = await find(otherHead);
  assert.ok(theirs, 'another head sees the whole base'); assert.equal(theirs.manage, false);
  assert.ok(!(await find(head, `node=${store}`)), 'filtered by unit');
  // the other head and HR cannot archive or delete it; HR asks the unit's head
  assert.equal((await call(otherHead, 'POST', `/api/hire/base/${c1}/archive`, {})).statusCode, 403);
  assert.equal((await call(hr, 'POST', `/api/hire/base/${c1}/trash`, {})).statusCode, 403);
  const ask = await call(hr, 'POST', `/api/hire/base/${c1}/ask`, { kind: 'delete', text: 'Duplicate of an older resume' });
  assert.equal(ask.statusCode, 200, ask.body);
  assert.equal((await call(hr, 'POST', `/api/hire/base/${c1}/ask`, { kind: 'delete', text: 'Again' })).statusCode, 409);
  assert.ok((await call(head, 'GET', '/api/hire/base-asks')).json().asks.some((k: any) => k.id === ask.json().ask.id), 'the head sees what HR asks');
  assert.ok(!(await call(otherHead, 'GET', '/api/hire/base-asks')).json().asks.some((k: any) => k.id === ask.json().ask.id));
  // another head asks the unit's head too
  const ask2 = await call(otherHead, 'POST', `/api/hire/base/${c1}/ask`, { kind: 'archive', text: 'Seen him twice already' });
  assert.equal(ask2.statusCode, 200, ask2.body);
  assert.ok((await call(head, 'GET', '/api/hire/base-asks')).json().asks.some((k: any) => k.id === ask2.json().ask.id), 'the head sees what another head asks');
  assert.equal((await call(head, 'POST', `/api/hire/base/${c1}/trash`, {})).statusCode, 200);
  assert.ok(!(await find(head)), 'gone from the base'); assert.ok(await find(head, 'view=trash'), 'in the trash');
  assert.ok((await call(hr, 'GET', '/api/hire/base-asks')).json().asks.find((k: any) => k.id === ask.json().ask.id).done_at, 'HR\'s ask is done');
  assert.equal((await call(hr, 'POST', `/api/hire/vacancies/${vid}/applicants`, { applicant_id: c1 })).statusCode, 409, 'not from the trash');
  assert.equal((await call(hr, 'POST', `/api/hire/base/${c1}/restore`, {})).statusCode, 200, 'HR may take one back');
  assert.ok(await find(head));
  // archive and back
  assert.equal((await call(head, 'POST', `/api/hire/base/${c1}/archive`, {})).statusCode, 200);
  assert.ok(await find(hr, 'view=archive'));
  assert.equal((await call(head, 'POST', `/api/hire/base/${c1}/unarchive`, {})).statusCode, 200);
  // a candidate in an interview is not trashed
  const v = (await call(hr, 'POST', '/api/hire/vacancies', { title: 'Base vac', guided: true, hiring_manager_id: headid, node_id: nodeid, description: 'Incoming calls, CRM, Russian and Uzbek' })).json().vacancy;
  const pid2 = (await call(hr, 'POST', `/api/hire/vacancies/${v.id}/applicants`, { applicant_id: c1 })).json().pipeline.id;
  await pool.query(`UPDATE hire_pipeline SET flow_step='interview' WHERE id=$1`, [pid2]);
  assert.equal((await find(head)).status, 'process');
  const busy = await call(head, 'POST', `/api/hire/base/${c1}/trash`, {});
  assert.equal(busy.statusCode, 409); assert.equal(busy.json().error, 'in_process');
  // a head proposes a candidate from the base; HR takes them into the vacancy and the proposal is done
  const c2 = (await call(hr, 'POST', '/api/hire/applicants', { first_name: 'Proposed', last_name: 'One', node_id: store })).json().applicant.id;
  const pr = await call(head, 'POST', `/api/hire/base/${c2}/ask`, { kind: 'propose', vacancy_id: v.id, text: 'Strong in CRM' });
  assert.equal(pr.statusCode, 200, pr.body);
  assert.equal((await call(otherHead, 'POST', `/api/hire/base/${c2}/ask`, { kind: 'propose', vacancy_id: v.id })).statusCode, 400, 'not their vacancy');
  await call(hr, 'POST', `/api/hire/vacancies/${v.id}/applicants`, { applicant_id: c2 });
  assert.equal((await pool.query('SELECT outcome FROM hire_applicant_asks WHERE id=$1', [pr.json().ask.id])).rows[0].outcome, 'done');
  // a candidate under no unit is handled by HR and by any head; asking a head makes no sense there
  const c3 = (await call(hr, 'POST', '/api/hire/applicants', { first_name: 'No', last_name: 'Unit' })).json().applicant.id;
  assert.equal((await call(hr, 'POST', `/api/hire/base/${c3}/ask`, { kind: 'archive', text: 'Old one' })).statusCode, 409);
  assert.equal((await (async () => (await call(otherHead, 'GET', '/api/hire/base')).json().candidates.find((c: any) => c.id === c3))()).manage, true, 'any head manages it');
  assert.equal((await call(otherHead, 'POST', `/api/hire/base/${c3}/archive`, {})).statusCode, 200);
  assert.equal((await call(otherHead, 'POST', `/api/hire/base/${c3}/unarchive`, {})).statusCode, 200);
  // a candidate HR marked «не связываться» stays visible to heads, marked
  await pool.query('UPDATE hire_applicants SET do_not_contact=true WHERE id=$1', [c3]);
  assert.equal((await (async () => (await call(head, 'GET', '/api/hire/base')).json().candidates.find((c: any) => c.id === c3))()).do_not_contact, true);
  await pool.query('UPDATE hire_applicants SET do_not_contact=false WHERE id=$1', [c3]);
  // a candidate hired from outside stays in heads' base; an employee applying inside does not
  const inBase = async (who: string, id: number) => (await call(who, 'GET', '/api/hire/base')).json().candidates.some((c: any) => c.id === id);
  const hired = (await call(hr, 'POST', '/api/hire/applicants', { first_name: 'Hired', last_name: 'Outside' })).json().applicant.id;
  const hp = (await call(hr, 'POST', `/api/hire/vacancies/${v.id}/applicants`, { applicant_id: hired })).json().pipeline.id;
  await pool.query('UPDATE hire_pipeline SET user_id=$2 WHERE id=$1', [hp, op2id]);
  await pool.query('UPDATE hire_applicants SET user_id=$2 WHERE id=$1', [hired, op2id]);
  assert.ok(await inBase(otherHead, hired), 'hired from outside: still in the base');
  assert.equal((await call(otherHead, 'GET', `/api/hire/applicants/${hired}`)).statusCode, 200, 'and opens');
  // an older hire: the account linked to the candidate only, opened after the resume
  const old = (await call(hr, 'POST', '/api/hire/applicants', { first_name: 'Hired', last_name: 'Earlier' })).json().applicant.id;
  await pool.query(`UPDATE hire_applicants SET user_id=$2, created_at=(SELECT created_at FROM users WHERE id=$2) - interval '1 day' WHERE id=$1`, [old, op2id]);
  assert.ok(await inBase(otherHead, old), 'an older hire is still in the base');
  assert.equal((await call(otherHead, 'GET', `/api/hire/applicants/${old}`)).statusCode, 200);
  const inside = (await pool.query(`INSERT INTO hire_applicants(first_name,last_name,user_id,name_key) VALUES('Inside','Applicant',$1,'inside applicant') RETURNING id`, [headid])).rows[0].id;
  assert.ok(!(await inBase(otherHead, inside)), 'an employee applying inside is not in heads\' base');
  assert.ok(await inBase(hr, inside));
  await pool.query('DELETE FROM hire_applicants WHERE id=$1', [inside]);
  assert.equal((await call(hr, 'POST', `/api/hire/base/${c3}/trash`, {})).statusCode, 200);
  // «Удалить навсегда»: only from the trash; the unit's head or HR, not another head
  const c4 = (await call(hr, 'POST', '/api/hire/applicants', { first_name: 'Purge', last_name: 'Me', node_id: nodeid })).json().applicant.id;
  assert.equal((await call(head, 'POST', `/api/hire/base/${c4}/purge`, {})).statusCode, 409, 'not from the base');
  assert.equal((await call(head, 'POST', `/api/hire/base/${c4}/trash`, {})).statusCode, 200);
  assert.equal((await call(otherHead, 'POST', `/api/hire/base/${c4}/purge`, {})).statusCode, 403);
  const purged = await call(head, 'POST', `/api/hire/base/${c4}/purge`, {});
  assert.equal(purged.statusCode, 200, purged.body);
  assert.equal((await pool.query('SELECT count(*)::int n FROM hire_applicants WHERE id=$1', [c4])).rows[0].n, 0, 'gone for good');
  const c5 = (await call(hr, 'POST', '/api/hire/applicants', { first_name: 'Purge', last_name: 'ByHr', node_id: nodeid })).json().applicant.id;
  await call(head, 'POST', `/api/hire/base/${c5}/trash`, {});
  assert.equal((await call(hr, 'POST', `/api/hire/base/${c5}/purge`, {})).statusCode, 200, 'HR empties the trash too');
  // the trash empties after 30 days; HR cannot delete outright any more
  assert.equal((await call(hr, 'DELETE', `/api/hire/applicants/${c2}`)).statusCode, 403);
  await pool.query(`UPDATE hire_applicants SET deleted_at=now()-interval '31 days' WHERE id=$1`, [c3]);
  const { purgeApplicantTrash } = await import('../src/hire-trash.js');
  assert.ok((await purgeApplicantTrash()) >= 1);
  assert.equal((await pool.query('SELECT count(*)::int n FROM hire_applicants WHERE id=$1', [c3])).rows[0].n, 0);
 } finally { await pool.query('UPDATE org_nodes SET head_user_id=NULL WHERE id=$1', [store]); org.invalidateOrg(); }
});
