import { createJoinCode } from './ids';

describe('createJoinCode', () => {
  it('keeps leading zeros', () => {
    expect(createJoinCode(() => 42)).toBe('000042');
  });

  it('skips codes that people try first', () => {
    const numbers = [0, 111_111, 123_456, 482_913];
    expect(createJoinCode(() => numbers.shift() ?? 0)).toBe('482913');
  });

  it('asks for a number below 1,000,000', () => {
    const random = jest.fn((_max: number) => 482_913);
    createJoinCode(random);
    expect(random).toHaveBeenCalledWith(1_000_000);
  });

  it('makes 6 digits by default', () => {
    expect(createJoinCode()).toMatch(/^\d{6}$/);
  });
});
