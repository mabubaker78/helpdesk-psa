/**
 * Setzt LOGIN und Passwort der DB-Rollen für App und Better Auth.
 * Aufruf: pnpm --filter api db:roles   (nach prisma migrate)
 *
 * Die Rollen selbst, ihre Rechte und die RLS-Policies legt die Migration
 * tenant_rls an. Passwörter gehören nicht in eine Migration – sie kommen aus
 * APP_DATABASE_URL und AUTH_DATABASE_URL in der .env im Hauptordner.
 * Mehrfaches Ausführen ist unschädlich. Passwörter werden nie ausgegeben.
 */
import path from 'node:path';
import { config } from 'dotenv';
import { Client } from 'pg';

config({ path: path.resolve(__dirname, '../../../.env'), quiet: true });

/** Rollen-Name in der Migration → Variable mit der Verbindungs-URL. */
const ROLES = {
  helpdesk_app: 'APP_DATABASE_URL',
  helpdesk_auth: 'AUTH_DATABASE_URL',
} as const;

function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`${name} fehlt in der .env im Hauptordner.`);
  }
  return value;
}

/** Liest Benutzer und Passwort aus der URL und prüft sie. */
function credentialsFor(role: string, envName: string) {
  const url = new URL(requireEnv(envName));
  const user = decodeURIComponent(url.username);
  const password = decodeURIComponent(url.password);
  if (user !== role) {
    throw new Error(`${envName}: Benutzer muss "${role}" sein (laut Migration tenant_rls).`);
  }
  if (password.length < 24) {
    throw new Error(`${envName}: Passwort muss mindestens 24 Zeichen haben.`);
  }
  return { user, password };
}

async function main() {
  // Erst alle Werte prüfen, dann erst verbinden.
  const credentials = Object.entries(ROLES).map(([role, envName]) =>
    credentialsFor(role, envName),
  );

  // Owner-Zugang (wie Migrationen) – nur er darf Rollen ändern.
  const client = new Client({ connectionString: requireEnv('DATABASE_URL') });
  await client.connect();
  try {
    for (const { user, password } of credentials) {
      const exists = await client.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [user]);
      if (exists.rowCount === 0) {
        throw new Error(`Rolle ${user} fehlt – zuerst "prisma migrate deploy" ausführen.`);
      }
      // ALTER ROLE erlaubt keine Parameter ($1) – darum sicher escapen.
      await client.query(
        `ALTER ROLE ${client.escapeIdentifier(user)} WITH LOGIN PASSWORD ${client.escapeLiteral(password)}`,
      );
      console.log(`Rolle ${user}: LOGIN und Passwort gesetzt.`);
    }
  } finally {
    await client.end();
  }
}

main().catch((error: unknown) => {
  // Nur die Meldung ausgeben – niemals Verbindungsdaten.
  console.error(error instanceof Error ? error.message : 'Unbekannter Fehler');
  process.exit(1);
});
