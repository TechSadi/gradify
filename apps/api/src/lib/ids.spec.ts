import { createJoinCode, uuidv7, uuidv7Time } from './ids';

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

describe('uuidv7', () => {
  const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

  it('is a version 7, RFC 9562 variant UUID', () => {
    for (let i = 0; i < 50; i++) expect(uuidv7()).toMatch(UUID_V7);
  });

  it('starts with the time in milliseconds, so ids sort by creation', () => {
    const now = Date.parse('2026-12-01T10:00:00.123Z');

    const id = uuidv7(now);

    expect(parseInt(id.replaceAll('-', '').slice(0, 12), 16)).toBe(now);
    expect(uuidv7(now) < uuidv7(now + 1)).toBe(true);
  });

  it('is random after the time', () => {
    const now = Date.now();
    expect(uuidv7(now)).not.toBe(uuidv7(now));
  });

  it('uses the random bytes it is given', () => {
    const id = uuidv7(0, Buffer.alloc(16, 0xff));

    expect(id).toBe('00000000-0000-7fff-bfff-ffffffffffff');
  });
});

describe('uuidv7Time', () => {
  it('reads back the milliseconds a UUIDv7 was made at', () => {
    const now = Date.UTC(2026, 11, 23, 10, 0, 0);
    expect(uuidv7Time(uuidv7(now))).toBe(now);
  });

  it('is null for anything but a UUIDv7', () => {
    expect(uuidv7Time('3f1c8a2e-9b4d-4e6f-8a1b-2c3d4e5f6a7b')).toBeNull();
    expect(uuidv7Time('not-a-uuid')).toBeNull();
  });
});
