# CloudDuel Architecture

## 1. Overview

CloudDuel runs **the same polling application on two cloud providers**:

- Amazon Web Services (AWS)
- Microsoft Azure

Users reach it through **one public HTTPS address**, served by a Cloudflare Worker. The Worker:

1. serves the web frontend (React)
2. forwards every `/api/*` request to the AWS stack or the Azure stack
3. checks both stacks' health regularly and moves traffic away from a provider that fails
4. adds an `X-Served-By: aws|azure` header to each response and records metrics for the CloudDuel dashboard

Each provider has its **own database**. Changes are copied in the background between them, so each provider keeps a usable copy of the data. If one provider goes down, the other keeps serving.

## 2. Diagram

```mermaid
flowchart TB
    U["Students and lecturers<br/>(browser, QR code)"] -->|HTTPS| W

    subgraph CF["Cloudflare (free plan)"]
        W["Worker<br/>frontend · routing · failover<br/>X-Served-By header"]
        H["Cron health checks"]
        M["Metrics store<br/>(dashboard data)"]
        H --> W
        W --> M
    end

    W -->|"primary"| AGW
    W -->|"failover"| AZF

    subgraph AWS["AWS"]
        AGW["API Gateway<br/>(HTTP API)"] --> L["Lambda<br/>(Node.js)"]
        L --> D[("DynamoDB")]
        L -. reads secret .-> P["SSM Parameter Store"]
        D -->|"DynamoDB Streams"| RA["Replicator Lambda"]
        L -. logs/metrics .-> CW["CloudWatch<br/>dashboard + alarm"]
        IAM["IAM role<br/>(least privilege)"] -.-> L
    end

    subgraph AZ["Microsoft Azure"]
        AZF["Function App<br/>(HTTP triggers, Node.js)"] --> C[("Cosmos DB<br/>free tier")]
        AZF -. reads secret .-> KV["Key Vault"]
        C -->|"change feed"| RZ["Replicator Function"]
        AZF -. telemetry .-> AI["Application Insights<br/>+ Monitor alert"]
        MI["Managed Identity<br/>(least privilege)"] -.-> AZF
    end

    RA -->|"signed sync API"| AZF
    RZ -->|"signed sync API"| AGW
```

## 3. Service mapping

| Function | AWS | Azure |
|---|---|---|
| Compute (serverless) | Lambda | Azure Functions (Flex Consumption) |
| HTTPS API | API Gateway HTTP API | Functions HTTP triggers |
| Database (NoSQL) | DynamoDB, on-demand | Cosmos DB for NoSQL, free tier |
| Change stream for sync | DynamoDB Streams | Cosmos DB change feed |
| Secrets | SSM Parameter Store (SecureString) | Key Vault |
| Monitoring and alerts | CloudWatch dashboard + alarm → SNS email | Application Insights + Azure Monitor alert |
| Identity and permissions | IAM execution role | Managed Identity + RBAC role assignments |
| Edge, routing and frontend | Cloudflare Worker (shared by both) | |

**Service model:** FaaS (functions as a service) and managed database services, plus edge compute. **Deployment model:** public, multi-cloud.

## 4. Request flow

1. The browser loads the frontend from the Worker at `https://<name>.workers.dev`.
2. The browser calls `/api/...` with a JWT (a signed login token) in the `Authorization` header.
3. The Worker picks the target provider:
   - the **primary** provider, if its last health check passed
   - otherwise the **secondary** provider
   - if the primary times out or returns a 5xx error during a request, the Worker retries **once** on the secondary
4. The provider's function checks the JWT, runs the shared business logic, and reads or writes its own database.
5. The Worker adds `X-Served-By` and records the provider, status code and latency for the dashboard.

## 5. Data consistency (separate databases + background sync)

**Approach:** each provider writes only to its own database (it is a "home" for those writes). A replicator watches that database's change stream and sends each change to the other provider's internal **sync endpoint**. The result is **eventual consistency**: the two copies agree after a short delay, usually a few seconds.

How conflicts are avoided or resolved:

| Data | How it is stored | Why sync is safe |
|---|---|---|
| Vote | One record per `(pollId, studentId)` | A repeated or duplicated vote overwrites the same record, so it is never counted twice |
| Results | Computed from vote records | No shared counter that two providers could update differently |
| Poll, user | Records carry `updatedAt` and `version` | Last writer wins |
| Synced change | Carries `originProvider` | The receiving side stores it **without** syncing it again, which prevents an endless loop |

The sync endpoint accepts only requests signed with a shared secret (HMAC).

**Known limitations** (to discuss in the report):

- Changes made just before a provider fails may not have been copied yet. They are copied once that provider recovers, because its change stream keeps unsent changes for 24 hours or more.
- During a failover, a lecturer may briefly see slightly older results.
- Registering the same email on both clouds within the sync delay is resolved by last writer wins.

## 6. Authentication and authorization

- Our own login system:
  - passwords hashed with **bcrypt**
  - logins return a **JWT** with a role (`lecturer` or `student`)
- **Both providers share the same JWT signing secret**, stored in SSM Parameter Store and Key Vault. A user logged in through AWS therefore stays logged in after a failover to Azure. A cloud-specific service such as Cognito or Entra ID would not allow this.
- Each API endpoint checks the user's role. For example, only the lecturer who owns a poll can open or close it.

## 7. Live results

The results page asks for new results every **2 seconds** (`GET /api/polls/{id}/results`). This works through the Worker and through failover, and needs no WebSocket infrastructure.

## 8. Health checks and failover

- Each provider exposes `GET /api/health`, which also checks that its database can be reached.
- A Worker cron trigger checks both providers every minute. Health state is saved **only when it changes**, to stay within the free-plan storage write limits.
- To demonstrate failover, we make one provider unavailable, for example by temporarily setting its function's reserved concurrency to 0 or stopping the Function App. Then we watch `X-Served-By` and the dashboard switch providers.

## 9. Shared dependencies during failover

These components are **not** duplicated across providers:

- **Cloudflare Worker:** the single entry point. If Cloudflare fails, the app is unreachable. This is an accepted trade-off, discussed in the report.
- **The shared JWT secret value:** stored separately in each provider, so neither provider depends on the other at runtime.

Neither stack needs the other in order to serve requests. Only the background sync between the databases needs both stacks to be running.

## 10. Local development

Docker Compose runs:

- the Express adapter
- DynamoDB Local
- the frontend

`npx wrangler dev` runs the Worker locally. It can route between two local API instances to rehearse failover with no cloud costs.

### Local simulation results (Phase 2, 2026-12-07)

Measured on one PC with Docker. Two API containers stood in for AWS and Azure, sharing DynamoDB Local; the edge router split traffic 50/50.

| Test | Result |
|---|---|
| 198 health requests at ~6–8 req/s; `api-azure` stopped mid-run, then restarted | **0 failed**, 1 retried on the other provider |
| Time to mark the stopped provider down | about 6 s (2 consecutive failures; 5 s health-check interval plus failures seen on real requests) |
| Time to bring it back after restart | within one health-check interval (about 5 s) |
| Worst-case delay for one user during the switch | about 5 s: the one request already sent to the stopped provider waited for the 5 s request timeout, then was retried |

Trade-off: a shorter request timeout would shorten that one slow request, but would wrongly fail slow serverless cold starts. We'll revisit it with cloud measurements in Phase 8.

## 11. Decision log

| # | Decision | Reason |
|---|---|---|
| D1 | Serverless (Lambda / Functions), not container hosting | Free-tier friendly, auto-scaling; container hosting on AWS costs money for every hour it runs |
| D2 | Docker used for local development and testing | Repeatable local environment without cloud costs |
| D3 | Separate databases + background sync | True provider independence while keeping data on both sides |
| D4 | Our own JWT login with a shared secret | Login sessions survive failover between providers |
| D5 | Results refresh by polling every 2 s | Simple, works across providers and through failover |
| D6 | Frontend served by the Cloudflare Worker | Pages stay available when either provider is down |
| D7 | SSM Parameter Store instead of Secrets Manager | Free; Secrets Manager costs $0.40 per secret per month |
| D8 | TypeScript on Node.js 22 | One language for Lambda, Azure Functions and Workers |
| D9 | Shared HTTP layer in `core`; each cloud has a thin adapter | Identical API on every cloud, which keeps the comparison fair |
| D10 | Edge router written against standard `Request`/`Response`/`fetch` | The same code runs locally in Node and in Cloudflare Workers |
| D11 | Retry once on the other provider, only when safe (connection refused, GET, or vote) | Avoids creating duplicate polls when a timed-out request actually succeeded |
| D12 | Response times exclude failed attempts | A 5 s timeout measures the outage, not provider speed; failures are counted separately |
