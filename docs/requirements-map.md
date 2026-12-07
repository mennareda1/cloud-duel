# Requirements Map

Status key: ⬜ planned · 🟨 in progress · ✅ done and verified

## Professor's mandatory requirements

| # | Requirement | Implementation | Evidence for submission | Phase | Status |
|---|---|---|---|---|---|
| 1 | Live deployment with a public URL | Cloudflare Worker at `https://<name>.workers.dev` in front of AWS and Azure; each provider also has its own public endpoint | Working URL; screenshots | 3, 4, 5 | ⬜ |
| 2 | At least three cloud services | AWS: Lambda, API Gateway, DynamoDB, CloudWatch, IAM, SSM. Azure: Functions, Cosmos DB, Key Vault, App Insights, Managed Identity | Terraform code; console screenshots | 3, 4 | ⬜ |
| 3a | Security: authentication | bcrypt + JWT with lecturer and student roles, checked by every endpoint | Code; 401/403 test cases | 2, 7 | ⬜ |
| 3b | Encryption in transit | HTTPS only (Cloudflare, API Gateway, Functions with `https_only`) | Configuration; `curl` output | 3, 4, 5 | ⬜ |
| 3c | Encryption at rest | DynamoDB and Cosmos DB encrypted by default; SecureString / Key Vault for secrets | Terraform settings; docs | 3, 4, 7 | ⬜ |
| 3d | Least-privilege IAM | Lambda role limited to its own table and parameter; Managed Identity with data-plane roles on one Cosmos account and Key Vault only | IAM policy JSON; role assignments | 3, 4, 7 | ⬜ |
| 4 | Scalability (auto-scaling or serverless, shown with load testing) | Lambda and Functions scale automatically; DynamoDB on-demand | k6 results showing concurrent instances | 8 | ⬜ |
| 5 | Monitoring: dashboard + at least one working alert | CloudWatch dashboard + alarm → SNS email; App Insights + Azure Monitor alert; CloudDuel dashboard | Screenshots of the dashboards and a fired alert email | 7 | ⬜ |
| 6 | Automation with Terraform | One root configuration with `aws_app`, `azure_app` and `edge_cloudflare` modules | `terraform plan/apply/destroy` output | 3–6 | ⬜ |
| 7 | Architecture diagram, service model, deployment model, monthly cost estimate | [architecture.md](architecture.md); cost estimate in `docs/cost-estimate.md` | Report sections | 1, 9 | 🟨 |
| 8 | Comparison of two cloud providers | Same app and load tests on both; latency, throughput, error rate, cost, developer experience | k6 results + comparison table | 8, 9 | ⬜ |

## Project feature requirements

| Feature | Phase | Status |
|---|---|---|
| Lecturer: register and log in; create polls; generate join code and QR code; open and close polls; view live results | 2 | ✅ local |
| Student: register and log in; join by code or QR code; vote; view results | 2 | ✅ local |
| Dashboard: provider availability, active provider, request counts, response times, traffic split | 2, 5 | ✅ local simulation |
| Health checks, failover, `X-Served-By` header | 5 | 🟨 working in local simulation; cloud in Phase 5 |
| Background database sync between AWS and Azure | 5 | ⬜ |
| k6 tests: concurrent voting, latency, throughput, errors, failover | 8 | ⬜ |
| Safe teardown (`terraform destroy`) | 6 | ⬜ |

## Financial constraints

| Constraint | How it is handled |
|---|---|
| No payment card | Free-tier services and existing credits only; services needing a card are avoided |
| Available credit | AWS: $90. Azure: up to $50 (Sponsorship subscription, resource group `cloud`, spending limit off). These are ceilings, not budgets to spend; the target is close to $0. |
| Cost visibility | Budget alerts set well below the credit (e.g. $5 and $20) before the first deploy on each cloud |
| Cleanup | `terraform destroy` after each test session and after the demo |
