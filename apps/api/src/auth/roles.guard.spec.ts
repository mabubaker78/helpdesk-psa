import {
  Controller,
  ForbiddenException,
  Get,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AllowAnonymous } from './allow-anonymous.decorator';
import type { AuthenticatedRequest } from './current-session.decorator';
import { Roles } from './roles.decorator';
import { RolesGuard } from './roles.guard';

// Echte Decorators an Test-Controllern – so prüft der Test auch die Metadaten.
@Controller()
class OhneRollen {
  @Get() offen() {}
}

@Controller()
@Roles('ADMIN')
class NurAdmin {
  @Get() admin() {}
  @Roles('ADMIN', 'TEAMLEAD') @Get() adminUndTeamlead() {}
}

@Controller()
class Fehlkonfiguriert {
  @Roles() @Get() leer() {}
  @AllowAnonymous() @Roles('ADMIN') @Get() anonymUndRolle() {}
}

describe('RolesGuard', () => {
  const guard = new RolesGuard(new Reflector());

  function contextFor(
    controller: new () => object,
    method: string,
    role?: string,
    request: Partial<AuthenticatedRequest> = {},
  ) {
    const session = role
      ? { user: { id: 'u1', tenantId: 't1', role } }
      : undefined;
    const req = { ...request, authSession: session } as AuthenticatedRequest;
    return {
      getHandler: () =>
        (controller.prototype as Record<string, unknown>)[method],
      getClass: () => controller,
      switchToHttp: () => ({ getRequest: () => req }),
    } as unknown as ExecutionContext;
  }

  it('ohne @Roles genügt die Anmeldung', () => {
    expect(guard.canActivate(contextFor(OhneRollen, 'offen', 'CUSTOMER'))).toBe(
      true,
    );
  });

  it('erlaubt eine passende Rolle', () => {
    expect(guard.canActivate(contextFor(NurAdmin, 'admin', 'ADMIN'))).toBe(
      true,
    );
  });

  it.each(['TEAMLEAD', 'EMPLOYEE', 'CUSTOMER'])(
    'lehnt %s an einer ADMIN-Route mit 403 ab',
    (role) => {
      expect(() =>
        guard.canActivate(contextFor(NurAdmin, 'admin', role)),
      ).toThrow(ForbiddenException);
    },
  );

  it('@Roles an der Methode hat Vorrang vor dem Controller', () => {
    expect(
      guard.canActivate(contextFor(NurAdmin, 'adminUndTeamlead', 'TEAMLEAD')),
    ).toBe(true);
    expect(() =>
      guard.canActivate(contextFor(NurAdmin, 'adminUndTeamlead', 'EMPLOYEE')),
    ).toThrow(ForbiddenException);
  });

  it('Rolle nur aus der Session – Body, Query und Header werden ignoriert', () => {
    const request = {
      body: { role: 'ADMIN' },
      query: { role: 'ADMIN' },
      headers: { 'x-role': 'ADMIN' },
    } as unknown as Partial<AuthenticatedRequest>;
    expect(() =>
      guard.canActivate(contextFor(NurAdmin, 'admin', 'EMPLOYEE', request)),
    ).toThrow(ForbiddenException);
  });

  describe('fail closed', () => {
    it('ohne Session: 403', () => {
      expect(() => guard.canActivate(contextFor(NurAdmin, 'admin'))).toThrow(
        ForbiddenException,
      );
    });

    it('leeres @Roles(): 403 für jede Rolle', () => {
      expect(() =>
        guard.canActivate(contextFor(Fehlkonfiguriert, 'leer', 'ADMIN')),
      ).toThrow(ForbiddenException);
    });

    it('@Roles zusammen mit @AllowAnonymous: 403', () => {
      expect(() =>
        guard.canActivate(
          contextFor(Fehlkonfiguriert, 'anonymUndRolle', 'ADMIN'),
        ),
      ).toThrow(ForbiddenException);
    });
  });
});
