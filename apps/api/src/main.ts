import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { configureApp } from './setup-app';
import { isSwaggerEnabled, setupSwagger } from './swagger';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    // Eigener Body-Parser erst nach Better Auth, siehe configureApp
    bodyParser: false,
  });
  configureApp(app);
  // Werte aus der Root-.env (ConfigModule), nicht nur aus der Shell.
  const config = app.get(ConfigService);
  if (
    isSwaggerEnabled({
      SWAGGER_ENABLED: config.get<string>('SWAGGER_ENABLED'),
      NODE_ENV: config.get<string>('NODE_ENV'),
    })
  ) {
    setupSwagger(app);
  }
  await app.listen(process.env.PORT ?? 3000);
}
void bootstrap();
