import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { graphql } from 'graphql';
import { schema } from '../../src/schema.js';
import { prisma } from '../../src/lib/prisma.js';

async function exec(query: string, variableValues?: Record<string, unknown>) {
  return graphql({ schema, source: query, contextValue: { prisma }, variableValues });
}

beforeAll(async () => {
  await prisma.$connect();
});

beforeEach(async () => {
  await prisma.document.deleteMany();
  await prisma.collection.deleteMany();
});

afterAll(async () => {
  await prisma.document.deleteMany();
  await prisma.collection.deleteMany();
  await prisma.$disconnect();
});

describe('Document Vault API (integration)', () => {
  it('creates a collection and a document, then fetches the collection with nested documents', async () => {
    const createCollectionResult = await exec(`
      mutation {
        createCollection(input: { name: "Work", slug: "work" }) { id name slug }
      }
    `);
    expect(createCollectionResult.errors).toBeUndefined();
    const collectionId = (
      createCollectionResult.data as { createCollection: { id: string } }
    ).createCollection.id;

    const createDocumentResult = await exec(
      `
        mutation($collectionId: ID!) {
          createDocument(input: {
            title: "Hello"
            content: "World content"
            tags: ["a", "b"]
            collectionId: $collectionId
          }) { id title tags isArchived }
        }
      `,
      { collectionId },
    );
    expect(createDocumentResult.errors).toBeUndefined();

    const fetchResult = await exec(
      `
        query($id: ID!) {
          collection(id: $id) {
            name
            documents { title tags }
          }
        }
      `,
      { id: collectionId },
    );

    expect(fetchResult.errors).toBeUndefined();
    expect(fetchResult.data).toEqual({
      collection: {
        name: 'Work',
        documents: [{ title: 'Hello', tags: ['a', 'b'] }],
      },
    });
  });

  it('rejects creating a document with an empty title as a GraphQL error, not a 500', async () => {
    const collectionResult = await exec(`
      mutation { createCollection(input: { name: "Work", slug: "work" }) { id } }
    `);
    const collectionId = (
      collectionResult.data as { createCollection: { id: string } }
    ).createCollection.id;

    const result = await exec(
      `
        mutation($collectionId: ID!) {
          createDocument(input: { title: "", content: "x", collectionId: $collectionId }) { id }
        }
      `,
      { collectionId },
    );

    expect(result.data).toBeNull();
    expect(result.errors?.[0]?.message).toBe('title must not be empty');
    expect(result.errors?.[0]?.extensions?.['code']).toBe('BAD_USER_INPUT');
  });

  it('rejects a duplicate slug as a GraphQL error, not an unhandled 500', async () => {
    const first = await exec(`
      mutation { createCollection(input: { name: "Work", slug: "work" }) { id } }
    `);
    expect(first.errors).toBeUndefined();

    const second = await exec(`
      mutation { createCollection(input: { name: "Work Again", slug: "work" }) { id } }
    `);
    expect(second.data).toBeNull();
    expect(second.errors?.[0]?.extensions?.['code']).toBe('BAD_USER_INPUT');
    expect(second.errors?.[0]?.message).toBe('slug "work" is already in use');
  });

  it('rejects a malformed slug', async () => {
    const result = await exec(`
      mutation { createCollection(input: { name: "Work", slug: "Not Valid!" }) { id } }
    `);
    expect(result.data).toBeNull();
    expect(result.errors?.[0]?.extensions?.['code']).toBe('BAD_USER_INPUT');
  });

  it('moves a document between collections', async () => {
    const workResult = await exec(`
      mutation { createCollection(input: { name: "Work", slug: "work" }) { id } }
    `);
    const workId = (workResult.data as { createCollection: { id: string } }).createCollection.id;

    const personalResult = await exec(`
      mutation { createCollection(input: { name: "Personal", slug: "personal" }) { id } }
    `);
    const personalId = (personalResult.data as { createCollection: { id: string } })
      .createCollection.id;

    const docResult = await exec(
      `
        mutation($collectionId: ID!) {
          createDocument(input: { title: "Note", content: "text", collectionId: $collectionId }) { id }
        }
      `,
      { collectionId: workId },
    );
    const docId = (docResult.data as { createDocument: { id: string } }).createDocument.id;

    const moveResult = await exec(
      `
        mutation($id: ID!, $collectionId: ID!) {
          moveDocument(id: $id, collectionId: $collectionId) { id collectionId }
        }
      `,
      { id: docId, collectionId: personalId },
    );

    expect(moveResult.errors).toBeUndefined();
    expect((moveResult.data as { moveDocument: { collectionId: string } }).moveDocument.collectionId).toBe(
      personalId,
    );
  });

  it('searches documents by substring on title or content and filters by archived state', async () => {
    const collectionResult = await exec(`
      mutation { createCollection(input: { name: "Work", slug: "work" }) { id } }
    `);
    const collectionId = (collectionResult.data as { createCollection: { id: string } })
      .createCollection.id;

    await exec(
      `mutation($c: ID!) { createDocument(input: { title: "Quarterly Report", content: "numbers", collectionId: $c }) { id } }`,
      { c: collectionId },
    );
    const archivedDoc = await exec(
      `mutation($c: ID!) { createDocument(input: { title: "Old Draft", content: "contains report keyword", collectionId: $c }) { id } }`,
      { c: collectionId },
    );
    const archivedId = (archivedDoc.data as { createDocument: { id: string } }).createDocument.id;
    await exec(`mutation($id: ID!) { updateDocument(id: $id, input: { isArchived: true }) { id } }`, {
      id: archivedId,
    });

    const searchResult = await exec(`
      query { documents(search: "report") { nodes { title } } }
    `);
    expect(searchResult.errors).toBeUndefined();
    const titles = (searchResult.data as { documents: { nodes: { title: string }[] } }).documents.nodes.map(
      (n) => n.title,
    );
    expect(titles.sort()).toEqual(['Old Draft', 'Quarterly Report']);

    const activeOnly = await exec(`
      query { documents(search: "report", isArchived: false) { nodes { title } } }
    `);
    expect(
      (activeOnly.data as { documents: { nodes: { title: string }[] } }).documents.nodes.map(
        (n) => n.title,
      ),
    ).toEqual(['Quarterly Report']);
  });

  it('paginates documents with cursor-based pagination', async () => {
    const collectionResult = await exec(`
      mutation { createCollection(input: { name: "Work", slug: "work" }) { id } }
    `);
    const collectionId = (collectionResult.data as { createCollection: { id: string } })
      .createCollection.id;

    for (let i = 0; i < 3; i += 1) {
      await exec(
        `mutation($c: ID!, $t: String!) { createDocument(input: { title: $t, content: "x", collectionId: $c }) { id } }`,
        { c: collectionId, t: `Doc ${i}` },
      );
    }

    const firstPage = await exec(`
      query { documents(take: 2) { nodes { title } hasNextPage endCursor } }
    `);
    const firstData = (
      firstPage.data as {
        documents: { nodes: { title: string }[]; hasNextPage: boolean; endCursor: string };
      }
    ).documents;
    expect(firstData.nodes.length).toBe(2);
    expect(firstData.hasNextPage).toBe(true);

    const secondPage = await exec(
      `
        query($cursor: ID!) {
          documents(take: 2, cursor: $cursor) { nodes { title } hasNextPage }
        }
      `,
      { cursor: firstData.endCursor },
    );
    const secondData = (
      secondPage.data as { documents: { nodes: { title: string }[]; hasNextPage: boolean } }
    ).documents;
    expect(secondData.nodes.length).toBe(1);
    expect(secondData.hasNextPage).toBe(false);
  });

  it('returns a not-found GraphQL error when deleting a non-existent document', async () => {
    const result = await exec(`
      mutation { deleteDocument(id: "00000000-0000-0000-0000-000000000000") }
    `);
    expect(result.data).toBeNull();
    expect(result.errors?.[0]?.extensions?.['code']).toBe('NOT_FOUND');
  });
});
