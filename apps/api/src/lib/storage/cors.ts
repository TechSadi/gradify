import { type CORSRule, PutBucketCorsCommand, type S3Client } from '@aws-sdk/client-s3';
import type { StorageConfig } from './client';

// The CORS rule on the uploads bucket that lets the browser PUT a file straight to B2
// (docs/ARCHITECTURE.md › File storage). Set by `pnpm storage:cors` (scripts/storage-cors.ts).

const LOCAL_ORIGIN = 'http://localhost:3000';
const MAX_AGE_SECONDS = 3_600;
// Browsers set Content-Length themselves and never ask for it in a preflight.
const ALLOWED_HEADERS = ['content-type'];
const EXPOSE_HEADERS = ['ETag'];

/** The app, plus local development. */
export function uploadOrigins(appOrigin: string): string[] {
  return [...new Set([appOrigin, LOCAL_ORIGIN])];
}

export function s3CorsRules(origins: string[]): CORSRule[] {
  return [
    {
      ID: 'gradify-uploads-put',
      AllowedMethods: ['PUT'],
      AllowedOrigins: origins,
      AllowedHeaders: ALLOWED_HEADERS,
      ExposeHeaders: EXPOSE_HEADERS,
      MaxAgeSeconds: MAX_AGE_SECONDS,
    },
  ];
}

/** The same rule in B2's native format; `s3_put` covers presigned S3 PUTs. */
export function b2CorsRules(origins: string[]) {
  return [
    {
      corsRuleName: 'gradifyUploadsPut',
      allowedOrigins: origins,
      allowedOperations: ['s3_put'],
      allowedHeaders: ALLOWED_HEADERS,
      exposeHeaders: EXPOSE_HEADERS,
      maxAgeSeconds: MAX_AGE_SECONDS,
    },
  ];
}

export interface CorsDeps {
  client: S3Client;
  fetch: typeof fetch;
}

// What an S3 endpoint answers for an operation it doesn't have.
const UNSUPPORTED = new Set(['NotImplemented', 'NotSupported', 'UnsupportedOperation']);

/**
 * Sets the rule with S3 PutBucketCors, or with B2's native API where B2 doesn't support that.
 * Returns which one worked.
 */
export async function applyUploadCors(
  config: StorageConfig,
  origins: string[],
  deps: CorsDeps,
): Promise<'s3' | 'b2'> {
  try {
    await deps.client.send(
      new PutBucketCorsCommand({
        Bucket: config.bucket,
        CORSConfiguration: { CORSRules: s3CorsRules(origins) },
      }),
    );
    return 's3';
  } catch (error) {
    const e = error as { name?: string; $metadata?: { httpStatusCode?: number } };
    if (!UNSUPPORTED.has(e?.name ?? '') && e?.$metadata?.httpStatusCode !== 501) throw error;
  }
  await applyWithB2Api(config, origins, deps.fetch);
  return 'b2';
}

interface B2Authorization {
  accountId: string;
  apiUrl: string;
  authorizationToken: string;
  allowed?: { capabilities?: string[] };
}

async function applyWithB2Api(
  config: StorageConfig,
  origins: string[],
  fetchFn: typeof fetch,
): Promise<void> {
  const basic = Buffer.from(`${config.accessKeyId}:${config.secretAccessKey}`).toString('base64');
  const auth = await b2Call<B2Authorization>(
    fetchFn,
    'https://api.backblazeb2.com/b2api/v2/b2_authorize_account',
    { headers: { Authorization: `Basic ${basic}` } },
  );
  const capabilities = auth.allowed?.capabilities ?? [];
  if (!capabilities.includes('writeBuckets')) {
    throw new Error(
      'This application key cannot change bucket settings (it lacks the writeBuckets capability). ' +
        'Run the script with a key that has writeBuckets and listBuckets, or set the CORS rule ' +
        'in the B2 web console (Buckets › Bucket settings › CORS rules).',
    );
  }

  const call = <T>(name: string, body: object) =>
    b2Call<T>(fetchFn, `${auth.apiUrl}/b2api/v2/${name}`, {
      method: 'POST',
      headers: { Authorization: auth.authorizationToken, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

  const { buckets } = await call<{ buckets: { bucketId: string; bucketName: string }[] }>(
    'b2_list_buckets',
    { accountId: auth.accountId, bucketName: config.bucket },
  );
  const bucket = buckets.find((item) => item.bucketName === config.bucket);
  if (!bucket) throw new Error(`No bucket named ${config.bucket} is visible to this key.`);

  await call('b2_update_bucket', {
    accountId: auth.accountId,
    bucketId: bucket.bucketId,
    corsRules: b2CorsRules(origins),
  });
}

async function b2Call<T>(fetchFn: typeof fetch, url: string, init: RequestInit): Promise<T> {
  const res = await fetchFn(url, init);
  const body = (await res.json().catch(() => ({}))) as T & { code?: string; message?: string };
  if (!res.ok) {
    throw new Error(
      `B2 refused ${new URL(url).pathname}: ${body.code ?? res.status} ${body.message ?? ''}`.trim(),
    );
  }
  return body;
}
