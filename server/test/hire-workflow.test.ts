import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createDb } from './helpers.js';
const base=process.env.TEST_DATABASE_URL||'postgres://portal:portal@localhost:5432';
process.env.DATABASE_URL=`${base}/portal_test_hire_workflow`;
process.env.ADMIN_PASSWORD='admin-test-1';
process.env.UPLOAD_DIR='/tmp/portal-test-hire-workflow';
let app:any,pool:pg.Pool,hr:string,head:string,otherHead:string,admin:string,op:string,manager:string;
let pid:number,aid:number,vid:number,hrid:number,headid:number;
const call=(cookie:string,method:string,url:string,payload?:any)=>app.inject({method,url,headers:{cookie},payload});
async function login(login:string,password='demo12345') {const r=await app.inject({method:'POST',url:'/api/login',payload:{login,password}});assert.equal(r.statusCode,200,r.body);return r.headers['set-cookie'].split(';')[0];}
before(async()=>{
 const c=new pg.Client({connectionString:`${base}/postgres`});await c.connect();await c.query('DROP DATABASE IF EXISTS portal_test_hire_workflow WITH (FORCE)');await createDb(c,'portal_test_hire_workflow');await c.end();
 await (await import('../src/migrate.js')).migrate(false);const seed=await import('../src/seed.js');await seed.ensureBase();await seed.seedDemo();
 pool=(await import('../src/db.js')).pool;
 await pool.query("INSERT INTO user_roles(user_id,role) SELECT id,'head' FROM users WHERE login='op2' ON CONFLICT DO NOTHING");
 app=await(await import('../src/app.js')).buildApp();
 hr=await login('hr');head=await login('head');otherHead=await login('op2');op=await login('op1');manager=await login('rustam');admin=await login('admin','admin-test-1');
 hrid=(await pool.query("SELECT id FROM users WHERE login='hr'")).rows[0].id;headid=(await pool.query("SELECT id FROM users WHERE login='head'")).rows[0].id;
});
after(async()=>{await app?.close();await pool?.end();});
test('guided portal rejects employees and supervisors; accepts HR and department head',async()=>{
 for(const cookie of [op,manager])assert.equal((await call(cookie,'GET','/api/hire/workflow')).statusCode,403);
 for(const cookie of [hr,head,admin])assert.equal((await call(cookie,'GET','/api/hire/workflow')).statusCode,200);
});
test('vacancy approval is atomic, rejection reason required, candidates cannot skip stages',async()=>{
 const r=await call(head,'POST','/api/hire/requests',{guided:true,data:{title:'Workflow test',description:'Sales experience',quota:1}});assert.equal(r.statusCode,200,r.body);
 const rid=r.json().request.id;
 const other=await call(otherHead,'POST','/api/hire/requests',{guided:true,data:{title:'Other department',description:'Separate request',quota:1}});assert.equal(other.statusCode,200,other.body);
 const own=(await call(head,'GET','/api/hire/requests')).json().requests;
 assert.deepEqual(own.map((x:any)=>x.id),[rid],'department head only sees requests they submitted');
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
 assert.equal((await call(hr,'POST',`/api/hire/workflow/${pid}/action`,{action:'screen'})).statusCode,409);
 assert.equal((await call(hr,'POST',`/api/hire/workflow/${pid}/action`,{action:'start',start_date:'2031-01-01'})).statusCode,409);
 const hired=(await pool.query("SELECT id FROM hire_statuses WHERE type='hired' LIMIT 1")).rows[0].id;
 assert.equal((await call(hr,'POST',`/api/hire/pipeline/${pid}/move`,{to_status_id:hired})).statusCode,409);
 assert.equal((await call(admin,'POST',`/api/hire/pipeline/${pid}/onboard`,{})).statusCode,409);
 await pool.query(`INSERT INTO hire_resumes(applicant_id,filename,mime,size,data,created_by) VALUES($1,'cv.txt','text/plain',2,$2,$3)`,[aid,Buffer.from('CV'),hrid]);
 await pool.query(`INSERT INTO hire_applicant_profile(applicant_id,data,raw_text,source,updated_by) VALUES($1,'{}','Sales experience','manual',$2)`,[aid,hrid]);
 await pool.query(`INSERT INTO hire_ai_reviews(pipeline_id,applicant_id,result,model,created_by) VALUES($1,$2,'{"summary":"Suitable","score":80}','test',$3)`,[pid,aid,hrid]);
 assert.equal((await call(hr,'POST',`/api/hire/workflow/${pid}/action`,{action:'screen'})).statusCode,200);
 assert.equal((await call(hr,'POST',`/api/hire/workflow/${pid}/action`,{action:'phone',note:' '})).statusCode,409);
 assert.equal((await call(hr,'POST',`/api/hire/workflow/${pid}/action`,{action:'phone',note:'Phone screening passed'})).statusCode,200);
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
test('department head makes decision, HR schedules start, only admin onboards',async()=>{
 const r=await call(hr,'POST',`/api/hire/pipeline/${pid}/approval`,{reviewer_id:headid,summary:'Recommend hiring'});assert.equal(r.statusCode,200,r.body);
 const approval=r.json().approval.id;
 assert.equal((await call(hr,'POST',`/api/hire/approvals/${approval}/decision`,{status:'approved'})).statusCode,404);
 assert.equal((await call(head,'POST',`/api/hire/approvals/${approval}/decision`,{status:'rejected',reason:''})).statusCode,400);
 assert.equal((await call(head,'POST',`/api/hire/approvals/${approval}/decision`,{status:'approved'})).statusCode,200);
 assert.equal((await call(hr,'POST',`/api/hire/workflow/${pid}/action`,{action:'start',start_date:'2031-05-20'})).statusCode,200);
 assert.equal((await call(hr,'POST',`/api/hire/pipeline/${pid}/onboard`,{})).statusCode,403);
 const meta=(await call(admin,'GET',`/api/hire/pipeline/${pid}/onboard`)).json();
 const node=meta.nodes[0].id;
 const onboard=await call(admin,'POST',`/api/hire/pipeline/${pid}/onboard`,{...meta.prefill,node_id:node,course_id:null});assert.equal(onboard.statusCode,200,onboard.body);
 assert.ok((await call(head,'GET','/api/hire/workflow')).json().pipelines.some((p:any)=>p.id===pid),'head still sees the hired person');
 assert.equal((await pool.query('SELECT flow_step FROM hire_pipeline WHERE id=$1',[pid])).rows[0].flow_step,'hired');
 assert.equal((await call(admin,'POST',`/api/hire/pipeline/${pid}/onboard`,{...meta.prefill,node_id:node})).statusCode,409);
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
