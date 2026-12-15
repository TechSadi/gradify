import { PROXY_SECRET_HEADER } from '@gradify/shared';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AllowDirect } from '../decorators/allowDirect.decorator';
import { AppError } from '../errors/appError';
import { ProxyGuard } from './proxy.guard';

const SECRET = 's'.repeat(43);

class Routes {
  ordinary() {}

  @AllowDirect()
  health() {}
}

function check(secret: string | undefined, sent?: string | string[], route = 'ordinary') {
  const context = {
    getHandler: () => Routes.prototype[route as keyof Routes],
    getClass: () => Routes,
    switchToHttp: () => ({
      getRequest: () => ({ headers: sent === undefined ? {} : { [PROXY_SECRET_HEADER]: sent } }),
    }),
  } as unknown as ExecutionContext;
  return () => new ProxyGuard(new Reflector(), { PROXY_SECRET: secret }).canActivate(context);
}

describe('ProxyGuard', () => {
  it('lets a request from the web app through', () => {
    expect(check(SECRET, SECRET)()).toBe(true);
  });

  it.each([
    ['no secret', undefined],
    ['a wrong secret', 'x'.repeat(43)],
    ['a secret of another length', 'x'],
    ['the header twice', [SECRET, SECRET]],
  ])('refuses a direct request with %s', (_name, sent) => {
    expect(check(SECRET, sent)).toThrow(AppError);
  });

  it('leaves health checks open, since Render and uptime monitors call the API directly', () => {
    expect(check(SECRET, undefined, 'health')()).toBe(true);
  });

  it('is off without a secret, for local development', () => {
    expect(check(undefined)()).toBe(true);
  });
});
