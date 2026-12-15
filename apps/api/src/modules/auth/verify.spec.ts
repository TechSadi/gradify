import { generateCode, hashCode, verificationKey } from './verify';

const KEY = verificationKey('s'.repeat(64));

describe('email code hashing', () => {
  it('is a keyed hash: the same code gives different hashes for different users', () => {
    expect(hashCode(KEY, 'user-a', '123456')).not.toBe(hashCode(KEY, 'user-b', '123456'));
  });

  it('is stable for one user and code', () => {
    expect(hashCode(KEY, 'user-a', '123456')).toBe(hashCode(KEY, 'user-a', '123456'));
    expect(hashCode(KEY, 'user-a', '123456')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('depends on the secret', () => {
    const other = verificationKey('t'.repeat(64));

    expect(hashCode(KEY, 'user-a', '123456')).not.toBe(hashCode(other, 'user-a', '123456'));
  });

  it('derives a key that is not the JWT secret itself', () => {
    expect(KEY.toString('utf8')).not.toContain('s'.repeat(32));
    expect(KEY).toHaveLength(32);
  });
});

describe('generateCode', () => {
  it('makes 6 digits, keeping leading zeros', () => {
    for (let i = 0; i < 200; i++) expect(generateCode()).toMatch(/^\d{6}$/);
  });
});
