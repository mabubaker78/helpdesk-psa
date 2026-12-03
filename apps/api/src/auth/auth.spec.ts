import { memoryAdapter } from 'better-auth/adapters/memory';
import { createAuth, type Auth } from './auth';
import { captureResetToken, RESET_IDENTIFIER_PREFIX } from './invite-link';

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
  it('Mitarbeiter kann supervisorId über update-user nicht setzen', async () => {
    const user = await createUser('mitarbeiter@example.com', 'EMPLOYEE', 'tenant-a');
    const cookie = await signIn('mitarbeiter@example.com');

    const res = await post(auth, '/update-user', { supervisorId: 'irgendwer' }, cookie);

    expect(res.status).toBe(400);
    expect(storedUser(user.id).supervisorId ?? null).toBeNull();
  });

  describe('Einladungslink (Reset-Token)', () => {
    /** Nutzer ohne Passwort – so legt ihn POST /api/users an. */
    async function createInvitee(email: string) {
      const ctx = await auth.$context;
      return ctx.internalAdapter.createUser(
        { email, name: 'Neu', emailVerified: false, role: 'EMPLOYEE', tenantId: 'tenant-a' },
        { method: 'admin' },
      );
    }

    const requestToken = (email: string) =>
      captureResetToken(() => auth.api.requestPasswordReset({ body: { email } }));

    const resetTokens = () =>
      db.verification.filter((v) => String(v.identifier).startsWith(RESET_IDENTIFIER_PREFIX));

    it('/request-password-reset ist über HTTP gesperrt (404)', async () => {
      await createInvitee('neu@example.com');
      const res = await post(auth, '/request-password-reset', { email: 'neu@example.com' });
      expect(res.status).toBe(404);
      expect(resetTokens()).toHaveLength(0);
    });

    it('Token kommt nur beim Aufrufer an, der es anfordert', async () => {
      const user = await createInvitee('neu@example.com');

      // Ohne captureResetToken: kein Fehler, das Token wird verworfen.
      await expect(
        auth.api.requestPasswordReset({ body: { email: 'neu@example.com' } }),
      ).resolves.toBeDefined();

      const token = await requestToken('neu@example.com');
      expect(token).toEqual(expect.any(String));
      expect(resetTokens()).toEqual([
        expect.objectContaining({ identifier: RESET_IDENTIFIER_PREFIX + token, value: user.id }),
      ]);
    });

    it('Gültigkeit 72 Stunden', async () => {
      await createInvitee('neu@example.com');
      const before = Date.now();
      await requestToken('neu@example.com');
      const expiresAt = new Date(resetTokens()[0].expiresAt as Date).getTime();
      const hours = (expiresAt - before) / 3_600_000;
      expect(hours).toBeGreaterThan(71.9);
      expect(hours).toBeLessThan(72.1);
    });

    it('neuer Link macht den alten ungültig – Tokens anderer Nutzer bleiben', async () => {
      await createInvitee('a@example.com');
      await createInvitee('b@example.com');
      const tokenB = await requestToken('b@example.com');
      const alt = await requestToken('a@example.com');
      const neu = await requestToken('a@example.com');

      const identifiers = resetTokens().map((v) => v.identifier);
      expect(identifiers).not.toContain(RESET_IDENTIFIER_PREFIX + alt);
      expect(identifiers).toContain(RESET_IDENTIFIER_PREFIX + neu);
      expect(identifiers).toContain(RESET_IDENTIFIER_PREFIX + tokenB);

      const res = await post(auth, '/reset-password', { token: alt, newPassword: PASSWORD });
      expect(res.status).toBe(400);
    });

    it('Link setzt das erste Passwort und ist danach verbraucht', async () => {
      await createInvitee('neu@example.com');
      const token = await requestToken('neu@example.com');

      const res = await post(auth, '/reset-password', { token, newPassword: PASSWORD });
      expect(res.status).toBe(200);
      await signIn('neu@example.com');

      const again = await post(auth, '/reset-password', { token, newPassword: PASSWORD });
      expect(again.status).toBe(400);
    });

    it('Passwort unter 12 Zeichen wird abgelehnt', async () => {
      await createInvitee('neu@example.com');
      const token = await requestToken('neu@example.com');

      const res = await post(auth, '/reset-password', { token, newPassword: 'kurz-123456' });
      expect(res.status).toBe(400);
    });

    it('neues Passwort per Link beendet bestehende Sessions', async () => {
      await createUser('mitarbeiter@example.com', 'EMPLOYEE', 'tenant-a');
      await signIn('mitarbeiter@example.com');
      expect(db.session).toHaveLength(1);

      const token = await requestToken('mitarbeiter@example.com');
      await post(auth, '/reset-password', { token, newPassword: `${PASSWORD}-neu` });
      expect(db.session).toHaveLength(0);
    });
  });
});
