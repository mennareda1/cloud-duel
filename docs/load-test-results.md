# Load test, failover and sync results

All numbers below were **measured** on 2026-12-08 against the deployed system. Nothing is estimated. Raw k6 output is in [`loadtest/results/`](../loadtest/results/).

- Client: one Windows PC in Europe, k6 v2.4.0
- AWS: eu-north-1 (Stockholm)
- Azure: Sweden Central

## 1. Test scenario

The test is [`loadtest/cloudduel.js`](../loadtest/cloudduel.js). It simulates one lecture:

| Phase | What happens |
|---|---|
| Setup | 1 lecturer registers, creates a 4-option poll and opens it. 50 students register. |
| Ramp-up (30 s) | 0 → 50 virtual students. Each joins by code and votes. |
| Lecture (2 min) | Each student refreshes the live results **every second** and changes their vote about every 20 s. The real app refreshes every 2 s, so this is twice as heavy. |
| Ramp-down (15 s) | 50 → 0 students. |

Pass criteria (k6 thresholds):
- less than 1% failed requests
- p95 latency below 1,000 ms for results
- p95 latency below 1,500 ms for votes

All three runs used the identical script and load profile.

## 2. Results

| Metric | AWS direct | Azure direct | Public URL (Cloudflare → both) |
|---|---|---|---|
| Requests | 6,462 | 6,388 | 6,050 |
| Throughput | 35.5 req/s | 35.6 req/s | 30.2 req/s |
| **Failed requests** | **1,022 (15.8%)** ✗ | **0 (0%)** ✓ | **0 (0%)** ✓ |
| Results latency, median | 143 ms | 163 ms | 186 ms |
| Results latency, p95 | 260 ms | 272 ms | 527 ms |
| Results latency, p99 | 525 ms | 688 ms | 900 ms |
| Vote latency, p95 | 243 ms | 241 ms | 571 ms |
| Slowest request | 1.03 s | 1.52 s | 13.8 s (one request) |
| Final vote count (expected 50) | 50 ✓ | 50 ✓ | 50 ✓ |
| Served by | AWS 100% | Azure 100% | AWS 2,959 / Azure 3,037 |
| Edge retries on the other cloud | n/a | n/a | 51 |

The latency figures for the AWS run cover successful requests only: k6 counts the failed requests separately.

### What happened on AWS

The 1,022 failures are **Lambda throttling**, confirmed in CloudWatch for the same period:

| CloudWatch metric (`cloudduel-api`) | Value |
|---|---|
| Throttles | 1,022, equal to the failed requests |
| Max concurrent executions | 10, equal to the account limit (`aws lambda get-account-settings`) |
| Errors (code failures) | 0 |
| Average duration | 11.9 ms |

How the throttling happened:
- **The cause is a quota, not slow code.** The account's quota is **10 concurrent Lambda executions**, the default for new AWS accounts. The 10 slots are shared by all functions, including the `cloudduel-sync` replicator, which used up to 3.
- **The load arrives in bursts.** All 50 virtual students wait exactly 1 s between requests, so they fall into step and send at almost the same moment. Up to 50 requests then arrive within a few milliseconds.
- **The average stays low.** Throughput averaged only about 38 req/s, and each invocation took about 12 ms. But a single burst needs more than 10 executions at once, so the requests beyond the 10th were throttled. API Gateway then answered `503 Service Unavailable`.
- **The alarm fired.** The `cloudduel-lambda-throttles` CloudWatch alarm went OK → ALARM at 16:49 and back to OK at 16:52.

How it could be fixed:
- ask AWS for a higher concurrency quota through Service Quotas (free, but approval is up to AWS); or
- let the multi-cloud edge absorb the bursts, which the third run shows working.

### What happened on Azure

The Flex Consumption plan scaled out automatically. Application Insights recorded 1 → 10–11 distinct instances in one-minute windows. The configured maximum is 10; the 11 is most likely an instance being replaced within that minute. Function execution time averaged 16–50 ms per minute under load, and no requests failed.

### Through the public URL

- **Users are pinned.** The Cloudflare Worker gives each virtual student one cloud with the `cd_route` cookie, so about half the students used AWS.
- **AWS throttles were absorbed.** When AWS throttled a request, the Worker retried it on Azure. That happened 51 times, and no student saw an error.
- **The extra latency has two sources.**
  - Every request takes an extra network hop through Cloudflare.
  - Retried requests ran twice. One request took 13.8 s. The likely reason is that the 8 s edge timeout fired first and the request was then retried. This was not investigated further.

## 3. Failover test (real outage)

The script is [`scripts/failover-test.ps1`](../scripts/failover-test.ps1). It makes AWS genuinely unavailable by setting the API Lambda's reserved concurrency to 0, so every AWS request gets `503`. It then acts as a user pinned to AWS for 60 s, and restores AWS at the end.

| Measurement | Result |
|---|---|
| Requests sent during the outage | 68 (health, login, poll reads) |
| Answered | **68 (100%)**, all served by Azure |
| Retried by the edge | 1 |
| Time until the edge marked AWS unhealthy | 7.4 s |
| Latency during the outage (min / avg / max) | 161 / 345 / 822 ms |
| AWS healthy again after the restore | after 6.9 s |
| `cloudduel-api-5xx-errors` alarm (AWS) | fired: OK → ALARM at 16:22, back to OK at 16:24 |

The test was run twice. The first run found that a login during the switch-over returned `503`: logins weren't yet treated as safe to retry. A login changes nothing, so it is now retried, and the second run (above) had no failures.

**Azure alert test.** Two attempts caused real `503`s on Azure:
1. An attempt to point the Function at a database address that doesn't exist. The instance kept serving the old setting, but the restarts during the attempt produced real 5xx responses.
2. Turning off public network access on the Cosmos DB account for a few minutes, which produced 20 measured `503`s.

The `cloudduel-api-5xx-errors` Azure Monitor alert was recorded as **Fired** at 14:29:51 UTC, triggered by the 5xx responses from the first attempt.

## 4. Cross-cloud sync test

The script is [`scripts/sync-test.ps1`](../scripts/sync-test.ps1). It writes on one cloud and polls the other once a second until the change appears.

| Direction | What was checked | Measured delay |
|---|---|---|
| AWS → Azure | a lecturer registered on AWS can log in on Azure | 5 s (includes the replicator's first cold start) |
| AWS → Azure | the poll opened on AWS is visible on Azure | +0.2 s |
| Azure → AWS | a vote cast on Azure is counted in AWS results | 1.4 s |
| Both | an unsigned request to `/api/internal/sync` | refused with 401 |

The 1 s polling step limits how precise these numbers are.

## 5. Functional tests

| Test | AWS | Azure | Public URL |
|---|---|---|---|
| Smoke test ([`scripts/smoke-test.ps1`](../scripts/smoke-test.ps1), 19 checks covering auth, roles, poll life-cycle, votes and results) | 19/19 | 19/19 | 19/19 |
| Unit and contract tests (`npm test`, `npm run test:integration`) | 72 core, 18 DynamoDB Local, 18 Cosmos DB emulator, 12 Lambda, 11 Functions, 28 edge: all pass | | |

## 6. Limits of these tests

- **One client location.** Latency includes the path from one PC in Europe, so other locations will differ.
- **Small scale.** Peak load was 50 virtual users, about 35 req/s. Larger runs were not made, to stay within free tiers and the Cloudflare free plan's limit of 100,000 requests a day.
- **Short runs.** Each test lasted about 3 minutes. Long-running behaviour (hours) was not tested.
- **Dashboard counters reset.** The CloudDuel dashboard's counters live in the Durable Object's memory, so they reset when Cloudflare puts it to sleep. The dashboard shows current traffic, not history. The CloudWatch and Application Insights dashboards keep history.
