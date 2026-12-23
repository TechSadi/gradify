import { GetObjectCommand, PutObjectCommand, type S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { type ImportContentType, PRESIGN_GET_TTL_S, PRESIGN_PUT_TTL_S } from '@gradify/shared';

export interface PresignedPut {
  url: string;
  /** The browser must send exactly these with the PUT: both are part of the signature. */
  headers: { 'Content-Type': ImportContentType; 'Content-Length': string };
  expiresAt: Date;
}

// Signed, and kept as headers rather than moved into the query string, so B2 refuses a PUT with
// another type or size (docs/SECURITY.md › File uploads).
const SIGNED_HEADERS = new Set(['content-type', 'content-length']);

/** A 5-minute upload URL for one object of one type and size. */
export async function presignPut(
  client: S3Client,
  bucket: string,
  key: string,
  contentType: ImportContentType,
  size: number,
  now: Date = new Date(),
): Promise<PresignedPut> {
  const command = new PutObjectCommand({
    Bucket: bucket,
    Key: key,
    ContentType: contentType,
    ContentLength: size,
  });
  const url = await getSignedUrl(client, command, {
    expiresIn: PRESIGN_PUT_TTL_S,
    signingDate: now,
    signableHeaders: SIGNED_HEADERS,
    unhoistableHeaders: SIGNED_HEADERS,
  });
  return {
    url,
    headers: { 'Content-Type': contentType, 'Content-Length': String(size) },
    expiresAt: new Date(now.getTime() + PRESIGN_PUT_TTL_S * 1000),
  };
}

export interface PresignGetOptions {
  /** The name the browser saves the file as. */
  attachmentName?: string;
  /**
   * `Content-Disposition: inline`, only for the PNG page images the server rendered itself, so an
   * `<img>` can show them. Uploaded files stay attachments.
   */
  inline?: boolean;
}

/**
 * A 10-minute download URL. An attachment unless `inline`, so an uploaded file never opens on
 * our origin's behalf.
 */
export function presignGet(
  client: S3Client,
  bucket: string,
  key: string,
  { attachmentName, inline = false }: PresignGetOptions = {},
  now: Date = new Date(),
): Promise<string> {
  const command = new GetObjectCommand({
    Bucket: bucket,
    Key: key,
    ResponseContentDisposition: inline ? 'inline' : contentDisposition(attachmentName),
  });
  return getSignedUrl(client, command, { expiresIn: PRESIGN_GET_TTL_S, signingDate: now });
}

/** RFC 6266: an ASCII fallback name plus the exact name in UTF-8. */
export function contentDisposition(name: string | undefined): string {
  if (!name) return 'attachment';
  const ascii = name.replace(/[^\x20-\x7e]|["\\]/g, '_');
  const encoded = encodeURIComponent(name).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}
