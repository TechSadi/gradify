import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import {
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  ListObjectVersionsCommand,
  PutObjectCommand,
  type S3Client,
} from '@aws-sdk/client-s3';
import { AppError } from '../../common/errors/appError';
import type { StorageConfig } from './client';
import { S3StorageService, StorageTooLargeError } from './storage.service';

const CONFIG: StorageConfig = {
  endpoint: 'https://s3.eu-central-003.backblazeb2.com',
  region: 'eu-central-003',
  accessKeyId: 'key-id',
  secretAccessKey: 'secret',
  bucket: 'gradify-uploads',
};

type Command = { input: Record<string, unknown>; constructor: { name: string } };

/** A client whose answers come from `respond`; every command it got is in `sent`. */
function fakeClient(respond: (command: Command) => unknown) {
  const sent: Command[] = [];
  const client = {
    send: jest.fn(async (command: Command) => {
      sent.push(command);
      return respond(command);
    }),
  };
  return { client: client as unknown as S3Client, sent };
}

const version = (Key: string, VersionId: string) => ({ Key, VersionId });

describe('S3StorageService', () => {
  describe('deletePrefixAllVersions', () => {
    it('deletes every version and delete marker under the prefix, page after page', async () => {
      const pages = [
        {
          IsTruncated: true,
          NextKeyMarker: 'imports/u/a',
          NextVersionIdMarker: 'v2',
          Versions: [version('imports/u/a', 'v1'), version('imports/u/a', 'v2')],
          DeleteMarkers: [version('imports/u/a', 'm1')],
        },
        { IsTruncated: false, Versions: [version('imports/u/b', 'v3')] },
      ];
      const { client, sent } = fakeClient((command) => {
        if (command instanceof ListObjectVersionsCommand) return pages.shift();
        return { Deleted: [] };
      });

      const count = await new S3StorageService(CONFIG, client).deletePrefixAllVersions(
        'imports/u/',
      );

      expect(count).toBe(4);
      const lists = sent.filter((command) => command instanceof ListObjectVersionsCommand);
      expect(lists.map((command) => command.input)).toEqual([
        { Bucket: CONFIG.bucket, Prefix: 'imports/u/' },
        {
          Bucket: CONFIG.bucket,
          Prefix: 'imports/u/',
          KeyMarker: 'imports/u/a',
          VersionIdMarker: 'v2',
        },
      ]);
      const deleted = sent
        .filter((command) => command instanceof DeleteObjectsCommand)
        .flatMap((command) => (command.input['Delete'] as { Objects: unknown[] }).Objects);
      expect(deleted).toEqual([
        { Key: 'imports/u/a', VersionId: 'v1' },
        { Key: 'imports/u/a', VersionId: 'v2' },
        { Key: 'imports/u/a', VersionId: 'm1' },
        { Key: 'imports/u/b', VersionId: 'v3' },
      ]);
    });

    it('deletes in batches of at most 1,000', async () => {
      const versions = Array.from({ length: 2_345 }, (_, i) => version(`imports/u/${i}`, `v${i}`));
      const { client, sent } = fakeClient((command) =>
        command instanceof ListObjectVersionsCommand ? { Versions: versions } : { Deleted: [] },
      );

      await new S3StorageService(CONFIG, client).deletePrefixAllVersions('imports/u/');

      const sizes = sent
        .filter((command) => command instanceof DeleteObjectsCommand)
        .map((command) => (command.input['Delete'] as { Objects: unknown[] }).Objects.length);
      expect(sizes).toEqual([1_000, 1_000, 345]);
    });

    it('fails when B2 could not delete a version', async () => {
      const { client } = fakeClient((command) =>
        command instanceof ListObjectVersionsCommand
          ? { Versions: [version('imports/u/a', 'v1')] }
          : { Errors: [{ Key: 'imports/u/a', VersionId: 'v1', Code: 'AccessDenied' }] },
      );

      await expect(
        new S3StorageService(CONFIG, client).deletePrefixAllVersions('imports/u/'),
      ).rejects.toThrow(/could not delete 1 object version/);
    });

    it('refuses an empty prefix, which would empty the bucket', async () => {
      const { client, sent } = fakeClient(() => ({}));

      await expect(
        new S3StorageService(CONFIG, client).deletePrefixAllVersions(''),
      ).rejects.toThrow();
      expect(sent).toEqual([]);
    });
  });

  describe('deleteAllVersions', () => {
    it('deletes only the versions of that exact key', async () => {
      const key = 'imports/u/j/original.pdf';
      const { client, sent } = fakeClient((command) =>
        command instanceof ListObjectVersionsCommand
          ? {
              Versions: [version(key, 'v1'), version(`${key}.bak`, 'v2')],
              DeleteMarkers: [version(key, 'm1')],
            }
          : { Deleted: [] },
      );

      await new S3StorageService(CONFIG, client).deleteAllVersions(key);

      const deletes = sent.filter((command) => command instanceof DeleteObjectsCommand);
      expect(deletes.map((command) => command.input['Delete'])).toEqual([
        {
          Objects: [
            { Key: key, VersionId: 'v1' },
            { Key: key, VersionId: 'm1' },
          ],
          Quiet: true,
        },
      ]);
    });
  });

  describe('list', () => {
    it('lists the current objects under the prefix with their sizes, page after page', async () => {
      const pages = [
        {
          IsTruncated: true,
          NextContinuationToken: 'next',
          Contents: [{ Key: 'imports/u/a', Size: 10 }],
        },
        { IsTruncated: false, Contents: [{ Key: 'imports/u/b', Size: 20 }, { Size: 5 }] },
      ];
      const { client, sent } = fakeClient(() => pages.shift());

      const found = await new S3StorageService(CONFIG, client).list('imports/u/');

      expect(found).toEqual([
        { key: 'imports/u/a', size: 10 },
        { key: 'imports/u/b', size: 20 },
      ]);
      expect(sent.every((command) => command instanceof ListObjectsV2Command)).toBe(true);
      expect(sent.map((command) => command.input)).toEqual([
        { Bucket: 'gradify-uploads', Prefix: 'imports/u/' },
        { Bucket: 'gradify-uploads', Prefix: 'imports/u/', ContinuationToken: 'next' },
      ]);
    });

    it('refuses a prefix that is not a folder', async () => {
      const { client } = fakeClient(() => ({}));
      await expect(new S3StorageService(CONFIG, client).list('')).rejects.toThrow();
    });
  });

  describe('head', () => {
    it('returns the size, or null when there is no object', async () => {
      const { client } = fakeClient((command) => {
        if (command.input['Key'] === 'there') {
          return { ContentLength: 42, ContentType: 'application/pdf' };
        }
        throw Object.assign(new Error('NotFound'), {
          name: 'NotFound',
          $metadata: { httpStatusCode: 404 },
        });
      });
      const storage = new S3StorageService(CONFIG, client);

      expect(await storage.head('there')).toEqual({ size: 42, contentType: 'application/pdf' });
      expect(await storage.head('missing')).toBeNull();
      expect((client.send as jest.Mock).mock.calls[0][0]).toBeInstanceOf(HeadObjectCommand);
    });
  });

  describe('download', () => {
    let dir: string;
    beforeEach(async () => {
      dir = await mkdtemp(join(tmpdir(), 'storage-spec-'));
    });
    afterEach(() => rm(dir, { recursive: true, force: true }));

    it('writes the object to a file', async () => {
      const { client } = fakeClient((command) => {
        expect(command).toBeInstanceOf(GetObjectCommand);
        return { Body: Readable.from([Buffer.from('%PDF-'), Buffer.from('1.7')]) };
      });

      await new S3StorageService(CONFIG, client).download('k', join(dir, 'f'), 100);

      expect(await readFile(join(dir, 'f'), 'utf8')).toBe('%PDF-1.7');
    });

    it('stops at the byte limit, in case the object changed since HEAD', async () => {
      const { client } = fakeClient(() => ({
        Body: Readable.from([Buffer.alloc(60), Buffer.alloc(60)]),
      }));

      await expect(
        new S3StorageService(CONFIG, client).download('k', join(dir, 'f'), 100),
      ).rejects.toBeInstanceOf(StorageTooLargeError);
    });
  });

  describe('upload', () => {
    it('puts the bytes with their type and length', async () => {
      const { client, sent } = fakeClient(() => ({}));
      const body = Buffer.from('png bytes');

      await new S3StorageService(CONFIG, client).upload(
        'imports/u/j/pages/1.png',
        body,
        'image/png',
      );

      expect(sent).toHaveLength(1);
      expect(sent[0]).toBeInstanceOf(PutObjectCommand);
      expect(sent[0]?.input).toEqual({
        Bucket: 'gradify-uploads',
        Key: 'imports/u/j/pages/1.png',
        Body: body,
        ContentType: 'image/png',
        ContentLength: body.length,
      });
    });
  });

  it('answers STORAGE_UNAVAILABLE (503) when the S3 variables are not set', async () => {
    const storage = new S3StorageService(null);

    expect(storage.configured).toBe(false);
    const error = await storage.presignPut('k', 'application/pdf', 1).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ code: 'STORAGE_UNAVAILABLE', status: 503 });
    await expect(storage.deleteAllVersions('k')).rejects.toMatchObject({
      code: 'STORAGE_UNAVAILABLE',
    });
  });
});
