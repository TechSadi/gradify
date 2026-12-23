import { loadEnv } from '../src/config/env';
import { createS3Client, storageConfigFrom } from '../src/lib/storage/client';
import { applyUploadCors, uploadOrigins } from '../src/lib/storage/cors';

/**
 * `pnpm storage:cors`: lets the browser PUT files to the uploads bucket from APP_ORIGIN and
 * http://localhost:3000 (docs/ARCHITECTURE.md › File storage). Reads the S3_* values from the
 * environment or apps/api/.env, like the API does.
 */
async function main(): Promise<void> {
  const env = loadEnv();
  const config = storageConfigFrom(env);
  if (!config) {
    throw new Error(
      'Set S3_ENDPOINT, S3_REGION, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY and S3_BUCKET_UPLOADS first.',
    );
  }
  const origins = uploadOrigins(env.APP_ORIGIN);
  const used = await applyUploadCors(config, origins, { client: createS3Client(config), fetch });
  const how = used === 's3' ? 'S3 PutBucketCors' : 'the B2 native API';
  console.log(`CORS on ${config.bucket} now allows PUT from ${origins.join(' and ')} (${how}).`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
