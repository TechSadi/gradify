import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import type { ImportContentType } from '@gradify/shared';
import { contentDisposition, type PresignGetOptions } from '../../src/lib/storage/presign';
import {
  type ListedObject,
  type ObjectInfo,
  type PresignedPut,
  type StorageService,
  StorageTooLargeError,
} from '../../src/lib/storage/storage.service';

interface Version {
  versionId: string;
  /** Null for a delete marker: what a plain S3 delete leaves on B2. */
  body: Buffer | null;
  contentType: string | undefined;
}

/**
 * An in-memory uploads bucket that keeps versions like B2 does. Inject it with
 * `createTestApp(db, { overrides: [{ provide: STORAGE_TOKEN, useValue: fake }] })`.
 */
export class FakeStorage implements StorageService {
  readonly configured = true;
  private readonly objects = new Map<string, Version[]>();

  /** Stores a new version, as the browser's presigned PUT would. */
  put(key: string, body: Buffer | string, contentType?: string): void {
    const list = this.objects.get(key) ?? [];
    list.push({ versionId: randomUUID(), body: Buffer.from(body), contentType });
    this.objects.set(key, list);
  }

  /** Hides the key behind a delete marker, like a plain delete on B2. */
  hide(key: string): void {
    const list = this.objects.get(key) ?? [];
    list.push({ versionId: randomUUID(), body: null, contentType: undefined });
    this.objects.set(key, list);
  }

  /** How many versions (delete markers included) the key still has. */
  versionCount(key: string): number {
    return this.objects.get(key)?.length ?? 0;
  }

  /** Keys that still have any version, optionally under a prefix. */
  keys(prefix = ''): string[] {
    return [...this.objects.keys()].filter((key) => key.startsWith(prefix));
  }

  async presignPut(
    key: string,
    contentType: ImportContentType,
    size: number,
  ): Promise<PresignedPut> {
    const url = new URL(`https://storage.test/uploads/${key}`);
    url.searchParams.set('X-Amz-Expires', '300');
    url.searchParams.set('X-Amz-SignedHeaders', 'content-length;content-type;host');
    return {
      url: url.href,
      headers: { 'Content-Type': contentType, 'Content-Length': String(size) },
      expiresAt: new Date(Date.now() + 300_000),
    };
  }

  /** Uploads by the server itself (StorageService.upload), in order. */
  readonly uploads: { key: string; contentType: string }[] = [];

  async presignGet(key: string, options: PresignGetOptions = {}): Promise<string> {
    const url = new URL(`https://storage.test/uploads/${key}`);
    url.searchParams.set('X-Amz-Expires', '600');
    url.searchParams.set(
      'response-content-disposition',
      options.inline ? 'inline' : contentDisposition(options.attachmentName),
    );
    return url.href;
  }

  async upload(key: string, body: Buffer, contentType: string): Promise<void> {
    this.uploads.push({ key, contentType });
    this.put(key, body, contentType);
  }

  async list(prefix: string): Promise<ListedObject[]> {
    return this.keys(prefix).flatMap((key) => {
      const latest = this.latest(key);
      return latest ? [{ key, size: latest.body.length }] : [];
    });
  }

  async head(key: string): Promise<ObjectInfo | null> {
    const latest = this.latest(key);
    return latest ? { size: latest.body.length, contentType: latest.contentType } : null;
  }

  async download(key: string, destPath: string, maxBytes: number): Promise<void> {
    const latest = this.latest(key);
    if (!latest) throw Object.assign(new Error('NoSuchKey'), { name: 'NoSuchKey' });
    if (latest.body.length > maxBytes) throw new StorageTooLargeError();
    await writeFile(destPath, latest.body);
  }

  async deleteAllVersions(key: string): Promise<void> {
    this.objects.delete(key);
  }

  async deletePrefixAllVersions(prefix: string): Promise<number> {
    let count = 0;
    for (const key of this.keys(prefix)) {
      count += this.versionCount(key);
      this.objects.delete(key);
    }
    return count;
  }

  private latest(key: string): { body: Buffer; contentType: string | undefined } | null {
    const latest = this.objects.get(key)?.at(-1);
    return latest?.body ? { body: latest.body, contentType: latest.contentType } : null;
  }
}
