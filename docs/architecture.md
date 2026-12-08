# CloudDuel Architecture

## 1. Overview

CloudDuel runs **the same polling application on two cloud providers**:

- Amazon Web Services (AWS)
- Microsoft Azure

Users reach it through **one public HTTPS address**, **https://cloudduel.cloudduel.workers.dev**, served by a Cloudflare Worker. The Worker:

1. serves the web frontend (React)
2. forwards every `/api/*` request to the AWS stack or the Azure stack
3. checks both stacks' health regularly and moves traffic away from a provider that fails
4. keeps each user on one provider (session affinity), so users always see their own changes
5. adds an `X-Served-By: aws|azure` header to each response and records metrics for the CloudDuel dashboard
6. redirects plain HTTP to HTTPS

Each provider has its **own database**. Changes are copied in the background between them, so each provider keeps a usable copy of the data. If one provider goes down, the other keeps serving.

## 2. Diagram

```mermaid
flowchart TB
    U["Students and lecturers<br/>(browser, QR code)"] -->|"HTTPS only<br/>(HTTP → 301)"| W

    subgraph CF["Cloudflare (Free plan)"]
        W["Worker<br/>frontend · routing · affinity cookie<br/>retry · X-Served-By"]
        DO["Durable Object EdgeState<br/>health checks every 15 s<br/>shared metrics (dashboard)"]
        W <--> DO
    end

    W -->|"users pinned to AWS"| AGW
    W -->|"users pinned to Azure"| AZF
    W -. "retry / failover" .-> AZF
    W -. "retry / failover" .-> AGW

    subgraph AWS["AWS · eu-north-1"]
        AGW["API Gateway<br/>HTTP API"] --> L["Lambda cloudduel-api<br/>(Node.js 22, Arm)"]
        L --> D[("DynamoDB<br/>on-demand")]
        L -. "reads secrets" .-> P["SSM Parameter Store<br/>(SecureString)"]
        D -->|"DynamoDB Streams"| RA["Lambda cloudduel-sync"]
        L -. "logs / metrics" .-> CW["CloudWatch<br/>dashboard + 3 alarms → SNS email"]
    end

    subgraph AZ["Microsoft Azure · Sweden Central (RG cloud)"]
        AZF["Function App, Flex Consumption<br/>HTTP function 'api'"] --> C[("Cosmos DB<br/>free tier")]
        AZF -. "reads secrets" .-> KV["Key Vault"]
        C -->|"change feed"| RZ["Function 'sync'<br/>(Cosmos DB trigger)"]
        AZF -. telemetry .-> AI["Application Insights<br/>+ Log Analytics<br/>+ metric alert → email"]
    end

    RA -->|"HMAC-signed<br/>POST /api/internal/sync"| AZF
    RZ -->|"HMAC-signed<br/>POST /api/internal/sync"| AGW
```

Identity and permissions:
- **AWS:** each Lambda has its own IAM role, allowed only its own table or stream, its own parameters and its own log group.
- **Azure:** one user-assigned managed identity holds data-plane roles on this Cosmos DB database, this storage account, and the two secrets only.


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
| Edge, routing and frontend | Cloudflare Worker + Durable Object (shared by both) | |

**Service models used:**

| Model | Where |
|---|---|
| **FaaS** (functions as a service) | Lambda, Azure Functions, Cloudflare Workers: we deploy only code; the provider runs, scales and patches everything else |
| **PaaS / managed services** | API Gateway, DynamoDB, Cosmos DB, Key Vault, SSM Parameter Store, CloudWatch, Application Insights |
| *IaaS (not used)* | No virtual machines: nothing to patch, and no cost while idle |

**Deployment model:**
- **public cloud, multi-cloud and active-active:** both providers serve live traffic at the same time;
- with a third provider, Cloudflare, as the edge.

## 4. Request flow

1. The browser loads the frontend from the Worker at `https://cloudduel.cloudduel.workers.dev`. A plain-HTTP request is redirected (301) to HTTPS.
2. The browser calls `/api/...` with a JWT (a signed login token) in the `Authorization` header.
3. The Worker picks the target provider:
   - **Session affinity:** a returning client is sent to the provider named in its `cd_route` cookie, if that provider is healthy. A new client gets a provider by weight (50/50), and the cookie is set (`Secure; HttpOnly; SameSite=Lax`). So a user always reads their own writes, even though the two databases are synced a few seconds apart.
   - **Failover:** an unhealthy provider is skipped, and the client is re-pinned to the healthy one.
   - **Retry:** if the provider fails during a request, it is retried **once** on the other provider when that is safe. Safe means the connection failed, the request is a GET, or it is a vote or a login.
4. The provider's function checks the JWT, runs the shared business logic, and reads or writes its own database.
5. The Worker adds `X-Served-By` and `X-Edge-Retried`, and records the provider, status and latency for the dashboard.
6. `/api/internal/*` (cloud-to-cloud sync) is refused at the edge (404). It is only called directly between the clouds.

## 5. Data consistency (separate databases + background sync)

**Approach:** each provider writes only to its own database (it is a "home" for those writes). A replicator watches that database's change stream and sends each change to the other provider's internal **sync endpoint**. The result is **eventual consistency**: the two copies agree after a short delay, usually a few seconds.

How conflicts are avoided or resolved:

| Data | How it is stored | Why sync is safe |
|---|---|---|
| Vote | One record per `(pollId, studentId)` | A repeated or duplicated vote overwrites the same record, so it is never counted twice |
| Results | Computed from vote records | No shared counter that two providers could update differently |
| Poll, user | Records carry `updatedAt` and `version` | Last writer wins |
| Synced change | Carries `originProvider` | The receiving side stores it **without** syncing it again, which prevents an endless loop |

The sync endpoint accepts only requests signed with a shared secret: HMAC-SHA256 of `timestamp.body`, with a 5-minute replay window and a constant-time comparison. Each change is validated against a strict schema before it is stored.

Implementation:

| Step | AWS → Azure | Azure → AWS |
|---|---|---|
| Change stream | DynamoDB Streams (NEW_IMAGE) | Cosmos DB change feed (`leases` container keeps the position) |
| Replicator | Lambda `cloudduel-sync`. An event filter invokes it only for records with `originProvider = aws`. | Function `sync` (Cosmos DB trigger) |
| On failure | retried until it succeeds (records stay in the stream for 24 h) | exponential retry, every 2 s up to every 5 min, no limit |
| Stored with | `Repository.applySync`: replaced only if newer (version, then `updatedAt`, then provider name), with a conditional write | same rule, with ETag `If-Match` |
| Unique email / join code | written with its lock item; `conflict` if the lock belongs to another record | same |

Measured delay: about 1.4–5 s ([load-test-results.md](load-test-results.md#4-cross-cloud-sync-test)).

**Known limitations** (to discuss in the report):

- Changes made just before a provider fails may not have been copied yet. They are copied once that provider recovers, because its change stream keeps unsent changes for 24 hours or more.
- During a failover, a lecturer may briefly see slightly older results.
- Registering the same email on both clouds within the sync delay creates two different accounts. The second to arrive is reported as a `conflict` and stays only on its own cloud (logged). Session affinity makes this very unlikely, because one user stays on one cloud.
- A user moved to the other cloud by a failover may not yet see changes from the last 1–5 s.

## 6. Authentication and authorization

- Our own login system:
  - passwords hashed with **bcrypt**
  - logins return a **JWT** with a role (`lecturer` or `student`)
- **Both providers share the same JWT signing secret**, stored in SSM Parameter Store and Key Vault. A user logged in through AWS therefore stays logged in after a failover to Azure. A cloud-specific service such as Cognito or Entra ID would not allow this.
- Each API endpoint checks the user's role. For example, only the lecturer who owns a poll can open or close it.

## 7. Live results

The results page asks for new results every **2 seconds** (`GET /api/polls/{id}/results`). This works through the Worker and through failover, and needs no WebSocket infrastructure.

## 8. Health checks and failover

- Each provider exposes `GET /api/health`, which also checks that its database can be reached (503 if not).
- The Durable Object `EdgeState` checks both providers **every 15 s** with an alarm. When nobody has used the site for an hour, it stops checking to save free-plan usage.
- Every Worker copy also learns from real requests. Two consecutive failures mark a provider unhealthy. The Worker copies share health and metrics through the Durable Object, buffered and sent every 2 s.
- Measured: a real AWS outage (Lambda concurrency set to 0) was detected after 7.4 s. During it, 68/68 requests were answered by Azure. See [load-test-results.md](load-test-results.md#3-failover-test-real-outage).

## 9. Shared dependencies during failover

These components are **not** duplicated across providers:

- **Cloudflare Worker:** the single entry point. If Cloudflare fails, the app is unreachable. This is an accepted trade-off, discussed in the report.
- **The shared JWT secret value:** stored separately in each provider, so neither provider depends on the other at runtime.

Neither stack needs the other in order to serve requests. Only the background sync between the databases needs both stacks to be running.

## 10. Local development

Docker Compose runs:

- the Express adapter (two copies, standing in for "aws" and "azure")
- DynamoDB Local
- the Cosmos DB emulator (`npm run cosmos:up`, for the Cosmos contract tests)
- the edge router and the frontend

`npx wrangler dev` runs the Worker locally. It can route between two local API instances to rehearse failover with no cloud costs.

### Local simulation results (Phase 2, 2026-12-07)

Measured on one PC with Docker. Two API containers stood in for AWS and Azure, sharing DynamoDB Local; the edge router split traffic 50/50.

| Test | Result |
|---|---|
| 198 health requests at ~6–8 req/s; `api-azure` stopped mid-run, then restarted | **0 failed**, 1 retried on the other provider |
| Time to mark the stopped provider down | about 6 s (2 consecutive failures; 5 s health-check interval plus failures seen on real requests) |
| Time to bring it back after restart | within one health-check interval (about 5 s) |
| Worst-case delay for one user during the switch | about 5 s: the one request already sent to the stopped provider waited for the 5 s request timeout, then was retried |

Trade-off: a shorter request timeout would shorten that one slow request, but would wrongly fail slow serverless cold starts. In the cloud the timeout is 8 s (`EDGE_REQUEST_TIMEOUT_MS`). The measured cloud results are in [load-test-results.md](load-test-results.md).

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
| D13 | Secrets read in code at startup (SSM / Key Vault), not as app settings or Key Vault references | App settings are visible in the portal; Key Vault references do not support a user-assigned identity on Flex Consumption |
| D14 | User-assigned managed identity on Azure, with Cosmos DB key access disabled | No keys to leak; one identity with exactly the data-plane roles it needs |
| D15 | Cosmos DB strong consistency; DynamoDB strongly consistent reads | Votes are visible immediately on the cloud that stored them |
| D16 | Durable Object for shared health and metrics | Worker copies run in many places; one shared object gives the dashboard one view |
| D17 | Session affinity cookie (`cd_route`) | Read-your-writes with asynchronous sync; found when the first live smoke test failed 5/19 checks with per-request routing |
| D18 | Sync endpoint signed with HMAC, plus blocked at the edge | The endpoint writes data; it must only accept the other cloud |
| D19 | Replicators retry without limit; invalid batches (HTTP 400) are skipped | No change is lost during an outage, and one bad record cannot block the stream |
| D20 | Worker runs first for all paths and redirects HTTP → HTTPS | `workers.dev` has no "Always use HTTPS" setting; encryption in transit is required |
| D21 | Azure code uploaded by a retrying Azure CLI script; provider-added key-based storage settings removed | Terraform's built-in upload failed on a new Flex app, and those settings blocked identity-based storage access |
