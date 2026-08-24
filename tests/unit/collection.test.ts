import { describe, expect, it, mock } from 'bun:test';
import { Prisma } from '@prisma/client';
import type { Collection, PrismaClient } from '@prisma/client';
import { collectionMutations, collectionQueries } from '../../src/resolvers/collection.js';
import type { GraphQLContext } from '../../src/context.js';

function makeContext(overrides: Record<string, unknown>): GraphQLContext {
  const collection: Record<string, unknown> = {
    findMany: mock(),
    findUnique: mock(),
    create: mock(),
    ...overrides,
  };
  return { prisma: { collection } as unknown as PrismaClient };
}

const sampleCollection: Collection = {
  id: 'c1',
  name: 'Work',
  slug: 'work',
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
};

describe('collectionQueries.collection', () => {
  it('returns the collection when found', async () => {
    const ctx = makeContext({ findUnique: mock(() => Promise.resolve(sampleCollection)) });
    const result = await collectionQueries.collection(null, { id: 'c1' }, ctx);
    expect(result).toEqual(sampleCollection);
  });

  it('returns null when not found', async () => {
    const ctx = makeContext({ findUnique: mock(() => Promise.resolve(null)) });
    const result = await collectionQueries.collection(null, { id: 'missing' }, ctx);
    expect(result).toBeNull();
  });
});

describe('collectionMutations.createCollection', () => {
  it('creates a collection with valid input', async () => {
    const create = mock(() => Promise.resolve(sampleCollection));
    const ctx = makeContext({ create });
    const result = await collectionMutations.createCollection(
      null,
      { input: { name: 'Work', slug: 'work' } },
      ctx,
    );
    expect(result).toEqual(sampleCollection);
    expect(create).toHaveBeenCalledWith({ data: { name: 'Work', slug: 'work' } });
  });

  it('rejects an empty name', async () => {
    const ctx = makeContext({});
    await expect(
      collectionMutations.createCollection(null, { input: { name: '', slug: 'work' } }, ctx),
    ).rejects.toThrow('name must not be empty');
  });

  it('rejects a malformed slug', async () => {
    const ctx = makeContext({});
    await expect(
      collectionMutations.createCollection(
        null,
        { input: { name: 'Work', slug: 'Not Valid' } },
        ctx,
      ),
    ).rejects.toThrow(/invalid/);
  });

  it('translates a duplicate slug into a BAD_USER_INPUT error instead of leaking the raw Prisma error', async () => {
    const uniqueViolation = new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
      code: 'P2002',
      clientVersion: '5.22.0',
    });
    const create = mock(() => Promise.reject(uniqueViolation));
    const ctx = makeContext({ create });

    await expect(
      collectionMutations.createCollection(null, { input: { name: 'Work', slug: 'work' } }, ctx),
    ).rejects.toThrow('slug "work" is already in use');
  });
});
