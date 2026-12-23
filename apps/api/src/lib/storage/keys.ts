import {
  IMPORT_CONTENT_TYPES,
  IMPORT_EXTENSIONS,
  type ImportContentType,
  type ImportExtension,
} from '@gradify/shared';

// Object keys in S3_BUCKET_UPLOADS (docs/ARCHITECTURE.md, File storage). The server makes every
// key from ids it generated; a user-supplied name never goes in one.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UUID_PART = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const ORIGINAL_KEY = new RegExp(`^imports/(${UUID_PART})/(${UUID_PART})/original\\.(pdf|docx)$`);

function id(value: string): string {
  if (!UUID.test(value)) throw new Error('A storage key needs lower-case uuids');
  return value;
}

/** The uploaded file of an import. `uploadId` becomes the job's id. */
export function importOriginalKey(
  userId: string,
  uploadId: string,
  extension: ImportExtension,
): string {
  return `imports/${id(userId)}/${id(uploadId)}/original.${extension}`;
}

/** A page image the worker renders for the review screen, cached next to the original. */
export function importPageKey(userId: string, jobId: string, page: number): string {
  if (!Number.isInteger(page) || page < 1) throw new Error('Pages start at 1');
  return `imports/${id(userId)}/${id(jobId)}/pages/${page}.png`;
}

/** Everything of one import job: its original and its cached page images. */
export function importJobPrefix(userId: string, jobId: string): string {
  return `imports/${id(userId)}/${id(jobId)}/`;
}

/** Where a teacher's import files are, for listing the uploads that never became a job. */
export function importUserPrefix(userId: string): string {
  return `imports/${id(userId)}/`;
}

export function avatarKey(userId: string, imageId: string): string {
  return `avatars/${id(userId)}/${id(imageId)}.webp`;
}

/** Every prefix that holds a teacher's files; account deletion empties them all. */
export function userPrefixes(userId: string): string[] {
  return [`imports/${id(userId)}/`, `avatars/${id(userId)}/`];
}

export interface ImportKeyParts {
  userId: string;
  uploadId: string;
  extension: ImportExtension;
  contentType: ImportContentType;
}

/** The parts of an import original's key, or null for anything else. */
export function parseImportKey(key: string): ImportKeyParts | null {
  const match = ORIGINAL_KEY.exec(key);
  if (!match) return null;
  const [, userId = '', uploadId = '', extension = ''] = match;
  const contentType = IMPORT_CONTENT_TYPES.find((type) => IMPORT_EXTENSIONS[type] === extension);
  if (!contentType) return null;
  return { userId, uploadId, extension: IMPORT_EXTENSIONS[contentType], contentType };
}
