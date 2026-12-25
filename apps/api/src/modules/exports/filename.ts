import { dateIn } from './timezone';

const MAX_TITLE_LENGTH = 80;
const FALLBACK = 'exam';
/** Path and reserved characters, and control characters, never reach a filename. */
// eslint-disable-next-line no-control-regex
const UNSAFE = /[/\\:*?"<>|\u0000-\u001f\u007f-\u009f]/g;

function asciiTitle(title: string): string {
  const ascii = title
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[^A-Za-z0-9-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_TITLE_LENGTH)
    .replace(/-+$/, '');
  return ascii || FALLBACK;
}

function unicodeTitle(title: string): string {
  const clean = title.replace(UNSAFE, '').replace(/\s+/g, ' ').trim().replace(/^\.+/, '').trim();
  return [...clean].slice(0, MAX_TITLE_LENGTH).join('').trim() || FALLBACK;
}

/**
 * `<exam-title>-<YYYY-MM-DD>-results.<ext>` (docs/ARCHITECTURE.md, Exports), the date in the
 * teacher's zone. `ascii` is safe in any header; `unicode` keeps the title as written, without
 * path or control characters.
 */
export function exportFilename(
  title: string,
  date: Date,
  timeZone: string,
  ext: string,
): { ascii: string; unicode: string } {
  const suffix = `-${dateIn(date, timeZone)}-results.${ext}`;
  return { ascii: `${asciiTitle(title)}${suffix}`, unicode: `${unicodeTitle(title)}${suffix}` };
}

/** RFC 5987: encodeURIComponent leaves ' ( ) * ! which the header grammar doesn't allow. */
function encodeRfc5987(value: string): string {
  return encodeURIComponent(value).replace(
    /['()*!]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

/** An attachment with the ASCII name and, for browsers that read it, the UTF-8 one (RFC 6266). */
export function contentDisposition(asciiName: string, unicodeName: string): string {
  const ascii = asciiName.replace(/[^\x20-\x7e]|["\\]/g, '');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeRfc5987(unicodeName.replace(UNSAFE, ''))}`;
}
