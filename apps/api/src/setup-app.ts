import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Auth } from './auth/auth';
import { AUTH } from './auth/auth.constants';
import { betterAuthMiddleware } from './auth/better-auth.middleware';

/**
 * Gemeinsame Einrichtung für main.ts und die e2e-Tests.
 * Die App muss mit { bodyParser: false } erstellt worden sein.
 */
export function configureApp(app: NestExpressApplication): void {
  // req.ip: X-Forwarded-For nur auswerten, wenn die Anfrage von einem Proxy
  // auf demselben Rechner kommt (lokal Vite, später Nginx).
  app.set('trust proxy', 'loopback');

  // 1. Better Auth zuerst – es liest den Body selbst.
  app.use(betterAuthMiddleware(app.get<Auth>(AUTH)));

  // 2. Danach die Body-Parser für unsere eigenen Nest-Routen.
  app.useBodyParser('json');
  app.useBodyParser('urlencoded', { extended: true });

  // 3. Alle Nest-Routen unter /api (z. B. GET /api/me).
  app.setGlobalPrefix('api');
}
