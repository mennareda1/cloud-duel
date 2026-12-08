// CloudDuel k6 load test: a lecture where many students vote and watch live results.
//
//   setup():  1 lecturer creates and opens a poll; VUS students register.
//   each VU:  one student: joins by code, votes, then refreshes the results
//             every second (the real app polls every 2 s, so this is heavier)
//             and changes their vote now and then.
//
// Run (PowerShell, from the repository root):
//   k6 run -e BASE_URL=https://... -e VUS=50 --summary-export loadtest/results/x.json loadtest/cloudduel.js
//
// Options (environment variables):
//   BASE_URL   API or edge URL (required)
//   VUS        peak virtual students (default 50)
//   HOLD       time at peak, e.g. 2m (default 2m)
//   SYNC_WAIT  seconds to wait after setup so the cross-cloud sync copies the
//              accounts (default 10; matters only through the edge Worker)
import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter, Trend } from 'k6/metrics';
import exec from 'k6/execution';

const BASE = (__ENV.BASE_URL || '').replace(/\/$/, '');
const VUS = Number(__ENV.VUS || 50);
const HOLD = __ENV.HOLD || '2m';
const SYNC_WAIT = Number(__ENV.SYNC_WAIT || 10);
if (!BASE) throw new Error('Set BASE_URL, e.g. -e BASE_URL=https://example.com');

export const options = {
  scenarios: {
    lecture: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '30s', target: VUS }, // students arrive
        { duration: HOLD, target: VUS }, // lecture in progress
        { duration: '15s', target: 0 }, // students leave
      ],
      gracefulRampDown: '10s',
    },
  },
  setupTimeout: '5m',
  thresholds: {
    http_req_failed: ['rate<0.01'], // fewer than 1% failed requests
    'http_req_duration{name:results}': ['p(95)<1000'], // live results stay fast
    'http_req_duration{name:vote}': ['p(95)<1500'],
  },
  summaryTrendStats: ['min', 'avg', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
};

const servedAws = new Counter('served_by_aws');
const servedAzure = new Counter('served_by_azure');
const edgeRetried = new Counter('edge_retried');
const resultsLatency = new Trend('results_latency', true);

const json = { headers: { 'Content-Type': 'application/json' } };
const auth = (token) => ({ headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` } });

function track(res) {
  const by = res.headers['X-Served-By'];
  if (by === 'aws') servedAws.add(1);
  else if (by === 'azure') servedAzure.add(1);
  if (res.headers['X-Edge-Retried'] === '1') edgeRetried.add(1);
  return res;
}

export function setup() {
  const run = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
  const password = 'k6-load-test-pass';
  const reg = (email, role) =>
    http.post(`${BASE}/api/auth/register`, JSON.stringify({ email, password, name: `k6 ${role}`, role }), {
      ...json,
      tags: { name: 'setup' },
    });

  const lecturer = reg(`k6-lecturer-${run}@uni.test`, 'lecturer');
  if (lecturer.status !== 201) throw new Error(`lecturer registration failed: ${lecturer.status} ${lecturer.body}`);
  const lt = lecturer.json('token');
  const poll = http.post(
    `${BASE}/api/polls`,
    JSON.stringify({ question: `Load test ${run}`, options: ['AWS', 'Azure', 'Both', 'Neither'] }),
    { ...auth(lt), tags: { name: 'setup' } },
  );
  if (poll.status !== 201) throw new Error(`poll creation failed: ${poll.status} ${poll.body}`);
  const pollId = poll.json('id');
  const code = poll.json('code');
  http.post(`${BASE}/api/polls/${pollId}/status`, JSON.stringify({ status: 'open' }), { ...auth(lt), tags: { name: 'setup' } });

  const students = [];
  for (let i = 0; i < VUS; i++) {
    const r = reg(`k6-student-${run}-${i}@uni.test`, 'student');
    if (r.status !== 201) throw new Error(`student registration failed: ${r.status} ${r.body}`);
    students.push(r.json('token'));
  }
  sleep(SYNC_WAIT); // let the background sync copy everything to the other cloud
  return { pollId, code, students };
}

export default function (data) {
  const token = data.students[(exec.vu.idInTest - 1) % data.students.length];
  const iter = exec.vu.iterationInScenario;

  if (iter === 0) {
    const join = track(http.get(`${BASE}/api/join/${data.code}`, { ...auth(token), tags: { name: 'join' } }));
    check(join, { 'join 200': (r) => r.status === 200 });
  }
  // Vote on the first iteration, then change the vote about every 20 s.
  if (iter === 0 || iter % 20 === 0) {
    const optionId = `o${1 + Math.floor(Math.random() * 4)}`;
    const vote = track(
      http.post(`${BASE}/api/polls/${data.pollId}/votes`, JSON.stringify({ optionId }), { ...auth(token), tags: { name: 'vote' } }),
    );
    check(vote, { 'vote 200': (r) => r.status === 200 });
  }
  const res = track(http.get(`${BASE}/api/polls/${data.pollId}/results`, { ...auth(token), tags: { name: 'results' } }));
  check(res, { 'results 200': (r) => r.status === 200 });
  resultsLatency.add(res.timings.duration);
  sleep(1);
}

export function teardown(data) {
  // Final count, read once: how many votes the system holds at the end.
  const res = http.get(`${BASE}/api/polls/${data.pollId}/results`, { ...auth(data.students[0]), tags: { name: 'setup' } });
  if (res.status === 200) console.log(`final totalVotes=${res.json('totalVotes')} (expected ${data.students.length})`);
}
