# 5-Minute Walkthrough — Demo Script

Read this aloud while recording (Loom/Jam). Each block has a **timestamp**,
what to **say**, and what to **show on screen**. Total runtime: ~5:00.

Before recording: have the server running (`bun run dev`), the GraphQL Yoga
playground open at `http://localhost:4000/graphql`, and `README.md` /
`PLAYBOOK.md` open in a second tab/editor. Postgres should be freshly
migrated but empty (or reset with the truncate command in the README) so the
demo queries create real data live.

---

### 0:00 – 0:30 | Intro

**Show**: Your face / VS Code with the project folder open.

**Say**:
> "Hi, I'm Manobiram — this is my take-home for the Product Engineering
> Intern role: a Document Vault GraphQL API. It lets users organize
> documents into collections, search across them, and move things around,
> built with Bun, TypeScript, GraphQL Yoga, Prisma, and Postgres. I'll walk
> through the architecture quickly, then do a live demo, then show the
> tests, and close with the tradeoffs I made."

---

### 0:30 – 1:30 | Architecture at a glance

**Show**: `prisma/schema.prisma`, then `src/schema.graphql`, then the
`src/` folder tree.

**Say**:
> "The data model is simple: a Collection has a name, a unique slug, and a
> list of Documents. A Document has a title, content, tags, an archived
> flag, and belongs to exactly one collection — deleting a collection
> cascades and deletes its documents.
>
> The API is schema-first — this `.graphql` file is the single source of
> truth for the contract, and the resolvers live separately in
> `src/resolvers`. Queries are `collections`, `collection` by id with its
> nested documents, and `documents` with search, filtering, and cursor
> pagination. Mutations cover create, update, delete, and a dedicated
> `moveDocument` to reassign a document to a different collection."

---

### 1:30 – 3:30 | Live demo (the core two minutes)

**Show**: The GraphQL Yoga playground at `localhost:4000/graphql`.

**Say + type, in order:**

1. **Create a collection** (~20s)
   > "Let's create a collection called Work."
   ```graphql
   mutation {
     createCollection(input: { name: "Work", slug: "work" }) {
       id name slug createdAt
     }
   }
   ```
   > "Notice the slug is validated — lowercase, hyphens only."

2. **Create two documents** (~25s)
   > "Now I'll add a couple of documents to it."
   ```graphql
   mutation {
     createDocument(input: {
       title: "Q3 Report"
       content: "Revenue numbers for Q3, up 12% year over year"
       tags: ["finance", "quarterly"]
       collectionId: "<paste-id-here>"
     }) { id title tags }
   }
   ```
   (Repeat once more with a different title/content, e.g. "Meeting Notes" /
   "Discussed the report timeline for Q3".)

3. **Search** (~20s)
   > "Now let's search — I'll search for 'report', which should match both
   > documents since one has it in the title and one has it in the
   > content."
   ```graphql
   query {
     documents(search: "report") {
       nodes { id title }
       hasNextPage
       endCursor
     }
   }
   ```

4. **Move a document** (~20s)
   > "Let's create a second collection, Personal, and move one document
   > into it."
   ```graphql
   mutation { createCollection(input: { name: "Personal", slug: "personal" }) { id } }
   mutation {
     moveDocument(id: "<doc-id>", collectionId: "<personal-id>") {
       id collectionId
     }
   }
   ```

5. **Fetch a collection with nested documents** (~15s)
   ```graphql
   query {
     collection(id: "<work-id>") {
       name
       documents { title isArchived }
     }
   }
   ```

6. **Show validation errors — the "no unhandled 500s" requirement** (~30s)
   > "The assignment specifically asked for real GraphQL errors instead of
   > crashes. Watch what happens with an empty title..."
   ```graphql
   mutation {
     createDocument(input: { title: "", content: "x", collectionId: "<id>" }) { id }
   }
   ```
   > "...a clean BAD_USER_INPUT error, not a 500. Same thing if I try to
   > reuse a slug that already exists —"
   ```graphql
   mutation { createCollection(input: { name: "Dup", slug: "work" }) { id } }
   ```
   > "That one's actually a bug I caught and fixed during testing — Postgres
   > throws a raw unique-constraint error, and originally that leaked
   > straight through as an unhandled 500. I added a catch that converts it
   > into a proper BAD_USER_INPUT."

7. **Cursor pagination** (~10s)
   ```graphql
   query { documents(take: 1) { nodes { title } hasNextPage endCursor } }
   ```
   > "And pagination — take 1, and I get back a cursor I'd pass into the
   > next call to get the following page."

---

### 3:30 – 4:15 | Tests

**Show**: Terminal.

**Say**:
> "For testing, I've got two tiers. Unit tests mock the Prisma client and
> test resolver logic in isolation — validation, pagination math, error
> handling. Integration tests run the real schema against the actual
> Dockerized Postgres, no mocking at all. Let me run the whole gate —
> lint, typecheck, and all tests in one command."

```bash
bun run sanity
```

> "35 tests, all green — lint and typecheck clean too."

---

### 4:15 – 5:00 | Tradeoffs & wrap-up

**Show**: `README.md` scrolled to "Design decisions & tradeoffs".

**Say**:
> "A few deliberate calls: validation lives directly in the resolvers
> rather than a separate middleware layer — for an API this size that's
> easier to trace. Cursor pagination uses the document id ordered by
> createdAt then id, so it stays stable even if two documents share a
> timestamp. And per the assignment, I deliberately left out auth, RBAC,
> federation, caching, and deployment — those are explicitly out of scope,
> and I didn't want to bolt on unnecessary surface area.
>
> If I were to extend this, the two things I'd prioritize first are
> DataLoader batching on the Document-to-Collection field resolver to fix
> an N+1 I documented but didn't fix, and swapping the substring search
> for Postgres full-text search for better relevance at scale. That's the
> project — thanks for watching."

---

## Recording checklist

- [ ] Server running (`bun run dev`) and reachable at `localhost:4000/graphql`
- [ ] Postgres fresh/empty so demo mutations create clean data on camera
- [ ] `README.md` and `PLAYBOOK.md` open in a second window for the walkthrough sections
- [ ] Terminal ready for `bun run sanity`
- [ ] Practice once un-recorded — the query typing is the part most likely to run long
