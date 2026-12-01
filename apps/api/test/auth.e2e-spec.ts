import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { AppModule } from './../src/app.module';
import type { Auth } from './../src/auth/auth';
import { AUTH } from './../src/auth/auth.constants';
import { configureApp } from './../src/setup-app';
import { createSystemPrisma, resetRateLimits } from './system-prisma';

/**
 * Login → /api/me → Logout gegen die echte App und die lokale Datenbank.
 * Legt einen eigenen Tenant und Nutzer an und löscht beide am Ende.
 */
describe('Login mit E-Mail und Passwort (e2e)', () => {
  const password = `e2e-${randomUUID()}`;
  const email = `e2e-${randomUUID()}@example.com`;

  let app: NestExpressApplication;
  let prisma: ReturnType<typeof createSystemPrisma>;
  let origin: string;
  let tenantId: string;
  let userId: string;

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication<NestExpressApplication>({ bodyParser: false });
    configureApp(app);
    await app.init();

    prisma = createSystemPrisma();
    await resetRateLimits(prisma);
    const auth = app.get<Auth>(AUTH);
    const ctx = await auth.$context;
    // Better Auth prüft die Origin gegen BETTER_AUTH_URL (Schutz vor CSRF).
    origin = new URL(ctx.baseURL).origin;

    const tenant = await prisma.tenant.create({
      data: { name: 'E2E Tenant', slug: `e2e-${randomUUID()}` },
    });
    tenantId = tenant.id;

    const user = await ctx.internalAdapter.createUser(
      { email, name: 'E2E', emailVerified: true, role: 'EMPLOYEE', tenantId },
      { method: 'admin' },
    );
    userId = user.id;
    await ctx.internalAdapter.linkAccount({
      userId,
      providerId: 'credential',
      accountId: userId,
      password: await ctx.password.hash(password),
    });
  });

  afterAll(async () => {
    // Session und Account werden per onDelete: Cascade mitgelöscht.
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.tenant.deleteMany({ where: { id: tenantId } });
    await prisma.$disconnect();
    await app.close();
  });

  it('Login, /api/me, Rechte-Schutz und Logout', async () => {
    // agent merkt sich Cookies wie ein Browser.
    const agent = request.agent(app.getHttpServer());

    // 1. Ohne Login: geschützt
    await agent.get('/api/me').expect(401);

    // 2. Login setzt ein httpOnly-Session-Cookie
    const login = await agent
      .post('/api/auth/sign-in/email')
      .set('origin', origin)
      .send({ email, password })
      .expect(200);
    expect(String(login.headers['set-cookie'])).toMatch(/session_token=.*HttpOnly/i);

    // 3. /api/me liefert Nutzer und Tenant
    const me = await agent.get('/api/me').expect(200);
    expect(me.body).toMatchObject({
      email,
      role: 'EMPLOYEE',
      tenant: { id: tenantId, name: 'E2E Tenant' },
    });

    // 4. Selbst zum Admin machen oder Tenant wechseln: abgelehnt
    await agent
      .post('/api/auth/update-user')
      .set('origin', origin)
      .send({ role: 'ADMIN', tenantId: randomUUID() })
      .expect(400);
    const stored = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(stored).toMatchObject({ role: 'EMPLOYEE', tenantId });

    // 5. Logout beendet die Session
    await agent.post('/api/auth/sign-out').set('origin', origin).send({}).expect(200);
    await agent.get('/api/me').expect(401);
  });

  it('öffentliche Registrierung ist abgeschaltet', async () => {
    await request(app.getHttpServer())
      .post('/api/auth/sign-up/email')
      .set('origin', origin)
      .send({ email: `x-${randomUUID()}@example.com`, password, name: 'X', role: 'ADMIN' })
      .expect(400);
  });
});
