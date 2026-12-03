import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { AppModule } from './../src/app.module';
import type { Auth, Role } from './../src/auth/auth';
import { AUTH } from './../src/auth/auth.constants';
import { configureApp } from './../src/setup-app';
import { createSystemPrisma, resetRateLimits } from './system-prisma';

/**
 * Mitarbeiter-Verwaltung (/api/users) gegen die echte App und die lokale
 * Datenbank. Legt eigene Firmen an und löscht sie am Ende.
 *
 *   Firma A: admin, admin2, teamlead, employee, customer
 *   Firma B: adminB, employeeB           (fremde Firma)
 *   Firma C: c1, c2 (beide ADMIN)         (gleichzeitige Herabstufung)
 */
describe('Mitarbeiter /api/users (e2e)', () => {
  const password = `e2e-${randomUUID()}`;
  const run = randomUUID().slice(0, 8);

  let app: NestExpressApplication;
  let prisma: ReturnType<typeof createSystemPrisma>;
  let origin: string;
  const tenantIds: string[] = [];
  const users: Record<string, { id: string; email: string; tenantId: string }> =
    {};

  /**
   * Jeder Login bekommt eine eigene Test-IP (198.51.100.0/24, TEST-NET-2).
   * Die App vertraut X-Forwarded-For nur von Loopback (trust proxy) – also nur
   * hier im Test. So zählen die Logins nicht gegen den Rate-Limit-Zähler der
   * anderen e2e-Dateien, die parallel laufen.
   */
  let ipCounter = 0;
  async function loginAs(key: string) {
    const agent = request.agent(app.getHttpServer());
    await agent
      .post('/api/auth/sign-in/email')
      .set('origin', origin)
      .set('x-forwarded-for', `198.51.100.${++ipCounter}`)
      .send({ email: users[key].email, password })
      .expect(200);
    return agent;
  }

  const stored = (key: string) =>
    prisma.user.findUniqueOrThrow({
      where: { id: users[key].id },
      select: { role: true, supervisorId: true, tenantId: true },
    });

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication<NestExpressApplication>({
      bodyParser: false,
    });
    configureApp(app);
    await app.init();

    prisma = createSystemPrisma();
    // Die Test-IPs wiederholen sich von Lauf zu Lauf – ohne Zurücksetzen
    // scheitert ein zweiter Lauf innerhalb einer Minute mit 429.
    await resetRateLimits(prisma);
    const ctx = await app.get<Auth>(AUTH).$context;
    origin = new URL(ctx.baseURL).origin;

    const firma = async (name: string, members: Record<string, Role>) => {
      const tenant = await prisma.tenant.create({
        data: {
          name: `E2E ${name}`,
          slug: `e2e-users-${name.toLowerCase()}-${run}`,
        },
      });
      tenantIds.push(tenant.id);
      for (const [key, role] of Object.entries(members)) {
        const email = `users-${key.toLowerCase()}-${run}@example.com`;
        const user = await ctx.internalAdapter.createUser(
          { email, name: key, emailVerified: true, role, tenantId: tenant.id },
          { method: 'admin' },
        );
        await ctx.internalAdapter.linkAccount({
          userId: user.id,
          providerId: 'credential',
          accountId: user.id,
          password: await ctx.password.hash(password),
        });
        users[key] = { id: user.id, email, tenantId: tenant.id };
      }
    };
    await firma('A', {
      admin: 'ADMIN',
      admin2: 'ADMIN',
      teamlead: 'TEAMLEAD',
      employee: 'EMPLOYEE',
      customer: 'CUSTOMER',
    });
    await firma('B', { adminB: 'ADMIN', employeeB: 'EMPLOYEE' });
    await firma('C', { c1: 'ADMIN', c2: 'ADMIN' });
  });

  afterAll(async () => {
    // Session und Account werden per onDelete: Cascade mitgelöscht.
    await prisma.user.deleteMany({ where: { tenantId: { in: tenantIds } } });
    await prisma.tenant.deleteMany({ where: { id: { in: tenantIds } } });
    await prisma.$disconnect();
    await app.close();
  });

  describe('GET /api/users', () => {
    it('ohne Login: 401', async () => {
      await request(app.getHttpServer()).get('/api/users').expect(401);
    });

    it.each(['admin', 'teamlead'])(
      '%s sieht die Nutzer der eigenen Firma',
      async (key) => {
        const agent = await loginAs(key);
        const res = await agent.get('/api/users').expect(200);
        const emails = (res.body as { email: string }[])
          .map((u) => u.email)
          .sort();
        expect(emails).toEqual(
          ['admin', 'admin2', 'teamlead', 'employee', 'customer']
            .map((k) => users[k].email)
            .sort(),
        );
      },
    );

    it.each(['employee', 'customer'])(
      '%s bekommt 403 (Akzeptanzkriterium)',
      async (key) => {
        const agent = await loginAs(key);
        await agent.get('/api/users').expect(403);
      },
    );

    it('Rolle aus Query, Header oder Body wird ignoriert (Gegenprobe)', async () => {
      const agent = await loginAs('employee');
      await agent
        .get('/api/users?role=ADMIN')
        .set('x-role', 'ADMIN')
        .send({ role: 'ADMIN' })
        .expect(403);
    });
  });

  describe('PATCH /api/users/:id', () => {
    let admin: Awaited<ReturnType<typeof loginAs>>;
    beforeAll(async () => {
      admin = await loginAs('admin');
    });

    it('Admin A ändert Rolle und Vorgesetzten', async () => {
      const res = await admin
        .patch(`/api/users/${users.customer.id}`)
        .send({ role: 'EMPLOYEE', supervisorId: users.teamlead.id })
        .expect(200);
      expect(res.body).toMatchObject({
        id: users.customer.id,
        role: 'EMPLOYEE',
        supervisor: { id: users.teamlead.id, name: 'teamlead' },
      });
      expect(await stored('customer')).toMatchObject({
        role: 'EMPLOYEE',
        supervisorId: users.teamlead.id,
      });

      // Zurück auf den Ausgangszustand, Vorgesetzten per null entfernen.
      await admin
        .patch(`/api/users/${users.customer.id}`)
        .send({ role: 'CUSTOMER', supervisorId: null })
        .expect(200);
      expect(await stored('customer')).toMatchObject({
        role: 'CUSTOMER',
        supervisorId: null,
      });
    });

    it('Vorgesetzter aus Firma B: 400, nichts geändert (Akzeptanzkriterium)', async () => {
      const res = await admin
        .patch(`/api/users/${users.employee.id}`)
        .send({ supervisorId: users.adminB.id })
        .expect(400);
      expect(res.body.message).toBe('Vorgesetzter nicht gefunden.');
      expect((await stored('employee')).supervisorId).toBeNull();
    });

    it('Nutzer aus Firma B: 404, nicht 403 – und nichts geändert', async () => {
      await admin
        .patch(`/api/users/${users.employeeB.id}`)
        .send({ role: 'ADMIN' })
        .expect(404);
      expect((await stored('employeeB')).role).toBe('EMPLOYEE');
    });

    it.each([
      ['tenantId im Body', { role: 'TEAMLEAD', tenantId: randomUUID() }],
      ['unbekanntes Feld', { role: 'TEAMLEAD', name: 'Neu' }],
      ['unbekannte Rolle', { role: 'SUPERADMIN' }],
      ['role: null', { role: null }],
      ['supervisorId keine UUID', { supervisorId: 'abc' }],
      ['leerer Body', {}],
    ])('%s: 400, nichts geändert', async (_name, body) => {
      await admin
        .patch(`/api/users/${users.employee.id}`)
        .send(body)
        .expect(400);
      expect(await stored('employee')).toMatchObject({
        role: 'EMPLOYEE',
        supervisorId: null,
        tenantId: users.employee.tenantId,
      });
    });

    it('ungültige id: 400', async () => {
      await admin
        .patch('/api/users/keine-uuid')
        .send({ role: 'EMPLOYEE' })
        .expect(400);
    });

    it('Vorgesetzter mit Mitarbeitern kann nicht zu EMPLOYEE herabgestuft werden: 409', async () => {
      await admin
        .patch(`/api/users/${users.employee.id}`)
        .send({ supervisorId: users.teamlead.id })
        .expect(200);
      try {
        const res = await admin
          .patch(`/api/users/${users.teamlead.id}`)
          .send({ role: 'EMPLOYEE' })
          .expect(409);
        expect(res.body.message).toBe(
          'Dieser Nutzer ist noch Vorgesetzter. Bitte erst seine Mitarbeiter neu zuordnen.',
        );
        expect((await stored('teamlead')).role).toBe('TEAMLEAD');

        // Nach dem Neuzuordnen klappt es.
        await admin
          .patch(`/api/users/${users.employee.id}`)
          .send({ supervisorId: null })
          .expect(200);
        await admin
          .patch(`/api/users/${users.teamlead.id}`)
          .send({ role: 'EMPLOYEE' })
          .expect(200);
      } finally {
        // Ausgangszustand für die übrigen Tests.
        await prisma.user.update({
          where: { id: users.employee.id },
          data: { supervisorId: null },
        });
        await prisma.user.update({
          where: { id: users.teamlead.id },
          data: { role: 'TEAMLEAD' },
        });
      }
    });

    it('Admin entzieht sich selbst die Admin-Rolle: 403', async () => {
      await admin
        .patch(`/api/users/${users.admin.id}`)
        .send({ role: 'EMPLOYEE' })
        .expect(403);
      expect((await stored('admin')).role).toBe('ADMIN');
    });

    it.each(['teamlead', 'employee'])(
      '%s darf nicht ändern: 403',
      async (key) => {
        const agent = await loginAs(key);
        await agent
          .patch(`/api/users/${users[key].id}`)
          .send({ role: 'ADMIN' })
          .expect(403);
        expect((await stored(key)).role).not.toBe('ADMIN');
      },
    );

    it('zwei Admins stufen sich gleichzeitig herab: Firma behält einen Admin (Akzeptanzkriterium)', async () => {
      const [c1, c2] = await Promise.all([loginAs('c1'), loginAs('c2')]);
      const statuses = (
        await Promise.all([
          c1.patch(`/api/users/${users.c2.id}`).send({ role: 'EMPLOYEE' }),
          c2.patch(`/api/users/${users.c1.id}`).send({ role: 'EMPLOYEE' }),
        ])
      )
        .map((res) => res.status)
        .sort((a, b) => a - b);

      // Genau eine Herabstufung klappt. Die andere scheitert – am Trigger (409)
      // oder, wenn sie später ankommt, weil ihr Absender kein Admin mehr ist (403).
      expect(statuses[0]).toBe(200);
      expect([403, 409]).toContain(statuses[1]);
      const admins = await prisma.user.count({
        where: { tenantId: users.c1.tenantId, role: 'ADMIN' },
      });
      expect(admins).toBe(1);
    });
  });
});
