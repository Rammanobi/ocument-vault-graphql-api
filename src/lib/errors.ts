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
