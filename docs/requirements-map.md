# Requirements Map

Status key: ⬜ planned · 🟨 in progress · ✅ done and verified

**Live URL:** https://cloudduel.cloudduel.workers.dev

## Professor's mandatory requirements

| # | Requirement | Implementation | Evidence | Status |
|---|---|---|---|---|
| 1 | Live deployment with a public URL | Cloudflare Worker in front of AWS and Azure (active-active). Each cloud also has its own HTTPS endpoint. | The URL above; smoke test 19/19 through it ([load-test-results.md §5](load-test-results.md#5-functional-tests)) | ✅ |
| 2 | At least three cloud services | **AWS (7):** Lambda, API Gateway, DynamoDB + Streams, SSM Parameter Store, CloudWatch, SNS, IAM. **Azure (7):** Functions (Flex Consumption), Cosmos DB, Key Vault, Application Insights, Log Analytics, Monitor alerts, Managed Identity. **Cloudflare:** Workers, Durable Objects. | [infra/modules](../infra/modules); [architecture.md §3](architecture.md#3-service-mapping) | ✅ |
| 3a | Security: authentication and authorization | bcrypt password hashes; JWT with `lecturer` / `student` roles, checked by every endpoint; ownership checks on polls | Smoke test cases: wrong password → 401, no token → 401, student creating a poll → 403, lecturer voting → 403 | ✅ |
| 3b | Encryption in transit | HTTPS everywhere, as below; TLS 1.2 minimum on Azure Function, Storage and Cosmos DB | See the table below this one | ✅ |
| 3c | Encryption at rest | DynamoDB (always encrypted, AWS-owned key); Cosmos DB and Storage (always encrypted, Microsoft-managed keys); secrets as SSM SecureString (KMS `alias/aws/ssm`) and in Key Vault | Read from the deployed resources on 2026-12-08: DynamoDB SSE on; SSM parameters `SecureString`; Storage `encryption: true` | ✅ |
| 3d | Least-privilege IAM | AWS: one role per Lambda, listing exact actions on exact ARNs (table, stream, 2 parameters, own log group). Azure: one managed identity with data-plane roles on one Cosmos DB database, one storage account and two secrets; Cosmos DB key access disabled. | [lambda.tf](../infra/modules/aws_app/lambda.tf), [sync.tf](../infra/modules/aws_app/sync.tf), [keyvault.tf](../infra/modules/azure_app/keyvault.tf), [cosmos.tf](../infra/modules/azure_app/cosmos.tf) | ✅ |
| 4 | Scalability, shown with load testing | Serverless on both clouds. k6 test with 50 students, about 35 req/s per run. | Azure scaled 1 → 10–11 instances with 0 errors. AWS reached its 10-concurrency account quota, and the edge absorbed that with 0 errors. [load-test-results.md](load-test-results.md) | ✅ |
| 5 | Monitoring dashboard + at least one working alert | CloudWatch dashboard `cloudduel`; Application Insights; CloudDuel edge dashboard. Alerts: AWS API 5xx, Lambda throttles, sync errors; Azure API 5xx. | All of these **fired from real faults**: AWS 5xx (16:22), AWS throttles (16:49), Azure 5xx (14:29 UTC). [load-test-results.md §3](load-test-results.md#3-failover-test-real-outage) | ✅ (AWS email needs the SNS subscription confirmed) |
| 6 | Automation with Terraform | One root configuration with the `aws_app` and `azure_app` modules; the Worker is deployed with Wrangler by [scripts/deploy-edge.ps1](../scripts/deploy-edge.ps1), using Terraform outputs | `terraform plan` → "No changes" after all tests | ✅ |
| 7 | Architecture diagram, service and deployment models, monthly cost estimate | [architecture.md](architecture.md), [cost-estimate.md](cost-estimate.md) | Documents | ✅ |
| 8 | Comparison of two cloud providers | The same code and the same tests on both clouds | [comparison.md](comparison.md) | ✅ |

### Encryption in transit: what each endpoint does with plain HTTP

| Endpoint | Behaviour |
|---|---|
| Worker | HTTP → 301 to HTTPS (checked on 2026-12-08), plus an HSTS header |
| Azure Function | HTTP → 301 to HTTPS (`https_only`) |
| AWS API Gateway | HTTP refused (HTTPS only) |

## Project feature requirements

| Feature | Status |
|---|---|
| Lecturer: register and log in; create polls; join code and QR code; open and close polls; live results | ✅ deployed on both clouds |
| Student: register and log in; join by code or QR code; vote; view results | ✅ deployed on both clouds |
| Dashboard: provider availability, active provider, request counts, response times, traffic split | ✅ `/edge/status` + frontend dashboard (counters live in memory; see the limitations) |
| Health checks, failover, `X-Served-By` header | ✅ real AWS outage: 68/68 requests answered by Azure |
| Background database sync between AWS and Azure | ✅ both directions, 1.4–5 s measured |
| k6 tests: concurrent voting, latency, throughput, errors, failover | ✅ [load-test-results.md](load-test-results.md) |
| Safe teardown (`terraform destroy`) | ✅ documented in the [README](../README.md#teardown) |

## Financial constraints

| Constraint | How it is handled |
|---|---|
| No payment card | Free tiers and existing credits only |
| Available credit | AWS: free-plan credits ($150 on 2026-12-08). Azure: up to $50 (Sponsorship, resource group `cloud`). |
| Cost visibility | AWS budgets of $1 and $20; Azure budget of $20 plus the existing `cloud-50usd` stop budget |
| Measured spend | CloudDuel itself: under a cent per day per service. See [cost-estimate.md §7](cost-estimate.md#7-actual-spend-so-far-from-the-budgets-2026-12-08). |
| Cleanup | `terraform destroy` plus `npx wrangler delete` (see the README) |
