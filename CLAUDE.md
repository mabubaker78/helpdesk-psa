# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Überblick

Helpdesk/PSA-Anwendung als pnpm-Monorepo (pnpm 12, Node ≥ 22.12, getestet mit Node 24):

- `apps/api` – NestJS 12, **CommonJS**, Prisma 7 (PostgreSQL), Better Auth. Nest-spezifische Hinweise: `apps/api/AGENTS.md`.
- `apps/web` – React + Vite + Tailwind 4 + shadcn/ui (Stil `radix-nova`), ESM.
- `packages/shared` (`@helpdesk/shared`) – gemeinsame Typen; wird aus `dist/` konsumiert, muss also gebaut sein.
- `docker-compose.yml` – PostgreSQL 17 (Port **5433**) und Redis 7 (6379), beide nur auf 127.0.0.1. Redis wird noch nicht genutzt.

Stories haben Nummern wie `S1.1`; pro Story ein Feature-Branch (`feature/s1.1-login`) und ein PR nach `main`. Code-Kommentare, Commit-Messages und UI-Texte sind auf Deutsch.

## Befehle

```bash
docker compose up -d                      # Postgres + Redis
cp .env.example .env                      # einzige .env, im Repo-Root (Secrets ausfüllen)
pnpm install
pnpm --filter @helpdesk/shared build
pnpm --filter api exec prisma generate    # Client nach apps/api/src/generated (gitignored)
pnpm --filter api exec prisma migrate dev
pnpm --filter api db:seed                 # erster Tenant + Admin aus SEED_* in .env, idempotent

pnpm dev                                  # alle Pakete parallel (API :3000, Web :5173)
pnpm -r lint | pnpm -r test | pnpm -r build
```

API-Tests (Jest + ts-jest, läuft mit `--experimental-vm-modules`):

```bash
pnpm --filter api test                                # Unit-Tests (*.spec.ts neben dem Code)
pnpm --filter api test -- src/auth/auth.spec.ts       # eine Datei
pnpm --filter api test -- -t "update-user"            # nach Testnamen
pnpm --filter api test:e2e                            # test/*.e2e-spec.ts, braucht laufende DB
```

Die e2e-Tests nutzen die echte DB aus `.env`, legen eigene Tenants/User an und löschen sie wieder. Jeder Login-Versuch zählt gegen das Rate Limit (5/min, lokal ein gemeinsamer Zähler).

Lint: API mit `oxlint --type-aware`, Web mit ESLint.

## Architektur

### Request-Fluss

Browser → Vite-Dev-Server (:5173) → Proxy `/api` → API (:3000), mit `xfwd: true`. Es gibt kein CORS; später übernimmt Nginx dieselbe Rolle. `BETTER_AUTH_URL` ist deshalb die **Browser-Origin** (`http://localhost:5173`), nicht die API-Adresse. Better Auth prüft die `Origin` aller POST-Anfragen dagegen.

### API-Bootstrap (`apps/api/src/setup-app.ts`)

`main.ts` erstellt die App mit `bodyParser: false`, danach baut `configureApp()` die Pipeline in dieser Reihenfolge:

1. `trust proxy: 'loopback'`
2. Better-Auth-Middleware für `/api/auth/*`. Sie läuft **vor** dem Body-Parser, weil Better Auth den rohen Body braucht.
3. JSON- und urlencoded-Parser
4. Global Prefix `api`

Die e2e-Tests rufen dasselbe `configureApp()` auf. Neue globale Middleware gehört dorthin, nicht in `main.ts`.

### Auth (`apps/api/src/auth/`)

- `auth.ts` → `createAuth({ database, secret, baseURL })` ist die **einzige** Better-Auth-Konfiguration. Sie wird genutzt von:
  - der App (über den `AUTH`-Provider in `auth.module.ts` mit `prismaAdapter`)
  - dem Seed-Skript (`prisma/seed.ts`)
  - den Unit-Tests (`memoryAdapter`, Anfragen direkt über `auth.handler(new Request(...))`)
- Bewusst **kein** `@thallesp/nestjs-better-auth`: Handler, Guard und Decorators sind selbst geschrieben.
- **Globaler `AuthGuard`** (`APP_GUARD`): Jede Nest-Route braucht eine Session, außer sie ist mit `@AllowAnonymous()` markiert. Die Session steht danach in `request.authSession` und ist per `@CurrentSession()` erreichbar. Die Routen `/api/auth/*` beantwortet die Middleware, sie erreichen Nest gar nicht.
- **Mandanten:** ein eigenes `Tenant`-Modell, `User.tenantId` ist Pflicht. Das Organization-Plugin von Better Auth wird bewusst nicht genutzt.
- `role` und `tenantId` sind `additionalFields` mit **`input: false`**. Clients können sie über `sign-up` oder `update-user` nicht setzen, sonst könnte sich ein Mitarbeiter selbst zum Admin machen. Das sichern Tests in `auth.spec.ts` und `test/auth.e2e-spec.ts` ab. Niemals auf `input: true` stellen. Änderungen laufen nur über Server-Code, z. B. `ctx.internalAdapter`.
- Öffentliche Registrierung ist aus (`disableSignUp`). User entstehen nur über Server-Code; der erste kommt aus dem Seed.
- **Rate Limiting** von Better Auth mit `storage: 'database'` (Tabelle `RateLimit`). Die Client-IP liest Better Auth nur aus `x-client-ip`. Diesen Header setzt die Middleware immer aus `req.ip` und überschreibt damit jeden Wert vom Client.
- Rollen sind an drei Stellen definiert und müssen synchron bleiben: Prisma-Enum `Role`, `ROLES` in `auth.ts`, `Role` in `@helpdesk/shared`.

### Prisma (`apps/api/prisma`)

- `prisma.config.ts` lädt die Root-`.env` und enthält die Datasource-URL; im Schema steht keine URL.
- Der Generator `prisma-client` mit `moduleFormat = "cjs"` schreibt nach `src/generated/prisma`. Import über `../generated/prisma/client`.
- `PrismaService` nutzt den Driver-Adapter `@prisma/adapter-pg`. `PrismaModule` ist global.
- `migrate dev` generiert **nicht** automatisch, nach jeder Schemaänderung also: Migration, dann `prisma generate`.
- Auf Prisma **7** bleiben: Der Better-Auth-Prisma-Adapter unterstützt Prisma 8 nicht.
- Die Modelle `User`, `Session`, `Account`, `Verification` und `RateLimit` entsprechen den Feldnamen, die Better Auth erwartet. Felder nicht umbenennen.

### ESM und CommonJS

Die API kompiliert zu CommonJS (`module: nodenext`, kein `"type": "module"`). ESM-only-Pakete wie Better Auth und Nest 12 lädt sie per `require(esm)` aus Node. Jest bildet relative `.js`-Imports (im generierten Prisma-Client) über `moduleNameMapper` auf `.ts` ab, in `jest.config.ts` und in `test/jest-e2e.json`. Das Seed-Skript läuft mit `tsx`.

### Web (`apps/web/src`)

- `lib/auth-client.ts`: `createAuthClient()` ohne `baseURL`, also gleiche Origin über den Proxy.
- `App.tsx` zeigt anhand von `authClient.useSession()` entweder `LoginPage` oder `HomePage`.
- `lib/api.ts` kapselt Aufrufe der eigenen API wie `GET /api/me`.
- Alias `@/` → `src/`.
- `buttonVariants` liegt in `components/ui/button-variants.ts`, nicht in `button.tsx`. Grund ist die Lint-Regel `react-refresh/only-export-components`. Von shadcn generierte Komponenten, die `buttonVariants` aus `@/components/ui/button` importieren, müssen angepasst werden.

## Arbeitsweise

- Vor jeder Story: aktuelle Doku der betroffenen Bibliotheken prüfen,
  dann einen Plan zeigen und auf Okay warten.
- Immer nur ein Schritt, vorher kurz und einfach auf Deutsch erklären,
  was und warum. Dann auf Okay warten.
- Ein Commit pro funktionierendem Schritt, auf dem Feature-Branch.
  Niemals auf main committen, niemals mergen. PR erstellen ja, mergen
  macht der Entwickler.
- Keine neuen Abhängigkeiten ohne Rückfrage. Bordmittel oder eigener
  Code vor Fremdpaketen, besonders bei Auth und Sicherheit.
- Secrets niemals ausgeben: keine Werte aus .env, keine Passwörter,
  Tokens oder Cookies in Ausgabe, Befehlszeile oder Commits. Höchstens
  Länge oder "gleich/ungleich".
- Laufende Prozesse des Entwicklers (z. B. pnpm dev) nicht selbst
  beenden, sondern Bescheid sagen.

## Definition of Done

Eine Story ist fertig, wenn:
- pnpm -r lint, pnpm -r test, pnpm --filter api test:e2e und
  pnpm -r build grün sind,
- neue Sicherheitsregeln einen Test haben, der bei Verletzung fehlschlägt,
- .env.example aktuell ist (nur Platzhalter),
- CLAUDE.md bei Architekturänderungen angepasst ist,
- der PR vom Product Owner abgenommen ist.

## Offene Punkte für Produktion (S0.3)

- trust proxy: 'loopback' passt nicht, wenn die API im Docker-Container
  hinter Nginx läuft. Proxy-Adresse über Umgebungsvariable setzen, sonst
  teilen sich alle Nutzer einen Rate-Limit-Zähler.
- Node-Version festschreiben: engines in package.json, .nvmrc und das
  Docker-Image node:24.
