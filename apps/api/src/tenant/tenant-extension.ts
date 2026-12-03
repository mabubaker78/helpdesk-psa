import { Prisma } from '../generated/prisma/client';
import { requireTenantId, TenantContextError } from './tenant-context';

/**
 * Prisma-Erweiterung für die Mandanten-Trennung (Schicht 2).
 *
 * Jede Abfrage über einen damit erweiterten Client wird automatisch auf den
 * Tenant aus dem Request-Kontext beschränkt. Fehlt der Tenant, wird keine
 * Abfrage abgeschickt, sondern ein Fehler geworfen (fail closed).
 *
 * Grenzen (Schicht 3, Row Level Security, fängt sie ab):
 * - Verschachtelte Abfragen (include, nested create) laufen nicht einzeln
 *   durch die Erweiterung. Darum sind Beziehungsfelder beim Schreiben gesperrt.
 */

interface TenantModelRule {
  /** Feld, das den Tenant enthält. */
  field: string;
  /** Beziehungsfelder, die über diesen Client nicht geschrieben werden dürfen. */
  protectedRelations?: readonly string[];
  /** Nur lesen erlaubt. */
  readOnly?: boolean;
}

/**
 * Alle Modelle, die der Tenant-Client kennt. Jedes neue Modell mit tenantId
 * MUSS hier eingetragen werden – alle anderen werden abgelehnt.
 * Session, Account, Verification, RateLimit gehören Better Auth und
 * sind bewusst nicht erreichbar.
 */
export const TENANT_MODELS: Readonly<Record<string, TenantModelRule>> = {
  // Vorgesetzten nur über das Feld supervisorId setzen, nie über die
  // Beziehungen (connect würde z. B. auch tenantId mitschreiben).
  User: { field: 'tenantId', protectedRelations: ['tenant', 'supervisor', 'reports'] },
  // Tenants legt/ändert nur Server-Code mit dem System-Client an. Sonst
  // könnte z. B. tenant.update({ data: { users: { connect } } }) fremde
  // Nutzer in den eigenen Tenant ziehen.
  Tenant: { field: 'id', readOnly: true },
};

const READ_OPERATIONS = new Set([
  'findUnique',
  'findUniqueOrThrow',
  'findFirst',
  'findFirstOrThrow',
  'findMany',
  'count',
  'aggregate',
  'groupBy',
]);
const UPDATE_OPERATIONS = new Set(['update', 'updateMany', 'updateManyAndReturn']);
const DELETE_OPERATIONS = new Set(['delete', 'deleteMany']);
const CREATE_OPERATIONS = new Set(['create', 'createMany', 'createManyAndReturn']);

type Args = Record<string, unknown>;

function fail(message: string): never {
  throw new TenantContextError(message);
}

/** Ergänzt where um den Tenant; eine abweichende Angabe ist ein Fehler. */
function scopeWhere(where: unknown, field: string, tenantId: string): Args {
  const current = (where ?? {}) as Args;
  if (field in current && current[field] !== tenantId) {
    fail(`where.${field} weicht vom Tenant der Anfrage ab.`);
  }
  return { ...current, [field]: tenantId };
}

/** Setzt den Tenant in Daten zum Anlegen; eine abweichende Angabe ist ein Fehler. */
function scopeCreateData(data: unknown, rule: TenantModelRule, tenantId: string): Args {
  const current = (data ?? {}) as Args;
  rejectProtectedRelations(current, rule);
  if (rule.field in current && current[rule.field] !== tenantId) {
    fail(`data.${rule.field} weicht vom Tenant der Anfrage ab.`);
  }
  return { ...current, [rule.field]: tenantId };
}

/** Beim Ändern darf der Tenant weder direkt noch über die Beziehung wechseln. */
function checkUpdateData(data: unknown, rule: TenantModelRule): void {
  const current = (data ?? {}) as Args;
  if (rule.field in current) {
    fail(`${rule.field} darf über den Tenant-Client nicht geändert werden.`);
  }
  rejectProtectedRelations(current, rule);
}

function rejectProtectedRelations(data: Args, rule: TenantModelRule): void {
  for (const relation of rule.protectedRelations ?? []) {
    if (relation in data) {
      fail(`Beziehung "${relation}" darf über den Tenant-Client nicht geschrieben werden.`);
    }
  }
}

/**
 * Gibt die Argumente einer Prisma-Abfrage beschränkt auf `tenantId` zurück.
 * Reine Funktion ohne Datenbank – dadurch einfach testbar.
 */
export function scopeArgs(
  model: string | undefined,
  operation: string,
  args: unknown,
  tenantId: string,
): Args {
  if (!model) {
    fail(`Raw-SQL (${operation}) ist über den Tenant-Client nicht erlaubt.`);
  }
  const rule = TENANT_MODELS[model];
  if (!rule) {
    fail(`Modell "${model}" ist für den Tenant-Client nicht freigegeben.`);
  }

  const current = (args ?? {}) as Args;
  const isRead = READ_OPERATIONS.has(operation);
  if (rule.readOnly && !isRead) {
    fail(`Modell "${model}" ist über den Tenant-Client nur lesbar.`);
  }

  if (isRead || DELETE_OPERATIONS.has(operation)) {
    return { ...current, where: scopeWhere(current.where, rule.field, tenantId) };
  }

  if (UPDATE_OPERATIONS.has(operation)) {
    checkUpdateData(current.data, rule);
    return { ...current, where: scopeWhere(current.where, rule.field, tenantId) };
  }

  if (CREATE_OPERATIONS.has(operation)) {
    const data = Array.isArray(current.data)
      ? current.data.map((item) => scopeCreateData(item, rule, tenantId))
      : scopeCreateData(current.data, rule, tenantId);
    return { ...current, data };
  }

  if (operation === 'upsert') {
    checkUpdateData(current.update, rule);
    return {
      ...current,
      where: scopeWhere(current.where, rule.field, tenantId),
      create: scopeCreateData(current.create, rule, tenantId),
    };
  }

  return fail(`Operation "${operation}" ist für den Tenant-Client nicht freigegeben.`);
}

/**
 * Die Erweiterung: auf oberster Ebene, damit sie für alle Modelle UND für
 * Raw-SQL greift (dort ist model undefined → wird abgelehnt).
 */
/**
 * Jede Abfrage läuft als kleine Batch-Transaktion auf EINER Verbindung:
 *   1. set_config('app.tenant_id', <tenant>, true)  – gilt nur in dieser Transaktion
 *   2. die gefilterte Abfrage                       – RLS in PostgreSQL sieht den Tenant
 * So greifen Schicht 2 (Filter hier) und Schicht 3 (RLS) bei jeder Abfrage.
 *
 * `client` ist der Basis-Client OHNE diese Erweiterung: Sein $executeRaw wird
 * nicht blockiert. Über den erweiterten Client bleibt Raw-SQL verboten.
 * Die tenantId geht als Parameter an die DB, nicht als SQL-Text.
 *
 * Grenze: Interaktive Transaktionen ($transaction(async tx => …)) und Batches
 * über den Tenant-Client sind nicht vorgesehen – jede Abfrage ist ihre eigene
 * Transaktion (siehe docs/adr/0001-mandanten-trennung.md).
 */
export const tenantExtension = Prisma.defineExtension((client) =>
  client.$extends({
    name: 'tenant-isolation',
    query: {
      async $allOperations({ model, operation, args, query }) {
        // Erst prüfen und filtern (wirft ohne Tenant), dann erst zur DB.
        const tenantId = requireTenantId();
        const scoped = scopeArgs(model, operation, args, tenantId) as typeof args;
        const [, result] = await client.$transaction([
          client.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, TRUE)`,
          query(scoped),
        ]);
        return result;
      },
    },
  }),
);
