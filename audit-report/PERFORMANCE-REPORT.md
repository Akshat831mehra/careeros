# CareerOS Performance Report

**Audit date:** 2026-11-29 · **Method:** static code inspection; no profiling or load testing was run

This report identifies code paths whose cost grows with data size or request volume. Severity reflects likely production impact, not measured latency. Reproduction steps are code-level; actual timings require manual verification.

---

## 1. Summary

| Area | Finding | Severity | Class | IDs |
|---|---|---|---|---|
| Dashboard | Full per-user table loads with in-memory filtering | Medium | Confirmed | BUG-019 |
| Job ingest | Up to 100 jobs processed sequentially with many round-trips | Medium | Confirmed | BUG-029 |
| Gmail sync | Unbounded pagination and one API call per message | Medium | Potential | BUG-015 |
| Job ingest payload | Unbounded free-text fields persisted verbatim | Medium | Potential | BUG-016 |
| Drafts | `keepalive` writes can exceed browser body limits and fail silently | Low | Potential | BUG-048 |
| Job titles | Unindexed `%contains%` autocomplete filters | Low | Potential | BUG-043 |
| Company lookup | Case-insensitive name lookup without index/uniqueness | Low | Potential | BUG-044 |
| Indexes | Missing/mismatched indexes on common sorts | Low | Confirmed/Recommendation | BUG-041, BUG-042 |
| Index hygiene | Redundant `User.email` index | Low | Confirmed | BUG-045 |
| Listing | Unbounded saved-search list | Low | Confirmed | BUG-050 |
| Worker | Sequentially processes at most 10 jobs per cron tick | Informational | Confirmed | — |

Positive patterns: application list uses a `$transaction([findMany, count])` for pagination (`applications/route.ts:97-109`); autocomplete endpoints cap queries and cache in memory with TTL and entry limits (`job-title-cache.ts`, locations route); background job claiming uses a conditional `updateMany` to avoid double work (`background-jobs.ts:34-64`).

---

## 2. Detailed findings

### BUG-019 — Dashboard full-table loads (Medium, Confirmed)
`src/lib/dashboard.ts:117-139` loads **all** applications, calendar events and tasks for the user with relations, then filters/counts in JavaScript (lines 158-239). Cost grows linearly with the user's entire history; the dashboard is the default route (`src/app/(app)/page.tsx`). Only companies, activities, outreach and counts are bounded with `take`. **Fix:** add date windows/`take`, use `count`/`groupBy` for stats, and select only needed fields.

### BUG-029 — Sequential job ingest (Medium, Confirmed)
`src/lib/job-radar.ts:171-360` iterates up to 100 jobs, and for each performs: company `findFirst` (+ optional update), application `findFirst`, a `$transaction` with application/activity/event writes, and a capture `findUnique` followed by update/create. That is roughly 5+ sequential DB operations per job with no outer transaction. **Fix:** pre-load companies/captures in bulk, batch writes, and bound concurrency.

### BUG-015 — Unbounded Gmail pagination (Medium, Potential)
`src/lib/gmail.ts:315-343` and `src/lib/gmail-sync.ts:178-210` follow `nextPageToken` to exhaustion and call `processGmailMessage` for every returned ID, each fetching metadata and possibly full body. A large mailbox or long history gap can generate thousands of sequential Google API calls in one job, risking timeouts and quota exhaustion. **Fix:** cap pages per job, persist continuation tokens, use batch APIs, enforce per-job call budgets.

### BUG-016 — Unbounded ingest fields (Medium, Potential)
`src/lib/validations.ts:20-23,264-287` leaves `description`, `salaryText`, `externalId` and search fields without `.max()`; `src/app/api/jobs/ingest/route.ts:27-30` imposes no body-size limit. Up to 100 large strings are stored in `JobCapture.raw`. **Fix:** add field limits and a request size cap.

### BUG-048 — `keepalive` draft writes (Low, Potential)
`src/lib/use-draft.ts:9-16` uses `fetch(..., { keepalive: true })` with a server limit of 100,000 characters (`drafts/route.ts:8,35`). Browsers commonly cap keepalive bodies near 64 KB; larger writes fail and the `catch {}` hides them. **Fix:** lower the server limit or omit `keepalive` for large payloads; surface failures in development.

### BUG-043 / BUG-044 — Unindexed lookups (Low, Potential)
`job-titles/autocomplete/route.ts:65` uses `normalizedTitle: { contains: token }` with only `@@index([usageCount])` on the model. `portal-open.ts:121-133` and `job-radar.ts:119-122` use case-insensitive company-name lookups with no index or unique constraint. Both become sequential scans as data grows; the company path can also create duplicates under concurrency. **Fix:** trigram GIN index for titles; functional unique index on `(userId, lower(name))`.

### BUG-041 / BUG-042 / BUG-045 — Index alignment (Low)
- `ApplicationEvent` is indexed on `(userId, applicationId, createdAt)` but queried by `(eventDate desc, createdAt desc)` — BUG-041.
- Default application list/dashboard sort is `updatedAt desc` with no `(userId, updatedAt)` index — BUG-042.
- `User.email` has both `@unique` and `@@index([email])` — redundant write overhead — BUG-045.

### BUG-050 — Unbounded saved-search listing (Low, Confirmed)
`src/app/api/saved-searches/route.ts:12-18` returns every saved search for the user. **Fix:** add pagination.

### Background worker throughput (Informational)
`src/app/api/cron/process-jobs/route.ts:12-13` calls `runDueJobs(10)` per tick; `background-jobs.ts:95-113` processes jobs sequentially. Throughput depends entirely on cron frequency; there is no concurrency control beyond the DB lock claim. This is a capacity consideration, not a confirmed defect.

---

## 3. Caching observations

- `src/lib/job-title-cache.ts` uses an in-process `Map` with a 30-minute TTL and a 500-entry cap; `clearJobTitleCache()` flushes all entries on usage updates. This is process-local and will not be shared across serverless instances — acceptable for latency, but not a consistency mechanism.
- `src/app/api/locations/autocomplete/route.ts` has a similar in-memory cache plus local India dataset fallback; external Photon/Nominatim calls are bounded by `PROVIDER_LIMIT = 30`.
- `next.config.ts:5-6` enables `cacheComponents` and `partialPrefetching`; the dashboard explicitly sets `instant = false` because it reads the session per request. No runtime cache-hit measurements were taken.

---

## 4. Manual verification checklist

1. Seed a workspace with 5k+ applications/events/tasks and measure `/` load time and memory (BUG-019).
2. Time a 100-job ingest request and count DB round-trips with query logging (BUG-029).
3. Connect a Gmail account with >2,000 unprocessed messages; observe job duration and API quota (BUG-015).
4. POST a large-but-valid draft (>64 KB) and navigate away to confirm silent failure (BUG-048).
5. Run `EXPLAIN ANALYZE` for the application list, event history, title autocomplete and company-name lookups (BUG-041..044).
6. Verify production multi-instance behaviour of in-process caches.

No load-test results are asserted in this report; all performance findings are derived from code structure and query shapes.
