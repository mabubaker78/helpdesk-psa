import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { AppModule } from './../src/app.module';
import type { Auth } from './../src/auth/auth';
import { AUTH } from './../src/auth/auth.constants';
import type { Role } from './../src/auth/auth';
import { configureApp } from './../src/setup-app';
import { createSystemPrisma, resetRateLimits } from './system-prisma';

/**
 * Mandanten-Trennung über die echte App: Admin von Firma A sieht über
 * GET /api/users nur Nutzer von A, Admin von Firma B nur Nutzer von B.
 */
describe('Mandanten-Trennung GET /api/users (e2e)', () => {
  const password = `e2e-${randomUUID()}`;
  const run = randomUUID().slice(0, 8);

  let app: NestExpressApplication;
  let prisma: ReturnType<typeof createSystemPrisma>;
  let auth: Auth;
  let origin: string;
  const tenantIds: string[] = [];

  /** Legt Firma mit Admin und Mitarbeiter an (System-Zugang, wie das Seed-Skript). */
  async function createFirma(name: string) {
    const tenant = await prisma.tenant.create({
      data: { name, slug: `e2e-${name.toLowerCase()}-${run}` },
    });
    tenantIds.push(tenant.id);
    const ctx = await auth.$context;

    const create = async (prefix: string, role: Role) => {
      const email = `${prefix}-${name.toLowerCase()}-${run}@example.com`;
      const user = await ctx.internalAdapter.createUser(
        { email, name: prefix, emailVerified: true, role, tenantId: tenant.id },
        { method: 'admin' },
      );
      await ctx.internalAdapter.linkAccount({
        userId: user.id,
        providerId: 'credential',
        accountId: user.id,
        password: await ctx.password.hash(password),
      });
      return { email, role };
    };

    const admin = await create('admin', 'ADMIN');
    const mitarbeiter = await create('mitarbeiter', 'EMPLOYEE');
    return { admin, users: [admin, mitarbeiter] };
  }

  /** Meldet sich an und ruft GET /api/users auf. */
  async function usersSeenBy(email: string) {
    const agent = request.agent(app.getHttpServer());
    await agent
      .post('/api/auth/sign-in/email')
      .set('origin', origin)
      .send({ email, password })
      .expect(200);
    const res = await agent.get('/api/users').expect(200);
    await agent.post('/api/auth/sign-out').set('origin', origin).send({}).expect(200);
    const body = res.body as Record<string, unknown>[];
    // Genau diese Felder (S1.3) – keine weiteren, z. B. kein tenantId.
    for (const user of body) {
      expect(Object.keys(user).sort()).toEqual(['email', 'id', 'name', 'role', 'supervisor']);
    }
    return body.map(({ email, role }) => ({ email, role }) as { email: string; role: string });
  }

  const sortiert = (users: { email: string; role: string }[]) =>
    [...users].sort((a, b) => a.email.localeCompare(b.email));

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication<NestExpressApplication>({ bodyParser: false });
    configureApp(app);
    await app.init();

    prisma = createSystemPrisma();
    await resetRateLimits(prisma);
    auth = app.get<Auth>(AUTH);
    origin = new URL((await auth.$context).baseURL).origin;
  });

  afterAll(async () => {
    // Session und Account werden per onDelete: Cascade mitgelöscht.
    await prisma.user.deleteMany({ where: { tenantId: { in: tenantIds } } });
    await prisma.tenant.deleteMany({ where: { id: { in: tenantIds } } });
    await prisma.$disconnect();
    await app.close();
  });

  it('Admin A sieht nur Nutzer von A, Admin B nur Nutzer von B', async () => {
    const firmaA = await createFirma('A');
    const firmaB = await createFirma('B');

    const sichtA = await usersSeenBy(firmaA.admin.email);
    const sichtB = await usersSeenBy(firmaB.admin.email);

    // Genau die eigenen Nutzer (verglichen über E-Mail und Rolle).
    expect(sortiert(sichtA)).toEqual(sortiert(firmaA.users));
    expect(sortiert(sichtB)).toEqual(sortiert(firmaB.users));

    // Ausdrücklich: keine Überschneidung.
    const emailsA = sichtA.map((u) => u.email);
    for (const user of firmaB.users) {
      expect(emailsA).not.toContain(user.email);
    }
  });

  it('GET /api/users ohne Anmeldung: 401', async () => {
    await request(app.getHttpServer()).get('/api/users').expect(401);
  });
});
