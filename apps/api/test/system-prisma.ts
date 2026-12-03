import { join } from 'node:path';
import { config } from 'dotenv';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client';

/**
 * Ungefilterter System-Client NUR für Testdaten (anlegen/aufräumen),
 * mit DATABASE_URL (Owner-Rolle). Nicht für die geprüften Abfragen selbst.
 */
export function createSystemPrisma(): PrismaClient {
  config({ path: join(__dirname, '../../../.env'), quiet: true });
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL fehlt (wird aus der Root-.env geladen).');
  }
  return new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
}

/**
 * Leert die Rate-Limit-Zähler von Better Auth (Tabelle RateLimit).
 * Alle e2e-Logins kommen von 127.0.0.1 und teilen sich einen Zähler
 * (5 Logins/Minute). Ohne Zurücksetzen scheitern zwei e2e-Läufe kurz
 * hintereinander mit 429. Die Rate-Limit-Konfiguration bleibt unverändert;
 * ihre Wirkung prüft der Unit-Test in auth.spec.ts.
 */
export async function resetRateLimits(prisma: PrismaClient): Promise<void> {
  await prisma.rateLimit.deleteMany();
}
