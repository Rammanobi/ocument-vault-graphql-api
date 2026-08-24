import { Prisma } from '@prisma/client';
import { GraphQLError } from 'graphql';

export function userInputError(message: string): GraphQLError {
  return new GraphQLError(message, {
    extensions: { code: 'BAD_USER_INPUT' },
  });
}

export function notFoundError(entity: string, id: string): GraphQLError {
  return new GraphQLError(`${entity} with id "${id}" was not found`, {
    extensions: { code: 'NOT_FOUND' },
  });
}

export function isUniqueConstraintViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'
  );
}
