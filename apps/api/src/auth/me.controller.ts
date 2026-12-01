import { Controller, Get } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CurrentSession, type AuthSession } from './current-session.decorator';

@Controller('me')
export class MeController {
  constructor(private readonly prisma: PrismaService) {}

  /** GET /api/me – angemeldeter Nutzer samt Tenant (geschützt durch den globalen Guard). */
  @Get()
  async me(@CurrentSession() session: AuthSession) {
    const { user } = session;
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
