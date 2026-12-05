import { ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Auth } from './auth/auth';
import { AUTH } from './auth/auth.constants';
import { betterAuthMiddleware } from './auth/better-auth.middleware';
import type { NextFunction, Request, Response } from 'express';
import { runWithTenantContext } from './tenant/tenant-context';

/**
 * Gemeinsame Einrichtung für main.ts und die e2e-Tests.
 * Die App muss mit { bodyParser: false } erstellt worden sein.
 */
export function configureApp(app: NestExpressApplication): void {
  // req.ip: X-Forwarded-For nur auswerten, wenn die Anfrage von einem Proxy
  // auf demselben Rechner kommt (lokal Vite, später Nginx).
  app.set('trust proxy', 'loopback');

  // 0. Jede Anfrage bekommt einen eigenen, leeren Tenant-Kontext.
  //    Der AuthGuard füllt ihn später aus der Session (siehe tenant-context.ts).
  app.use((_req: Request, _res: Response, next: NextFunction) =>
    runWithTenantContext(next),
  );

  // 1. Better Auth zuerst – es liest den Body selbst.
  app.use(betterAuthMiddleware(app.get<Auth>(AUTH)));

  // 2. Danach die Body-Parser für unsere eigenen Nest-Routen.
  app.useBodyParser('json');
  app.useBodyParser('urlencoded', { extended: true });

  // 3. Alle Nest-Routen unter /api (z. B. GET /api/me).
  app.setGlobalPrefix('api');

  // 4. Bodies gegen die DTOs prüfen. whitelist + forbidNonWhitelisted:
  //    Jedes Feld, das im DTO nicht vorkommt (z. B. tenantId), ergibt 400 –
  //    es wird nicht still entfernt und erreicht nie den Service.
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );
}
