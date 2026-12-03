import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

/**
 * Swagger nur, wenn ausdrücklich eingeschaltet (SWAGGER_ENABLED=true) und
 * nie bei NODE_ENV=production – auch nicht, wenn die Variable dort gesetzt ist.
 * Standard: aus.
 */
export function isSwaggerEnabled(env: {
  SWAGGER_ENABLED?: string;
  NODE_ENV?: string;
}): boolean {
  return env.SWAGGER_ENABLED === 'true' && env.NODE_ENV !== 'production';
}

/**
 * Swagger-Doku unter /api/docs (JSON unter /api/docs-json).
 * Ob sie läuft, entscheidet main.ts mit isSwaggerEnabled(). Die Seite selbst
 * ist nicht durch den AuthGuard geschützt; die beschriebenen Endpunkte schon.
 * Erst nach configureApp() aufrufen (globaler Prefix /api).
 */
export function setupSwagger(app: INestApplication): void {
  const config = new DocumentBuilder()
    .setTitle('Helpdesk PSA API')
    .setDescription(
      'Eigene Endpunkte der API. Anmeldung über Better Auth (/api/auth/*), ' +
        'danach trägt das Session-Cookie die Identität.',
    )
    .setVersion('0.0.1')
    .addCookieAuth('better-auth.session_token')
    .build();
  SwaggerModule.setup('api/docs', app, () =>
    SwaggerModule.createDocument(app, config),
  );
}
