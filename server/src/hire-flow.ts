import type { PoolClient } from 'pg';
/** Keep the guided steps and the existing vacancy board/report stages consistent. Caller locks the pipeline. */
export async function setHireStep(c: PoolClient, id: number, step: string, by: number, note='') {
  const types:Record<string,string>={resume:'new',phone:'work',interview:'interview',decision:'interview',approved:'offer',ready:'offer',hired:'hired',rejected:'rejected'};
  const p=(await c.query('SELECT status_id FROM hire_pipeline WHERE id=$1',[id])).rows[0];
  const status=(await c.query('SELECT id FROM hire_statuses WHERE active AND type=$1 ORDER BY ord,id LIMIT 1',[types[step]])).rows[0];
  await c.query("UPDATE hire_pipeline SET flow_step=$2,comment=CASE WHEN $2='rejected' THEN $3 ELSE comment END WHERE id=$1",[id,step,note]);
  if(status && p.status_id!==status.id) {
    await c.query('UPDATE hire_pipeline SET status_id=$2,status_changed_at=now() WHERE id=$1',[id,status.id]);
    await c.query('UPDATE hire_stage_history SET left_at=now() WHERE pipeline_id=$1 AND left_at IS NULL',[id]);
    await c.query('INSERT INTO hire_stage_history(pipeline_id,status_id,by_id) VALUES($1,$2,$3)',[id,status.id,by]);
  }
  await c.query('INSERT INTO hire_flow_log(pipeline_id,step,note,by_id) VALUES($1,$2,$3,$4)',[id,step,note,by]);
}
