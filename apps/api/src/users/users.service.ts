import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { CreatedUser, Invite, UserListItem } from '@helpdesk/shared';
import type { Role } from '../auth/auth';
import { UserProvisioningService } from '../auth/user-provisioning.service';
import { LAST_ADMIN_SQLSTATE, postgresErrorCode } from '../prisma/db-error';
import {
  TENANT_PRISMA,
  type TenantPrismaClient,
} from '../prisma/tenant-prisma';
import type { CreateUserDto, UpdateUserDto } from './users.dto';

/** Rollen, die Vorgesetzte sein dürfen. */
export const SUPERVISOR_ROLES: readonly Role[] = ['ADMIN', 'TEAMLEAD'];

/** Felder der Liste – nie ganze Zeilen zurückgeben. */
const LIST_SELECT = {
  id: true,
  name: true,
  email: true,
  role: true,
  supervisor: { select: { id: true, name: true } },
} as const;

export const MESSAGES = {
  noChange: 'Keine Änderung angegeben (role oder supervisorId).',
  notFound: 'Nutzer nicht gefunden.',
  selfDemotion: 'Sie können sich nicht selbst die Admin-Rolle entziehen.',
  lastAdmin: 'Die letzte Admin-Rolle einer Firma kann nicht entfernt werden.',
  hasReports:
    'Dieser Nutzer ist noch Vorgesetzter. Bitte erst seine Mitarbeiter neu zuordnen.',
  // Gleiche Meldung für "gibt es nicht" und "andere Firma": nichts verraten.
  supervisorNotFound: 'Vorgesetzter nicht gefunden.',
  supervisorRole: 'Vorgesetzter muss die Rolle ADMIN oder TEAMLEAD haben.',
  supervisorSelf: 'Ein Nutzer kann nicht sein eigener Vorgesetzter sein.',
} as const;

@Injectable()
export class UsersService {
  constructor(
    @Inject(TENANT_PRISMA) private readonly prisma: TenantPrismaClient,
    private readonly provisioning: UserProvisioningService,
  ) {}

  /**
   * Legt einen Nutzer in der Firma der Anfrage an und liefert einmalig den
   * Einladungslink. tenantId kommt aus dem Kontext (UserProvisioningService),
   * nie aus dem Body – die ValidationPipe lehnt sie dort ohnehin ab.
   */
  async create(dto: CreateUserDto): Promise<CreatedUser> {
    if (dto.supervisorId) {
      await this.assertSupervisor(dto.supervisorId);
    }
    const { userId, ...invite } = await this.provisioning.createWithInvite(dto);

    // Über den Tenant-Client lesen: belegt zugleich, dass der neue Nutzer in
    // der eigenen Firma liegt.
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: LIST_SELECT,
    });
    return { user, ...invite };
  }

  /** Neuer Einladungslink für einen Nutzer der eigenen Firma ohne Passwort. */
  async reissueInvite(id: string): Promise<Invite> {
    // Nutzer anderer Firmen findet der Tenant-Client nicht: 404.
    const exists = await this.prisma.user.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!exists) {
      throw new NotFoundException(MESSAGES.notFound);
    }
    return this.provisioning.reissueInvite(id);
  }

  /**
   * Nutzer der eigenen Firma. Bewusst OHNE where: Den Filter auf den
   * Tenant der Anfrage setzt die Tenant-Erweiterung.
   */
  list(): Promise<UserListItem[]> {
    return this.prisma.user.findMany({
      select: LIST_SELECT,
      orderBy: [{ name: 'asc' }, { email: 'asc' }],
    });
  }

  /**
   * Ändert Rolle und/oder Vorgesetzten eines Nutzers der eigenen Firma.
   * Die Regeln prüft zuerst dieser Code; die Datenbank sichert sie zusätzlich
   * ab (Fremdschlüssel, CHECK, Trigger, RLS) – deren Fehler werden hier in
   * dieselben Antworten übersetzt.
   */
  async update(
    actorId: string,
    id: string,
    dto: UpdateUserDto,
  ): Promise<UserListItem> {
    if (dto.role === undefined && dto.supervisorId === undefined) {
      throw new BadRequestException(MESSAGES.noChange);
    }

    // Nutzer anderer Firmen findet der Tenant-Client nicht: 404, nicht 403.
    const target = await this.prisma.user.findUnique({
      where: { id },
      select: { role: true },
    });
    if (!target) {
      throw new NotFoundException(MESSAGES.notFound);
    }

    if (
      dto.role !== undefined &&
      target.role === 'ADMIN' &&
      dto.role !== 'ADMIN'
    ) {
      if (id === actorId) {
        throw new ForbiddenException(MESSAGES.selfDemotion);
      }
      const otherAdmins = await this.prisma.user.count({
        where: { role: 'ADMIN', id: { not: id } },
      });
      if (otherAdmins === 0) {
        throw new ConflictException(MESSAGES.lastAdmin);
      }
    }

    // Wer noch Mitarbeiter hat, bleibt Vorgesetzter (ADMIN/TEAMLEAD), bis
    // sie neu zugeordnet sind. Wechsel ADMIN ↔ TEAMLEAD bleibt erlaubt.
    if (
      dto.role !== undefined &&
      SUPERVISOR_ROLES.includes(target.role) &&
      !SUPERVISOR_ROLES.includes(dto.role)
    ) {
      const reports = await this.prisma.user.count({
        where: { supervisorId: id },
      });
      if (reports > 0) {
        throw new ConflictException(MESSAGES.hasReports);
      }
    }

    if (dto.supervisorId) {
      if (dto.supervisorId === id) {
        throw new BadRequestException(MESSAGES.supervisorSelf);
      }
      await this.assertSupervisor(dto.supervisorId);
    }

    try {
      return await this.prisma.user.update({
        where: { id },
        data: { role: dto.role, supervisorId: dto.supervisorId },
        select: LIST_SELECT,
      });
    } catch (error) {
      throw translateDbError(error);
    }
  }

  /** Vorgesetzter muss in der eigenen Firma existieren und ADMIN/TEAMLEAD sein. */
  private async assertSupervisor(supervisorId: string): Promise<void> {
    const supervisor = await this.prisma.user.findUnique({
      where: { id: supervisorId },
      select: { role: true },
    });
    if (!supervisor) {
      throw new BadRequestException(MESSAGES.supervisorNotFound);
    }
    if (!SUPERVISOR_ROLES.includes(supervisor.role)) {
      throw new BadRequestException(MESSAGES.supervisorRole);
    }
  }
}

/**
 * Fehler der Datenbank-Regeln → dieselben Antworten wie die Prüfungen oben.
 * Greift, wenn zwei Anfragen gleichzeitig laufen (z. B. zwei Admins stufen
 * sich gegenseitig herab). Unbekannte Fehler bleiben unverändert (→ 500).
 */
export function translateDbError(error: unknown): unknown {
  switch (postgresErrorCode(error)) {
    case LAST_ADMIN_SQLSTATE:
      return new ConflictException(MESSAGES.lastAdmin);
    case '23503': // foreign_key_violation: Vorgesetzter fehlt oder andere Firma
      return new BadRequestException(MESSAGES.supervisorNotFound);
    case '23514': // check_violation: Selbstverweis
      return new BadRequestException(MESSAGES.supervisorSelf);
    default:
      return error;
  }
}
