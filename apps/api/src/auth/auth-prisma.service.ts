import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';

/**
 * Prisma-Client NUR für Better Auth – ohne Mandanten-Filter.
 *
 * Better Auth muss Nutzer per E-Mail und Sessions per Token finden, bevor ein
 * Tenant bekannt ist. Darum darf dieser Client nicht im Fachcode landen:
 * - Er wird nur im AuthModule bereitgestellt und nicht exportiert
 *   (abgesichert durch auth-prisma.encapsulation.spec.ts).
 * - Import außerhalb von src/auth/ verbietet die Lint-Regel
 *   no-restricted-imports (.oxlintrc.json).
 * Fachcode nutzt TENANT_PRISMA (src/prisma/tenant-prisma.ts).
 */
@Injectable()
export class AuthPrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  constructor(config: ConfigService) {
    super({
      adapter: new PrismaPg({
        // Rolle helpdesk_auth: nur Auth-Tabellen, keine Fachtabellen.
        connectionString: config.getOrThrow<string>('AUTH_DATABASE_URL'),
      }),
    });
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
