# CloudDuel

A multi-cloud live polling platform. Lecturers create polls, students join with a code or QR code, vote, and watch results update live. The same application runs on **AWS** and **Microsoft Azure**. A **Cloudflare Worker** sends each request to a healthy provider and switches providers automatically if one fails.

> University Cloud Computing project. Status: **deployed on AWS, Azure and Cloudflare; all phases complete.**

**Live:** https://cloudduel.cloudduel.workers.dev (dashboard at `/dashboard`)

## Documentation

- [Architecture](docs/architecture.md): how the system works, with a diagram and the design decisions
- [Requirements map](docs/requirements-map.md): each course requirement, how it is met, and the evidence
- [Load test, failover and sync results](docs/load-test-results.md): measured numbers only
- [Cost estimate](docs/cost-estimate.md): monthly cost, with and without free tiers
- [AWS vs Azure comparison](docs/comparison.md)
- [API](docs/api.md)

## Repository layout

```
cloud-duel/
├── app/
│   ├── core/              Shared business logic (polls, votes, auth)
│   ├── storage/
│   │   ├── dynamodb/         DynamoDB storage (AWS + DynamoDB Local)
│   │   └── cosmos/           Cosmos DB storage (Azure + Cosmos DB emulator)
│   ├── adapters/
│   │   ├── aws-lambda/       Lambda entry point + DynamoDB storage
│   │   ├── azure-functions/  Azure Functions entry point + Cosmos DB storage
│   │   └── local-express/    Express server for local Docker runs
│   └── frontend/          React + Vite web app
├── edge/worker/           Cloudflare Worker: routing, affinity, health checks, metrics
├── infra/                 Terraform root configuration
│   ├── modules/
│   │   ├── aws_app/          AWS resources (API, database, sync, monitoring)
│   │   └── azure_app/        Azure resources (Function App, Cosmos DB, Key Vault, monitoring)
│   └── scripts/              deploy-function.ps1 (Azure code upload, called by Terraform)
├── loadtest/              k6 load-test scripts and results
├── docs/                  Architecture, cost estimate, report, demo plan
└── scripts/               smoke, sync, failover tests; deploy-edge.ps1
```

## Prerequisites (Windows)

| Tool | Tested version | Check with |
|---|---|---|
| Git | 2.49 | `git --version` |
| Node.js / npm | 24 / 11 | `node --version` |
| Docker Desktop | 29.4 | `docker info --format "{{.ServerVersion}}"` |
| Terraform | 1.17 | `terraform -version` |
| AWS CLI v2 | 2.43 | `aws --version` |
| Azure CLI | 2.93 | `az version` |
| k6 | 2.4 | `k6 version` |

## Local development

Run these from the repository root (`C:\cloud-duel`), using Node.js 22 (`nvm use 22`):

One-time setup: copy `.env.example` to `.env` and set `JWT_SECRET` (the file explains how to generate one).

```powershell
npm install                # install dependencies for all packages
npm test                   # unit tests (no Docker needed)
npm run up                 # build and start the API + DynamoDB Local in Docker
npm run dev                # start the web app at http://localhost:5173 (Ctrl+C to stop)
npm run smoke              # end-to-end test of the running API (http://localhost:3000)
npm run logs               # follow the API logs (Ctrl+C to stop following)
npm run test:integration   # storage tests against DynamoDB Local
npm run db:down            # stop and remove the local containers
```

The API is documented in [docs/api.md](docs/api.md).

### Local multi-cloud simulation

`npm run up` starts a full simulation of the production setup on one PC:

```
browser ──> edge router (localhost:3000) ──> api-aws   (localhost:3001)
                                        └──> api-azure (localhost:3002) ──> DynamoDB Local
```

- The **edge router** (`edge/worker`) is the same code that becomes the Cloudflare Worker in Phase 5. It checks both providers' health every 5 s, splits traffic between them, and retries on the other provider when one fails.
- `api-aws` and `api-azure` run the same API and label their responses `aws` / `azure`. Locally they share one database; in the cloud each has its own.
- The **dashboard** is at http://localhost:5173/dashboard while `npm run dev` is running.

Failover demo (two terminals):

```powershell
.\scripts\traffic.ps1 -Seconds 60          # terminal 1: steady traffic, prints which provider answers
docker compose stop api-azure              # terminal 2: simulate an Azure outage
docker compose start api-azure             # ...and bring it back
```

## Deploying to the cloud

Accounts needed: AWS (CLI signed in with `aws login`), Azure (`az login`, an existing resource group), Cloudflare (`npx wrangler login`, free plan).

```powershell
cd C:\cloud-duel
# 1. Settings (once): copy the example and fill in your email and Azure subscription ID
Copy-Item infra\terraform.tfvars.example infra\terraform.tfvars

# 2. Build the code packages
npm install
npm run build:libs
npm run build -w @cloudduel/aws-lambda
npm run build -w @cloudduel/azure-functions

# 3. Create or update AWS + Azure (review the plan before applying)
terraform -chdir=infra init
terraform -chdir=infra plan -out=tfplan
terraform -chdir=infra apply tfplan

# 4. Build the frontend and deploy the Cloudflare Worker (reads the API URLs from Terraform)
.\scripts\deploy-edge.ps1
```

## Testing the deployment

```powershell
$aws   = terraform -chdir=infra output -raw aws_api_url
$azure = terraform -chdir=infra output -raw azure_api_url
$edge  = 'https://cloudduel.cloudduel.workers.dev'

.\scripts\smoke-test.ps1 -BaseUrl $edge                  # 19 end-to-end checks
.\scripts\sync-test.ps1 -AwsUrl $aws -AzureUrl $azure    # sync in both directions
.\scripts\failover-test.ps1                              # real AWS outage for 60 s (restored automatically)
k6 run -e BASE_URL=$edge -e VUS=50 loadtest/cloudduel.js  # load test (about 6,000 requests)
```

## Teardown

Removes **everything CloudDuel created**. It doesn't touch the resource group `cloud` itself, its `cloud-50usd` budget, its automation account, or anything else in either account.

```powershell
cd C:\cloud-duel
terraform -chdir=infra plan -destroy          # 1. review: only cloudduel resources should be listed
terraform -chdir=infra destroy                # 2. type "yes" to confirm
cd edge\worker; npx wrangler delete cloudduel # 3. delete the Worker and its Durable Object
```

Notes:
- Key Vault is soft-deleted and purged automatically by Terraform's provider setting.
- The AWS budgets (`cloudduel-monthly`, `cloudduel-zero-spend`) were created by hand. Keep them, or delete them in Billing → Budgets.

## Cost and safety rules

- Only free-tier services or student credits are used. Any resource that may cost money is explained and approved before it is created.
- Credentials, `.env` files, `*.tfvars` and Terraform state are never committed (see `.gitignore`).
- All cloud resources are removed after the demo (see [Teardown](#teardown)).
- Budgets: AWS $1 and $20, Azure $20 (plus the existing $50 stop budget). Logs are capped at 0.1 GB a day on Azure.
