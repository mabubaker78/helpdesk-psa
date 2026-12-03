/**
 * Seed: legt den ersten Tenant mit Admin an – und für Entwicklung/Tests
 * eine zweite Firma (B) mit Admin, um die Mandanten-Trennung auszuprobieren.
 * Aufruf: pnpm --filter api db:seed
 *
 * Alle Werte kommen aus der .env im Hauptordner – kein Passwort im Code.
 * Mehrfaches Ausführen ist unschädlich: Vorhandenes wird nicht überschrieben.
 * Läuft über den Owner-Zugang (DATABASE_URL), nicht über die App-Rollen.
 */
import path from 'node:path';
import { config } from 'dotenv';
import { PrismaPg } from '@prisma/adapter-pg';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import { PrismaClient } from '../src/generated/prisma/client';
import { createAuth } from '../src/auth/auth';

config({ path: path.resolve(__dirname, '../../../.env'), quiet: true });

function readEnv(name: string): string | undefined {
  return process.env[name]?.trim() || undefined;
}

function requireEnv(name: string): string {
  const value = readEnv(name);
  if (!value) {
    throw new Error(`${name} fehlt in der .env im Hauptordner.`);
  }
  return value;
}

type AuthContext = Awaited<ReturnType<typeof createAuth>['$context']>;

interface FirmaSeed {
  tenantName: string;
  tenantSlug: string;
  adminEmail: string;
  adminPassword: string;
  /** Name der Passwort-Variable, nur für Meldungen. */
  passwordVar: string;
}

/** Legt Tenant, Admin und Passwort-Konto an, soweit sie fehlen. */
async function seedFirma(prisma: PrismaClient, ctx: AuthContext, firma: FirmaSeed) {
  const adminEmail = firma.adminEmail.toLowerCase();
  if (firma.adminPassword.length < 12) {
    throw new Error(`${firma.passwordVar} muss mindestens 12 Zeichen haben.`);
  }

  // 1. Tenant über den eindeutigen slug anlegen (oder vorhandenen nehmen).
  const tenant = await prisma.tenant.upsert({
    where: { slug: firma.tenantSlug },
    update: {},
    create: { name: firma.tenantName, slug: firma.tenantSlug },
  });
  console.log(`Tenant: ${tenant.name} (${tenant.slug})`);

  // 2. Admin anlegen, falls es ihn noch nicht gibt.
  let admin = await prisma.user.findUnique({ where: { email: adminEmail } });
  if (admin) {
    // Eine E-Mail ist global eindeutig – gehört sie zu einer anderen Firma,
    // ist die .env falsch. Nicht still weitermachen.
    if (admin.tenantId !== tenant.id) {
      throw new Error(`${adminEmail} gehört bereits zu einem anderen Tenant.`);
    }
    console.log(`Admin ${adminEmail} existiert bereits – wird nicht verändert.`);
  } else {
    // role und tenantId haben input: false – das gilt nur für Anfragen von
    // außen. Unser Server-Code darf sie über den internalAdapter setzen.
    const created = await ctx.internalAdapter.createUser(
      {
        email: adminEmail,
        name: 'Administrator',
        emailVerified: true,
        role: 'ADMIN',
        tenantId: tenant.id,
      },
      { method: 'admin' },
    );
    admin = await prisma.user.findUniqueOrThrow({ where: { id: created.id } });
    console.log(`Admin ${adminEmail} angelegt.`);
  }

  // 3. Passwort-Konto (providerId "credential") anlegen, falls es fehlt –
  //    z. B. wenn ein früherer Lauf nach dem User abgebrochen ist.
  const hasPassword = await prisma.account.findFirst({
    where: { userId: admin.id, providerId: 'credential' },
  });
  if (!hasPassword) {
    await ctx.internalAdapter.linkAccount({
      userId: admin.id,
      providerId: 'credential',
      accountId: admin.id,
      password: await ctx.password.hash(firma.adminPassword),
    });
    console.log(`Passwort aus ${firma.passwordVar} gesetzt.`);
  }
}

/** Firma B nur für Entwicklung/Tests – nie in Produktion, nur wenn konfiguriert. */
function firmaBFromEnv(): FirmaSeed | undefined {
  if (process.env.NODE_ENV === 'production') {
    console.log('Firma B übersprungen (NODE_ENV=production).');
    return undefined;
  }
  const names = [
    'SEED_B_TENANT_NAME',
    'SEED_B_TENANT_SLUG',
    'SEED_B_ADMIN_EMAIL',
    'SEED_B_ADMIN_PASSWORD',
  ] as const;
  const missing = names.filter((name) => !readEnv(name));
  if (missing.length > 0) {
    console.log(`Firma B übersprungen (fehlt in der .env: ${missing.join(', ')}).`);
    return undefined;
  }
  return {
    tenantName: requireEnv('SEED_B_TENANT_NAME'),
    tenantSlug: requireEnv('SEED_B_TENANT_SLUG'),
    adminEmail: requireEnv('SEED_B_ADMIN_EMAIL'),
    adminPassword: requireEnv('SEED_B_ADMIN_PASSWORD'),
    passwordVar: 'SEED_B_ADMIN_PASSWORD',
  };
}

async function main() {
  const firmen: FirmaSeed[] = [
    {
      tenantName: requireEnv('SEED_TENANT_NAME'),
      tenantSlug: requireEnv('SEED_TENANT_SLUG'),
      adminEmail: requireEnv('SEED_ADMIN_EMAIL'),
      adminPassword: requireEnv('SEED_ADMIN_PASSWORD'),
      passwordVar: 'SEED_ADMIN_PASSWORD',
    },
  ];
  const firmaB = firmaBFromEnv();
  if (firmaB) firmen.push(firmaB);

  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: requireEnv('DATABASE_URL') }),
  });

  try {
    // Dieselbe Better-Auth-Konfiguration wie in der App → gleiches Hash-Verfahren.
    const auth = createAuth({
      database: prismaAdapter(prisma, { provider: 'postgresql' }),
      secret: requireEnv('BETTER_AUTH_SECRET'),
      baseURL: requireEnv('BETTER_AUTH_URL'),
    });
    const ctx = await auth.$context;

    for (const firma of firmen) {
      await seedFirma(prisma, ctx, firma);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
