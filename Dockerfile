# Document Vault API image
#
# NOTE: This image expects DATABASE_URL (and PORT, optional) to be supplied
# at runtime via environment variables / --env-file. It does NOT run
# database migrations on startup. Before (or alongside) starting this
# container, run migrations against the target database as a separate
# deploy-time step, e.g.:
#
#   bun run gendb   (bunx prisma generate && bunx prisma migrate deploy)
#
FROM oven/bun:1

WORKDIR /app

# Install dependencies first so this layer is cached unless deps change
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

# Copy the rest of the source
COPY src ./src
COPY prisma ./prisma
COPY tsconfig.json ./

# Generate the Prisma client at build time so it's baked into the image
RUN bunx prisma generate

EXPOSE 4000

CMD ["bun", "run", "src/index.ts"]
