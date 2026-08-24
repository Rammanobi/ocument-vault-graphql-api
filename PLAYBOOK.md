# Document Vault — Agent Playbook

Read this file top to bottom before touching the code. It's written so that an
agent with **zero prior context** can understand the entire project — what it
is, how it's built, what's already been verified, and what boundaries not to
cross — without needing to re-explore the codebase from scratch. Where a
claim needs verification, the canonical source file is named; trust the code
over this document if they ever disagree, and update this file when they do.

## What this project is

A GraphQL API ("Document Vault") where users organize `Document`s into
`Collection`s: create/update/delete/move documents, search by substring on
title or content, filter by collection or archived state, and paginate with
cursors. It was built as a scoped take-home assignment — see "Explicitly out
of scope" at the end before adding anything not already here.

## Architecture & Domain Model

### Tech stack

| Piece | Role |
|---|---|
| **Bun** | JS/TS runtime and package manager. Scripts (`dev`, `start`, `test`) all run through `bun`/`bunx` — no Node.js involved. `dev` uses `bun --watch src/index.ts` for hot reload. |
| **TypeScript (strict)** | `tsconfig.json` enables `strict: true` plus `noImplicitAny`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noUnusedLocals`/`noUnusedParameters`, `noFallthroughCasesInSwitch`. Effectively a "no-any, no-loose-optionals" policy — treat any `any` or unchecked index access as a lint-worthy defect. Target `ES2022`, module `ESNext` with `bundler` resolution, `noEmit` (Bun executes TS directly; `tsc` is only used via `typecheck`). |
| **GraphQL Yoga** | GraphQL server layer (`graphql-yoga` + `graphql`). Schema-first: the contract lives in `src/schema.graphql` (SDL) and is wired to resolvers in `src/schema.ts`/`src/resolvers/*`, not built programmatically. |
| **Prisma ORM** | Data access layer against Postgres. Schema in `prisma/schema.prisma`, client generated via `@prisma/client`. `gendb` runs `prisma generate` + `migrate deploy`; `migrate:dev` for local schema changes. |
| **PostgreSQL (Docker Compose)** | Local dev database runs in Docker via `docker-compose.yml` (`postgres:16-alpine`) — no local Postgres install required. |

### Directory layout

```
docker-compose.yml       # local Postgres service definition
Dockerfile                # container build for the app itself
package.json / bun.lock   # scripts + dependency lockfile
tsconfig.json             # strict TS config
.eslintrc.cjs             # lint rules
.env / .env.example       # DATABASE_URL etc.

prisma/
  schema.prisma            # Collection + Document models
  migrations/
    20260824200801_init/migration.sql   # only migration so far (initial schema)
    migration_lock.toml

src/
  index.ts                 # app entrypoint (Yoga server bootstrap)
  schema.graphql            # GraphQL SDL contract (source of truth for API shape)
  schema.ts                 # loads/wires SDL to resolvers (executable schema)
  context.ts                 # GraphQL context construction
  lib/
    prisma.ts                 # Prisma client singleton
    errors.ts                  # error helpers (userInputError, notFoundError, isUniqueConstraintViolation)
    validation.ts                # assertNonEmpty, assertValidSlug
  resolvers/
    index.ts                    # resolver map aggregation
    collection.ts                 # Collection query/mutation resolvers
    document.ts                    # Document query/mutation resolvers
    scalars.ts                      # DateTime custom scalar

tests/
  unit/                      # collection.test.ts, document.test.ts, validation.test.ts
  integration/                # api.test.ts
```

### Prisma data model

**`Collection`**

| Field | Type | Default | Notes |
|---|---|---|---|
| `id` | `String` | `uuid()` | Primary key |
| `name` | `String` | — | required |
| `slug` | `String` | — | required, `@unique` |
| `createdAt` | `DateTime` | `now()` | |
| `documents` | `Document[]` | — | inverse relation, not a DB column |

**`Document`**

| Field | Type | Default | Notes |
|---|---|---|---|
| `id` | `String` | `uuid()` | Primary key |
| `title` | `String` | — | required |
| `content` | `String` | — | required |
| `tags` | `String[]` | `[]` | Postgres native array column |
| `isArchived` | `Boolean` | `false` | |
| `createdAt` | `DateTime` | `now()` | |
| `collection` / `collectionId` | `Collection` / `String` | — | FK to `Collection.id` |

Relation: `Document.collectionId → Collection.id` with **`onDelete: Cascade`**
— deleting a `Collection` deletes all of its `Document` rows. Indexes:
`@@index([collectionId])`, `@@index([isArchived])`.

### GraphQL SDL contract (`src/schema.graphql`)

Scalar: `DateTime` (custom, see below).

**Types**: `Collection { id, name, slug, createdAt, documents }`,
`Document { id, title, content, tags, isArchived, createdAt, collectionId, collection }`,
`DocumentEdge { cursor, node }`, `DocumentConnection { edges, nodes, endCursor, hasNextPage }`.

**Query**: `collections`, `collection(id)`,
`documents(collectionId, search, isArchived, take, cursor)`.

**Mutation**: `createCollection(input)`, `createDocument(input)`,
`updateDocument(id, input)`, `deleteDocument(id)`, `moveDocument(id, collectionId)`.

There is **no** update/delete for `Collection` — collections can only be
created and read. Documents have full CRUD plus a dedicated move operation.

### Postgres configuration (`docker-compose.yml`)

Single `postgres` service, image `postgres:16-alpine`: user/password/db all
`vault`, port `5432→5432`, data in named volume `vault_pgdata`, healthcheck
via `pg_isready`. Local connection string (see `.env.example`):
`postgresql://vault:vault@localhost:5432/vault?schema=public`.

---

## Resolver Behavior & Validation Rules

### Query resolvers

- **`collections`** — `prisma.collection.findMany({ orderBy: { createdAt: 'desc' } })`. No pagination, no filters.
- **`collection(id)`** — `findUnique`; returns `null` if not found (does **not** throw `NOT_FOUND` — the field is nullable).
- **`documents(collectionId?, search?, isArchived?, take?, cursor?)`** — cursor-paginated list:
  - `DEFAULT_TAKE = 20`, `MAX_TAKE = 100`.
  - `requestedTake = args.take ?? DEFAULT_TAKE`; `<= 0` throws `BAD_USER_INPUT` ("take must be a positive integer"). An oversized `take` is **silently clamped**, not rejected: `take = Math.min(requestedTake, MAX_TAKE)`.
  - Filters (AND-combined, each applied only if provided): `collectionId` exact match; `isArchived` exact match; `search` (non-blank after trim) → `OR: [{ title: { contains, mode: 'insensitive' } }, { content: { contains, mode: 'insensitive' } }]`.
  - Ordering: `[{ createdAt: 'desc' }, { id: 'desc' }]` — the `id` tiebreaker keeps cursor pagination stable when timestamps collide.
  - Fetches `take + 1` rows; if `cursor` given, uses Prisma's native `cursor: { id: args.cursor }, skip: 1`.
  - `hasNextPage = documents.length > take`; the extra row is trimmed before returning.
  - `endCursor` = the `id` of the **last node actually returned**, or `null` if the page is empty — this is what a client passes back as `cursor` for the next page.
  - Returns both `edges` (Relay-style, `cursor: node.id`) and a flat `nodes` array. Forward-only — no `hasPreviousPage`.

### Mutation resolvers

- **`createCollection({ name, slug })`**: `assertNonEmpty(name)` → `BAD_USER_INPUT`; `assertValidSlug(slug)` → `BAD_USER_INPUT`; then `create` inside try/catch — a Prisma `P2002` (unique violation on `slug`) is caught via `isUniqueConstraintViolation` and rethrown as `userInputError('slug "..." is already in use')` (`BAD_USER_INPUT`). **This replaced a real bug**: originally a duplicate slug leaked as an unformatted `INTERNAL_SERVER_ERROR` (see "Fixed bugs" below). Any other error type is rethrown unchanged.
- **`createDocument({ title, content, tags?, collectionId })`**: `assertNonEmpty` on `title` and `content` (`BAD_USER_INPUT`); `requireCollection(ctx, collectionId)` (`NOT_FOUND` if missing — result discarded, used purely as an existence check); `tags` defaults to `[]`.
- **`updateDocument(id, { title?, content?, tags?, isArchived? })`**: `requireDocument` (`NOT_FOUND`); if `title`/`content` provided, `assertNonEmpty` each (`BAD_USER_INPUT`); `tags`/`isArchived` set as-is with no validation if provided; only non-null input fields are included in the Prisma `data` object (sparse/partial update).
- **`deleteDocument(id)`**: `requireDocument` (`NOT_FOUND`), hard delete, returns `true`.
- **`moveDocument(id, collectionId)`**: `requireDocument` + `requireCollection` (both `NOT_FOUND` on miss); updates `collectionId`. No check against moving into the document's current collection — a no-op move is allowed and still runs the update.

### Shared helpers

- `requireCollection(ctx, id)` (exported from `collection.ts`) / `requireDocument(ctx, id)` (private to `document.ts`) — `findUnique`-or-throw-`NOT_FOUND` pattern.

### Error codes (`src/lib/errors.ts`)

- `userInputError(message)` → `extensions.code = 'BAD_USER_INPUT'`. Used for: empty `name`/`title`/`content`, invalid slug, duplicate slug, non-positive `take`.
- `notFoundError(entity, id)` → `extensions.code = 'NOT_FOUND'`, message `` `${entity} with id "${id}" was not found` ``.
- `isUniqueConstraintViolation(error)` → `error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'`. Only wired up in `createCollection` today — not applied in `createDocument`/`updateDocument` (no unique constraints there currently).
- Anything uncaught becomes GraphQL Yoga's default `INTERNAL_SERVER_ERROR`.

### Slug pattern

`^[a-z0-9]+(-[a-z0-9]+)*$` — lowercase letters/digits, single hyphens as
separators, no leading/trailing/double hyphens, no uppercase/underscores.
Only checked in `createCollection` — slugs are immutable after creation
(there's no `updateCollection`).

### GraphQL context

`GraphQLContext = { prisma: PrismaClient }`. `createContext()` returns a
fresh context object per request but reuses one shared `PrismaClient`
singleton (`src/lib/prisma.ts`) — not a new client per request.

### `DateTime` scalar

`serialize`: only accepts a JS `Date`, returns `.toISOString()` (throws
`TypeError` otherwise). `parseValue`: accepts `string`/`number` variables.
`parseLiteral`: only accepts string literals in-query (numeric inline
literals are rejected, asymmetric with `parseValue`).

### Known N+1 (unmitigated)

**`Document.collection`** field resolver does one `findUnique` per document
via `requireCollection` — no DataLoader/batching. A query selecting
`documents { nodes { collection { name } } }` issues one query per document
on top of the list query. Also: since it reuses `requireCollection`, an
orphaned document (FK integrity violated some other way) would make the
`collection` field throw `NOT_FOUND` instead of resolving `null`.

---

## Testing Strategy & Verified Edge Cases

**Approach**: two-tier suite.
- **Unit tests** (`tests/unit/*.test.ts`) mock the Prisma client with
  `bun:test`'s `mock()` and call resolver functions directly — no database.
- **Integration tests** (`tests/integration/api.test.ts`) execute the real
  wired-up schema via `graphql()` from the `graphql` package with
  `contextValue: { prisma }` pointing at the real `PrismaClient` against a
  live Dockerized Postgres. No HTTP layer involved (no Yoga server, no
  fetch) — this is direct schema execution.

**Run**: `bun run test` (unit only) · `bun run test:integration` (needs
`docker compose up -d` + `bun run gendb` first) · `bun run test:all` (both)
· `bun run sanity` (lint + typecheck + test:all).

**Covered by automated tests** (35 tests total, all passing as of the last
`bun run sanity` run):

*Validation*: empty/whitespace-only strings rejected; slug accepts
well-formed single/multi-word slugs, rejects uppercase, spaces,
leading/trailing/double hyphens, empty string.

*Collections*: `collection(id)` found/not-found (`null`); `createCollection`
succeeds on valid input, rejects empty name, rejects malformed slug, and
**rejects a duplicate slug as `BAD_USER_INPUT`** (both a mocked-Prisma unit
test and a real-Postgres integration test hitting the actual unique
constraint).

*Documents*: pagination over-fetch-by-one / `hasNextPage` / `endCursor`
correctness; non-positive `take` rejected; search builds the `OR`
title/content filter; `createDocument` rejects empty title/content and a
nonexistent `collectionId`, defaults `tags` to `[]`; `deleteDocument`
not-found vs. successful-delete-returns-true; `moveDocument` success and
rejection when the destination collection doesn't exist.

*Integration (real Postgres)*: full create-collection → create-document →
fetch-nested-documents flow; empty-title error is a real `BAD_USER_INPUT`
GraphQL error, not a 500; duplicate-slug end-to-end; malformed-slug
end-to-end; `moveDocument` between two real persisted collections;
substring search across title/content combined with `isArchived: false`
filtering; 3-document cursor pagination (`take: 2` → page 1 has 2 +
`hasNextPage: true`, page 2 via `endCursor` has 1 + `hasNextPage: false`);
deleting a nonexistent document returns `NOT_FOUND`, not a crash.

**Manually verified in-session but not yet codified as automated tests**
(exercised via ad-hoc `curl`/`bun -e fetch` calls against a running dev
server during a review pass — real findings, worth turning into tests if you
touch these areas):
- Malformed (non-UUID) strings passed as `id`/`collectionId`/`cursor` do
  **not** crash — `id` is a Prisma `String`, not a native Postgres `uuid`
  column, so any string is a valid (if nonexistent) lookup key. Confirmed
  for `collection(id)` (→ `null`), `deleteDocument` (→ `NOT_FOUND`),
  `documents(collectionId)` (→ empty list), `createDocument(collectionId)`
  (→ `NOT_FOUND`).
- Unicode content/search (e.g. `"café"`) round-trips and matches correctly
  through Postgres `ILIKE`-based `contains` — an earlier appearance of this
  failing was a `curl`/shell UTF-8 encoding artifact in the test command
  itself, not a real bug (confirmed via a `bun -e` script instead).
- A `cursor` pointing at a document excluded by the current `where` filter
  (e.g. an archived doc's `id` used as cursor while filtering
  `isArchived: false`) returns an empty page rather than throwing.
- `tags` containing an empty-string element is accepted as-is (no
  validation on tag contents).
- `moveDocument` into the document's **current** collection succeeds as a
  no-op (matches the resolver's documented lack of a same-collection
  check, above).
- Malformed GraphQL syntax and unknown-field queries return proper
  `GRAPHQL_PARSE_FAILED` / `GRAPHQL_VALIDATION_FAILED` errors via Yoga's
  defaults, not 500s.
- `updateDocument` with an all-empty/all-null `input` is a harmless no-op.
- Deleting the same document twice: first call succeeds, second returns
  `NOT_FOUND` (not a crash on the already-gone row).

### Fixed bugs (see git history for detail)

- **Duplicate slug → 500** (commit `26ead5f`): `createCollection` originally
  let a Prisma unique-constraint error on `slug` propagate unhandled,
  surfacing as `INTERNAL_SERVER_ERROR` — a direct violation of the
  assignment's "no unhandled 500s" requirement. Fixed by catching
  `Prisma.PrismaClientKnownRequestError` with `code === 'P2002'` in
  `createCollection` and converting it to `BAD_USER_INPUT`. Now covered by
  both a unit test (mocked rejection) and an integration test (real
  constraint violation).

---

## Setup, Scripts, CI/CD & Deployment Notes

### One-command setup

```
cp .env.example .env
docker compose up -d && bun install && bun run gendb && bun run dev
```

`cp .env.example .env` **must run first** — `gendb` and `dev` read
`DATABASE_URL` (and `dev` also reads `PORT`) from `.env`, not
`.env.example`. Then: Postgres starts (healthcheck-gated) → deps install →
Prisma client generates + the committed migration applies non-interactively
→ the Yoga server starts with hot reload at `http://localhost:4000/graphql`.

### Scripts (`package.json`)

| Script | Command | Purpose |
| --- | --- | --- |
| `dev` | `bun --watch src/index.ts` | Local dev server, hot reload |
| `start` | `bun src/index.ts` | Single run, no watch |
| `gendb` | `prisma generate && prisma migrate deploy` | Non-interactive schema sync |
| `migrate:dev` | `prisma migrate dev` | Interactive migration creation |
| `lint` | `eslint . --ext .ts` | Lint |
| `typecheck` | `tsc --noEmit` | Type-check only |
| `test` | `bun test tests/unit` | Unit tests |
| `test:integration` | `bun test tests/integration` | Integration tests (needs live Postgres) |
| `test:all` | `bun test` | Everything |
| `sanity` | `lint && typecheck && test:all` | Full local gate |

### Dockerfile

Base `oven/bun:1`; copies `package.json`/`bun.lock`, `bun install
--frozen-lockfile` (cached layer), copies `src`/`prisma`/`tsconfig.json`,
runs `bunx prisma generate` at build time, exposes `4000`,
`CMD ["bun", "run", "src/index.ts"]`. **Does not run migrations** — the
image expects `DATABASE_URL` at runtime and migrations are a separate
deploy step (`bun run gendb`) run before/alongside starting the container.

### CI (`.github/workflows/ci.yml`)

Triggers on `pull_request` only. Single `lint-test` job: checkout →
`oven-sh/setup-bun@v2` → install → lint → typecheck → **unit tests only**.
Integration tests are deliberately excluded (see the comment at the top of
the file) — wiring a Postgres service container into CI was judged too much
complexity for a "minimal" pipeline per the assignment's ask. Don't silently
add it without confirming that tradeoff should change.

### Environment variables

| Variable | Default | Used by |
| --- | --- | --- |
| `DATABASE_URL` | `postgresql://vault:vault@localhost:5432/vault?schema=public` | Prisma + app runtime |
| `PORT` | `4000` | Yoga server |

### Explicitly out of scope — do not add unless asked

Per the assignment brief: **authentication, RBAC/permissions, GraphQL
Federation, Redis/caching, deployment/infra automation**. The README's "How
I'd extend this" section lists these plus DataLoader batching and
observability as *future* ideas — none are implemented, none are implied
scope.

---

## Remaining Tasks / Open Items

What's done vs. what's still outstanding as of the last update to this file.

**Done**:
- [x] Full required API surface implemented and manually verified
- [x] Real `prisma migrate dev` migration committed (no hand-written SQL)
- [x] Validation errors (`BAD_USER_INPUT`/`NOT_FOUND`) instead of unhandled 500s
- [x] Duplicate-slug bug found (manual edge-case pass) and fixed, with regression tests
- [x] 35 automated tests (unit + integration), all passing via `bun run sanity`
- [x] Bonus: `bun run sanity`, `Dockerfile`, minimal GitHub Actions CI
- [x] `README.md` (setup, API reference, tradeoffs) and this `PLAYBOOK.md`
- [x] Git history: incremental commits with real messages, pushed to GitHub
- [x] Pull request opened against `main`: see repo → PR #1
- [x] `DEMO_SCRIPT.md` — a timed 5-minute walkthrough script for the demo video

**Still outstanding — yours to do**:
- [ ] Record the actual 5–10 min walkthrough (Loom or Jam), using `DEMO_SCRIPT.md` as the script
- [ ] Submit at burdenoff.com/careersubmissions with the GitHub repo link + video link, using the email address specified in the assignment email
- [ ] Optional: merge PR #1 into `main` before or after submitting (assignment just asks that it exist as a PR — merging isn't required but is fine to do)

**Known, deliberately unfixed** (documented, not bugs — don't "fix" these
without discussing first, they're intentional scope calls):
- `Document.collection` field resolver N+1 (no DataLoader) — see "Resolver Behavior" section above
- Search is substring `ILIKE`, not full-text/ranked search
- No upper-bound *error* on `take` (silently clamped to 100 instead)
- `updateDocument`/`createDocument` have no unique-constraint handling (only `createCollection`'s slug does) — fine today since neither has a unique field, but note this if you add one later

**If you want to keep improving before submitting** (all optional, not
required by the assignment — see "Explicitly out of scope" above before
adding anything bigger than this):
- Turn the manually-verified edge cases (malformed UUIDs, unicode search,
  no-op self-move, double-delete) into actual automated tests instead of
  just a note in this playbook
- Add the DataLoader fix for the N+1 if you want a stronger submission signal

---

## Where to look for ground truth

This playbook is a snapshot. If it and the code disagree, the code wins —
update this file to match. Canonical sources: `prisma/schema.prisma` (data
model), `src/schema.graphql` (API contract), `src/resolvers/*.ts` (behavior),
`tests/**/*.test.ts` (verified behavior), `README.md` (setup + human-facing
rationale), `git log` (history of what changed and why).
