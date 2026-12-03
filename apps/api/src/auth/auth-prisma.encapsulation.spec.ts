import { Global, Inject, Injectable, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { AUTH } from './auth.constants';
import { AuthModule } from './auth.module';
import { AuthPrismaService } from './auth-prisma.service';
import { TENANT_PRISMA } from '../prisma/tenant-prisma';

/**
 * Der ungefilterte AuthPrismaService darf außerhalb des AuthModule nicht
 * injizierbar sein – sonst könnte Fachcode die Mandanten-Trennung umgehen.
 */
describe('Kapselung von AuthPrismaService', () => {
  const config = ConfigModule.forRoot({
    isGlobal: true,
    ignoreEnvFile: true,
    load: [
      () => ({
        AUTH_DATABASE_URL: 'postgresql://nobody@127.0.0.1:1/none',
        BETTER_AUTH_SECRET: 'test-secret-mit-mindestens-32-zeichen-lang',
        BETTER_AUTH_URL: 'http://localhost:5173',
      }),
    ],
  });

  // Platzhalter für den Tenant-Client (braucht der MeController im AuthModule).
  @Global()
  @Module({ providers: [{ provide: TENANT_PRISMA, useValue: {} }], exports: [TENANT_PRISMA] })
  class TenantPrismaStubModule {}

  it('ein anderes Modul kann AuthPrismaService NICHT injizieren', async () => {
    @Injectable()
    class Fachservice {
      constructor(readonly prisma: AuthPrismaService) {}
    }
    @Module({ providers: [Fachservice] })
    class FachModule {}

    await expect(
      Test.createTestingModule({ imports: [config, TenantPrismaStubModule, AuthModule, FachModule] }).compile(),
    ).rejects.toThrow(/Fachservice.*AuthPrismaService|AuthPrismaService.*Fachservice/s);
  });

  it('Gegenkontrolle: das exportierte AUTH ist im selben Aufbau injizierbar', async () => {
    @Injectable()
    class Fachservice {
      constructor(@Inject(AUTH) readonly auth: unknown) {}
    }
    @Module({ providers: [Fachservice] })
    class FachModule {}

    const moduleRef = await Test.createTestingModule({
      imports: [config, TenantPrismaStubModule, AuthModule, FachModule],
    }).compile();

    expect(moduleRef.get(Fachservice).auth).toBeDefined();
    await moduleRef.close();
  });
});
