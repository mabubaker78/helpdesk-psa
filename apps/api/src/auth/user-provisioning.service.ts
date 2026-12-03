import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { postgresErrorCode } from '../prisma/db-error';
import { requireTenantId } from '../tenant/tenant-context';
import type { Auth, Role } from './auth';
import { AUTH } from './auth.constants';
import {
  buildInviteLink,
  captureResetToken,
  RESET_TOKEN_TTL_SECONDS,
} from './invite-link';

export interface NewUser {
  name: string;
  email: string;
  role: Role;
  supervisorId?: string | null;
}

export interface Invite {
  inviteLink: string;
  inviteExpiresAt: string;
}

export const PROVISIONING_MESSAGES = {
  emailTaken: 'Diese E-Mail-Adresse ist bereits vergeben.',
  hasPassword:
    'Dieser Nutzer hat bereits ein Passwort. Ein Einladungslink ist nicht mehr möglich.',
  notFound: 'Nutzer nicht gefunden.',
  supervisorNotFound: 'Vorgesetzter nicht gefunden.',
} as const;

/**
 * Legt Nutzer über Better Auth an und erzeugt Einladungslinks.
 *
 * Läuft mit der DB-Rolle helpdesk_auth (sieht alle Nutzer). Darum:
 * - tenantId kommt NUR aus dem Request-Kontext, nie als Parameter.
 * - Fachliche Prüfungen (z. B. Vorgesetzter in derselben Firma) macht der
 *   Aufrufer vorher über den Tenant-Client; die DB prüft zusätzlich per
 *   Fremdschlüssel (supervisorId, tenantId).
 */
@Injectable()
export class UserProvisioningService {
  constructor(@Inject(AUTH) private readonly auth: Auth) {}

  /** Neuer Nutzer in der Firma der Anfrage – ohne Passwort, mit Einladungslink. */
  async createWithInvite(input: NewUser): Promise<{ userId: string } & Invite> {
    const tenantId = requireTenantId();
    const ctx = await this.auth.$context;
    const email = input.email.trim().toLowerCase();

    // E-Mails sind global eindeutig (auch über Firmen hinweg).
    if (await ctx.internalAdapter.findUserByEmail(email)) {
      throw new ConflictException(PROVISIONING_MESSAGES.emailTaken);
    }

    let userId: string;
    try {
      // role, tenantId und supervisorId haben input: false – das gilt nur für
      // Anfragen von außen; Server-Code setzt sie über den internalAdapter.
      // Kein Passwort-Konto: Das entsteht erst über den Einladungslink.
      const user = await ctx.internalAdapter.createUser(
        {
          email,
          name: input.name.trim(),
          emailVerified: false,
          role: input.role,
          tenantId,
          supervisorId: input.supervisorId ?? null,
        },
        { method: 'admin' },
      );
      userId = user.id;
    } catch (error) {
      switch (postgresErrorCode(error)) {
        case '23505': // gleichzeitig dieselbe E-Mail angelegt
          throw new ConflictException(PROVISIONING_MESSAGES.emailTaken);
        case '23503': // Vorgesetzter fehlt oder gehört zu einer anderen Firma
          throw new BadRequestException(
            PROVISIONING_MESSAGES.supervisorNotFound,
          );
        default:
          throw error;
      }
    }

    return { userId, ...(await this.issue(email)) };
  }

  /**
   * Neuer Einladungslink; ältere Links desselben Nutzers werden ungültig.
   * Nur für Nutzer der eigenen Firma, die noch KEIN Passwort haben – sonst
   * könnte ein Admin das Konto eines anderen Nutzers übernehmen.
   */
  async reissueInvite(userId: string): Promise<Invite> {
    const tenantId = requireTenantId();
    const ctx = await this.auth.$context;

    const user = await ctx.internalAdapter.findUserById(userId);
    if (!user || (user as { tenantId?: string }).tenantId !== tenantId) {
      throw new NotFoundException(PROVISIONING_MESSAGES.notFound);
    }
    if (await ctx.internalAdapter.findCredentialAccount(userId)) {
      throw new ConflictException(PROVISIONING_MESSAGES.hasPassword);
    }
    return this.issue(user.email);
  }

  /** Lässt Better Auth ein Reset-Token erzeugen und baut daraus den Link. */
  private async issue(email: string): Promise<Invite> {
    const token = await captureResetToken(() =>
      this.auth.api.requestPasswordReset({ body: { email } }),
    );
    if (!token) {
      // Kein Token heißt: sendResetPassword wurde nicht aufgerufen
      // (z. B. Nutzer nicht gefunden). Ohne Details – nichts verraten.
      throw new InternalServerErrorException(
        'Einladungslink konnte nicht erzeugt werden.',
      );
    }
    const ctx = await this.auth.$context;
    return {
      inviteLink: buildInviteLink(ctx.baseURL, token),
      inviteExpiresAt: new Date(
        Date.now() + RESET_TOKEN_TTL_SECONDS * 1000,
      ).toISOString(),
    };
  }
}
