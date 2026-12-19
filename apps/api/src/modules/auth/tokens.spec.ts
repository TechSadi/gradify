import jwt from 'jsonwebtoken';
import { TokensService } from './tokens';

const SECRET = 's'.repeat(64);
const USER = { id: '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a5b', sessionVersion: 3 };

describe('TokensService', () => {
  const tokens = new TokensService({ JWT_SECRET: SECRET, ACCESS_TOKEN_TTL_SECONDS: 900 });

  afterEach(() => jest.useRealTimers());

  describe('access tokens', () => {
    it('carry the user id, the teacher type and the session version', () => {
      const token = tokens.signAccess(USER);
      const decoded = jwt.decode(token, { complete: true });

      expect(decoded?.header.alg).toBe('HS256');
      expect(decoded?.payload).toMatchObject({ sub: USER.id, typ: 'teacher', sv: 3 });
      expect(tokens.verifyAccess(token)).toEqual({ userId: USER.id, sessionVersion: 3 });
    });

    it('last ACCESS_TOKEN_TTL_SECONDS', () => {
      const payload = jwt.decode(tokens.signAccess(USER)) as { iat: number; exp: number };

      expect(payload.exp - payload.iat).toBe(900);
    });

    it('expire as TOKEN_EXPIRED', () => {
      jest.useFakeTimers({ now: new Date('2026-12-01T10:00:00Z') });
      const token = tokens.signAccess(USER);
      jest.setSystemTime(new Date('2026-12-01T10:15:01Z'));

      expect(() => tokens.verifyAccess(token)).toThrow(
        expect.objectContaining({ code: 'TOKEN_EXPIRED', status: 401 }),
      );
    });

    const unauthenticated = expect.objectContaining({ code: 'UNAUTHENTICATED', status: 401 });

    it('refuse another secret', () => {
      const other = new TokensService({
        JWT_SECRET: 'o'.repeat(64),
        ACCESS_TOKEN_TTL_SECONDS: 900,
      });

      expect(() => tokens.verifyAccess(other.signAccess(USER))).toThrow(unauthenticated);
    });

    it('refuse any algorithm but HS256', () => {
      const claims = { sub: USER.id, typ: 'teacher', sv: 3 };
      const hs512 = jwt.sign(claims, SECRET, { algorithm: 'HS512', expiresIn: 900 });

      expect(() => tokens.verifyAccess(hs512)).toThrow(unauthenticated);
      expect(() => tokens.verifyAccess(unsigned(claims))).toThrow(unauthenticated);
    });

    it('refuse student tokens and missing claims', () => {
      const sign = (claims: object) =>
        jwt.sign(claims, SECRET, { algorithm: 'HS256', expiresIn: 900 });

      for (const claims of [
        { sub: USER.id, typ: 'student', sid: 'x' },
        { sub: USER.id, sv: 3 },
        { typ: 'teacher', sv: 3 },
        { sub: USER.id, typ: 'teacher', sv: '3' },
        { sub: USER.id, typ: 'teacher', sv: -1 },
      ]) {
        expect(() => tokens.verifyAccess(sign(claims))).toThrow(unauthenticated);
      }
    });

    it('refuse a tampered payload', () => {
      const [header, , signature] = tokens.signAccess(USER).split('.');
      const payload = Buffer.from(
        JSON.stringify({ sub: USER.id, typ: 'teacher', sv: 4, exp: 9_999_999_999 }),
      ).toString('base64url');

      expect(() => tokens.verifyAccess(`${header}.${payload}.${signature}`)).toThrow(
        unauthenticated,
      );
    });

    it.each(['', 'garbage', 'a.b.c', 'Bearer x'])('refuse %j', (token) => {
      expect(() => tokens.verifyAccess(token)).toThrow(unauthenticated);
    });
  });

  describe('student access tokens', () => {
    const STUDENT = {
      participantId: '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a5c',
      sessionId: '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a5d',
      tokenHash: 'ab'.repeat(32),
    };
    const unauthenticated = expect.objectContaining({ code: 'UNAUTHENTICATED', status: 401 });
    const sign = (claims: object, options: jwt.SignOptions = {}) =>
      jwt.sign(claims, SECRET, { algorithm: 'HS256', expiresIn: 900, ...options });

    it('carry the participant, the session and the student type', () => {
      const token = tokens.signStudent(STUDENT);
      const decoded = jwt.decode(token, { complete: true });

      expect(decoded?.header.alg).toBe('HS256');
      expect(decoded?.payload).toMatchObject({
        sub: STUDENT.participantId,
        sid: STUDENT.sessionId,
        typ: 'student',
      });
      expect(tokens.verifyStudent(token)).toEqual({
        participantId: STUDENT.participantId,
        sessionId: STUDENT.sessionId,
        binding: tokens.bindingOf(STUDENT.tokenHash),
      });
    });

    it('last ACCESS_TOKEN_TTL_SECONDS and expire as TOKEN_EXPIRED', () => {
      const payload = jwt.decode(tokens.signStudent(STUDENT)) as { iat: number; exp: number };
      expect(payload.exp - payload.iat).toBe(900);

      jest.useFakeTimers({ now: new Date('2026-12-01T10:00:00Z') });
      const token = tokens.signStudent(STUDENT);
      jest.setSystemTime(new Date('2026-12-01T10:15:01Z'));

      expect(() => tokens.verifyStudent(token)).toThrow(
        expect.objectContaining({ code: 'TOKEN_EXPIRED', status: 401 }),
      );
    });

    it('are refused as teacher tokens, and teacher tokens as student tokens', () => {
      expect(() => tokens.verifyAccess(tokens.signStudent(STUDENT))).toThrow(unauthenticated);
      expect(() => tokens.verifyStudent(tokens.signAccess(USER))).toThrow(unauthenticated);
    });

    it('refuse another algorithm, "none" and missing claims', () => {
      const claims = { sub: STUDENT.participantId, sid: STUDENT.sessionId, typ: 'student' };
      expect(() => tokens.verifyStudent(sign(claims, { algorithm: 'HS512' }))).toThrow(
        unauthenticated,
      );
      expect(() => tokens.verifyStudent(unsigned(claims))).toThrow(unauthenticated);
      for (const bad of [
        { ...claims, ph: undefined },
        { sub: STUDENT.participantId, typ: 'student', ph: 'x' },
        { sid: STUDENT.sessionId, typ: 'student', ph: 'x' },
        { ...claims, sid: 7, ph: 'x' },
      ]) {
        expect(() => tokens.verifyStudent(sign(bad))).toThrow(unauthenticated);
      }
    });
  });

  describe('refresh tokens', () => {
    it('are 32 random bytes in base64url, with a SHA-256 hash for the database', () => {
      const first = tokens.newRefreshToken();
      const second = tokens.newRefreshToken();

      expect(first.raw).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(Buffer.from(first.raw, 'base64url')).toHaveLength(32);
      expect(first.hash).toMatch(/^[0-9a-f]{64}$/);
      expect(first.hash).toBe(tokens.hashToken(first.raw));
      expect(first.raw).not.toBe(second.raw);
    });
  });

  describe('verifyAny', () => {
    const STUDENT = {
      participantId: '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a5c',
      sessionId: '0193b3c4-5d6e-7f80-8a9b-0c1d2e3f4a5d',
      tokenHash: 'ab'.repeat(32),
    };

    it('tells a teacher token from a student token', () => {
      expect(tokens.verifyAny(tokens.signAccess(USER))).toEqual({
        typ: 'teacher',
        userId: USER.id,
        sessionVersion: 3,
      });
      expect(tokens.verifyAny(tokens.signStudent(STUDENT))).toEqual({
        typ: 'student',
        participantId: STUDENT.participantId,
        sessionId: STUDENT.sessionId,
        binding: 'ab'.repeat(8),
      });
    });

    it('refuses another type, a bad signature and garbage', () => {
      const other = jwt.sign({ typ: 'refresh' }, SECRET, { subject: USER.id });
      const forged = jwt.sign({ typ: 'teacher', sv: 0 }, 'x'.repeat(64), { subject: USER.id });

      for (const token of [other, forged, 'not.a.token']) {
        expect(() => tokens.verifyAny(token)).toThrow(
          expect.objectContaining({ code: 'UNAUTHENTICATED' }),
        );
      }
    });

    it('says TOKEN_EXPIRED for an expired token of either type', () => {
      jest.useFakeTimers({ now: new Date('2026-12-01T10:00:00Z') });
      const teacher = tokens.signAccess(USER);
      const student = tokens.signStudent(STUDENT);
      jest.setSystemTime(new Date('2026-12-01T10:16:00Z'));

      for (const token of [teacher, student]) {
        expect(() => tokens.verifyAny(token)).toThrow(
          expect.objectContaining({ code: 'TOKEN_EXPIRED' }),
        );
      }
    });
  });
});

/** A token signed with "none". jsonwebtoken refuses to make one, so build it. */
function unsigned(claims: object): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const body = `${encode({ alg: 'none', typ: 'JWT' })}.${encode({ ...claims, exp: 9_999_999_999 })}`;
  return `${body}.`;
}
