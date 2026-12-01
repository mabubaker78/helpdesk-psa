import { betterAuth, type BetterAuthOptions } from 'better-auth';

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

export function createAuth({ database, secret, baseURL }: CreateAuthOptions) {
  return betterAuth({
    appName: 'Helpdesk PSA',
    database,
    secret,
    baseURL,
    basePath: AUTH_BASE_PATH,

    emailAndPassword: {
      enabled: true,
      // Keine öffentliche Registrierung: /sign-up/email liefert einen Fehler.
      // Nutzer legt nur ein Admin an (später), den ersten das Seed-Skript.
      disableSignUp: true,
    },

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
}

export type Auth = ReturnType<typeof createAuth>;
