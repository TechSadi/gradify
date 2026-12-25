import { authedFetch } from './api';

/** Drops any folder part: the browser picks the folder, never the server. */
const baseName = (name: string) => name.split(/[\\/]/).pop()?.trim() ?? '';

/**
 * The file name in a Content-Disposition header: the UTF-8 `filename*` first, then the plain
 * `filename`, then `fallback` (such as "export.xlsx" or "export.pdf").
 */
export function filenameFromDisposition(header: string | null, fallback: string): string {
  if (!header) return fallback;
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
  return name || fallback;
}

/**
 * Downloads a file from /api as the signed-in teacher and saves it under the server's name,
 * or under `fallbackName` when the server sends none.
 * Throws ApiError (such as RATE_LIMITED, 429) or NetworkError, as api() does.
 */
export async function downloadFile(path: string, fallbackName: string): Promise<void> {
  const res = await authedFetch(path);
  const name = filenameFromDisposition(res.headers.get('Content-Disposition'), fallbackName);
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
