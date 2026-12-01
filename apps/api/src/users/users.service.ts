import { Inject, Injectable } from '@nestjs/common';
import { TENANT_PRISMA, type TenantPrismaClient } from '../prisma/tenant-prisma';

@Injectable()
export class UsersService {
  constructor(@Inject(TENANT_PRISMA) private readonly prisma: TenantPrismaClient) {}

  /**
   * Nutzer der eigenen Firma. Bewusst OHNE where: Den Filter auf den
   * Tenant der Anfrage setzt die Tenant-Erweiterung.
   */
  list() {
    return this.prisma.user.findMany({
      select: { email: true, role: true },
      orderBy: { email: 'asc' },
    });
  }
}
