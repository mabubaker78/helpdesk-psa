import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Request-Kontext für die Mandanten-Trennung (Schicht 1).
 *
 * Ablauf pro Anfrage:
 *   1. Middleware (setup-app.ts) öffnet mit runWithTenantContext() ein leeres "Fach".
 *   2. AuthGuard füllt es nach erfolgreicher Anmeldung mit setTenantContext().
 *      Die tenantId kommt damit ausschließlich aus der Session.
 *   3. Code, der Daten liest oder schreibt (Prisma-Erweiterung), holt sie mit
 *      requireTenantId() – und bekommt einen Fehler, wenn keine gesetzt ist.
 *
 * Warum nicht AsyncLocalStorage.enterWith() im Guard? Ein im Guard per
 * enterWith gesetzter Wert ist nach dem `await canActivate()` im Controller
 * nicht mehr sichtbar. Darum öffnet die Middleware das Fach mit run() und
 * der Guard verändert nur dessen Inhalt.
 */
export interface TenantContext {
  tenantId?: string;
  userId?: string;
}

/** Programmierfehler rund um den Tenant-Kontext – wird bewusst zu HTTP 500. */
export class TenantContextError extends Error {
  override name = 'TenantContextError';
}

const storage = new AsyncLocalStorage<TenantContext>();

/** Führt `fn` mit einem eigenen, zunächst leeren Tenant-Kontext aus. */
export function runWithTenantContext<T>(fn: () => T): T {
  return storage.run({}, fn);
}

/**
 * Setzt Tenant und Nutzer der aktuellen Anfrage.
 * Wirft, wenn kein Kontext offen ist oder bereits ein anderer Tenant gesetzt wurde.
 */
export function setTenantContext(tenantId: string, userId: string): void {
  const context = storage.getStore();
  if (!context) {
    throw new TenantContextError(
      'Kein Tenant-Kontext offen – fehlt die Middleware runWithTenantContext()?',
    );
  }
  if (!tenantId || !userId) {
    throw new TenantContextError('tenantId und userId sind Pflicht.');
  }
  if (
    (context.tenantId !== undefined && context.tenantId !== tenantId) ||
    (context.userId !== undefined && context.userId !== userId)
  ) {
    throw new TenantContextError(
      'Tenant-Kontext dieser Anfrage ist bereits gesetzt und darf nicht wechseln.',
    );
  }
  context.tenantId = tenantId;
  context.userId = userId;
}

/** Aktueller Kontext (nur lesend), z. B. für Logs. */
export function getTenantContext(): Readonly<TenantContext> | undefined {
  return storage.getStore();
}

/** tenantId der aktuellen Anfrage – wirft, wenn keine gesetzt ist (fail closed). */
export function requireTenantId(): string {
  const tenantId = storage.getStore()?.tenantId;
  if (!tenantId) {
    throw new TenantContextError(
      'Keine tenantId im Kontext – Datenzugriff ohne Mandant ist nicht erlaubt.',
    );
  }
  return tenantId;
}
