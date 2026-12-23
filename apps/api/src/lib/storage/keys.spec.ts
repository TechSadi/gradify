import {
  avatarKey,
  importJobPrefix,
  importOriginalKey,
  importPageKey,
  importUserPrefix,
  parseImportKey,
  userPrefixes,
} from './keys';

const USER = '0192f0c4-5b7e-7c3a-9d1e-2f4a6b8c0d1e';
const UPLOAD = '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';

describe('storage keys', () => {
  it('puts every file of a teacher under their own prefixes', () => {
    expect(importOriginalKey(USER, UPLOAD, 'pdf')).toBe(`imports/${USER}/${UPLOAD}/original.pdf`);
    expect(importPageKey(USER, UPLOAD, 3)).toBe(`imports/${USER}/${UPLOAD}/pages/3.png`);
    expect(avatarKey(USER, UPLOAD)).toBe(`avatars/${USER}/${UPLOAD}.webp`);
    expect(importJobPrefix(USER, UPLOAD)).toBe(`imports/${USER}/${UPLOAD}/`);
    expect(importUserPrefix(USER)).toBe(`imports/${USER}/`);
    expect(() => importJobPrefix(USER, '')).toThrow();
    expect(userPrefixes(USER)).toEqual([`imports/${USER}/`, `avatars/${USER}/`]);
  });

  it('refuses ids that are not uuids, so a key can never leave its prefix', () => {
    expect(() => importOriginalKey('../x', UPLOAD, 'pdf')).toThrow();
    expect(() => importOriginalKey(USER, 'a/b', 'docx')).toThrow();
    expect(() => importPageKey(USER, UPLOAD, 0)).toThrow();
    expect(() => importPageKey(USER, UPLOAD, 1.5)).toThrow();
    expect(() => userPrefixes('')).toThrow();
  });

  it('parses an original key back into its parts', () => {
    expect(parseImportKey(`imports/${USER}/${UPLOAD}/original.docx`)).toEqual({
      userId: USER,
      uploadId: UPLOAD,
      extension: 'docx',
      contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });
  });

  it.each([
    `imports/${USER}/${UPLOAD}/original.exe`,
    `imports/${USER}/${UPLOAD}/pages/1.png`,
    `imports/${USER}/../${UPLOAD}/original.pdf`,
    `avatars/${USER}/${UPLOAD}.webp`,
    `imports/${USER.toUpperCase()}/${UPLOAD}/original.pdf`,
    ` imports/${USER}/${UPLOAD}/original.pdf`,
    '',
  ])('does not parse %j', (key) => {
    expect(parseImportKey(key)).toBeNull();
  });
});
