import { memoryAdapter } from 'better-auth/adapters/memory';
import { createAuth, type Auth } from './auth';

const BASE_URL = 'http://localhost:5173';
const PASSWORD = 'ein-sicheres-test-passwort';

type MemoryDb = Record<string, Record<string, unknown>[]>;

/** Schickt eine JSON-Anfrage an den Better-Auth-Handler, wie es ein Browser täte. */
function post(auth: Auth, path: string, body: unknown, cookie?: string) {
  return auth.handler(
    new Request(`${BASE_URL}/api/auth${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: BASE_URL,
        ...(cookie ? { cookie } : {}),
      },
      body: JSON.stringify(body),
    }),
  );
}

describe('Better-Auth-Konfiguration', () => {
  let db: MemoryDb;
  let auth: Auth;

  beforeEach(() => {
    db = { user: [], session: [], account: [], verification: [], rateLimit: [] };
    auth = createAuth({
      database: memoryAdapter(db),
      secret: 'test-secret-mit-mindestens-32-zeichen-lang',
      baseURL: BASE_URL,
    });
  });

  /** Legt einen Nutzer mit Passwort an – so wie später das Seed-Skript. */
  async function createUser(email: string, role: string, tenantId: string) {
    const ctx = await auth.$context;
    const user = await ctx.internalAdapter.createUser(
      {
        email,
        name: 'Test',
        emailVerified: true,
        role,
        tenantId,
      },
      { method: 'admin' },
    );
    await ctx.internalAdapter.linkAccount({
      userId: user.id,
      providerId: 'credential',
      accountId: user.id,
      password: await ctx.password.hash(PASSWORD),
    });
    return user;
  }

  async function signIn(email: string) {
    const res = await post(auth, '/sign-in/email', { email, password: PASSWORD });
    expect(res.status).toBe(200);
    const cookie = res.headers.get('set-cookie');
    expect(cookie).toContain('HttpOnly');
    return cookie!.split(';')[0];
  }

  afterEach(() => jest.restoreAllMocks());

  const storedUser = (id: string) => db.user.find((u) => u.id === id)!;

  it('Mitarbeiter kann sich anmelden und bekommt ein httpOnly-Session-Cookie', async () => {
    await createUser('mitarbeiter@example.com', 'EMPLOYEE', 'tenant-a');

    await signIn('mitarbeiter@example.com');
  });

  it('Mitarbeiter kann sich über update-user NICHT selbst zum Admin machen oder den Tenant wechseln', async () => {
    const user = await createUser('mitarbeiter@example.com', 'EMPLOYEE', 'tenant-a');
    const cookie = await signIn('mitarbeiter@example.com');

    const res = await post(
      auth,
      '/update-user',
      { name: 'Neuer Name', role: 'ADMIN', tenantId: 'tenant-b' },
      cookie,
    );

    // Better Auth lehnt Felder mit input: false ab.
    expect(res.status).toBe(400);
    expect(storedUser(user.id)).toMatchObject({
      role: 'EMPLOYEE',
      tenantId: 'tenant-a',
      name: 'Test',
    });
  });

  it('Mitarbeiter kann role auch allein nicht ändern', async () => {
    const user = await createUser('mitarbeiter@example.com', 'EMPLOYEE', 'tenant-a');
    const cookie = await signIn('mitarbeiter@example.com');

    await post(auth, '/update-user', { role: 'ADMIN' }, cookie);

    expect(storedUser(user.id).role).toBe('EMPLOYEE');
  });

  it('öffentliche Registrierung ist abgeschaltet – auch mit role und tenantId im Body', async () => {
    const res = await post(auth, '/sign-up/email', {
      email: 'angreifer@example.com',
      password: PASSWORD,
      name: 'Angreifer',
      role: 'ADMIN',
      tenantId: 'tenant-a',
    });

    expect(res.ok).toBe(false);
    expect(db.user).toHaveLength(0);
  });

  it('falsches Passwort wird abgelehnt', async () => {
    await createUser('mitarbeiter@example.com', 'EMPLOYEE', 'tenant-a');

    const res = await post(auth, '/sign-in/email', {
      email: 'mitarbeiter@example.com',
      password: 'falsch-falsch-falsch',
    });

    expect(res.status).toBe(401);
  });

  it('Login ist auf 5 Versuche pro Minute begrenzt (Rate Limiting)', async () => {
    const versuch = () =>
      post(auth, '/sign-in/email', {
        email: 'niemand@example.com',
        password: 'falsch-falsch-falsch',
      });

    // Erwartete Warnungen "User not found" ausblenden
    jest.spyOn(console, 'warn').mockImplementation(() => {});

    for (let i = 0; i < 5; i++) {
      expect((await versuch()).status).not.toBe(429);
    }
    expect((await versuch()).status).toBe(429);
  });
});
