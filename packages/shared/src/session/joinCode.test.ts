import { describe, expect, it } from 'vitest';
import { formatJoinCode, isAllowedJoinCode } from './joinCode';

describe('isAllowedJoinCode', () => {
  it.each(['482913', '000001', '012345', '112233', '654321'])('allows %s', (code) => {
    expect(isAllowedJoinCode(code)).toBe(true);
  });

  it.each(['000000', '111111', '999999', '123456', '12345', '1234567', '48291a', ''])(
    'refuses "%s"',
    (code) => {
      expect(isAllowedJoinCode(code)).toBe(false);
    },
  );
});

describe('formatJoinCode', () => {
  it('splits the code in two, as the mockups show it', () => {
    expect(formatJoinCode('482913')).toBe('482 913');
    expect(formatJoinCode('000042')).toBe('000 042');
  });
});
