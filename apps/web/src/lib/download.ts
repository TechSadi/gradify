import { authedFetch } from './api';

const FALLBACK = 'export.xlsx';

/** Drops any folder part: the browser picks the folder, never the server. */
const baseName = (name: string) => name.split(/[\\/]/).pop()?.trim() ?? '';

/**
 * The file name in a Content-Disposition header: the UTF-8 `filename*` first, then the plain
 * `filename`, then "export.xlsx".
 */
export function filenameFromDisposition(header: string | null): string {
  if (!header) return FALLBACK;
  const encoded = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/.exec(header)?.[1];
  if (encoded) {
    try {
      const name = baseName(decodeURIComponent(encoded.trim()));
      if (name) return name;
    } catch {
      // A broken escape: fall through to the plain name.
    }
  }
  const plain = /filename\s*=\s*(?:"([^"]*)"|([^;]+))/.exec(header);
  const name = baseName(plain?.[1] ?? plain?.[2] ?? '');
  return name || FALLBACK;
}

/**
 * Downloads a file from /api as the signed-in teacher and saves it under the server's name.
 * Throws ApiError (such as RATE_LIMITED, 429) or NetworkError, as api() does.
 */
export async function downloadFile(path: string): Promise<void> {
  const res = await authedFetch(path);
  const name = filenameFromDisposition(res.headers.get('Content-Disposition'));
  const url = URL.createObjectURL(await res.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.hidden = true;
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    // After the click has handed the file to the browser.
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}
