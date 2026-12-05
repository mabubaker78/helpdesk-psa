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
    // Reset-Tokens hängen nicht per Fremdschlüssel am Nutzer (value = userId).
    const ids = (
      await prisma.user.findMany({
        where: { tenantId: { in: tenantIds } },
        select: { id: true },
      })
    ).map((u) => u.id);
    await prisma.verification.deleteMany({ where: { value: { in: ids } } });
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
  describe('POST /api/users und Einladungslink', () => {
    let admin: Awaited<ReturnType<typeof loginAs>>;
    beforeAll(async () => {
      admin = await loginAs('admin');
    });

    const newEmail = (name: string) => `neu-${name}-${run}@example.com`;
    const tokenOf = (link: string) =>
      new URLSearchParams(new URL(link).hash.slice(1)).get('token')!;

    /** Setzt das Passwort über den Better-Auth-Endpunkt, wie die Frontend-Seite. */
    const setPassword = (token: string, newPassword: string) =>
      request(app.getHttpServer())
        .post('/api/auth/reset-password')
        .set('origin', origin)
        .send({ token, newPassword });

    const signIn = (email: string, pw: string) =>
      request(app.getHttpServer())
        .post('/api/auth/sign-in/email')
        .set('origin', origin)
        .set('x-forwarded-for', `198.51.100.${++ipCounter}`)
        .send({ email, password: pw });

    it('Admin A legt Mitarbeiter mit Rolle und Vorgesetztem an – nur in Firma A sichtbar (Akzeptanzkriterium)', async () => {
      const email = newEmail('anlegen');
      const res = await admin
        .post('/api/users')
        .send({
          name: '  Neu Anlegen ',
          email,
          role: 'EMPLOYEE',
          supervisorId: users.teamlead.id,
        })
        .expect(201);

      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body.user).toMatchObject({
        name: 'Neu Anlegen',
        email,
        role: 'EMPLOYEE',
        supervisor: { id: users.teamlead.id, name: 'teamlead' },
      });
      expect(res.body.inviteLink).toMatch(
        /\/passwort-setzen#token=[A-Za-z0-9]+$/,
      );
      const hours =
        (Date.parse(res.body.inviteExpiresAt) - Date.now()) / 3_600_000;
      expect(hours).toBeGreaterThan(71.9);

      // In der DB: Firma A aus der Session, noch kein Passwort.
      const created = await prisma.user.findUniqueOrThrow({
        where: { email },
        include: { accounts: true },
      });
      expect(created).toMatchObject({
        tenantId: users.admin.tenantId,
        role: 'EMPLOYEE',
        supervisorId: users.teamlead.id,
        accounts: [],
      });

      const listA = (await admin.get('/api/users').expect(200)).body as {
        email: string;
      }[];
      expect(listA.map((u) => u.email)).toContain(email);
      const adminB = await loginAs('adminB');
      const listB = (await adminB.get('/api/users').expect(200)).body as {
        email: string;
      }[];
      expect(listB.map((u) => u.email)).not.toContain(email);
    });

    it('tenantId im Body: 400, kein Nutzer angelegt', async () => {
      const email = newEmail('tenant');
      await admin
        .post('/api/users')
        .send({
          name: 'X',
          email,
          role: 'EMPLOYEE',
          tenantId: users.adminB.tenantId,
        })
        .expect(400);
      expect(await prisma.user.count({ where: { email } })).toBe(0);
    });

    it('Vorgesetzter aus Firma B: 400, kein Nutzer angelegt (Akzeptanzkriterium)', async () => {
      const email = newEmail('fremdboss');
      const res = await admin
        .post('/api/users')
        .send({
          name: 'X',
          email,
          role: 'EMPLOYEE',
          supervisorId: users.adminB.id,
        })
        .expect(400);
      expect(res.body.message).toBe('Vorgesetzter nicht gefunden.');
      expect(await prisma.user.count({ where: { email } })).toBe(0);
    });

    it.each([
      ['eigene Firma', 'employee'],
      ['andere Firma', 'employeeB'],
    ])('E-Mail schon vergeben (%s): 409', async (_name, key) => {
      await admin
        .post('/api/users')
        .send({
          name: 'X',
          email: users[key].email.toUpperCase(),
          role: 'EMPLOYEE',
        })
        .expect(409);
    });

    it.each([
      ['ohne role', { name: 'X', email: 'x@example.com' }],
      [
        'leerer Name',
        { name: '   ', email: 'x@example.com', role: 'EMPLOYEE' },
      ],
      [
        'ungültige E-Mail',
        { name: 'X', email: 'keine-mail', role: 'EMPLOYEE' },
      ],
      [
        'Passwort im Body',
        { name: 'X', email: 'x@example.com', role: 'EMPLOYEE', password: 'p' },
      ],
    ])('%s: 400', async (_name, body) => {
      await admin.post('/api/users').send(body).expect(400);
    });

    it('TEAMLEAD darf nicht anlegen: 403', async () => {
      const teamlead = await loginAs('teamlead');
      const email = newEmail('tl');
      await teamlead
        .post('/api/users')
        .send({ name: 'X', email, role: 'EMPLOYEE' })
        .expect(403);
      expect(await prisma.user.count({ where: { email } })).toBe(0);
    });

    it('Link setzt das erste Passwort, ist danach verbraucht; kein neuer Link mehr – Token in keiner Ausgabe', async () => {
      // Alles mitschneiden, was die App (inkl. Better Auth und Nest-Logger) ausgibt.
      const output: string[] = [];
      const capture = (stream: NodeJS.WriteStream) =>
        jest.spyOn(stream, 'write').mockImplementation((chunk: unknown) => {
          output.push(String(chunk));
          return true;
        });
      const spies = [
        capture(process.stdout),
        capture(process.stderr),
        ...(['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
          jest.spyOn(console, m).mockImplementation((...args: unknown[]) => {
            output.push(args.map(String).join(' '));
          }),
        ),
      ];

      let token = '';
      const email = newEmail('flow');
      const pw = `neu-${randomUUID()}`;
      try {
        const res = await admin
          .post('/api/users')
          .send({ name: 'Flow', email, role: 'EMPLOYEE' })
          .expect(201);
        token = tokenOf(res.body.inviteLink);

        await setPassword(token, pw).expect(200);
        await signIn(email, pw).expect(200);

        // Einmal gültig.
        await setPassword(token, `${pw}-2`).expect(400);
        // Hat jetzt ein Passwort: kein neuer Link (sonst Kontoübernahme).
        await admin
          .post(`/api/users/${res.body.user.id}/invite-link`)
          .expect(409);
      } finally {
        spies.forEach((spy) => spy.mockRestore());
      }
      expect(token.length).toBeGreaterThan(10);
      expect(output.join('\n')).not.toContain(token);
    });

    it('neuer Link macht den alten ungültig', async () => {
      const res = await admin
        .post('/api/users')
        .send({ name: 'Neu Link', email: newEmail('relink'), role: 'CUSTOMER' })
        .expect(201);
      const alt = tokenOf(res.body.inviteLink);

      const neu = await admin
        .post(`/api/users/${res.body.user.id}/invite-link`)
        .expect(200);
      expect(neu.headers['cache-control']).toBe('no-store');
      expect(tokenOf(neu.body.inviteLink)).not.toBe(alt);

      await setPassword(alt, `alt-${randomUUID()}`).expect(400);
      await setPassword(
        tokenOf(neu.body.inviteLink),
        `neu-${randomUUID()}`,
      ).expect(200);
    });

    it('neuer Link für Nutzer aus Firma B: 404, nichts erzeugt', async () => {
      const before = await prisma.verification.count();
      await admin
        .post(`/api/users/${users.employeeB.id}/invite-link`)
        .expect(404);
      expect(await prisma.verification.count()).toBe(before);
    });

    it('"Passwort vergessen" ist bis S1.5 über HTTP gesperrt: 404', async () => {
      await request(app.getHttpServer())
        .post('/api/auth/request-password-reset')
        .set('origin', origin)
        .send({ email: users.employee.email })
        .expect(404);
    });
  });

  /**
   * Rollen-Matrix über HTTP: EMPLOYEE und CUSTOMER bekommen auf JEDER Route
   * unter /api/users 403, und in der Datenbank ändert sich nichts.
   * Läuft zuletzt, weil hier ein zusätzlicher Nutzer in Firma A entsteht.
   */
  describe('EMPLOYEE und CUSTOMER: 403 auf allen /api/users-Routen', () => {
    type Agent = Awaited<ReturnType<typeof loginAs>>;
    type Call = (agent: Agent, key: string) => ReturnType<Agent['get']>;

    const agents: Record<string, Agent> = {};
    beforeAll(async () => {
      // Nutzer OHNE Passwort: für ihn wäre ein neuer Einladungslink erlaubt –
      // so prüft der Test wirklich die Rolle und nicht die Passwort-Regel.
      const ctx = await app.get<Auth>(AUTH).$context;
      const email = `users-pending-${run}@example.com`;
      const pending = await ctx.internalAdapter.createUser(
        {
          email,
          name: 'pending',
          emailVerified: false,
          role: 'EMPLOYEE',
          tenantId: users.admin.tenantId,
        },
        { method: 'admin' },
      );
      users.pending = { id: pending.id, email, tenantId: pending.tenantId };

      for (const key of ['employee', 'customer']) {
        agents[key] = await loginAs(key);
      }
    });

    /** Alles, was eine der Routen verändern könnte: Nutzer und Einladungs-Tokens. */
    async function snapshot() {
      const all = await prisma.user.findMany({
        where: { tenantId: { in: tenantIds } },
        select: {
          id: true,
          email: true,
          role: true,
          supervisorId: true,
          tenantId: true,
          updatedAt: true,
        },
        orderBy: { id: 'asc' },
      });
      const verifications = await prisma.verification.findMany({
        where: { value: { in: all.map((u) => u.id) } },
        select: { id: true },
        orderBy: { id: 'asc' },
      });
      return { users: all, verifications };
    }

    const routes: [string, Call][] = [
      ['GET /api/users', (a) => a.get('/api/users')],
      [
        'POST /api/users',
        (a, key) =>
          a.post('/api/users').send({
            name: 'Unerlaubt',
            email: `neu-verboten-${key}-${run}@example.com`,
            role: 'ADMIN',
          }),
      ],
      [
        'POST /api/users/:id/invite-link',
        (a) => a.post(`/api/users/${users.pending.id}/invite-link`),
      ],
      [
        // Versuch, sich selbst zum Admin zu machen.
        'PATCH /api/users/:id',
        (a, key) => a.patch(`/api/users/${users[key].id}`).send({ role: 'ADMIN' }),
      ],
    ];

    it.each(
      routes.flatMap(([name, call]) =>
        ['employee', 'customer'].map((key) => [key, name, call] as const),
      ),
    )('%s: %s → 403, nichts geändert (Akzeptanzkriterium)', async (key, _name, call) => {
      const before = await snapshot();
      await call(agents[key], key).expect(403);
      expect(await snapshot()).toEqual(before);
    });

    it.each(routes.filter(([name]) => name !== 'GET /api/users'))(
      'Rolle aus Query, Header oder Body wird ignoriert: %s (Gegenprobe)',
      async (_name, call) => {
        const before = await snapshot();
        await call(agents.employee, 'employee')
          .query({ role: 'ADMIN' })
          .set('x-role', 'ADMIN')
          .set('x-user-role', 'ADMIN')
          .expect(403);
        expect(await snapshot()).toEqual(before);
      },
    );
  });
});
