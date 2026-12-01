import { Controller, Get, Inject } from '@nestjs/common';
import { TENANT_PRISMA, type TenantPrismaClient } from '../prisma/tenant-prisma';
import { CurrentSession, type AuthSession } from './current-session.decorator';

@Controller('me')
export class MeController {
  constructor(@Inject(TENANT_PRISMA) private readonly prisma: TenantPrismaClient) {}

  /** GET /api/me – angemeldeter Nutzer samt Tenant (geschützt durch den globalen Guard). */
  @Get()
  async me(@CurrentSession() session: AuthSession) {
    const { user } = session;
    // Die Tenant-Erweiterung prüft zusätzlich, dass id der eigene Tenant ist.
    const tenant = await this.prisma.tenant.findUniqueOrThrow({
      where: { id: user.tenantId },
      select: { id: true, name: true, slug: true },
    });

    return {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      tenant,
    };
  }
}
