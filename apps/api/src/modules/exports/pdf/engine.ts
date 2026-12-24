// pdfmake 0.3 exports one shared instance (CommonJS). A namespace import would copy only its own
// properties and lose the methods on its prototype, so it is required as it is.
// eslint-disable-next-line @typescript-eslint/no-require-imports
import pdfmake = require('pdfmake');
import { create, type Font } from 'fontkit';
import { FONT } from './theme';
import notoBold from './fonts/NotoSans-Bold.ttf';
import notoMedium from './fonts/NotoSans-Medium.ttf';
import bold from './fonts/PlusJakartaSans-Bold.ttf';
import extraBold from './fonts/PlusJakartaSans-ExtraBold.ttf';
import medium from './fonts/PlusJakartaSans-Medium.ttf';

/** The wordmark's weight (800), as its own family: pdfmake knows only normal and bold. */
export const FONT_EXTRA_BOLD = `${FONT}ExtraBold`;

/**
 * Noto Sans (500, 700) for typed text that Plus Jakarta Sans can't draw: IPA letters such as
 * ɔ and Ɔ, Greek and Cyrillic. pdfmake has no fallback per glyph, so a whole text switches.
 * Scripts neither font has (CJK, Arabic, emoji) still print blank (docs/ARCHITECTURE.md, Exports).
 */
export const FONT_FALLBACK = 'NotoSans';

let primary: Font | undefined;

/**
 * The font family for a text someone typed: undefined keeps the report's font, or
 * FONT_FALLBACK when Plus Jakarta Sans lacks one of its characters. The three weights share
 * one character set, so the 500 file answers for all of them.
 */
export function fontFor(text: string): string | undefined {
  primary ??= create(Buffer.from(medium, 'base64')) as Font;
  for (const char of text) {
    if (/\s/.test(char)) continue;
    if (!primary.hasGlyphForCodePoint(char.codePointAt(0)!)) return FONT_FALLBACK;
  }
  return undefined;
}

/**
 * The fonts are bundled into the build as base64 (webpack asset/inline). pdfmake loads them
 * through this private URL scheme; every other URL and every local file is refused, so nothing
 * in a document can make the server fetch or read anything.
 */
const SCHEME = 'gradify-font';
const FILES = new Map<string, string>([
  [`${SCHEME}://medium`, medium],
  [`${SCHEME}://bold`, bold],
  [`${SCHEME}://extra-bold`, extraBold],
  [`${SCHEME}://noto-medium`, notoMedium],
  [`${SCHEME}://noto-bold`, notoBold],
]);

let ready = false;

/**
 * pdfmake with the report's fonts (Plus Jakarta Sans 500, 700, 800, Noto Sans 500, 700 as the
 * fallback) and no outside access.
 */
export function pdfEngine(): typeof pdfmake {
  if (ready) return pdfmake;
  pdfmake.unregisterUrlProtocol('http');
  pdfmake.unregisterUrlProtocol('https');
  pdfmake.registerUrlProtocol(SCHEME, async (url) => {
    const base64 = FILES.get(url);
    if (base64 === undefined) throw new Error(`Unknown PDF font: ${url}`);
    return { buffer: Buffer.from(base64, 'base64'), url };
  });
  pdfmake.setUrlAccessPolicy((url) => FILES.has(url));
  pdfmake.setLocalAccessPolicy(() => false);
  // Decoded once, then kept in pdfmake's shared virtual file system.
  pdfmake.setUrlResourceCaching(true);
  const medium500 = `${SCHEME}://medium`;
  const bold700 = `${SCHEME}://bold`;
  const extra800 = `${SCHEME}://extra-bold`;
  const notoMedium500 = `${SCHEME}://noto-medium`;
  const notoBold700 = `${SCHEME}://noto-bold`;
  pdfmake.setFonts({
    [FONT]: { normal: medium500, bold: bold700, italics: medium500, bolditalics: bold700 },
    [FONT_EXTRA_BOLD]: {
      normal: extra800,
      bold: extra800,
      italics: extra800,
      bolditalics: extra800,
    },
    [FONT_FALLBACK]: {
      normal: notoMedium500,
      bold: notoBold700,
      italics: notoMedium500,
      bolditalics: notoBold700,
    },
  });
  ready = true;
  return pdfmake;
}
