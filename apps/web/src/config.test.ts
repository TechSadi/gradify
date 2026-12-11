import { describe, expect, it } from 'vitest';
import { parseApiOrigin, parseConfig } from './config';

const valid = {
  NODE_ENV: 'development',
  NEXT_PUBLIC_APP_NAME: 'Gradify',
  NEXT_PUBLIC_APP_URL: 'http://localhost:3000',
  NEXT_PUBLIC_SOCKET_URL: 'http://localhost:4000',
  NEXT_PUBLIC_SENTRY_DSN: '',
};
const production = {
  ...valid,
  NODE_ENV: 'production',
  NEXT_PUBLIC_APP_URL: 'https://app.test',
  NEXT_PUBLIC_SOCKET_URL: 'https://api.test',
};

describe('parseConfig', () => {
  it('returns the public values', () => {
    expect(parseConfig(valid)).toEqual({
      APP_NAME: 'Gradify',
      APP_URL: 'http://localhost:3000',
      SOCKET_URL: 'http://localhost:4000',
      SENTRY_DSN: undefined,
      IS_PRODUCTION: false,
    });
  });

  it('trims the product name and treats a blank one as missing', () => {
    expect(parseConfig({ ...valid, NEXT_PUBLIC_APP_NAME: ' Gradify ' }).APP_NAME).toBe('Gradify');
    expect(() => parseConfig({ ...valid, NEXT_PUBLIC_APP_NAME: '  ' })).toThrow(
      /NEXT_PUBLIC_APP_NAME: is missing/,
    );
  });

  it('lists every problem by name and never shows a value', () => {
    const run = () =>
      parseConfig({
        ...valid,
        NEXT_PUBLIC_APP_NAME: undefined,
        NEXT_PUBLIC_APP_URL: 'javascript:secret',
        NEXT_PUBLIC_SENTRY_DSN: 'not-a-url-secret',
      });
    expect(run).toThrow(/NEXT_PUBLIC_APP_NAME/);
    expect(run).toThrow(/NEXT_PUBLIC_APP_URL/);
    expect(run).toThrow(/NEXT_PUBLIC_SENTRY_DSN/);
    expect(run).not.toThrow(/secret/);
  });

  it('refuses an address with a path, which would break links and the CSP', () => {
    expect(() =>
      parseConfig({ ...valid, NEXT_PUBLIC_SOCKET_URL: 'http://localhost:4000/x' }),
    ).toThrow(/NEXT_PUBLIC_SOCKET_URL: must be an origin only/);
  });

  it('needs https in production, except on localhost', () => {
    expect(parseConfig(production).IS_PRODUCTION).toBe(true);
    expect(() => parseConfig({ ...valid, NODE_ENV: 'production' })).not.toThrow();
    expect(() => parseConfig({ ...production, NEXT_PUBLIC_SOCKET_URL: 'http://api.test' })).toThrow(
      /NEXT_PUBLIC_SOCKET_URL: must start with https:\/\//,
    );
  });
});

describe('parseApiOrigin', () => {
  it('returns the origin', () => {
    expect(parseApiOrigin({ API_ORIGIN: 'http://localhost:4000' })).toBe('http://localhost:4000');
  });

  it('names the variable when it is missing or not an origin', () => {
    expect(() => parseApiOrigin({})).toThrow(/API_ORIGIN: is missing/);
    expect(() => parseApiOrigin({ API_ORIGIN: 'http://localhost:4000/api' })).toThrow(
      /API_ORIGIN: must be an origin only/,
    );
  });

  it('needs https in production, except on localhost', () => {
    expect(() => parseApiOrigin({ NODE_ENV: 'production', API_ORIGIN: 'http://api.test' })).toThrow(
      /API_ORIGIN: must start with https:\/\//,
    );
  });
});
