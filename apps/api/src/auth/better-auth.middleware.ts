import type { NextFunction, Request, Response } from 'express';
import { toNodeHandler } from 'better-auth/node';
import { AUTH_BASE_PATH, CLIENT_IP_HEADER, type Auth } from './auth';

/**
 * Express-Middleware, die alle Anfragen unter /api/auth/* an Better Auth
 * weiterreicht. Muss VOR dem JSON-Body-Parser registriert werden, weil
 * Better Auth den Request-Body selbst liest.
 */
export function betterAuthMiddleware(auth: Auth) {
  const handler = toNodeHandler(auth);

  return (req: Request, res: Response, next: NextFunction) => {
    // originalUrl statt path: der volle Pfad inkl. /api/auth
    if (!req.originalUrl.startsWith(`${AUTH_BASE_PATH}/`)) {
      return next();
    }

    // Client-IP fürs Rate Limiting: req.ip berücksichtigt X-Forwarded-For nur
    // von vertrauenswürdigen Proxys ("trust proxy", siehe setup-app.ts).
    // Einen vom Client mitgeschickten x-client-ip-Header überschreiben wir.
    req.headers[CLIENT_IP_HEADER] = req.ip ?? '';

    void handler(req, res);
  };
}
