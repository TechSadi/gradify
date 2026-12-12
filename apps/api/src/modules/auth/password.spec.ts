import { PasswordService } from './password';

describe('PasswordService', () => {
  const passwords = new PasswordService();

  it('hashes with Argon2id and the parameters in ARCHITECTURE.md', async () => {
    const hash = await passwords.hash('correct horse battery');

    expect(hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(hash).not.toContain('correct horse battery');
  });

  it('salts every hash', async () => {
    const [first, second] = await Promise.all([
      passwords.hash('correct horse battery'),
      passwords.hash('correct horse battery'),
    ]);

    expect(first).not.toBe(second);
  });

  it('accepts the right password and refuses a wrong one', async () => {
    const hash = await passwords.hash('correct horse battery');

    expect(await passwords.verify(hash, 'correct horse battery')).toBe(true);
    expect(await passwords.verify(hash, 'correct horse batter')).toBe(false);
    expect(await passwords.verify(hash, 'Correct horse battery')).toBe(false);
  });

  it('treats a damaged hash as a wrong password', async () => {
    expect(await passwords.verify('not a hash', 'correct horse battery')).toBe(false);
  });

  it('does the same work when there is no hash to check, and fails', async () => {
    expect(await passwords.verifyDummy('correct horse battery')).toBe(false);
  });
});
