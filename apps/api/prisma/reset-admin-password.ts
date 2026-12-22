/**
 * Setzt das Passwort eines Admins neu und beendet danach alle seine Sitzungen.
 * Aufruf (in einem eigenen Terminal, nicht über eine Pipe):
 *   pnpm --filter api db:admin-password            → Admin aus SEED_ADMIN_EMAIL (Firma A)
 *   pnpm --filter api db:admin-password -- <email> → anderer Admin
 *
 * Das neue Passwort wird verdeckt abgefragt (zweimal) und nur als Hash
 * gespeichert. Es wird nie angezeigt, geloggt, als Argument übergeben oder in
 * eine Datei geschrieben. Läuft über den Owner-Zugang (DATABASE_URL), wie das
 * Seed-Skript, und nutzt dieselbe Better-Auth-Konfiguration wie die App.
 */
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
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

class Abbruch extends Error {}

/**
 * Liest eine Zeile ohne Echo direkt vom Terminal (Raw-Mode).
 * Es wird nichts ausgegeben, auch keine Sternchen.
 */
function readHidden(prompt: string): Promise<string> {
  const stdin = process.stdin;
  process.stdout.write(prompt);
  stdin.setRawMode(true);
  stdin.resume();
  stdin.setEncoding('utf8');

  return new Promise((resolve, reject) => {
    let value = '';
    const finish = (error?: Error) => {
      stdin.off('data', onData);
      stdin.setRawMode(false);
      stdin.pause();
      process.stdout.write('\n');
      if (error) reject(error);
      else resolve(value);
    };
    const onData = (chunk: string) => {
      // Pfeiltasten u. Ä. (Escape-Sequenzen) ignorieren.
      if (chunk.startsWith('\u001b')) return;
      for (const char of chunk) {
        if (char === '\u0003' || char === '\u0004') {
          // Strg+C / Strg+D
          finish(new Abbruch('Abgebrochen.'));
          return;
        }
        if (char === '\r' || char === '\n') {
          finish();
          return;
        }
        if (char === '\u007f' || char === '\b') {
          // Letztes sichtbares Zeichen löschen, auch wenn es aus mehreren
          // Code Points besteht (z. B. Emoji mit Hautfarbe).
          const graphemes = Array.from(new Intl.Segmenter().segment(value), (s) => s.segment);
          value = graphemes.slice(0, -1).join('');
          continue;
        }
        // Übrige Steuerzeichen gehören nicht ins Passwort.
        if (char < ' ') continue;
        value += char;
      }
    };
    stdin.on('data', onData);
  });
}

async function askYes(question: string): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await rl.question(question);
    return answer.trim().toLowerCase() === 'ja';
  } finally {
    rl.close();
  }
}

async function main() {
  // Nur interaktiv: Ohne Terminal gäbe es keine verdeckte Eingabe, und ein
  // Passwort aus einer Pipe oder Datei soll es gar nicht erst geben.
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error('Bitte in einem interaktiven Terminal starten (keine Pipe, keine Umleitung).');
  }

  const email = (process.argv[2] ?? requireEnv('SEED_ADMIN_EMAIL')).trim().toLowerCase();

  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: requireEnv('DATABASE_URL') }),
  });

  try {
    const auth = createAuth({
      database: prismaAdapter(prisma, { provider: 'postgresql' }),
      secret: requireEnv('BETTER_AUTH_SECRET'),
      baseURL: requireEnv('BETTER_AUTH_URL'),
    });
    const ctx = await auth.$context;

    // 1. Nutzer prüfen: muss existieren, Admin sein und ein Passwort-Konto haben.
    const user = await prisma.user.findUnique({
      where: { email },
      include: { tenant: { select: { name: true, slug: true } } },
    });
    if (!user) {
      throw new Error(`Kein Nutzer mit der E-Mail ${email} gefunden.`);
    }
    if (user.role !== 'ADMIN') {
      throw new Error(`${email} ist kein Admin (Rolle ${user.role}). Abbruch.`);
    }
    const account = await ctx.internalAdapter.findCredentialAccount(user.id);
    // updatePassword ändert nur das Konto mit accountId = userId (so legen
    // Seed und UserProvisioningService es an). Sonst würde es still nichts tun.
    if (!account || account.accountId !== user.id) {
      throw new Error(`${email} hat kein passendes Passwort-Konto. Abbruch.`);
    }

    console.log(`Admin: ${email}`);
    console.log(`Firma: ${user.tenant.name} (${user.tenant.slug})`);
    if (!(await askYes('Passwort für diesen Admin neu setzen? Mit "ja" bestätigen: '))) {
      throw new Abbruch('Abgebrochen, nichts geändert.');
    }

    // 2. Neues Passwort verdeckt abfragen, zweimal.
    const { minPasswordLength, maxPasswordLength } = ctx.password.config;
    const password = await readHidden(`Neues Passwort (mindestens ${minPasswordLength} Zeichen): `);
    if (password.length < minPasswordLength) {
      throw new Error(`Das Passwort muss mindestens ${minPasswordLength} Zeichen haben. Nichts geändert.`);
    }
    if (password.length > maxPasswordLength) {
      throw new Error(`Das Passwort darf höchstens ${maxPasswordLength} Zeichen haben. Nichts geändert.`);
    }
    const repeat = await readHidden('Passwort wiederholen: ');
    if (repeat !== password) {
      throw new Error('Die Eingaben stimmen nicht überein. Nichts geändert.');
    }

    // 3. Hash mit demselben Verfahren wie die App setzen und Schreiben prüfen.
    await ctx.internalAdapter.updatePassword(user.id, await ctx.password.hash(password));
    const updated = await ctx.internalAdapter.findCredentialAccount(user.id);
    if (!updated?.password || !(await ctx.password.verify({ hash: updated.password, password }))) {
      throw new Error('Das Passwort konnte nicht gespeichert werden. Sitzungen wurden nicht beendet.');
    }
    console.log('Passwort neu gesetzt.');

    // 4. Alle Sitzungen dieses Admins beenden (auch eventuell fremde).
    const before = await prisma.session.count({ where: { userId: user.id } });
    await ctx.internalAdapter.deleteUserSessions(user.id);
    const after = await prisma.session.count({ where: { userId: user.id } });
    if (after > 0) {
      throw new Error(`Es sind noch ${after} Sitzungen übrig. Bitte prüfen.`);
    }
    console.log(`Sitzungen beendet: ${before}.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  // Nur die eigene Meldung ausgeben, keine Fehlerobjekte (könnten Daten enthalten).
  if (error instanceof Abbruch) {
    console.error(error.message);
  } else if (error instanceof Error && !('code' in error)) {
    console.error(error.message);
  } else {
    console.error('Datenbankfehler. Nichts weiter ausgegeben, siehe Code im Skript.');
  }
  process.exit(1);
});
