import { betterAuth, type BetterAuthOptions } from 'better-auth';
import {
  handOverResetToken,
  RESET_IDENTIFIER_PREFIX,
  RESET_TOKEN_TTL_SECONDS,
} from './invite-link';

/** Rollen wie im Prisma-Enum `Role`. */
export const ROLES = ['ADMIN', 'TEAMLEAD', 'EMPLOYEE', 'CUSTOMER'] as const;
export type Role = (typeof ROLES)[number];

/** Pfad, unter dem alle Better-Auth-Endpunkte erreichbar sind (z. B. /api/auth/sign-in/email). */
export const AUTH_BASE_PATH = '/api/auth';

/**
 * Header mit der Client-IP. Ihn setzt ausschließlich unser eigener Code
 * (siehe auth.middleware.ts) und überschreibt dabei jeden Wert vom Client.
 */
export const CLIENT_IP_HEADER = 'x-client-ip';

export interface CreateAuthOptions {
  /** Datenbank-Adapter: in der App prismaAdapter(...), im Unit-Test memoryAdapter(...). */
  database: BetterAuthOptions['database'];
  /** Geheimer Schlüssel zum Signieren der Cookies (BETTER_AUTH_SECRET). */
  secret: string;
  /** Öffentliche Adresse der App, so wie der Browser sie sieht (BETTER_AUTH_URL). */
  baseURL: string;
}

/** Der Teil der Better-Auth-Instanz, den sendResetPassword zum Aufräumen braucht. */
interface VerificationStore {
  $context: Promise<{
    adapter: {
      deleteMany(args: {
        model: string;
        where: { field: string; value: string; operator?: 'eq' | 'ne' | 'starts_with' }[];
      }): Promise<number>;
    };
  }>;
}

export function createAuth({ database, secret, baseURL }: CreateAuthOptions) {
  // Wird nach betterAuth() gesetzt; sendResetPassword läuft erst später.
  let self: VerificationStore | undefined;

  const auth = betterAuth({
    appName: 'Helpdesk PSA',
    database,
    secret,
    baseURL,
    basePath: AUTH_BASE_PATH,

    emailAndPassword: {
      enabled: true,
      // Keine öffentliche Registrierung: /sign-up/email liefert einen Fehler.
      // Nutzer legt nur ein Admin an (POST /api/users), den ersten das Seed-Skript.
      disableSignUp: true,
      minPasswordLength: 12,
      // Einladungslink (S1.3), später auch "Passwort vergessen" (S1.5).
      // Neubewertung der Gültigkeit in S1.5 (docs/compliance/zugriffskonzept.md).
      resetPasswordTokenExpiresIn: RESET_TOKEN_TTL_SECONDS,
      // Neues Passwort per Link beendet alle Sessions des Nutzers.
      revokeSessionsOnPasswordReset: true,
      /**
       * Bis S1.5 kein Mailversand: Das Token geht an den Server-Code zurück,
       * der den Link angefordert hat (invite-link.ts). In S1.5 wird nur diese
       * Funktion gegen den Mailversand getauscht. Token nie loggen.
       */
      sendResetPassword: async ({ user, token }) => {
        handOverResetToken(token);
        // Neuer Link macht alle älteren Links dieses Nutzers ungültig.
        const ctx = await self!.$context;
        await ctx.adapter.deleteMany({
          model: 'verification',
          where: [
            { field: 'value', value: user.id },
            { field: 'identifier', operator: 'starts_with', value: RESET_IDENTIFIER_PREFIX },
            { field: 'identifier', operator: 'ne', value: RESET_IDENTIFIER_PREFIX + token },
          ],
        });
      },
    },

    // Bis S1.5 gibt es kein "Passwort vergessen": Ohne Sperre könnte jeder für
    // eine fremde E-Mail einen Reset anstoßen und damit eine offene Einladung
    // ungültig machen. Gilt nur für HTTP – auth.api.requestPasswordReset im
    // Server-Code (UserProvisioningService) funktioniert weiter.
    disabledPaths: ['/request-password-reset'],

    user: {
      additionalFields: {
        // input: false = Better Auth übernimmt diese Felder NIE aus einer Anfrage
        // (weder bei sign-up noch bei update-user). Nur unser Server-Code
        // schreibt sie. Sonst könnte sich ein Mitarbeiter selbst zum Admin machen
        // oder in einen anderen Tenant wechseln.
        tenantId: {
          type: 'string',
          required: true,
          input: false,
        },
        role: {
          type: [...ROLES],
          required: true,
          defaultValue: 'EMPLOYEE',
          input: false,
        },
        // Vorgesetzter (S1.3). Setzt nur der Server beim Anlegen; geändert
        // wird er über PATCH /api/users/:id (Tenant-Client).
        supervisorId: {
          type: 'string',
          required: false,
          input: false,
        },
      },
    },

    rateLimit: {
      // Standardmäßig ist Rate Limiting nur in Produktion aktiv – wir wollen es immer.
      enabled: true,
      // Zähler in der Tabelle RateLimit: überstehen Neustarts und mehrere Instanzen.
      storage: 'database',
      window: 60,
      max: 100,
      customRules: {
        // Login: höchstens 5 Versuche pro Minute und IP.
        '/sign-in/email': { window: 60, max: 5 },
      },
    },

    advanced: {
      database: {
        // UUIDs wie beim Tenant; Prisma erzeugt sie (@default(uuid())).
        generateId: 'uuid',
      },
      ipAddress: {
        // Nur unserem eigenen Header vertrauen, nicht dem X-Forwarded-For vom Client.
        ipAddressHeaders: [CLIENT_IP_HEADER],
      },
    },
  });
  self = auth;
  return auth;
}

export type Auth = ReturnType<typeof createAuth>;
