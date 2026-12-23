import { PutBucketCorsCommand, type S3Client } from '@aws-sdk/client-s3';
import type { StorageConfig } from './client';
import { applyUploadCors, b2CorsRules, s3CorsRules, uploadOrigins } from './cors';

const CONFIG: StorageConfig = {
  endpoint: 'https://s3.eu-central-003.backblazeb2.com',
  region: 'eu-central-003',
  accessKeyId: 'key-id',
  secretAccessKey: 'secret',
  bucket: 'gradify-uploads',
};
const ORIGINS = ['https://gradiffy.vercel.app', 'http://localhost:3000'];

const s3Client = (send: (command: unknown) => Promise<unknown>) =>
  ({ send: jest.fn(send) }) as unknown as S3Client & { send: jest.Mock };

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** B2's native API: authorize, list buckets, update bucket. */
function b2Fetch(capabilities = ['listBuckets', 'writeBuckets']) {
  return jest.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const path = new URL(url instanceof Request ? url.url : url).pathname;
    if (path.endsWith('/b2_authorize_account')) {
      return json({
        accountId: 'acc',
        apiUrl: 'https://api003.backblazeb2.com',
        authorizationToken: 'token',
        allowed: { capabilities },
      });
    }
    if (path.endsWith('/b2_list_buckets')) {
      return json({ buckets: [{ bucketId: 'bucket-id', bucketName: 'gradify-uploads' }] });
    }
    if (path.endsWith('/b2_update_bucket')) return json({ ...JSON.parse(String(init?.body)) });
    return json({ code: 'not_found' }, 404);
  });
}

describe('upload CORS', () => {
  it('allows the app and local development, once each', () => {
    expect(uploadOrigins('https://gradiffy.vercel.app')).toEqual(ORIGINS);
    expect(uploadOrigins('http://localhost:3000')).toEqual(['http://localhost:3000']);
  });

  it('allows only PUT with a Content-Type, and lets the browser read the ETag', () => {
    expect(s3CorsRules(ORIGINS)).toEqual([
      {
        ID: 'gradify-uploads-put',
        AllowedMethods: ['PUT'],
        AllowedOrigins: ORIGINS,
        AllowedHeaders: ['content-type'],
        ExposeHeaders: ['ETag'],
        MaxAgeSeconds: 3600,
      },
    ]);
    expect(b2CorsRules(ORIGINS)).toEqual([
      {
        corsRuleName: 'gradifyUploadsPut',
        allowedOrigins: ORIGINS,
        allowedOperations: ['s3_put'],
        allowedHeaders: ['content-type'],
        exposeHeaders: ['ETag'],
        maxAgeSeconds: 3600,
      },
    ]);
  });

  it('uses PutBucketCors when B2 accepts it', async () => {
    const client = s3Client(async () => ({}));
    const fetch = b2Fetch();

    expect(await applyUploadCors(CONFIG, ORIGINS, { client, fetch })).toBe('s3');

    const command = client.send.mock.calls[0]?.[0] as PutBucketCorsCommand;
    expect(command).toBeInstanceOf(PutBucketCorsCommand);
    expect(command.input).toEqual({
      Bucket: 'gradify-uploads',
      CORSConfiguration: { CORSRules: s3CorsRules(ORIGINS) },
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('falls back to the B2 API when PutBucketCors is not supported', async () => {
    const client = s3Client(async () => {
      throw Object.assign(new Error('not implemented'), {
        name: 'NotImplemented',
        $metadata: { httpStatusCode: 501 },
      });
    });
    const fetch = b2Fetch();

    expect(await applyUploadCors(CONFIG, ORIGINS, { client, fetch })).toBe('b2');

    const [authorize, list, update] = fetch.mock.calls;
    expect(String(authorize?.[0])).toBe(
      'https://api.backblazeb2.com/b2api/v2/b2_authorize_account',
    );
    expect(new Headers(authorize?.[1]?.headers).get('authorization')).toBe(
      `Basic ${Buffer.from('key-id:secret').toString('base64')}`,
    );
    expect(JSON.parse(String(list?.[1]?.body))).toEqual({
      accountId: 'acc',
      bucketName: 'gradify-uploads',
    });
    expect(String(update?.[0])).toBe('https://api003.backblazeb2.com/b2api/v2/b2_update_bucket');
    expect(new Headers(update?.[1]?.headers).get('authorization')).toBe('token');
    expect(JSON.parse(String(update?.[1]?.body))).toEqual({
      accountId: 'acc',
      bucketId: 'bucket-id',
      corsRules: b2CorsRules(ORIGINS),
    });
  });

  it('says clearly when the key cannot change bucket settings', async () => {
    const client = s3Client(async () => {
      throw Object.assign(new Error('nope'), { name: 'NotImplemented', $metadata: {} });
    });

    await expect(
      applyUploadCors(CONFIG, ORIGINS, { client, fetch: b2Fetch(['listBuckets', 'readFiles']) }),
    ).rejects.toThrow(/writeBuckets/);
  });

  it('passes on other S3 errors, such as a wrong key', async () => {
    const client = s3Client(async () => {
      throw Object.assign(new Error('bad key'), {
        name: 'InvalidAccessKeyId',
        $metadata: { httpStatusCode: 403 },
      });
    });
    const fetch = b2Fetch();

    await expect(applyUploadCors(CONFIG, ORIGINS, { client, fetch })).rejects.toThrow('bad key');
    expect(fetch).not.toHaveBeenCalled();
  });
});
