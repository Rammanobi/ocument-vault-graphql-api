import { createYoga } from 'graphql-yoga';
import { createContext } from './context.js';
import { schema } from './schema.js';

const yoga = createYoga({
  schema,
  context: createContext,
});

const port = Number(process.env.PORT ?? 4000);

Bun.serve({
  fetch: (request) => yoga.fetch(request),
  port,
});

// eslint-disable-next-line no-console
console.log(`Document Vault GraphQL API ready at http://localhost:${port}/graphql`);
