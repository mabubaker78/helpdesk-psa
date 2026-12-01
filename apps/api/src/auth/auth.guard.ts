import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { fromNodeHeaders } from 'better-auth/node';
import { ALLOW_ANONYMOUS_KEY } from './allow-anonymous.decorator';
import type { Auth } from './auth';
import { AUTH } from './auth.constants';
import type { AuthenticatedRequest } from './current-session.decorator';
import { setTenantContext } from '../tenant/tenant-context';

/**
 * Globaler Guard (registriert im AuthModule): Jede Nest-Route braucht eine
 * gültige Session, außer sie ist mit @AllowAnonymous() markiert.
 *
 * Die Better-Auth-Endpunkte selbst (/api/auth/*) laufen als Express-Middleware
 * vor Nest und sind von diesem Guard nicht betroffen.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    @Inject(AUTH) private readonly auth: Auth,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    // 1. Öffentliche Route? Metadaten an Methode oder Controller prüfen.
    const isAnonymousAllowed = this.reflector.getAllAndOverride<boolean>(
      ALLOW_ANONYMOUS_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (isAnonymousAllowed) {
      return true;
    }

    // 2. Better Auth liest das Session-Cookie aus den Headern und prüft es
    //    gegen die Tabelle Session (Signatur, Ablaufdatum).
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const session = await this.auth.api.getSession({
      headers: fromNodeHeaders(request.headers),
    });
    if (!session) {
      throw new UnauthorizedException();
    }

    // 3. Session an die Anfrage hängen, damit @CurrentSession() sie findet.
    request.authSession = session;

    // 4. Tenant und Nutzer in den Request-Kontext legen (Mandanten-Trennung).
    //    Die tenantId kommt nur aus der Session, nie aus Body, Query oder Header.
    setTenantContext(session.user.tenantId, session.user.id);
    return true;
  }
}
