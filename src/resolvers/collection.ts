import type { Collection, Document } from '@prisma/client';
import type { GraphQLContext } from '../context.js';
import { isUniqueConstraintViolation, notFoundError, userInputError } from '../lib/errors.js';
import { assertNonEmpty, assertValidSlug } from '../lib/validation.js';

interface CreateCollectionInput {
  name: string;
  slug: string;
}

export const collectionQueries = {
  collections: async (
    _parent: unknown,
    _args: Record<string, never>,
    ctx: GraphQLContext,
  ): Promise<Collection[]> => {
    return ctx.prisma.collection.findMany({ orderBy: { createdAt: 'desc' } });
  },

  collection: async (
    _parent: unknown,
    args: { id: string },
    ctx: GraphQLContext,
  ): Promise<Collection | null> => {
    return ctx.prisma.collection.findUnique({ where: { id: args.id } });
  },
};

export const collectionMutations = {
  createCollection: async (
    _parent: unknown,
    args: { input: CreateCollectionInput },
    ctx: GraphQLContext,
  ): Promise<Collection> => {
    const { name, slug } = args.input;
    assertNonEmpty(name, 'name');
    assertValidSlug(slug);

    try {
      return await ctx.prisma.collection.create({ data: { name, slug } });
    } catch (error) {
      if (isUniqueConstraintViolation(error)) {
        throw userInputError(`slug "${slug}" is already in use`);
      }
      throw error;
    }
  },
};

export const collectionFieldResolvers = {
  documents: async (
    parent: Collection,
    _args: Record<string, never>,
    ctx: GraphQLContext,
  ): Promise<Document[]> => {
    return ctx.prisma.document.findMany({
      where: { collectionId: parent.id },
      orderBy: { createdAt: 'desc' },
    });
  },
};

export async function requireCollection(
  ctx: GraphQLContext,
  id: string,
): Promise<Collection> {
  const collection = await ctx.prisma.collection.findUnique({ where: { id } });
  if (!collection) {
    throw notFoundError('Collection', id);
  }
  return collection;
}
