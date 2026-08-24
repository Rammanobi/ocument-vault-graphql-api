import { collectionFieldResolvers, collectionMutations, collectionQueries } from './collection.js';
import { documentFieldResolvers, documentMutations, documentQueries } from './document.js';
import { DateTimeScalar } from './scalars.js';

export const resolvers = {
  DateTime: DateTimeScalar,
  Query: {
    ...collectionQueries,
    ...documentQueries,
  },
  Mutation: {
    ...collectionMutations,
    ...documentMutations,
  },
  Collection: collectionFieldResolvers,
  Document: documentFieldResolvers,
};
