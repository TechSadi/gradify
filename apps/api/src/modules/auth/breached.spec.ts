import { AppError } from '../../common/errors/appError';
import { BreachedPasswords } from './breached';

describe('BreachedPasswords', () => {
  const breached = new BreachedPasswords();

  it('knows the bundled list, ignoring case', () => {
    expect(breached.has('1234567890')).toBe(true);
    expect(breached.has('qwertyuiop')).toBe(true);
    expect(breached.has('QwErTyUiOp')).toBe(true);
    // Starts with "#" but is an entry, not a comment.
    expect(breached.has('#1princess')).toBe(true);
  });

  it('does not treat the header as passwords', () => {
    expect(breached.has('# Breached passwords, 10 to 128 characters long')).toBe(false);
    expect(breached.size).toBeGreaterThan(9_000);
  });

  it('lets an uncommon password through', () => {
    expect(breached.has('violet tractor 42 umbrella')).toBe(false);
    expect(() => breached.assertNotBreached('violet tractor 42 umbrella')).not.toThrow();
  });

  it('refuses a common password as a validation error on the password field', () => {
    let error: unknown;
    try {
      breached.assertNotBreached('Password12');
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({
      code: 'VALIDATION_ERROR',
      status: 400,
      details: [{ path: 'password', message: expect.stringContaining('too common') }],
    });
  });

  it('reads a list with comments and Windows line endings', () => {
    const custom = new BreachedPasswords('# a comment\r\nhunter2hunter2\r\n\r\n');

    expect(custom.has('hunter2hunter2')).toBe(true);
    expect(custom.size).toBe(1);
  });
});
