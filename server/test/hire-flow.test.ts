// Guided hiring workflow table (hire-flow.ts): pure checks, no database.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FLOW, STEPS, STEP_STAGE, actionsFrom, nextStep, validStartDate, type Step } from '../src/hire-flow.js';

test('HR actions from each step match the guided process', () => {
  const expected: Record<Step, string[]> = {
    resume: ['screen', 'call', 'call_result', 'reject'],
    review: [],
    phone: ['phone', 'reject'],
    interview: ['reject'],
    decision: [],
    approved: ['start'],
    ready: ['postpone', 'no_show'],
    hired: [],
    rejected: [],
  };
  for (const step of STEPS) assert.deepEqual(actionsFrom(step).sort(), expected[step].sort(), step);
});

test('table of moves', () => {
  const cases: [string, string, Step | null][] = [
    ['resume', 'screen', 'phone'], ['resume', 'call', 'phone'], ['resume', 'call_result', 'interview'],
    ['phone', 'phone', 'interview'], ['phone', 'phone_done', 'interview'], ['interview', 'phone_done', 'interview'],
    ['interview', 'submit', 'decision'], ['resume', 'review', 'review'], ['review', 'review_ok', 'phone'], ['review', 'review_no', 'rejected'], ['review', 'reject', null], ['phone', 'review', null], ['decision', 'approve', 'ready'], ['decision', 'decline', 'rejected'],
    ['approved', 'start', 'ready'], ['ready', 'onboard', 'hired'],
    ['ready', 'postpone', 'ready'], ['ready', 'no_show', 'rejected'], ['approved', 'postpone', null], ['hired', 'no_show', null],
    ['resume', 'reject', 'rejected'], ['phone', 'reject', 'rejected'], ['interview', 'reject', 'rejected'],
    // no skipping and no leaving final steps
    ['resume', 'submit', null], ['resume', 'onboard', null], ['phone', 'screen', null], ['interview', 'approve', null],
    ['decision', 'reject', null], ['ready', 'reject', null], ['hired', 'reject', null], ['rejected', 'call', null],
    // unknown actions and prototype keys are not moves
    ['resume', 'nope', null], ['resume', 'toString', null], ['resume', '__proto__', null], ['resume', '', null],
  ];
  for (const [from, action, to] of cases) assert.equal(nextStep(from, action), to, `${from} -${action}→`);
});

test('decisions and onboarding cannot be reached through the HR action endpoint', () => {
  for (const action of ['submit', 'approve', 'decline', 'onboard', 'phone_done', 'review', 'review_ok', 'review_no'])
    for (const step of STEPS) assert.equal(nextStep(step, action, 'action'), null, `${step} ${action}`);
});

test('every step is reachable from resume and final steps have no way out', () => {
  const seen = new Set<string>(['resume', 'approved']);      // approved: entry point kept for pipelines approved before start dates moved into the decision
  for (let changed = true; changed;) {
    changed = false;
    for (const r of Object.values(FLOW)) if (r.from.some((s) => seen.has(s)) && !seen.has(r.to)) { seen.add(r.to); changed = true; }
  }
  assert.deepEqual([...seen].sort(), [...STEPS].sort());
  for (const step of ['hired', 'rejected']) assert.deepEqual(actionsFrom(step, 'internal'), [], step);
});

test('every step mirrors a board stage', () => {
  for (const step of STEPS) assert.ok(STEP_STAGE[step], step);
  assert.equal(STEP_STAGE.hired, 'hired');
  assert.equal(STEP_STAGE.rejected, 'rejected');
});

test('moves that end with a person\'s judgement require a note', () => {
  for (const action of ['phone', 'call_result', 'reject', 'no_show'] as const) assert.equal(FLOW[action].needNote, true, action);
});

test('start date: real calendar day, not in the past', () => {
  assert.equal(validStartDate('2031-05-20', '2031-05-20'), true);
  assert.equal(validStartDate('2031-05-19', '2031-05-20'), false);
  assert.equal(validStartDate('2031-02-30', '2031-01-01'), false);
  assert.equal(validStartDate('2031-5-20', '2031-01-01'), false);
  assert.equal(validStartDate(undefined, '2031-01-01'), false);
  assert.equal(validStartDate('', '2031-01-01'), false);
});

test('working-day deadlines skip weekends and holidays in the company time zone', async () => {
  const { addWorkdays } = await import('../src/hire-flow.js');
  const cal = { days: new Set([1, 2, 3, 4, 5]), holidays: new Set(['2031-05-09']), tz: 'Asia/Tashkent' };
  const fri = new Date('2031-05-02T10:00:00+05:00');                    // Friday
  assert.equal(addWorkdays(fri, 1, cal).toISOString(), new Date('2031-05-05T10:00:00+05:00').toISOString(), 'Friday + 1 → Monday');
  assert.equal(addWorkdays(fri, 0, cal).toISOString(), fri.toISOString());
  const wed = new Date('2031-05-07T09:00:00+05:00');
  assert.equal(addWorkdays(wed, 2, cal).toISOString(), new Date('2031-05-12T09:00:00+05:00').toISOString(), 'Thu, (Fri holiday), Mon');
  // 23:30 in Tashkent is still Friday although it is Friday 18:30 UTC — local date decides
  assert.equal(addWorkdays(new Date('2031-05-02T23:30:00+05:00'), 1, cal).toISOString(), new Date('2031-05-05T23:30:00+05:00').toISOString());
  assert.equal(addWorkdays(fri, 3, { ...cal, days: new Set() }).getTime() - fri.getTime(), 3 * 864e5, 'no working days set → calendar days');
});

test('waiting_on in code matches the SQL backfill of migration 048', async () => {
  const { STEP_WAITING, DEFAULT_SLA_DAYS } = await import('../src/hire-flow.js');
  const sql = (await import('node:fs')).readFileSync(new URL('../migrations/048_hire_flow_state.sql', import.meta.url), 'utf8');
  assert.match(sql, /flow_step='decision' THEN 'head'/);
  assert.match(sql, /flow_step='ready' THEN 'admin'/);
  assert.match(sql, /flow_step IN \('hired','rejected'\) THEN NULL/);
  for (const step of STEPS) {
    const expected = step === 'decision' || step === 'review' ? 'head' : step === 'ready' ? 'admin' : ['hired', 'rejected'].includes(step) ? null : 'hr';
    assert.equal(STEP_WAITING[step], expected, step);
    assert.equal(DEFAULT_SLA_DAYS[step] === null, expected === null, `${step}: SLA only where someone has to act`);
  }
});
