import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { AppModule } from './../src/app.module';
import { ROLES, type Auth, type Role } from './../src/auth/auth';
import { AUTH } from './../src/auth/auth.constants';
import { configureApp } from './../src/setup-app';
import { createSystemPrisma } from './system-prisma';

/**
 * Rollen-Prüfung an /api/users gegen die echte App und die lokale Datenbank.
 * Legt eine eigene Firma mit je einem Nutzer pro Rolle an und löscht sie am Ende.
 */
describe('Rollen an /api/users (e2e)', () => {
  const password = `e2e-${randomUUID()}`;
  const run = randomUUID().slice(0, 8);

  let app: NestExpressApplication;
  let prisma: ReturnType<typeof createSystemPrisma>;
  let origin: string;
  let tenantId: string;
  const emails = {} as Record<Role, string>;

  /**
   * Jeder Login bekommt eine eigene Test-IP (198.51.100.0/24, TEST-NET-2).
   * Die App vertraut X-Forwarded-For nur von Loopback (trust proxy) – also nur
   * hier im Test. So zählen die Logins nicht gegen den Rate-Limit-Zähler der
   * anderen e2e-Dateien, die parallel laufen.
   */
  let ipCounter = 0;
  async function loginAs(role: Role) {
    const agent = request.agent(app.getHttpServer());
    await agent
      .post('/api/auth/sign-in/email')
      .set('origin', origin)
      .set('x-forwarded-for', `198.51.100.${++ipCounter}`)
      .send({ email: emails[role], password })
      .expect(200);
    return agent;
  }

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
    const ctx = await app.get<Auth>(AUTH).$context;
    origin = new URL(ctx.baseURL).origin;

    const tenant = await prisma.tenant.create({
      data: { name: 'E2E Rollen', slug: `e2e-rollen-${run}` },
    });
    tenantId = tenant.id;

    for (const role of ROLES) {
      const email = `rolle-${role.toLowerCase()}-${run}@example.com`;
      const user = await ctx.internalAdapter.createUser(
        { email, name: role, emailVerified: true, role, tenantId },
        { method: 'admin' },
      );
      await ctx.internalAdapter.linkAccount({
        userId: user.id,
        providerId: 'credential',
        accountId: user.id,
        password: await ctx.password.hash(password),
      });
      emails[role] = email;
    }
  });

  afterAll(async () => {
    // Session und Account werden per onDelete: Cascade mitgelöscht.
    await prisma.user.deleteMany({ where: { tenantId } });
    await prisma.tenant.deleteMany({ where: { id: tenantId } });
    await prisma.$disconnect();
    await app.close();
  });

  it('ohne Login: 401', async () => {
    await request(app.getHttpServer()).get('/api/users').expect(401);
  });

  it.each<Role>(['ADMIN', 'TEAMLEAD'])(
    '%s darf die Liste sehen',
    async (role) => {
      const agent = await loginAs(role);
      const res = await agent.get('/api/users').expect(200);
      expect(res.body).toHaveLength(ROLES.length);
    },
  );

  it.each<Role>(['EMPLOYEE', 'CUSTOMER'])(
    '%s bekommt 403 (Akzeptanzkriterium)',
    async (role) => {
      const agent = await loginAs(role);
      await agent.get('/api/users').expect(403);
    },
  );

  it('Rolle aus Query, Header oder Body wird ignoriert (Gegenprobe)', async () => {
    const agent = await loginAs('EMPLOYEE');
    await agent
      .get('/api/users?role=ADMIN')
      .set('x-role', 'ADMIN')
      .send({ role: 'ADMIN' })
      .expect(403);
  });
});
