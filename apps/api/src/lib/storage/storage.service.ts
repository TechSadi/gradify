import { createWriteStream } from 'node:fs';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectVersionsCommand,
  type ObjectIdentifier,
  PutObjectCommand,
  type S3Client,
} from '@aws-sdk/client-s3';
import type { ImportContentType } from '@gradify/shared';
import { AppError } from '../../common/errors/appError';
import { createS3Client, type StorageConfig } from './client';
import { type PresignedPut, type PresignGetOptions, presignGet, presignPut } from './presign';

export type { PresignedPut, PresignGetOptions } from './presign';

export interface ObjectInfo {
  size: number;
  contentType: string | undefined;
}

/**
 * The uploads bucket. B2 keeps every version of a key, and a plain delete only hides the file
 * behind a delete marker, so deletes here remove every version (CLAUDE.md).
 */
export interface StorageService {
  /** False when the S3_* variables are not set; every other method then throws a 503. */
  readonly configured: boolean;
  presignPut(key: string, contentType: ImportContentType, size: number): Promise<PresignedPut>;
  presignGet(key: string, options?: PresignGetOptions): Promise<string>;
  /** Null when there is no current version. */
  head(key: string): Promise<ObjectInfo | null>;
  /** Writes the object to `destPath`; throws StorageTooLargeError past `maxBytes`. */
  download(key: string, destPath: string, maxBytes: number): Promise<void>;
  /** Stores a file the server made itself (a rendered page image). Never a user's upload. */
  upload(key: string, body: Buffer, contentType: string): Promise<void>;
  deleteAllVersions(key: string): Promise<void>;
  /** Deletes every version and delete marker of every key under `prefix`; returns how many. */
  deletePrefixAllVersions(prefix: string): Promise<number>;
}

/** Injection token, so tests can use an in-memory store. */
export const STORAGE_TOKEN = Symbol('STORAGE');

export class StorageTooLargeError extends Error {
  constructor() {
    super('The object is larger than allowed');
    this.name = 'StorageTooLargeError';
  }
}

// DeleteObjects takes at most 1,000 keys.
const DELETE_BATCH = 1_000;

export class S3StorageService implements StorageService {
  private readonly client: S3Client | null;
  readonly configured: boolean;

  constructor(
    private readonly config: StorageConfig | null,
    client?: S3Client,
  ) {
    this.client = config ? (client ?? createS3Client(config)) : null;
    this.configured = config !== null;
  }

  async presignPut(
    key: string,
    contentType: ImportContentType,
    size: number,
  ): Promise<PresignedPut> {
    const { client, bucket } = this.ready();
    return presignPut(client, bucket, key, contentType, size);
  }

  async presignGet(key: string, options?: PresignGetOptions): Promise<string> {
    const { client, bucket } = this.ready();
    return presignGet(client, bucket, key, options);
  }

  async head(key: string): Promise<ObjectInfo | null> {
    const { client, bucket } = this.ready();
    try {
      const result = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
      return { size: result.ContentLength ?? 0, contentType: result.ContentType };
    } catch (error) {
      if (isNotFound(error)) return null;
      throw error;
    }
  }

  async download(key: string, destPath: string, maxBytes: number): Promise<void> {
    const { client, bucket } = this.ready();
    const result = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    const body = result.Body as NodeJS.ReadableStream | undefined;
    if (!body) throw new Error('The object has no body');
    let received = 0;
    const limit = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        received += chunk.length;
        done(received > maxBytes ? new StorageTooLargeError() : null, chunk);
      },
    });
    await pipeline(body, limit, createWriteStream(destPath, { mode: 0o600 }));
  }

  async upload(key: string, body: Buffer, contentType: string): Promise<void> {
    const { client, bucket } = this.ready();
    await client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
        ContentLength: body.length,
      }),
    );
  }

  async deleteAllVersions(key: string): Promise<void> {
    if (!key) throw new Error('A key is needed');
    await this.deleteVersions(key, (found) => found === key);
  }

  async deletePrefixAllVersions(prefix: string): Promise<number> {
    // An empty prefix would empty the whole bucket.
    if (!prefix.endsWith('/') || prefix.length < 2) {
      throw new Error('A prefix must be a folder, ending with /');
    }
    return this.deleteVersions(prefix, () => true);
  }

  private async deleteVersions(prefix: string, keep: (key: string) => boolean): Promise<number> {
    const { client, bucket } = this.ready();
    const found: ObjectIdentifier[] = [];
    let markers: { KeyMarker?: string | undefined; VersionIdMarker?: string | undefined } = {};
    for (;;) {
      const page = await client.send(
        new ListObjectVersionsCommand({ Bucket: bucket, Prefix: prefix, ...markers }),
      );
      for (const item of [...(page.Versions ?? []), ...(page.DeleteMarkers ?? [])]) {
        if (item.Key && item.VersionId && keep(item.Key)) {
          found.push({ Key: item.Key, VersionId: item.VersionId });
        }
      }
      if (!page.IsTruncated) break;
      markers = { KeyMarker: page.NextKeyMarker, VersionIdMarker: page.NextVersionIdMarker };
    }

    for (let start = 0; start < found.length; start += DELETE_BATCH) {
      const Objects = found.slice(start, start + DELETE_BATCH);
      const result = await client.send(
        new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects, Quiet: true } }),
      );
      if (result.Errors?.length) {
        throw new Error(`Storage could not delete ${result.Errors.length} object version(s)`);
      }
    }
    return found.length;
  }

  private ready(): { client: S3Client; bucket: string } {
    if (!this.client || !this.config) throw new AppError('STORAGE_UNAVAILABLE');
    return { client: this.client, bucket: this.config.bucket };
  }
}

function isNotFound(error: unknown): boolean {
  const e = error as { name?: string; $metadata?: { httpStatusCode?: number } };
  return e?.name === 'NotFound' || e?.name === 'NoSuchKey' || e?.$metadata?.httpStatusCode === 404;
}
