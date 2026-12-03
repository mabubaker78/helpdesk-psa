import { UnauthorizedException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Auth } from './auth';
import { AuthGuard } from './auth.guard';
import type { AuthenticatedRequest } from './current-session.decorator';
import {
  getTenantContext,
  runWithTenantContext,
  TenantContextError,
} from '../tenant/tenant-context';

describe('AuthGuard', () => {
  const getSession = jest.fn();
  const auth = { api: { getSession } } as unknown as Auth;
  const reflector = new Reflector();
  const guard = new AuthGuard(auth, reflector);

  function contextFor(request: Partial<AuthenticatedRequest>) {
    return {
      getHandler: () => function handler() {},
      getClass: () => class Controller {},
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;
  }

  beforeEach(() => jest.resetAllMocks());

  it('lässt Routen mit @AllowAnonymous() ohne Session-Prüfung durch', async () => {
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(true);

    await expect(guard.canActivate(contextFor({ headers: {} }))).resolves.toBe(true);
    expect(getSession).not.toHaveBeenCalled();
  });

  it('wirft 401, wenn keine Session existiert', async () => {
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(undefined);
    getSession.mockResolvedValue(null);

    await expect(guard.canActivate(contextFor({ headers: {} }))).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('hängt die Session an und legt tenantId/userId in den Request-Kontext', async () => {
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(undefined);
    const session = { user: { id: 'u1', role: 'EMPLOYEE', tenantId: 't1' }, session: {} };
    getSession.mockResolvedValue(session);
    const request: Partial<AuthenticatedRequest> = { headers: { cookie: 'x=y' } };

    await runWithTenantContext(async () => {
      await expect(guard.canActivate(contextFor(request))).resolves.toBe(true);
      expect(request.authSession).toBe(session);
      expect(getTenantContext()).toEqual({ tenantId: 't1', userId: 'u1' });
    });
  });

  it('wirft, wenn die Kontext-Middleware fehlt (fail closed)', async () => {
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(undefined);
    getSession.mockResolvedValue({ user: { id: 'u1', tenantId: 't1' }, session: {} });

    await expect(guard.canActivate(contextFor({ headers: {} }))).rejects.toBeInstanceOf(
      TenantContextError,
    );
  });

  it('anonyme Routen lassen den Kontext leer', async () => {
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(true);

    await runWithTenantContext(async () => {
      await guard.canActivate(contextFor({ headers: {} }));
      expect(getTenantContext()).toEqual({});
    });
  });
});
