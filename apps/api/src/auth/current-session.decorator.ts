import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import type { Auth } from './auth';

/** Session samt Nutzer, wie Better Auth sie liefert (inkl. role und tenantId). */
export type AuthSession = Auth['$Infer']['Session'];

/** Die Anfrage, nachdem der AuthGuard die Session angehängt hat. */
export interface AuthenticatedRequest extends Request {
  authSession?: AuthSession;
}

/**
 * Liefert die Session der aktuellen Anfrage:
 *   @Get() handler(@CurrentSession() session: AuthSession) { ... }
 * Nur in Routen ohne @AllowAnonymous() verwenden – dort ist sie garantiert gesetzt.
 */
export const CurrentSession = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthSession | undefined =>
    ctx.switchToHttp().getRequest<AuthenticatedRequest>().authSession,
);
