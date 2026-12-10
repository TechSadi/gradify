import { defineConfig } from 'prisma/config';
import { loadMigrationUrl } from './src/config/env';

// Used by the Prisma command line only. The app gets its connection from PrismaService.
const url = loadMigrationUrl();

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  // `prisma generate` works without a database, so a missing URL is not an error here.
  ...(url && { datasource: { url } }),
});
