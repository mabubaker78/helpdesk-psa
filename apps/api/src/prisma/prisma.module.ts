import { Global, Inject, Module, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createTenantPrismaClient, TENANT_PRISMA, type TenantPrismaClient } from './tenant-prisma';

/**
 * Stellt den Tenant-Client app-weit bereit (global).
 * Den ungefilterten Client für Better Auth gibt es nur im AuthModule.
 */
@Global()
@Module({
  providers: [
    {
      provide: TENANT_PRISMA,
      inject: [ConfigService],
      useFactory: async (config: ConfigService): Promise<TenantPrismaClient> => {
        // Rolle helpdesk_app: kein Superuser, RLS greift (Migration tenant_rls).
        const client = createTenantPrismaClient(config.getOrThrow<string>('APP_DATABASE_URL'));
        // Früh verbinden: Fehler in der Konfiguration fallen beim Start auf.
        await client.$connect();
        return client;
      },
    },
  ],
  exports: [TENANT_PRISMA],
})
export class PrismaModule implements OnModuleDestroy {
  constructor(@Inject(TENANT_PRISMA) private readonly prisma: TenantPrismaClient) {}

  async onModuleDestroy(): Promise<void> {
    await this.prisma.$disconnect();
  }
}
