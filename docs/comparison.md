# AWS vs Azure: comparison

CloudDuel runs the **same code** on both clouds:
- the same business logic, from the shared `@cloudduel/core` package;
- the same HTTP API;
- the same storage contract tests.

Only a thin adapter and the database layer differ. That makes the comparison fair: the differences below come from the platforms, not from different application code.

Every number here was measured; see [load-test-results.md](load-test-results.md) and [cost-estimate.md](cost-estimate.md).

## 1. Services used

| Role | AWS | Azure |
|---|---|---|
| Serverless compute | Lambda (Node.js 22, Arm, 2 GB) | Functions, Flex Consumption (Node.js 22, 2 GB) |
| HTTPS endpoint | API Gateway HTTP API | Built into the Function App (`https_only`) |
| NoSQL database | DynamoDB on-demand | Cosmos DB for NoSQL, free tier, 1,000 RU/s |
| Change stream (sync) | DynamoDB Streams → Lambda | Cosmos DB change feed → Functions trigger |
| Secrets | SSM Parameter Store (SecureString) | Key Vault (RBAC) |
| Identity | IAM role per function | User-assigned managed identity + RBAC |
| Monitoring | CloudWatch dashboard, logs, 3 alarms → SNS email | Application Insights, Log Analytics, metric alert → action group email |

## 2. Performance (same 50-user k6 test)

| Metric | AWS | Azure |
|---|---|---|
| Failed requests | 15.8% (Lambda throttling) | **0%** |
| Results latency p50 / p95 / p99 | 143 / 260 / 525 ms | 163 / 272 / 688 ms |
| Vote latency p95 | 243 ms | 241 ms |
| Server-side execution time | 11.9 ms average (Lambda Duration) | 16–50 ms average per minute (App Insights) |
| How it scaled | up to the account limit of 10 concurrent executions, then throttled | 1 → 10–11 instances automatically |
| First request after idle (cold start) | 1,369 ms (one measurement, Phase 3) | not measured separately |

**What this means:**
- **Latency:** for requests that succeed, both clouds respond equally fast for a European user. The difference is within 10–30 ms at p50/p95.
- **AWS executes faster:** about 12 ms per request versus 16–50 ms.
- **AWS failed only because of the account's quota.** The 10-execution quota is a default for new AWS accounts, not a platform limit.
- **Azure handled the bursts with no special setup.** One Flex instance serves many requests at the same time, while one Lambda execution serves one request at a time.

## 3. Reliability features we tested

| Test | AWS | Azure |
|---|---|---|
| Outage detected by the edge | 503 from throttling, marked unhealthy after 7.4 s | 503 from an unreachable database, marked unhealthy |
| Alert fired from a real fault | ✅ API 5xx alarm and throttle alarm (CloudWatch → SNS) | ✅ API 5xx alert (Azure Monitor, Fired 14:29:51 UTC) |
| Alert email | needs a one-time "Confirm subscription" click (SNS) | sent at once (action group) |
| Change stream for sync | 5 s first delivery (includes a cold start) | 1.4 s |

## 4. Cost (this project's usage, see the cost estimate)

| | AWS | Azure |
|---|---|---|
| With free tiers | about $0.27/month | about $0.10/month |
| Without free tiers | about $1.31/month | about $68.50/month |
| Biggest cost driver | API Gateway and DynamoDB reads (pay per request) | Cosmos DB provisioned throughput (billed every hour, even when idle) |
| Free-tier style | always-free monthly amounts (Lambda), 12-month offers (API Gateway) | monthly free grant (Functions), one free-tier Cosmos DB account per subscription |

At this scale, AWS's purely pay-per-request model is cheaper without free tiers, because nothing is billed while the app is idle. Azure is only cheap because of Cosmos DB's free tier. DynamoDB on-demand has no equivalent free request allowance, so AWS's small cost remains even with free tiers.

## 5. Developer experience (what actually happened while building it)

| Topic | AWS | Azure |
|---|---|---|
| Account set-up | **The account belongs to an organization whose rules (SCPs) block some IAM actions**, such as console passwords for IAM users. We used short-lived `aws login` credentials instead. | The resource group and budget already existed. Resource providers had to be registered once (Microsoft.Web, DocumentDB, AlertsManagement). |
| Terraform apply time (measured examples) | Lambda code update 13 s; sync resources created in seconds | Cosmos DB account 2 min 21 s, Key Vault 2 min 48 s, metric alert 2 min 39 s |
| Code deployment | Zip uploaded by Terraform, worked the first time | **Terraform's built-in upload failed** ("deployment service not ready", 404). Replaced with an Azure CLI upload that retries. |
| Platform surprises | API Gateway returns `503` when Lambda is throttled, which is clear and easy to detect | 1. **The Terraform provider added key-based storage settings that overrode identity-based access**, so the host could not start (fixed by removing them). 2. The classic `Http5xx` metric does not exist on Flex Consumption (we alerted on Application Insights instead). 3. Key Vault references are not supported with a user-assigned identity on Flex (we read the secret in code). |
| Configuration changes | Took effect on the next invocation | App-setting changes took minutes to reach running instances. A Cosmos DB network change took about 8 minutes. |
| Secrets without keys | IAM role reads SSM; no keys anywhere | Managed identity for Cosmos DB, Key Vault and Storage; Cosmos DB key access disabled |
| Local emulation | DynamoDB Local (small, fast) | Cosmos DB emulator (large image, slow first download) |
| Logs and debugging | CloudWatch Logs plus metrics, simple to query from the CLI | Very detailed host logs in Log Analytics (KQL). They found the storage error, but needed the REST API from the CLI. |

## 6. Summary

| Criterion | Better here | Why |
|---|---|---|
| Execution speed | AWS | 12 ms versus 16–50 ms per request |
| Handling bursts (as configured) | Azure | 0% versus 15.8% errors; AWS was limited by the new-account quota |
| Cost without free tiers | AWS | Nothing is billed while idle |
| Cost with free tiers | about equal | both well under $1/month |
| Ease of deployment | AWS | Azure Flex needed three workarounds |
| Keyless security | about equal | both run without stored keys (IAM role / managed identity) |

Running on both clouds behind one edge combined their strengths. In the load test through the public URL, **Azure absorbed AWS's throttled requests**: 51 retries and 0 errors.
