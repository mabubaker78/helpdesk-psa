import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { TENANT_MODELS } from './../src/tenant/tenant-extension';
import type { Role } from './../src/auth/auth';
import { createSystemPrisma } from './system-prisma';

/** Wartet, bis `check` wahr ist (höchstens `timeoutMs`). */
async function waitFor(check: () => Promise<boolean>, timeoutMs = 5000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > end) throw new Error('waitFor: Zeitüberschreitung');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/**
 * Schicht 3: Row Level Security direkt in PostgreSQL – ohne App und ohne
 * Prisma-Erweiterung. Geprüft wird, was die DB-Rollen selbst dürfen.
 */
describe('Row Level Security (DB)', () => {
  const run = randomUUID().slice(0, 8);
  const prisma = createSystemPrisma(); // lädt auch die .env
  let app: Client; // Verbindung als helpdesk_app
  let app2: Client; // zweite Verbindung als helpdesk_app (Nebenläufigkeit)
  let tenantA: string;
  let tenantB: string;
  let userA: string;
  let userB: string;
  let adminA1: string;
  let adminA2: string;
  let adminB: string;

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
    app2 = new Client({ connectionString: appUrl });
    await app2.connect();

    // Testdaten über den Owner-Zugang (umgeht RLS).
    const createTenant = async (name: string) =>
      (
        await prisma.tenant.create({
          data: { name: `RLS ${name}`, slug: `rls-${name.toLowerCase()}-${run}` },
        })
      ).id;
    const createUser = async (tenantId: string, name: string, role: Role = 'EMPLOYEE') =>
      (
        await prisma.user.create({
          data: { name, email: `rls-${name}-${run}@example.com`, tenantId, role },
        })
      ).id;

    tenantA = await createTenant('A');
    tenantB = await createTenant('B');
    userA = await createUser(tenantA, 'a');
    adminA1 = await createUser(tenantA, 'a-admin1', 'ADMIN');
    adminA2 = await createUser(tenantA, 'a-admin2', 'ADMIN');
    userB = await createUser(tenantB, 'b');
    adminB = await createUser(tenantB, 'b-admin', 'ADMIN');
  });

  afterAll(async () => {
    await app.end();
    await app2.end();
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

    // S1.3: Die App-Rolle darf nur die Spalten role, supervisorId und
    // updatedAt ändern – alles andere bleibt verboten.
    it.each([
      [
        'INSERT (eigener Tenant)',
        `INSERT INTO "User" (id, name, email, "tenantId", "updatedAt") VALUES ($1, 'X', $2, $3, now())`,
        () => [randomUUID(), `rls-x-${run}@example.com`, tenantA],
      ],
      ['UPDATE name (eigener Nutzer)', `UPDATE "User" SET name = 'gehackt' WHERE id = $1`, () => [userA]],
      ['UPDATE email (eigener Nutzer)', `UPDATE "User" SET email = 'x@example.com' WHERE id = $1`, () => [userA]],
      ['UPDATE (Nutzer nach B verschieben)', `UPDATE "User" SET "tenantId" = $1 WHERE id = $2`, () => [tenantB, userA]],
      ['DELETE (eigener Nutzer)', 'DELETE FROM "User" WHERE id = $1', () => [userA]],
      ['DELETE (Nutzer von B)', 'DELETE FROM "User" WHERE id = $1', () => [userB]],
    ])('%s wird abgelehnt', async (_name, sql, params) => {
      await expect(asTenant(tenantA, () => app.query(sql, params()))).rejects.toMatchObject({
        code: '42501', // permission denied
      });
    });

    it('role und supervisorId im eigenen Tenant ändern ist erlaubt', async () => {
      const rows = await asTenant(tenantA, async () =>
        (
          await app.query<{ role: string; supervisorId: string }>(
            `UPDATE "User" SET role = 'TEAMLEAD', "supervisorId" = $1, "updatedAt" = now()
             WHERE id = $2 RETURNING role, "supervisorId"`,
            [adminA1, userA],
          )
        ).rows,
      );
      expect(rows).toEqual([{ role: 'TEAMLEAD', supervisorId: adminA1 }]);
    });

    it('Nutzer von Firma B ändern trifft keine Zeile', async () => {
      const { rowCount } = await asTenant(tenantA, () =>
        app.query(`UPDATE "User" SET role = 'CUSTOMER' WHERE id = $1`, [userB]),
      );
      expect(rowCount).toBe(0);
    });
  });

  describe('Vorgesetzter (Constraints)', () => {
    it('Vorgesetzter aus Firma B: Fremdschlüssel greift (App-Rolle)', async () => {
      await expect(
        asTenant(tenantA, () =>
          app.query(`UPDATE "User" SET "supervisorId" = $1 WHERE id = $2`, [adminB, userA]),
        ),
      ).rejects.toMatchObject({ code: '23503' }); // foreign_key_violation
    });

    it('Vorgesetzter aus Firma B: auch über den Owner-Zugang (ohne RLS) abgelehnt', async () => {
      await expect(
        prisma.$executeRaw`UPDATE "User" SET "supervisorId" = ${adminB} WHERE id = ${userA}`,
      ).rejects.toThrow(/foreign key|User_supervisorId_tenantId_fkey/i);
      const stored = await prisma.user.findUniqueOrThrow({ where: { id: userA } });
      expect(stored.supervisorId).toBeNull();
    });

    it('sich selbst als Vorgesetzten eintragen: CHECK greift', async () => {
      await expect(
        asTenant(tenantA, () =>
          app.query(`UPDATE "User" SET "supervisorId" = id WHERE id = $1`, [userA]),
        ),
      ).rejects.toMatchObject({ code: '23514' }); // check_violation
    });
  });

  describe('Letzter Admin (Trigger)', () => {
    const demote = (client: Client, id: string) =>
      client.query(`UPDATE "User" SET role = 'EMPLOYEE' WHERE id = $1`, [id]);

    it('einen von zwei Admins herabstufen ist erlaubt', async () => {
      const { rowCount } = await asTenant(tenantA, () => demote(app, adminA1));
      expect(rowCount).toBe(1);
    });

    it('den letzten Admin einer Firma herabstufen wird abgelehnt', async () => {
      await expect(asTenant(tenantB, () => demote(app, adminB))).rejects.toMatchObject({
        code: 'HD001',
      });
    });

    it('beide Admins in einer Anweisung herabstufen wird abgelehnt', async () => {
      await expect(
        asTenant(tenantA, () =>
          app.query(`UPDATE "User" SET role = 'EMPLOYEE' WHERE role = 'ADMIN'`),
        ),
      ).rejects.toMatchObject({ code: 'HD001' });
    });

    it('zwei Admins stufen sich gleichzeitig herab: genau einer scheitert', async () => {
      const { pid: pid2 } = (
        await app2.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
      ).rows[0];
      try {
        // Transaktion 1 stuft Admin 1 herab und hält die Sperre bis zum COMMIT.
        await app.query('BEGIN');
        await app.query("SELECT set_config('app.tenant_id', $1, true)", [tenantA]);
        await demote(app, adminA1);

        // Transaktion 2 stuft gleichzeitig Admin 2 herab – sie muss warten.
        await app2.query('BEGIN');
        await app2.query("SELECT set_config('app.tenant_id', $1, true)", [tenantA]);
        const second = demote(app2, adminA2).then(
          () => 'ok',
          (error: { code?: string }) => error.code,
        );

        // Erst committen, wenn Transaktion 2 wirklich auf die Sperre wartet –
        // sonst prüft der Test die Nebenläufigkeit gar nicht.
        await waitFor(async () => {
          const rows = await prisma.$queryRaw<{ waiting: boolean }[]>`
            SELECT wait_event_type = 'Lock' AS waiting FROM pg_stat_activity WHERE pid = ${pid2}`;
          return rows[0]?.waiting === true;
        });
        await app.query('COMMIT');

        expect(await second).toBe('HD001');
      } finally {
        await app.query('ROLLBACK').catch(() => undefined);
        await app2.query('ROLLBACK').catch(() => undefined);
        // Ausgangszustand wiederherstellen (ADMIN setzen löst den Trigger nicht aus).
        await prisma.user.updateMany({
          where: { id: { in: [adminA1, adminA2] } },
          data: { role: 'ADMIN' },
        });
      }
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
        // S1.3: ändern nur Rolle und Vorgesetzten (+ updatedAt von Prisma)
        User: ['SELECT', 'UPDATE(role,supervisorId,updatedAt)'],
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
        // und Sequenzen. Spaltenrechte (GRANT UPDATE (spalte, …)) erscheinen einzeln,
        // z. B. "UPDATE(role,supervisorId)" – nur wenn das Recht nicht ohnehin für
        // die ganze Tabelle gilt.
        const rows = await prisma.$queryRaw<{ name: string; privileges: string[] }[]>`
          SELECT c.relname AS name,
                 CASE WHEN c.relkind = 'S' THEN
                   ARRAY(SELECT p FROM unnest(ARRAY['USAGE','SELECT','UPDATE']) AS p
                         WHERE has_sequence_privilege(${role}, c.oid, p))
                 ELSE
                   ARRAY(SELECT p FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) AS p
                         WHERE has_table_privilege(${role}, c.oid, p))
                   || ARRAY(SELECT p || '(' || string_agg(a.attname, ',' ORDER BY a.attname) || ')'
                            FROM unnest(ARRAY['SELECT','INSERT','UPDATE','REFERENCES']) AS p
                            JOIN pg_attribute a
                              ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
                            WHERE NOT has_table_privilege(${role}, c.oid, p)
                              AND has_column_privilege(${role}, c.oid, a.attnum, p)
                            GROUP BY p ORDER BY p)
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
