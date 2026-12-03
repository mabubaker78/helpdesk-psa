import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

/**
 * Swagger-Doku unter /api/docs (JSON unter /api/docs-json).
 * Nur außerhalb der Produktion – main.ts entscheidet. Die Seite selbst ist
 * nicht durch den AuthGuard geschützt; die beschriebenen Endpunkte schon.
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
