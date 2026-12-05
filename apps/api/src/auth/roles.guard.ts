import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ALLOW_ANONYMOUS_KEY } from './allow-anonymous.decorator';
import type { Role } from './auth';
import type { AuthenticatedRequest } from './current-session.decorator';
import { ROLES_KEY } from './roles.decorator';

/**
 * Globaler Guard (registriert im AuthModule direkt NACH dem AuthGuard):
 * prüft @Roles(...) gegen die Rolle aus der Session.
 *
 * Die Rolle kommt ausschließlich aus request.authSession – die Session hat
 * der AuthGuard gerade über Better Auth aus der Datenbank geladen. Body,
 * Query und Header werden nie gelesen.
 *
 * Fail closed: Ist @Roles gesetzt, aber leer, fehlt die Session oder steht
 * @Roles zusammen mit @AllowAnonymous an einer Route, wird abgelehnt.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const targets = [context.getHandler(), context.getClass()];
    const roles = this.reflector.getAllAndOverride<Role[] | undefined>(
      ROLES_KEY,
      targets,
    );

    // Ohne @Roles: wie bisher, die Anmeldung hat der AuthGuard geprüft.
    if (roles === undefined) {
      return true;
    }

    // Widerspruch in der Konfiguration: lieber ablehnen als öffnen.
    if (
      this.reflector.getAllAndOverride<boolean>(ALLOW_ANONYMOUS_KEY, targets)
    ) {
      throw new ForbiddenException();
    }

    const role = context.switchToHttp().getRequest<AuthenticatedRequest>()
      .authSession?.user.role as Role | undefined;
    if (!role || !roles.includes(role)) {
      throw new ForbiddenException();
    }
    return true;
  }
}
