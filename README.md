# Technical Assessment API (`ta-assessment-api`)

Backend API for candidate technical assessment submissions and reviewer scoring built with Express, TypeScript, PostgreSQL, Knex, and BullMQ.

## Quickstart

### Prerequisites
- Docker & Docker Compose
- Node.js 20+ (if running locally without Docker)

### Run locally with Docker Compose

```bash
docker-compose up --build -d
```

Runs the API at `http://localhost:3000`, Postgres on `:5432`, and Redis on `:6379`.
Interactive OpenAPI docs are served at `http://localhost:3000/docs`.

### Run seed data & migrations

```bash
npm run migrate
npm run seed
```

The seed script creates ~150 candidates, 4 assessment briefs across backend/frontend/design/data roles, and outputs sample candidate tokens to test with.

## API Overview & Examples

### Candidate Flow

```bash
# 1. Fetch assessment brief by private token
curl -X GET http://localhost:3000/api/v1/brief/<candidate-token>

# 2. Submit work
curl -X POST http://localhost:3000/api/v1/submissions/<candidate-token> \
  -H "Content-Type: application/json" \
  -d '{
    "work_link": "https://github.com/candidate/assessment-repo",
    "time_taken_minutes": 320,
    "notes": "Used Express + Knex.",
    "challenges": "Handled SSRF protection on submission links."
  }'

# 3. Presign file upload (stub)
curl -X POST http://localhost:3000/api/v1/uploads/presign \
  -H "Content-Type: application/json" \
  -d '{"filename": "submission.zip"}'
```

### Reviewer Flow

```bash
# 1. Login to get JWT
curl -X POST http://localhost:3000/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email": "sarah.chen@company.com", "password": "reviewer123"}'

# 2. List & filter submissions
curl -X GET "http://localhost:3000/api/v1/submissions?status=submitted&role=Backend%20Engineer&page=1&limit=10" \
  -H "Authorization: Bearer <jwt-token>"

# 3. Submit review & score
curl -X POST http://localhost:3000/api/v1/submissions/<submission-id>/review \
  -H "Authorization: Bearer <jwt-token>" \
  -H "Content-Type: application/json" \
  -d '{
    "score": 88,
    "decision": "approved",
    "private_note": "Solid schema design and clear tradeoff notes."
  }'
```

## Engineering Decisions & Tradeoffs

### Knex over Prisma
Selected Knex over Prisma to keep explicit SQL control over queries and migrations under time constraints. It makes joined fetching for list/detail endpoints straightforward without Prisma's implicit query generation overhead or unexpected N+1 behavior when mapping nested relations.

### Token Strategy
- **Candidate Token**: SHA-256 hash stored in DB (`private_token`). The raw token is un-guessable and single-use for submission. We return `404 Not Found` for invalid/non-existent tokens instead of `401` to avoid giving attackers signal on token format validities.
- **Reviewer Auth**: Standard short-lived JWT (2 hours). Session state in Redis wasn't worth the operational overhead for reviewer auth in this scope.

### Database Constraints & Audit Logs
- Added a unique composite constraint `(candidate_id, assessment_id)` on `submissions` to guarantee no duplicate submissions at the DB level, alongside app-level pre-checks for clean `409 Conflict` responses.
- Audit log writes (`audit_logs`) occur within the same DB transaction as the review/submission write, guaranteeing audit atomicity.

### SSRF Protection & File Uploads
- `work_link` input validation blocks private IPv4 ranges (`10.x`, `172.16-31.x`, `192.168.x`), `localhost`, and internal TLDs (`.internal`, `.local`) using Zod custom refinements.
- Files are not uploaded directly through the API server; `/api/v1/uploads/presign` stubs S3 presigned URLs so uploads bypass API instance memory entirely.

## Scaling Strategy (50,000+ Applicants)

1. **DB Indexing**: Composite index on `(status, submitted_at)` handles the heavy reviewer dashboard sorting and filtering. Candidate lookup via `private_token` uses a unique B-Tree index ($O(\log N)$).
2. **Pagination**: Switch from `OFFSET/LIMIT` to keyset/cursor pagination based on `(submitted_at, id)` once submission volume exceeds ~100k rows, as `OFFSET` latency scales linearly with page depth.
3. **Audit Log Partitioning**: `audit_logs` is append-only and fast-growing. Range partition `audit_logs` by month (`created_at`) and drop/archive old partitions to cold S3 storage.
4. **Read Replicas**: Direct all reviewer dashboard `GET` queries to Postgres read replicas; submission creation (`POST`) hits the primary node.

## Running Tests

```bash
NODE_ENV=test npm test
```

Test suite covers:
- Candidate token validation (404 on invalid/expired)
- SSRF prevention & work link validation (400)
- Duplicate submission blocking (409)
- Reviewer authentication & authorization (401/403)
- Atomic audit logging on review updates
- Terminal state review guards & manual re-review override

## Environment & Deployment

| Env Variable | Description | Default |
|--------------|-------------|---------|
| `PORT` | HTTP Server Port | `3000` |
| `DB_HOST` | Postgres Host | `localhost` |
| `DB_PORT` | Postgres Port | `5432` |
| `DB_NAME` | Postgres DB Name | `ta_assessment` |
| `REDIS_HOST` | Redis Host | `localhost` |
| `REDIS_PORT` | Redis Port | `6379` |
| `JWT_SECRET` | Secret key for JWT signing | `dev-secret-change-in-prod` |

### Backups & Logging
- **Logs**: JSON formatted via `pino` with automatic redaction of sensitive headers and tokens.
- **DB Backups**: Daily `pg_dump` snapshot backed up to S3 with WAL archiving enabled for point-in-time recovery (PITR).

## Future Improvements

1. **Real Virus Scanning**: Wire BullMQ `file-scan` worker to ClamAV container or AWS GuardDuty Malware Protection.
2. **Keyset Pagination**: Replace `OFFSET` with cursor-based pagination across list endpoints.
3. **Query Spy Test**: Add an explicit query counter in Vitest to assert constant query count ($O(1)$) on list endpoints.
