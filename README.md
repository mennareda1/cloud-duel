# CloudDuel

A multi-cloud live polling platform. Lecturers create polls, students join with a code or QR code, vote, and watch results update live. The same application runs on **AWS** and **Microsoft Azure**. A **Cloudflare Worker** sends each request to a healthy provider and switches providers automatically if one fails.

> University Cloud Computing project. Status: **Phase 1, setup and architecture.**

## Documentation

- [Architecture](docs/architecture.md): how the system works, with a diagram and the design decisions
- [Requirements map](docs/requirements-map.md): each course requirement and how it is met

## Repository layout

```
cloud-duel/
├── app/
│   ├── core/              Shared business logic (polls, votes, auth)
│   ├── storage/
│   │   ├── dynamodb/         DynamoDB storage (AWS + DynamoDB Local)
│   │   └── cosmos/           Cosmos DB storage (Azure), added later
│   ├── adapters/
│   │   ├── aws-lambda/       Lambda entry point + DynamoDB storage
│   │   ├── azure-functions/  Azure Functions entry point + Cosmos DB storage
│   │   └── local-express/    Express server for local Docker runs
│   └── frontend/          React + Vite web app
├── edge/worker/           Cloudflare Worker: routing, health checks, metrics
├── infra/                 Terraform root configuration
│   └── modules/
│       ├── aws_app/          AWS resources
│       ├── azure_app/        Azure resources
│       └── edge_cloudflare/  Cloudflare Worker resources
├── loadtest/              k6 load-test scripts and results
├── docs/                  Architecture, cost estimate, report, demo plan
└── scripts/               PowerShell build and packaging helpers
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

Deployment instructions will be added as each phase is completed.

## Cost and safety rules

- Only free-tier services or student credits are used. Any resource that may cost money is explained and approved before it is created.
- Credentials, `.env` files, `*.tfvars` and Terraform state are never committed (see `.gitignore`).
- All cloud resources are removed after the demo with `terraform destroy`.
