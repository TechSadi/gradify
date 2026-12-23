import { S3Client } from '@aws-sdk/client-s3';
import type { Env } from '../../config/env';

/** Backblaze B2 through its S3-compatible API (CLAUDE.md, docs/ARCHITECTURE.md › File storage). */
export interface StorageConfig {
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
}

export type StorageEnv = Pick<
  Env,
  'S3_ENDPOINT' | 'S3_REGION' | 'S3_ACCESS_KEY_ID' | 'S3_SECRET_ACCESS_KEY' | 'S3_BUCKET_UPLOADS'
>;

/** Null when the S3_* variables are not set (allowed outside production: env.ts sets all or none). */
export function storageConfigFrom(env: StorageEnv): StorageConfig | null {
  const {
    S3_ENDPOINT: endpoint,
    S3_REGION: region,
    S3_ACCESS_KEY_ID: accessKeyId,
    S3_SECRET_ACCESS_KEY: secretAccessKey,
    S3_BUCKET_UPLOADS: bucket,
  } = env;
  if (!endpoint || !region || !accessKeyId || !secretAccessKey || !bucket) return null;
  return { endpoint, region, accessKeyId, secretAccessKey, bucket };
}

export function createS3Client(config: StorageConfig): S3Client {
  return new S3Client({
    endpoint: config.endpoint,
    region: config.region,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
    // Bucket in the path: works with any bucket name, and the CORS origin is the endpoint itself.
    forcePathStyle: true,
    // The SDK would otherwise add CRC32 checksums to uploads, which a presigned browser PUT
    // can't send and B2 doesn't need.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    maxAttempts: 3,
  });
}
