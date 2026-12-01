/**
 * Seed: legt einen ersten Tenant und einen Admin-Nutzer an.
 * Aufruf: pnpm --filter api db:seed
 *
 * Alle Werte kommen aus der .env im Hauptordner – kein Passwort im Code.
 * Mehrfaches Ausführen ist unschädlich: Vorhandenes wird nicht überschrieben.
 */
import path from 'node:path';
import { config } from 'dotenv';
import { PrismaPg } from '@prisma/adapter-pg';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import { PrismaClient } from '../src/generated/prisma/client';
import { createAuth } from '../src/auth/auth';

config({ path: path.resolve(__dirname, '../../../.env'), quiet: true });

function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`${name} fehlt in der .env im Hauptordner.`);
  }
  return value;
}

async function main() {
  const tenantName = requireEnv('SEED_TENANT_NAME');
  const tenantSlug = requireEnv('SEED_TENANT_SLUG');
  const adminEmail = requireEnv('SEED_ADMIN_EMAIL').toLowerCase();
  const adminPassword = requireEnv('SEED_ADMIN_PASSWORD');
  if (adminPassword.length < 12) {
    throw new Error('SEED_ADMIN_PASSWORD muss mindestens 12 Zeichen haben.');
  }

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

    // 1. Tenant über den eindeutigen slug anlegen (oder vorhandenen nehmen).
    const tenant = await prisma.tenant.upsert({
      where: { slug: tenantSlug },
      update: {},
      create: { name: tenantName, slug: tenantSlug },
    });
    console.log(`Tenant: ${tenant.name} (${tenant.slug})`);

    // 2. Admin anlegen, falls es ihn noch nicht gibt.
    let admin = await prisma.user.findUnique({ where: { email: adminEmail } });
    if (admin) {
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
        password: await ctx.password.hash(adminPassword),
      });
      console.log('Passwort aus SEED_ADMIN_PASSWORD gesetzt.');
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
