# Document Vault

A GraphQL API for organizing documents into collections. Each `Collection` (name + unique slug) holds many `Document`s (title, content, tags, archived flag); the API supports creating and updating documents, full-text-ish substring search across title/content, filtering by archive state, cursor-based pagination, and moving a document between collections. Built with Bun, TypeScript (strict, no `any`), GraphQL Yoga (schema-first), and PostgreSQL via Prisma.

## Setup

Copy the environment file first — `bun run gendb` and `bun run dev` both read `DATABASE_URL` (and `PORT`) from `.env`:

```
cp .env.example .env
docker compose up -d && bun install && bun run gendb && bun run dev
```

- `docker compose up -d` starts Postgres 16 (db `vault`, user/password `vault`, port `5432`, with a healthcheck).
- `bun install` installs dependencies.
- `bun run gendb` generates the Prisma client and applies the committed migration (`prisma/migrations/20260824200801_init`) with `prisma migrate deploy`.
- `bun run dev` starts the Yoga server with hot reload at `http://localhost:4000/graphql`.

## Available scripts

| Script | What it does |
| --- | --- |
| `bun run dev` | Runs `src/index.ts` with `bun --watch` for local development. |
| `bun run start` | Runs `src/index.ts` once, no watch (production-style start). |
| `bun run gendb` | `prisma generate` + `prisma migrate deploy` — brings the DB schema up to date without prompting. |
| `bun run migrate:dev` | `prisma migrate dev` — creates/applies migrations interactively during schema development. |
| `bun run lint` | ESLint over the project (`.ts` files). |
| `bun run typecheck` | `tsc --noEmit`. |
| `bun run test` | Unit tests only (`tests/unit`). |
| `bun run test:integration` | Integration tests only (`tests/integration`), against the real Dockerized Postgres. |
| `bun run test:all` | All tests (`bun test`). |
| `bun run sanity` | lint + typecheck + test:all in one shot. |

## GraphQL API

**Queries**
- `collections` — list all collections, newest first.
- `collection(id)` — fetch one collection by id (with its documents), or `null`.
- `documents(collectionId, search, isArchived, take, cursor)` — paginated, filterable document listing.

**Mutations**
- `createCollection(input: { name, slug })` — create a collection.
- `createDocument(input: { title, content, tags, collectionId })` — create a document in a collection.
- `updateDocument(id, input: { title, content, tags, isArchived })` — partially update a document.
- `deleteDocument(id)` — delete a document, returns `true`.
- `moveDocument(id, collectionId)` — reassign a document to a different collection.

Example:

```graphql
mutation {
  createCollection(input: { name: "Work", slug: "work" }) { id name slug }
}

mutation($collectionId: ID!) {
  createDocument(input: {
    title: "Q3 Report"
    content: "Revenue numbers for Q3"
    tags: ["finance"]
    collectionId: $collectionId
  }) { id title tags }
}

query {
  documents(search: "report", isArchived: false, take: 10) {
    nodes { id title }
    endCursor
    hasNextPage
  }
}

mutation {
  moveDocument(id: "<doc-id>", collectionId: "<other-collection-id>") {
    id
    collectionId
  }
}
```

## Domain model

**Collection**: `id` (UUID), `name`, `slug` (unique), `createdAt`, `documents` (one-to-many).

**Document**: `id` (UUID), `title`, `content`, `tags` (string array, default `[]`), `isArchived` (default `false`), `createdAt`, `collectionId` / `collection` (belongs-to).

Each document belongs to exactly one collection (`onDelete: Cascade` in `prisma/schema.prisma`) — deleting a collection deletes all of its documents. Indexes exist on `Document.collectionId` and `Document.isArchived` to support the common filter paths.

## Validation & error handling

Resolvers validate input before touching the database and raise real `GraphQLError`s with `extensions.code` instead of letting bad input reach Postgres and surface as a 500:

- `assertNonEmpty` (`src/lib/validation.ts`) rejects empty or whitespace-only `title`/`content`/`name` — thrown as `BAD_USER_INPUT`.
- `assertValidSlug` enforces the pattern `^[a-z0-9]+(-[a-z0-9]+)*$` (lowercase letters/numbers, single hyphens, no leading/trailing/double hyphens) — also `BAD_USER_INPUT`.
- Looking up a missing `Collection` or `Document` (in `updateDocument`, `deleteDocument`, `moveDocument`, `createDocument`'s target collection, etc.) throws `NOT_FOUND` via `notFoundError` (`src/lib/errors.ts`).
- `documents(take)` rejects a non-positive `take` as `BAD_USER_INPUT`.

## Testing

- **Unit tests** (`tests/unit/*.test.ts`) mock the Prisma client (`bun:test`'s `mock()`) and exercise resolver logic in isolation — input validation, not-found handling, pagination math, query shape passed to `findMany`, etc. Run with `bun run test`.
- **Integration tests** (`tests/integration/api.test.ts`) run the real schema end-to-end with `graphql()` from the `graphql` package against the actual `PrismaClient`, hitting the Dockerized Postgres instance — covering collection/document creation, cascade-relevant flows, search + archive filtering, cursor pagination, moving documents, and error codes on real requests. Run with `bun run test:integration` (requires `docker compose up -d` and `bun run gendb` first).

## Design decisions & tradeoffs

- **Schema-first GraphQL Yoga**: the `.graphql` SDL (`src/schema.graphql`) is the single source of truth for the contract, with resolvers implemented separately — keeps the API surface explicit and reviewable without deriving types from code.
- **Cursor pagination**: `documents` orders by `createdAt desc, id desc` and uses the document `id` as the opaque cursor (Prisma's `cursor: { id } + skip: 1`). Ordering by `id` as a tiebreaker after `createdAt` keeps pagination stable even when multiple documents share a timestamp.
- **Validation in resolvers, not middleware**: for an API this size, a couple of small assertion helpers (`assertNonEmpty`, `assertValidSlug`) called directly from resolvers are easier to trace than a generic validation layer, and every error path stays visible next to the mutation it protects.
- **Real Prisma migrations**: `prisma migrate dev` was used to generate `prisma/migrations/20260824200801_init/migration.sql` rather than hand-writing SQL, so schema changes stay reproducible and `gendb`/`migrate deploy` behave the same way they would in a real deployment pipeline.
- **Explicitly out of scope**: authentication/authorization, role-based access control, GraphQL federation/subgraphs, response caching, and deployment/infra concerns were left out — the assignment scoped this to the data model, API surface, validation, and tests.

## How I'd extend this

- Add auth (e.g. a bearer token resolved in `createContext`) and RBAC checks at the resolver layer so mutations can be scoped per user/collection.
- Replace the `contains`/`mode: insensitive` substring search with Postgres full-text search (`tsvector`/`tsquery`) for relevance ranking and better performance at scale.
- Add a DataLoader to batch `Document.collection` field resolution (currently one `findUnique` per document when resolving nested `collection`), avoiding N+1 queries on list responses.
- Add rate limiting and request-size limits at the Yoga layer.
- Add observability: structured logging and tracing (e.g. OpenTelemetry) around resolver execution and Prisma queries.
