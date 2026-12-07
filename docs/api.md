# CloudDuel API Reference

Every deployment (local Docker, AWS, Azure) serves this same API, because the routes live in shared code (`app/core/src/http.ts`).

- Base URL: `http://localhost:3000` locally. Cloud URLs are added after deployment.
- Request and response bodies are JSON. Maximum request size is 100 KB.
- Authentication: `Authorization: Bearer <token>`, where the token comes from register or login. Tokens expire after 8 hours.

## Response headers on every request

| Header | Value | Purpose |
|---|---|---|
| `X-Served-By` | `aws`, `azure` or `local` | Which cloud answered; used in the failover demo |
| `Cache-Control` | `no-store` | Results are live data; never cache |
| `X-Content-Type-Options` | `nosniff` | Browser security hardening |

## Errors

Every error has the same shape:

```json
{ "error": { "code": "FORBIDDEN", "message": "Only a lecturer can do this" } }
```

| Status | `code` | When |
|---|---|---|
| 400 | `VALIDATION` | Invalid input or invalid JSON |
| 401 | `UNAUTHORIZED` | Missing, invalid or expired token; wrong login |
| 403 | `FORBIDDEN` | Wrong role, or not the poll owner |
| 404 | `NOT_FOUND` | Unknown poll or route. Draft polls also return 404 to anyone except their owner. |
| 405 | `METHOD_NOT_ALLOWED` | Route exists but not for this method |
| 409 | `CONFLICT` | Email already registered, poll closed, or concurrent change |
| 413 | `PAYLOAD_TOO_LARGE` | Body over 100 KB |
| 500 | `INTERNAL` | Unexpected error. Details are logged, never returned. |

## Endpoints

| Method & path | Who | Body | Success |
|---|---|---|---|
| `GET /api/health` | anyone | none | `200 {status:"ok", database:"ok", provider, databaseLatencyMs, time}`, or `503` if the database is unreachable |
| `POST /api/auth/register` | anyone | `{email, password (8–72 bytes), name, role: "lecturer"\|"student"}` | `201 {user, token}` |
| `POST /api/auth/login` | anyone | `{email, password}` | `200 {user, token}` |
| `GET /api/auth/me` | logged in | none | `200 user` |
| `POST /api/polls` | lecturer | `{question, options: [2–10 unique strings]}` | `201 poll`, created with `status: "draft"` |
| `GET /api/polls` | lecturer | none | `200 [poll]`: own polls, newest first |
| `GET /api/polls/{id}` | owner, or anyone if not draft | none | `200 poll` |
| `POST /api/polls/{id}/status` | owner | `{status: "open"\|"closed"}` | `200 poll` |
| `GET /api/join/{code}` | logged in | none | `200 poll`. The code is not case-sensitive; drafts return 404. |
| `POST /api/polls/{id}/votes` | student | `{optionId}` | `200 vote`. Voting again replaces the previous vote. |
| `GET /api/polls/{id}/results` | owner, or anyone if not draft | none | `200 {pollId, code, question, status, totalVotes, options:[{id,text,votes}], myVote}` |

The frontend polls `GET /api/polls/{id}/results` every 2 seconds for live results.

## Testing an environment

```powershell
.\scripts\smoke-test.ps1 -BaseUrl http://localhost:3000
```

The script runs a complete poll (19 checks) and prints which provider served the requests.
