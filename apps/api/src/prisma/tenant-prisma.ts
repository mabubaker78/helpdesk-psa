import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';
import { tenantExtension } from '../tenant/tenant-extension';

/**
 * Der Prisma-Client für allen Fachcode (Controller, Services).
 * Jede Abfrage ist automatisch auf den Tenant der Anfrage beschränkt
 * (siehe tenant-extension.ts).
 *
 *   constructor(@Inject(TENANT_PRISMA) private readonly prisma: TenantPrismaClient) {}
 */
export const TENANT_PRISMA = Symbol('TENANT_PRISMA');

export function createTenantPrismaClient(connectionString: string) {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString }) }).$extends(
    tenantExtension,
  );
}

export type TenantPrismaClient = ReturnType<typeof createTenantPrismaClient>;
