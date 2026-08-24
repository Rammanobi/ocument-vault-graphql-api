import type { Collection, Document, Prisma } from '@prisma/client';
import type { GraphQLContext } from '../context.js';
import { notFoundError, userInputError } from '../lib/errors.js';
import { assertNonEmpty } from '../lib/validation.js';
import { requireCollection } from './collection.js';

const DEFAULT_TAKE = 20;
const MAX_TAKE = 100;

interface DocumentsArgs {
  collectionId?: string | null;
  search?: string | null;
  isArchived?: boolean | null;
  take?: number | null;
  cursor?: string | null;
}

interface DocumentConnection {
  edges: { cursor: string; node: Document }[];
  nodes: Document[];
  endCursor: string | null;
  hasNextPage: boolean;
}

interface CreateDocumentInput {
  title: string;
  content: string;
  tags?: string[] | null;
  collectionId: string;
}

interface UpdateDocumentInput {
  title?: string | null;
  content?: string | null;
  tags?: string[] | null;
  isArchived?: boolean | null;
}

async function requireDocument(ctx: GraphQLContext, id: string): Promise<Document> {
  const document = await ctx.prisma.document.findUnique({ where: { id } });
  if (!document) {
    throw notFoundError('Document', id);
  }
  return document;
}

export const documentQueries = {
  documents: async (
    _parent: unknown,
    args: DocumentsArgs,
    ctx: GraphQLContext,
  ): Promise<DocumentConnection> => {
    const requestedTake = args.take ?? DEFAULT_TAKE;
    if (requestedTake <= 0) {
      throw userInputError('take must be a positive integer');
    }
    const take = Math.min(requestedTake, MAX_TAKE);

    const where: Prisma.DocumentWhereInput = {};
    if (args.collectionId != null) {
      where.collectionId = args.collectionId;
    }
    if (args.isArchived != null) {
      where.isArchived = args.isArchived;
    }
    if (args.search != null && args.search.trim().length > 0) {
      where.OR = [
        { title: { contains: args.search, mode: 'insensitive' } },
        { content: { contains: args.search, mode: 'insensitive' } },
      ];
    }

    const documents = await ctx.prisma.document.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: take + 1,
      ...(args.cursor != null
        ? { cursor: { id: args.cursor }, skip: 1 }
        : {}),
    });

    const hasNextPage = documents.length > take;
    const page = hasNextPage ? documents.slice(0, take) : documents;
    const lastNode = page[page.length - 1];

    return {
      edges: page.map((node) => ({ cursor: node.id, node })),
      nodes: page,
      endCursor: lastNode ? lastNode.id : null,
      hasNextPage,
    };
  },
};

export const documentMutations = {
  createDocument: async (
    _parent: unknown,
    args: { input: CreateDocumentInput },
    ctx: GraphQLContext,
  ): Promise<Document> => {
    const { title, content, tags, collectionId } = args.input;
    assertNonEmpty(title, 'title');
    assertNonEmpty(content, 'content');
    await requireCollection(ctx, collectionId);

    return ctx.prisma.document.create({
      data: { title, content, tags: tags ?? [], collectionId },
    });
  },

  updateDocument: async (
    _parent: unknown,
    args: { id: string; input: UpdateDocumentInput },
    ctx: GraphQLContext,
  ): Promise<Document> => {
    await requireDocument(ctx, args.id);
    const { title, content, tags, isArchived } = args.input;

    if (title != null) assertNonEmpty(title, 'title');
    if (content != null) assertNonEmpty(content, 'content');

    const data: Prisma.DocumentUpdateInput = {};
    if (title != null) data.title = title;
    if (content != null) data.content = content;
    if (tags != null) data.tags = tags;
    if (isArchived != null) data.isArchived = isArchived;

    return ctx.prisma.document.update({ where: { id: args.id }, data });
  },

  deleteDocument: async (
    _parent: unknown,
    args: { id: string },
    ctx: GraphQLContext,
  ): Promise<boolean> => {
    await requireDocument(ctx, args.id);
    await ctx.prisma.document.delete({ where: { id: args.id } });
    return true;
  },

  moveDocument: async (
    _parent: unknown,
    args: { id: string; collectionId: string },
    ctx: GraphQLContext,
  ): Promise<Document> => {
    await requireDocument(ctx, args.id);
    await requireCollection(ctx, args.collectionId);

    return ctx.prisma.document.update({
      where: { id: args.id },
      data: { collectionId: args.collectionId },
    });
  },
};

export const documentFieldResolvers = {
  collection: async (
    parent: Document,
    _args: Record<string, never>,
    ctx: GraphQLContext,
  ): Promise<Collection> => {
    return requireCollection(ctx, parent.collectionId);
  },
};
