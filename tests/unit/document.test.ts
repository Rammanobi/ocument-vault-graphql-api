import { describe, expect, it, mock } from 'bun:test';
import type { Collection, Document, PrismaClient } from '@prisma/client';
import { documentMutations, documentQueries } from '../../src/resolvers/document.js';
import type { GraphQLContext } from '../../src/context.js';

function makeContext(
  documentOverrides: Record<string, unknown>,
  collectionOverrides: Record<string, unknown> = {},
): GraphQLContext {
  const document: Record<string, unknown> = {
    findMany: mock(),
    findUnique: mock(),
    create: mock(),
    update: mock(),
    delete: mock(),
    ...documentOverrides,
  };
  const collection: Record<string, unknown> = {
    findUnique: mock(() => Promise.resolve(sampleCollection)),
    ...collectionOverrides,
  };
  return { prisma: { document, collection } as unknown as PrismaClient };
}

const sampleCollection: Collection = {
  id: 'c1',
  name: 'Work',
  slug: 'work',
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
};

const sampleDocument: Document = {
  id: 'd1',
  title: 'Hello',
  content: 'World',
  tags: [],
  isArchived: false,
  createdAt: new Date('2026-01-02T00:00:00.000Z'),
  collectionId: 'c1',
};

describe('documentQueries.documents', () => {
  it('applies default pagination and reports hasNextPage', async () => {
    const extra = { ...sampleDocument, id: 'd2' };
    const findMany = mock(() => Promise.resolve([sampleDocument, extra]));
    const ctx = makeContext({ findMany });

    const result = await documentQueries.documents(null, { take: 1 }, ctx);

    expect(result.nodes).toEqual([sampleDocument]);
    expect(result.hasNextPage).toBe(true);
    expect(result.endCursor).toBe('d1');
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 2 }),
    );
  });

  it('rejects a non-positive take', async () => {
    const ctx = makeContext({});
    await expect(documentQueries.documents(null, { take: 0 }, ctx)).rejects.toThrow(
      'take must be a positive integer',
    );
  });

  it('builds a search filter across title and content', async () => {
    const findMany = mock(() => Promise.resolve([]));
    const ctx = makeContext({ findMany });

    await documentQueries.documents(null, { search: 'foo' }, ctx);

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          OR: [
            { title: { contains: 'foo', mode: 'insensitive' } },
            { content: { contains: 'foo', mode: 'insensitive' } },
          ],
        }),
      }),
    );
  });
});

describe('documentMutations.createDocument', () => {
  it('rejects an empty title', async () => {
    const ctx = makeContext({});
    await expect(
      documentMutations.createDocument(
        null,
        { input: { title: '', content: 'x', collectionId: 'c1' } },
        ctx,
      ),
    ).rejects.toThrow('title must not be empty');
  });

  it('rejects an empty content', async () => {
    const ctx = makeContext({});
    await expect(
      documentMutations.createDocument(
        null,
        { input: { title: 'x', content: '', collectionId: 'c1' } },
        ctx,
      ),
    ).rejects.toThrow('content must not be empty');
  });

  it('rejects when the target collection does not exist', async () => {
    const ctx = makeContext({}, { findUnique: mock(() => Promise.resolve(null)) });
    await expect(
      documentMutations.createDocument(
        null,
        { input: { title: 'x', content: 'y', collectionId: 'missing' } },
        ctx,
      ),
    ).rejects.toThrow(/was not found/);
  });

  it('creates a document with default empty tags', async () => {
    const create = mock(() => Promise.resolve(sampleDocument));
    const ctx = makeContext({ create });

    await documentMutations.createDocument(
      null,
      { input: { title: 'Hello', content: 'World', collectionId: 'c1' } },
      ctx,
    );

    expect(create).toHaveBeenCalledWith({
      data: { title: 'Hello', content: 'World', tags: [], collectionId: 'c1' },
    });
  });
});

describe('documentMutations.deleteDocument', () => {
  it('throws when the document does not exist', async () => {
    const ctx = makeContext({ findUnique: mock(() => Promise.resolve(null)) });
    await expect(documentMutations.deleteDocument(null, { id: 'missing' }, ctx)).rejects.toThrow(
      /was not found/,
    );
  });

  it('returns true after deleting an existing document', async () => {
    const del = mock(() => Promise.resolve(sampleDocument));
    const ctx = makeContext({
      findUnique: mock(() => Promise.resolve(sampleDocument)),
      delete: del,
    });
    const result = await documentMutations.deleteDocument(null, { id: 'd1' }, ctx);
    expect(result).toBe(true);
    expect(del).toHaveBeenCalledWith({ where: { id: 'd1' } });
  });
});

describe('documentMutations.moveDocument', () => {
  it('moves a document to an existing collection', async () => {
    const moved = { ...sampleDocument, collectionId: 'c2' };
    const update = mock(() => Promise.resolve(moved));
    const ctx = makeContext(
      { findUnique: mock(() => Promise.resolve(sampleDocument)), update },
      { findUnique: mock(() => Promise.resolve({ ...sampleCollection, id: 'c2' })) },
    );

    const result = await documentMutations.moveDocument(
      null,
      { id: 'd1', collectionId: 'c2' },
      ctx,
    );

    expect(result.collectionId).toBe('c2');
    expect(update).toHaveBeenCalledWith({
      where: { id: 'd1' },
      data: { collectionId: 'c2' },
    });
  });

  it('rejects moving into a non-existent collection', async () => {
    const ctx = makeContext(
      { findUnique: mock(() => Promise.resolve(sampleDocument)) },
      { findUnique: mock(() => Promise.resolve(null)) },
    );
    await expect(
      documentMutations.moveDocument(null, { id: 'd1', collectionId: 'missing' }, ctx),
    ).rejects.toThrow(/was not found/);
  });
});
