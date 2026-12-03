import { randomUUID } from 'node:crypto';
import {
  createTenantPrismaClient,
  type TenantPrismaClient,
} from './../src/prisma/tenant-prisma';
import {
  runWithTenantContext,
  setTenantContext,
  TenantContextError,
} from './../src/tenant/tenant-context';
import { createSystemPrisma } from './system-prisma';

/**
 * Schicht 2 + 3 zusammen: der echte Tenant-Client über die App-Rolle
 * (APP_DATABASE_URL). Beweist, dass set_config und die Abfrage in derselben
 * Transaktion laufen – sonst sähe RLS keinen Tenant und lieferte 0 Zeilen.
 */
describe('Tenant-Client mit App-Rolle (DB)', () => {
  const run = randomUUID().slice(0, 8);
  const system = createSystemPrisma(); // lädt auch die .env
  let tenantPrisma: TenantPrismaClient;
  let tenantA: string;
  let tenantB: string;

  /**
   * Führt `fn` aus, als käme eine Anfrage eines Nutzers von `tenantId`.
   * Das `await` muss IM Kontext stehen: Prisma-Abfragen starten erst beim
   * Abwarten (lazy) – außerhalb gäbe es keinen Tenant.
   */
  function asTenant<T>(tenantId: string, fn: () => Promise<T>): Promise<T> {
    return runWithTenantContext(async () => {
      setTenantContext(tenantId, `user-${tenantId}`);
      return await fn();
    });
  }

  beforeAll(async () => {
    const appUrl = process.env.APP_DATABASE_URL;
    if (!appUrl) throw new Error('APP_DATABASE_URL fehlt in der .env');
    tenantPrisma = createTenantPrismaClient(appUrl);

    const create = async (name: string) => {
      const tenant = await system.tenant.create({
        data: { name: `TP ${name}`, slug: `tp-${name.toLowerCase()}-${run}` },
      });
      await system.user.createMany({
        data: [1, 2].map((n) => ({
          name: `${name}${n}`,
          email: `tp-${name.toLowerCase()}${n}-${run}@example.com`,
          tenantId: tenant.id,
        })),
      });
      return tenant.id;
    };
    tenantA = await create('A');
    tenantB = await create('B');
  });

  afterAll(async () => {
    await tenantPrisma.$disconnect();
    await system.user.deleteMany({ where: { tenantId: { in: [tenantA, tenantB] } } });
    await system.tenant.deleteMany({ where: { id: { in: [tenantA, tenantB] } } });
    await system.$disconnect();
  });

  it('liefert genau die Nutzer des eigenen Tenants', async () => {
    const emails = await asTenant(tenantA, async () =>
      (await tenantPrisma.user.findMany({ select: { email: true }, orderBy: { email: 'asc' } })).map(
        (u) => u.email,
      ),
    );
    expect(emails).toEqual([`tp-a1-${run}@example.com`, `tp-a2-${run}@example.com`]);
  });

  it('count und eigener Tenant funktionieren, fremder Tenant ist unsichtbar', async () => {
    const result = await asTenant(tenantB, async () => ({
      count: await tenantPrisma.user.count(),
      own: await tenantPrisma.tenant.findUnique({ where: { id: tenantB }, select: { id: true } }),
    }));
    expect(result).toEqual({ count: 2, own: { id: tenantB } });

    // Filter-Konflikt wirft schon in der Erweiterung (Schicht 2).
    await expect(
      asTenant(tenantB, () => tenantPrisma.tenant.findUnique({ where: { id: tenantA } })),
    ).rejects.toThrow(TenantContextError);
  });

  it('parallele Anfragen verschiedener Tenants vermischen sich nicht (Pool)', async () => {
    const counts = await Promise.all(
      Array.from({ length: 20 }, (_, i) => {
        const tenant = i % 2 === 0 ? tenantA : tenantB;
        return asTenant(tenant, async () => ({
          tenant,
          tenants: (await tenantPrisma.user.findMany({ select: { tenantId: true } })).map(
            (u) => u.tenantId,
          ),
        }));
      }),
    );
    for (const { tenant, tenants } of counts) {
      expect(tenants).toEqual([tenant, tenant]);
    }
  });

  it('ohne Tenant-Kontext geht keine Abfrage an die DB', async () => {
    await expect(tenantPrisma.user.findMany()).rejects.toThrow(TenantContextError);
  });

  it('Schreiben lehnt die DB ab – die App-Rolle darf in S1.0 nur lesen', async () => {
    await expect(
      asTenant(tenantA, () =>
        tenantPrisma.user.create({
          data: { name: 'X', email: `tp-x-${run}@example.com` } as never,
        }),
      ),
    ).rejects.toThrow(/permission denied|42501/i);
  });
});
