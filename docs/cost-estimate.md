# Monthly cost estimate

## Sources

**Prices** were read on 2026-12-08 from the providers' own sources:
- **AWS:** the AWS Price List API, region eu-north-1 (Stockholm).
- **Azure:** the Azure Retail Prices API (`prices.azure.com`), region Sweden Central.
- **Cloudflare:** the Workers pricing documentation.
- Where a regional price was not available, the source is named in the table.

**Durations** come from our own measurements in [load-test-results.md](load-test-results.md):
- Lambda: average 11.9 ms per request.
- Azure Functions: 16–50 ms average per request under load.

**Usage** is an assumption, stated below so it can be changed.

## 1. Usage assumption: one university course

| Item | Assumption |
|---|---|
| Students | 100 |
| Lectures per month | 16 (4 per week) |
| Polls per lecture | 3 |
| Time a student watches the live results of one poll | 5 minutes |
| Results refresh | every 2 s (the app's real setting), so 150 requests per student per poll |
| **API requests per month** | 100 × 16 × 3 × 150 = **720,000**, plus about 10,000 joins, votes and logins: **about 730,000** |
| Split between clouds (50/50) | about **365,000 per cloud** |
| Edge health checks | every 15 s per cloud, only while the site is in use (assume 2 h per lecture): about 7,700 per cloud |
| Busiest day (Worker requests) | 4 lectures in one week, so about 46,000 on a lecture day. The Workers Free plan allows 100,000 a day. |

## 2. AWS (about 373,000 requests per month)

| Service | Unit price (eu-north-1) | Calculation | Without free tier | With free tier |
|---|---|---|---|---|
| Lambda requests | $0.20 per 1M | 0.373M × $0.20 | $0.07 | $0 (1M per month free) |
| Lambda compute (Arm, 2 GB) | $0.0000133334 per GB-s | 0.373M × 0.0119 s × 2 GB = 8,900 GB-s | $0.12 | $0 (400,000 GB-s free) |
| API Gateway HTTP API | $1.06 per 1M | 0.373M × $1.06 | $0.40 | $0 (1M per month free for the first 12 months) |
| DynamoDB reads (on-demand) | $0.1345 per 1M read units | about 5 read units per results request (assumed) → 1.87M | $0.25 | $0.25 (on-demand has no free requests) |
| DynamoDB writes (on-demand) | $0.67 per 1M write units | votes, sync and locks: about 25,000 | $0.02 | $0.02 |
| DynamoDB storage | $0.269 per GB-month above 25 GB | < 1 GB | $0 | $0 |
| DynamoDB Streams read by Lambda | free | | $0 | $0 |
| CloudWatch logs | $0.50 per GB (US East price on the pricing page) | about 0.3 GB | $0.15 | $0 (5 GB free) |
| CloudWatch: 3 alarms, 1 dashboard | $0.10 per alarm metric | | $0.30 | $0 (10 alarms and 3 dashboards free) |
| SSM Parameter Store (standard) | free | 2 parameters | $0 | $0 |
| SNS email | $2 per 100,000 after the first 1,000 | a few alarm emails | $0 | $0 |
| **AWS total** | | | **about $1.31** | **about $0.27** |

## 3. Azure (about 373,000 requests per month)

| Service | Unit price (Sweden Central) | Calculation | Without free grant | With free grant |
|---|---|---|---|---|
| Functions Flex Consumption: executions | $0.40 per 1M | 0.373M executions; 250,000 free | $0.15 | $0.05 |
| Functions Flex Consumption: execution time | $0.000026 per GB-s | 0.373M × 0.03 s × 2 GB = 22,400 GB-s | $0.58 | $0 (100,000 GB-s free) |
| Cosmos DB, 1,000 RU/s provisioned | $0.008 per 100 RU/s per hour | 10 × $0.008 × 730 h | **$58.40** | $0 (free tier: 1,000 RU/s and 25 GB) |
| Cosmos DB storage | $0.25 per GB-month | < 1 GB | $0.25 | $0 |
| Key Vault (secret reads) | $0.03 per 10,000 operations | about 2,000 reads (2 secrets per instance start) | < $0.01 | < $0.01 |
| Storage account (code package, host state) | $0.0184 per GB-month (Hot LRS) | < 1 GB, plus transactions (not measured separately) | about $0.05 | about $0.05 |
| Log Analytics / Application Insights | $2.99 per GB after 5 GB free | daily cap 0.1 GB, so at most 3 GB | up to $8.97 | $0 |
| Metric alert (1 rule) | $0.10 per metric after 10 free | | $0.10 | $0 |
| **Azure total** | | | **about $68.50** | **about $0.10** |

## 4. Cloudflare

| Service | Price | This project |
|---|---|---|
| Workers Free plan | $0; 100,000 requests per day; 10 ms CPU per request | about 46,000 requests on the busiest day: **$0** |
| Durable Objects (SQLite) | included in the Free plan, within daily limits | 1 object, health and metrics: **$0** |

## 5. Summary

| | Without free tiers | With free tiers (this project) |
|---|---|---|
| AWS | about $1.31 | about $0.27 |
| Azure | about $68.50 | about $0.10 |
| Cloudflare | $0 (Free plan) | $0 |
| **Total per month** | **about $70** | **about $0.40** |

**Key observations:**
- **Most of the Azure "without free tier" cost is Cosmos DB.** Provisioned throughput is billed every hour, even with no traffic. That makes it the single biggest cost in this design, and the free tier removes it completely.
- **Pay-per-request services cost almost nothing at this scale.** Lambda, API Gateway, DynamoDB on-demand and Flex Consumption all fit within a cent to a few cents.

## 6. A larger scenario (10×: 1,000 students)

| Item | Effect |
|---|---|
| Requests | about 3.7M per cloud per month |
| AWS | about $7: API Gateway $3.95, DynamoDB reads $2.51, Lambda requests $0.55. Also requires a Lambda concurrency quota increase (see the load-test results). |
| Azure | about $4.60 for Functions. Peak load (about 250 results requests/s per cloud × about 6 RU each, assumed) needs about 1,500 RU/s, which is more than the free 1,000 RU/s. Raising it to 2,000 RU/s adds **about $58/month**. |
| Cloudflare | about 460,000 requests on a busy day exceeds 100,000/day, so the Workers Paid plan is needed: $5/month (10M requests included). |
| **Total** | **about $75 per month** |

## 7. Actual spend so far (from the budgets, 2026-12-08)

**AWS:**
- CloudDuel's own services cost less than $0.005 per usage type per day, according to one Cost Explorer query that itself cost $0.01.
- The account's whole spend this month is $4.97, against $150 of free-plan credits. Almost all of it comes from **two EC2 instances that are not part of CloudDuel**: "web server" and "Student-Web-Server", together about $0.80 per day.

**Azure:**
- The `cloudduel-azure-monthly` budget and the `cloud-50usd` budget both show **$0.00** spent.
- Azure cost data can lag by up to 24–48 hours.

## 8. Cost controls in place

**AWS:**
- `cloudduel-zero-spend` budget: $1.
- `cloudduel-monthly` budget: $20, with email alerts.

**Azure:**
- `cloudduel-azure-monthly` budget: $20, with alerts at 25% and 100%.
- The existing `cloud-50usd` budget stops resources at 100%.

**Logging:**
- Log Analytics and Application Insights have a daily cap of 0.1 GB.
- Logs are kept for 7 days on AWS and 30 days on Azure.

**Scaling limits:**
- Azure Functions: at most 10 instances.
- API Gateway throttling: 100 req/s, burst 200.

**Teardown:** `terraform destroy` removes everything; see the README.
