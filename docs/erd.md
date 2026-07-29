# Entity-Relationship Design

## Overview

Six tables, deliberately not normalized past 3NF. The core flow:

```
candidate ---> gets assessment_brief via private_token on submissions
candidate ---> creates submission (one per candidate+assessment pair)
reviewer  ---> reviews submission (score + decision)
all writes --> audit_logs
```

## Table Design & Reasoning

### candidates
Primary entity. Email is unique — in a real system this would be the SSO/identity anchor.
City is denormalized here (not a separate `locations` table) because filtering by city
on the submissions list is a stated requirement — joining through a locations table for
a single string field isn't worth it under time pressure.

### assessment_briefs
Relatively static reference data. `role` is a plain varchar, not an enum, because roles
change more often than statuses and we don't want a migration every time someone adds
"Senior Data Engineer" to the list. `body` is text (markdown assumed).

### submissions
This is the busiest table and the one that needs the most thought on indexing.

- `private_token`: hashed (SHA-256 of the raw token). Unique index. This is the hot path
  for candidate access — every brief-fetch and submission-create hits this index.
- `(candidate_id, assessment_id)`: unique composite — the DB-level guarantee against
  duplicate submissions. We also check in the app layer so we can return a clean 409.
- `status`: enum with values `pending`, `submitted`, `under_review`, `reviewed`, `rejected`,
  `accepted`. Indexed because the reviewer list endpoint filters on it.
- `submitted_at`: indexed for date-range filtering on the reviewer list endpoint.
- Composite index on `(status, submitted_at)`: the reviewer list commonly filters by
  "show me submitted items from this week" — this composite covers that query without
  two separate index scans. Didn't add a composite including `city` because city lives
  on `candidates`, not here — filtering by city requires a join anyway.
- `scan_status`: tracks async file scanning. Values: `pending`, `clean`, `flagged`, `error`.
  Defaults to `pending`, updated by background job.

### reviews
One review per submission. In a real system you might want multiple review rounds, but the
brief says "add a score, decision" (singular). If you needed review history, you'd make this
append-only and add a `latest` boolean or a view.

`decision` is an enum: `pending`, `approved`, `rejected`, `needs_revision`.

### audit_logs
Append-only. `metadata` is JSONB for flexibility — stores things like "previous_status" and
"new_status" without schema changes. No foreign key on `actor_id` because actors can be
either candidates or reviewers (polymorphic). `actor_type` disambiguates.

No indexes beyond the primary key and `submission_id` — audit logs are written constantly
but read rarely (investigation/compliance). Adding indexes would slow down the write path
for no benefit on the hot paths.

### reviewer_users
Separate from candidates on purpose. These are internal users. `password_hash` is bcrypt.
`role` is a simple varchar ('reviewer', 'admin') — not worth an enum for two values that
might grow.

## Index Strategy (what's indexed and what's not)

| Table | Column(s) | Index Type | Why |
|-------|-----------|------------|-----|
| submissions | private_token | unique btree | hot lookup path for candidate auth |
| submissions | (candidate_id, assessment_id) | unique composite | duplicate prevention |
| submissions | status | btree | reviewer list filtering |
| submissions | submitted_at | btree | date range filtering |
| submissions | (status, submitted_at) | composite btree | combined filter optimization |
| candidates | email | unique btree | dedup, login |
| reviewer_users | email | unique btree | login |
| reviews | submission_id | btree (unique effectively) | join from submission detail |
| audit_logs | submission_id | btree | lookup audit trail for a submission |

**Not indexed**: candidates.city (low cardinality, filtered via join from submissions anyway),
assessment_briefs.role (tiny table, seq scan is fine), audit_logs.created_at (rarely queried
by date alone — if compliance needs it, add it later).

## Scaling to 50k Applicants

See README for the full writeup, but in short:
- The indexes above handle 50k without any tricks. Postgres btree on 50k rows is trivial.
- Keyset pagination (not OFFSET) on the submissions list — OFFSET degrades linearly.
- At ~500k+ submissions, partition `audit_logs` by month and archive old partitions.
- Read replicas for reviewer dashboard queries if write volume gets high (unlikely at 50k).
- The real bottleneck at scale would be file scanning throughput, not the database.
