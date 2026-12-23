import { createS3Client, type StorageConfig } from './client';
import { presignGet, presignPut } from './presign';

const CONFIG: StorageConfig = {
  endpoint: 'https://s3.eu-central-003.backblazeb2.com',
  region: 'eu-central-003',
  accessKeyId: '003abc0000000000000000001',
  secretAccessKey: 'K003secretsecretsecretsecretsecr',
  bucket: 'gradify-uploads',
};
const KEY =
  'imports/0192f0c4-5b7e-7c3a-9d1e-2f4a6b8c0d1e/0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b/original.pdf';
const NOW = new Date('2026-12-22T10:00:00.000Z');

describe('presignPut', () => {
  const client = createS3Client(CONFIG);

  it('signs Content-Type and Content-Length, so the browser must send exactly that file', async () => {
    const put = await presignPut(client, CONFIG.bucket, KEY, 'application/pdf', 1_234_567, NOW);
    const url = new URL(put.url);

    expect(url.origin).toBe(CONFIG.endpoint);
    expect(url.pathname).toBe(`/${CONFIG.bucket}/${KEY}`);
    expect(url.searchParams.get('X-Amz-SignedHeaders')).toBe('content-length;content-type;host');
    expect(put.headers).toEqual({ 'Content-Type': 'application/pdf', 'Content-Length': '1234567' });
  });

  it('works for 5 minutes', async () => {
    const put = await presignPut(client, CONFIG.bucket, KEY, 'application/pdf', 10, NOW);
    const url = new URL(put.url);

    expect(url.searchParams.get('X-Amz-Expires')).toBe('300');
    expect(url.searchParams.get('X-Amz-Date')).toBe('20261222T100000Z');
    expect(put.expiresAt).toEqual(new Date('2026-12-22T10:05:00.000Z'));
  });

  it('asks for no checksum header, which a plain browser PUT does not send', async () => {
    const put = await presignPut(client, CONFIG.bucket, KEY, 'application/pdf', 10, NOW);
    const names = [...new URL(put.url).searchParams.keys()].map((name) => name.toLowerCase());

    expect(names.filter((name) => name.includes('checksum'))).toEqual([]);
    expect(names).not.toContain('content-type');
    expect(names).not.toContain('content-length');
  });
});

describe('presignGet', () => {
  const client = createS3Client(CONFIG);

  it('downloads as an attachment for 10 minutes', async () => {
    const url = new URL(
      await presignGet(
        client,
        CONFIG.bucket,
        KEY,
        { attachmentName: 'Biology “midterm”.pdf' },
        NOW,
      ),
    );

    expect(url.searchParams.get('X-Amz-Expires')).toBe('600');
    const disposition = url.searchParams.get('response-content-disposition') ?? '';
    expect(disposition).toMatch(
      /^attachment; filename="Biology _midterm_.pdf"; filename\*=UTF-8''/,
    );
    expect(disposition).toContain("filename*=UTF-8''Biology%20%E2%80%9Cmidterm%E2%80%9D.pdf");
  });

  it('is still an attachment without a name', async () => {
    const url = new URL(await presignGet(client, CONFIG.bucket, KEY, {}, NOW));

    expect(url.searchParams.get('response-content-disposition')).toBe('attachment');
  });

  it('opens inline when asked, for page images shown in an <img>', async () => {
    const url = new URL(await presignGet(client, CONFIG.bucket, KEY, { inline: true }, NOW));

    expect(url.searchParams.get('response-content-disposition')).toBe('inline');
    expect(url.searchParams.get('X-Amz-Expires')).toBe('600');
  });
});
