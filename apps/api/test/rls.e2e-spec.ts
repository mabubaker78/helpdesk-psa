import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { TENANT_MODELS } from './../src/tenant/tenant-extension';
import { createSystemPrisma } from './system-prisma';

/**
 * Schicht 3: Row Level Security direkt in PostgreSQL – ohne App und ohne
 * Prisma-Erweiterung. Geprüft wird, was die DB-Rollen selbst dürfen.
 */
describe('Row Level Security (DB)', () => {
  const run = randomUUID().slice(0, 8);
  const prisma = createSystemPrisma(); // lädt auch die .env
  let app: Client; // Verbindung als helpdesk_app
  let tenantA: string;
  let tenantB: string;
  let userA: string;
  let userB: string;

  /** Führt `fn` in einer Transaktion mit gesetztem Tenant aus und rollt zurück. */
  async function asTenant<T>(tenantId: string | null, fn: () => Promise<T>): Promise<T> {
    await app.query('BEGIN');
    try {
      if (tenantId) {
        await app.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
      }
      return await fn();
    } finally {
      await app.query('ROLLBACK');
    }
  }

  beforeAll(async () => {
    const appUrl = process.env.APP_DATABASE_URL;
    if (!appUrl) throw new Error('APP_DATABASE_URL fehlt in der .env');
    app = new Client({ connectionString: appUrl });
    await app.connect();

    // Testdaten über den Owner-Zugang (umgeht RLS).
    const create = async (name: string) => {
      const tenant = await prisma.tenant.create({
        data: { name: `RLS ${name}`, slug: `rls-${name.toLowerCase()}-${run}` },
      });
      const user = await prisma.user.create({
        data: { name, email: `rls-${name.toLowerCase()}-${run}@example.com`, tenantId: tenant.id },
      });
      return { tenantId: tenant.id, userId: user.id };
    };
    ({ tenantId: tenantA, userId: userA } = await create('A'));
    ({ tenantId: tenantB, userId: userB } = await create('B'));
  });

  afterAll(async () => {
    await app.end();
    await prisma.user.deleteMany({ where: { tenantId: { in: [tenantA, tenantB] } } });
    await prisma.tenant.deleteMany({ where: { id: { in: [tenantA, tenantB] } } });
    await prisma.$disconnect();
  });

  describe('App-Rolle mit gesetztem Tenant A', () => {
    it('SELECT auf "User" liefert keine Zeile von Firma B (Akzeptanzkriterium)', async () => {
      const rows = await asTenant(tenantA, async () =>
        (await app.query<{ id: string; tenantId: string }>('SELECT id, "tenantId" FROM "User"'))
          .rows,
      );
      expect(rows.map((r) => r.id)).toContain(userA);
      expect(rows.map((r) => r.id)).not.toContain(userB);
      expect(rows.every((r) => r.tenantId === tenantA)).toBe(true);
    });

    it('auch ein ausdrücklicher Filter auf B liefert nichts', async () => {
      const { rowCount } = await asTenant(tenantA, () =>
        app.query('SELECT 1 FROM "User" WHERE "tenantId" = $1', [tenantB]),
      );
      expect(rowCount).toBe(0);
    });

    it('"Tenant" zeigt nur den eigenen Tenant', async () => {
      const rows = await asTenant(tenantA, async () =>
        (await app.query<{ id: string }>('SELECT id FROM "Tenant"')).rows,
      );
      expect(rows).toEqual([{ id: tenantA }]);
    });

    // S1.0: Die App-Rolle darf nur lesen – auch im eigenen Tenant wird jeder
    // Schreibversuch abgelehnt. Policy-Tests für Schreibzugriffe kommen mit S1.3.
    it.each([
      [
        'INSERT (eigener Tenant)',
        `INSERT INTO "User" (id, name, email, "tenantId", "updatedAt") VALUES ($1, 'X', $2, $3, now())`,
        () => [randomUUID(), `rls-x-${run}@example.com`, tenantA],
      ],
      ['UPDATE (eigener Nutzer)', `UPDATE "User" SET name = 'gehackt' WHERE id = $1`, () => [userA]],
      ['UPDATE (Nutzer nach B verschieben)', `UPDATE "User" SET "tenantId" = $1 WHERE id = $2`, () => [tenantB, userA]],
      ['DELETE (eigener Nutzer)', 'DELETE FROM "User" WHERE id = $1', () => [userA]],
      ['DELETE (Nutzer von B)', 'DELETE FROM "User" WHERE id = $1', () => [userB]],
    ])('%s wird abgelehnt', async (_name, sql, params) => {
      await expect(asTenant(tenantA, () => app.query(sql, params()))).rejects.toMatchObject({
        code: '42501', // permission denied
      });
    });
  });

  describe('fail closed', () => {
    it('ohne gesetzten Tenant sieht die App-Rolle keine Nutzer und keine Tenants', async () => {
      const users = await asTenant(null, () => app.query('SELECT 1 FROM "User"'));
      const tenants = await asTenant(null, () => app.query('SELECT 1 FROM "Tenant"'));
      expect(users.rowCount).toBe(0);
      expect(tenants.rowCount).toBe(0);
    });

    it('leerer Tenant-Wert liefert keine Zeilen und keinen Fehler', async () => {
      const result = await asTenant(null, async () => {
        await app.query("SELECT set_config('app.tenant_id', '', true)");
        return {
          users: (await app.query('SELECT 1 FROM "User"')).rowCount,
          tenants: (await app.query('SELECT 1 FROM "Tenant"')).rowCount,
        };
      });
      expect(result).toEqual({ users: 0, tenants: 0 });
    });

    it('set_config(..., true) gilt nur in der Transaktion – im Pool bleibt nichts hängen', async () => {
      await asTenant(tenantA, () => Promise.resolve());
      const { rows } = await app.query<{ value: string | null }>(
        "SELECT current_setting('app.tenant_id', true) AS value",
      );
      expect(rows[0].value ?? '').toBe('');
      expect((await app.query('SELECT 1 FROM "User"')).rowCount).toBe(0);
    });
  });

  describe('Rollen und Rechte', () => {
    it.each(['helpdesk_app', 'helpdesk_auth'])(
      '%s: kein Superuser, kein BYPASSRLS, Eigentümer von nichts',
      async (role) => {
        const attrs = await prisma.$queryRaw<{ rolsuper: boolean; rolbypassrls: boolean }[]>`
          SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = ${role}`;
        expect(attrs).toEqual([{ rolsuper: false, rolbypassrls: false }]);

        const owned = await prisma.$queryRaw<{ n: number }[]>`
          SELECT count(*)::int AS n FROM pg_class c
          JOIN pg_namespace ns ON ns.oid = c.relnamespace
          WHERE ns.nspname = 'public' AND pg_get_userbyid(c.relowner) = ${role}`;
        expect(owned[0].n).toBe(0);
      },
    );

    /**
     * Allowlist: die EINZIGEN Rechte, die die App-Rollen haben dürfen.
     * Alles, was hier fehlt – jede andere Tabelle, View, Sequenz im Schema
     * public, auch künftige –, muss für beide Rollen ohne Rechte sein.
     * Wer in einer Migration ein GRANT ergänzt, muss es hier bewusst eintragen.
     */
    const ALLOWED: Record<string, Record<string, string[]>> = {
      helpdesk_app: {
        User: ['SELECT'], // S1.0: nur lesen
        Tenant: ['SELECT'],
      },
      helpdesk_auth: {
        User: ['SELECT', 'INSERT', 'UPDATE'], // kein DELETE
        Account: ['SELECT', 'INSERT', 'UPDATE'], // kein DELETE
        Session: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
        Verification: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
        RateLimit: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
      },
    };

    it.each(Object.keys(ALLOWED))(
      '%s hat auf ALLEN Objekten in public genau die Rechte aus der Allowlist',
      async (role) => {
        // Tabellen, partitionierte Tabellen, Views, Materialized Views, Foreign Tables
        // und Sequenzen. Spaltenrechte (GRANT SELECT (spalte)) zählen als "COLUMN".
        const rows = await prisma.$queryRaw<{ name: string; privileges: string[] }[]>`
          SELECT c.relname AS name,
                 CASE WHEN c.relkind = 'S' THEN
                   ARRAY(SELECT p FROM unnest(ARRAY['USAGE','SELECT','UPDATE']) AS p
                         WHERE has_sequence_privilege(${role}, c.oid, p))
                 ELSE
                   ARRAY(SELECT p FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) AS p
                         WHERE has_table_privilege(${role}, c.oid, p))
                   || CASE WHEN NOT has_table_privilege(${role}, c.oid, 'SELECT,INSERT,UPDATE,REFERENCES')
                                AND has_any_column_privilege(${role}, c.oid, 'SELECT,INSERT,UPDATE,REFERENCES')
                           THEN ARRAY['COLUMN'] ELSE ARRAY[]::text[] END
                 END AS privileges
          FROM pg_class c
          JOIN pg_namespace ns ON ns.oid = c.relnamespace
          WHERE ns.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'f', 'S')
          ORDER BY c.relname`;

        // Plausibilität: Die Abfrage sieht wirklich alle Tabellen.
        expect(rows.map((r) => r.name)).toEqual(
          expect.arrayContaining(['User', 'Tenant', 'Session', 'Account', '_prisma_migrations']),
        );

        const actual = Object.fromEntries(rows.map((r) => [r.name, r.privileges]));
        const expected = Object.fromEntries(
          rows.map((r) => [r.name, ALLOWED[role][r.name] ?? []]),
        );
        expect(actual).toEqual(expected);
      },
    );
  });

  /**
   * Wächter: Wer eine neue Tabelle mit tenantId anlegt, muss RLS + FORCE +
   * Policy einrichten UND das Modell in TENANT_MODELS eintragen.
   */
  describe('Wächter für neue Mandanten-Tabellen', () => {
    it('jede Tabelle mit tenantId und jedes Modell in TENANT_MODELS ist durch RLS geschützt', async () => {
      const withTenantColumn = await prisma.$queryRaw<{ table: string }[]>`
        SELECT table_name AS table FROM information_schema.columns
        WHERE table_schema = 'public' AND column_name = 'tenantId'`;
      const tables = new Set([
        ...withTenantColumn.map((r) => r.table),
        ...Object.keys(TENANT_MODELS),
      ]);

      for (const table of tables) {
        expect({ table, inTenantModels: table in TENANT_MODELS }).toEqual({
          table,
          inTenantModels: true,
        });

        const [rls] = await prisma.$queryRaw<{ enabled: boolean; forced: boolean }[]>`
          SELECT relrowsecurity AS enabled, relforcerowsecurity AS forced
          FROM pg_class WHERE oid = ${`public."${table}"`}::regclass`;
        expect({ table, ...rls }).toEqual({ table, enabled: true, forced: true });

        const [policy] = await prisma.$queryRaw<{ n: number }[]>`
          SELECT count(*)::int AS n FROM pg_policies
          WHERE schemaname = 'public' AND tablename = ${table}
            AND 'helpdesk_app' = ANY(roles)`;
        expect({ table, policies: policy.n }).toEqual({ table, policies: 1 });
      }
    });
  });
});
