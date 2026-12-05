import { Prisma } from '../generated/prisma/client';

/** Eigener SQLSTATE des Triggers user_keep_last_admin (Migration user_supervisor). */
export const LAST_ADMIN_SQLSTATE = 'HD001';

/**
 * PostgreSQL-Fehlercode (SQLSTATE) hinter einem Prisma-Fehler, z. B. '23503'.
 *
 * Mit dem Driver-Adapter (adapter-pg) meldet Prisma eigene Trigger-Fehler und
 * CHECK-Verletzungen nur als P2039; den eigentlichen Code gibt es nur hier.
 * Die Meldung selbst (originalMessage, detail) NIE an den Client geben – sie
 * kann ganze Zeilen enthalten.
 */
export function postgresErrorCode(error: unknown): string | undefined {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) {
    return undefined;
  }
  const meta = error.meta as
    { driverAdapterError?: { cause?: { originalCode?: unknown } } } | undefined;
  const code = meta?.driverAdapterError?.cause?.originalCode;
  return typeof code === 'string' ? code : undefined;
}
