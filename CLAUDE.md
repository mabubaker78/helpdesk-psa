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
pnpm --filter api db:roles                # LOGIN + Passwort für helpdesk_app/helpdesk_auth aus .env
pnpm --filter api db:seed                 # Tenant + Admin aus SEED_*, Firma B aus SEED_B_* (nicht in Produktion), idempotent
pnpm --filter api db:admin-password       # Passwort eines Admins neu setzen (Standard: SEED_ADMIN_EMAIL, sonst `-- <email>`), nur im interaktiven Terminal, beendet seine Sitzungen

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

Die e2e-Tests nutzen die echte DB aus `.env`, legen eigene Tenants/User über den Owner-Zugang an (`test/system-prisma.ts`) und löschen sie wieder. Jeder Login-Versuch zählt gegen das Rate Limit (5/min, lokal ein gemeinsamer Zähler). Darum leeren die Login-Tests vorher die Tabelle `RateLimit`. `users.e2e-spec.ts` meldet jeden Nutzer zusätzlich mit eigener `X-Forwarded-For`-Adresse (`198.51.100.x`) an; das wirkt, weil `trust proxy` Loopback vertraut.

Nach `prisma migrate reset` (löscht alle Daten) müssen `db:roles` und `db:seed` erneut laufen.

Lint: API mit `oxlint --type-aware`, Web mit ESLint.

## Architektur

### Request-Fluss

Browser → Vite-Dev-Server (:5173) → Proxy `/api` → API (:3000), mit `xfwd: true`. Es gibt kein CORS; später übernimmt Nginx dieselbe Rolle. `BETTER_AUTH_URL` ist deshalb die **Browser-Origin** (`http://localhost:5173`), nicht die API-Adresse. Better Auth prüft die `Origin` aller POST-Anfragen dagegen.

### API-Bootstrap (`apps/api/src/setup-app.ts`)

`main.ts` erstellt die App mit `bodyParser: false`, danach baut `configureApp()` die Pipeline in dieser Reihenfolge:

0. Tenant-Kontext: `runWithTenantContext` öffnet pro Anfrage einen leeren AsyncLocalStorage-Kontext. Der `AuthGuard` befüllt ihn später.
1. `trust proxy: 'loopback'`
2. Better-Auth-Middleware für `/api/auth/*`. Sie läuft **vor** dem Body-Parser, weil Better Auth den rohen Body braucht.
3. JSON- und urlencoded-Parser
4. Global Prefix `api`
5. Globale `ValidationPipe` mit `whitelist`, `forbidNonWhitelisted` und `transform`: Unbekannte Felder im Body (z. B. `tenantId`) ergeben 400.

Die e2e-Tests rufen dasselbe `configureApp()` auf. Neue globale Middleware gehört dorthin, nicht in `main.ts`.

DTOs mit `class-validator`: Für Felder, die fehlen dürfen, aber nicht `null` sein dürfen, `@ValidateIf((_, v) => v !== undefined)` statt `@IsOptional()` nutzen. `@IsOptional()` lässt `null` durch.

Swagger (`src/swagger.ts`) läuft unter `/api/docs`, aber nur bei `SWAGGER_ENABLED=true` **und** `NODE_ENV` ungleich `production`. `main.ts` richtet es ein, die e2e-Tests nicht. Neue Endpunkte bekommen `@ApiTags`, `@ApiOperation` und Antwort-DTOs.

### Auth (`apps/api/src/auth/`)

- `auth.ts` → `createAuth({ database, secret, baseURL })` ist die **einzige** Better-Auth-Konfiguration. Sie wird genutzt von:
  - der App (über den `AUTH`-Provider in `auth.module.ts` mit `prismaAdapter`)
  - dem Seed-Skript (`prisma/seed.ts`)
  - den Unit-Tests (`memoryAdapter`, Anfragen direkt über `auth.handler(new Request(...))`)
- Bewusst **kein** `@thallesp/nestjs-better-auth`: Handler, Guard und Decorators sind selbst geschrieben.
- **Globaler `AuthGuard`** (`APP_GUARD`): Jede Nest-Route braucht eine Session, außer sie ist mit `@AllowAnonymous()` markiert. Die Session steht danach in `request.authSession` und ist per `@CurrentSession()` erreichbar. Die Routen `/api/auth/*` beantwortet die Middleware, sie erreichen Nest gar nicht.
- **Rollen:** Der globale `RolesGuard` läuft nach dem `AuthGuard` und prüft `@Roles('ADMIN', …)` gegen die Rolle aus `request.authSession`, nie aus Anfrage-Daten. Ohne `@Roles` reicht eine Session. `@Roles` zusammen mit `@AllowAnonymous` wird abgelehnt (fail closed). Rollen-Matrix: `docs/compliance/zugriffskonzept.md`.
- **Mandanten:** ein eigenes `Tenant`-Modell, `User.tenantId` ist Pflicht. Das Organization-Plugin von Better Auth wird bewusst nicht genutzt. Die Trennung beschreibt der Abschnitt „Mandanten-Trennung“.
- Better Auth nutzt `AuthPrismaService` (Rolle `helpdesk_auth`, `AUTH_DATABASE_URL`). Der Service liegt nur im `AuthModule` und wird **nicht exportiert**. Außerhalb von `src/auth/` verbietet oxlint den Import.
- `role`, `tenantId` und `supervisorId` sind `additionalFields` mit **`input: false`**. Clients können sie über `sign-up` oder `update-user` nicht setzen, sonst könnte sich ein Mitarbeiter selbst zum Admin machen. Das sichern Tests in `auth.spec.ts` und `test/auth.e2e-spec.ts` ab. Niemals auf `input: true` stellen. Änderungen laufen nur über Server-Code, z. B. `ctx.internalAdapter`.
- Öffentliche Registrierung ist aus (`disableSignUp`). User entstehen nur über Server-Code; der erste kommt aus dem Seed, weitere über `POST /api/users`.
- **Anlegen und Einladungslink:** `UserProvisioningService` (in `src/auth/`, exportiert) legt Nutzer über `internalAdapter.createUser` an, ohne Passwort. Den Einladungslink erzeugt Better Auth selbst: `auth.api.requestPasswordReset` ruft `emailAndPassword.sendResetPassword` auf. Diese Funktion gibt das Token per AsyncLocalStorage an `captureResetToken` zurück (`invite-link.ts`) und löscht ältere Reset-Tokens des Nutzers. Ohne `captureResetToken` wird das Token verworfen. Ab S1.5 wird nur `sendResetPassword` gegen Mailversand getauscht.
  - Link: `<BETTER_AUTH_URL>/passwort-setzen#token=…`. Das Token steht im Fragment und darf nie geloggt werden (e2e-Test schneidet stdout/stderr mit).
  - 72 Stunden, einmal gültig. `minPasswordLength: 12`, `revokeSessionsOnPasswordReset: true`.
  - `/request-password-reset` ist über HTTP gesperrt (`disabledPaths`), bis S1.5 „Passwort vergessen“ kommt. `auth.api.*` im Server-Code funktioniert trotzdem.
- **Rate Limiting** von Better Auth mit `storage: 'database'` (Tabelle `RateLimit`). Die Client-IP liest Better Auth nur aus `x-client-ip`. Diesen Header setzt die Middleware immer aus `req.ip` und überschreibt damit jeden Wert vom Client.
- Rollen sind an drei Stellen definiert und müssen synchron bleiben: Prisma-Enum `Role`, `ROLES` in `auth.ts`, `Role` in `@helpdesk/shared`.

### Prisma (`apps/api/prisma`)

- `prisma.config.ts` lädt die Root-`.env` und enthält die Datasource-URL; im Schema steht keine URL.
- Der Generator `prisma-client` mit `moduleFormat = "cjs"` schreibt nach `src/generated/prisma`. Import über `../generated/prisma/client`.
- Alle Clients nutzen den Driver-Adapter `@prisma/adapter-pg`. Das globale `PrismaModule` stellt nur `TENANT_PRISMA` bereit (siehe „Mandanten-Trennung“).
- `migrate dev` generiert **nicht** automatisch, nach jeder Schemaänderung also: Migration, dann `prisma generate`.
- Auf Prisma **7** bleiben: Der Better-Auth-Prisma-Adapter unterstützt Prisma 8 nicht.
- Die Modelle `User`, `Session`, `Account`, `Verification` und `RateLimit` entsprechen den Feldnamen, die Better Auth erwartet. Felder nicht umbenennen.
- `migrate dev` ist hier nicht interaktiv nutzbar. Neue Migration: SQL mit `prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script` erzeugen, als `prisma/migrations/<zeitstempel>_<name>/migration.sql` ablegen (GRANTs, Trigger usw. von Hand ergänzen), dann `migrate deploy` und `prisma generate`.
- **DB-Fehler über `adapter-pg`:** Fremdschlüssel kommen als `P2003`, Trigger- und CHECK-Fehler als `P2039`. Den SQLSTATE liefert `postgresErrorCode()` aus `src/prisma/db-error.ts`. Die Original-Meldung enthält Zeilendaten: nie an den Client weitergeben. Eigene Trigger nutzen eigene SQLSTATEs (`HD001` = letzter Admin).

### Mandanten-Trennung (S1.0, Details: `docs/adr/0001-mandanten-trennung.md`)

Drei Schichten, jede für sich wirksam:

1. **Request-Kontext** (`src/tenant/tenant-context.ts`): AsyncLocalStorage. Die Middleware öffnet ihn, der `AuthGuard` setzt `tenantId` und `userId`.
2. **Prisma-Erweiterung** (`src/tenant/tenant-extension.ts`, fail closed):
   - Ohne Tenant wirft jede Abfrage.
   - `where` und `create` bekommen den Tenant automatisch.
   - Raw-SQL ist blockiert, unbekannte Modelle werfen.
   - Pro Abfrage läuft `set_config('app.tenant_id', …, true)` in derselben Batch-Transaktion.
3. **Row Level Security** (Migration `tenant_rls`): Die Rolle `helpdesk_app` sieht nur Zeilen mit `tenantId = current_setting('app.tenant_id', true)`. `ENABLE` und `FORCE` sind gesetzt.

Welcher Zugang wofür:

| Zugang | DB-Rolle / Variable | Wer darf ihn nutzen |
|---|---|---|
| `@Inject(TENANT_PRISMA) prisma: TenantPrismaClient` | `helpdesk_app` / `APP_DATABASE_URL` | **aller Fachcode** (Controller, Services) |
| `AuthPrismaService` | `helpdesk_auth` / `AUTH_DATABASE_URL` | nur Better Auth in `src/auth/` |
| eigener `PrismaClient` mit `DATABASE_URL` | `helpdesk` (Owner, Superuser) | nur Migrationen, Seed, `db:roles`, Testdaten in e2e. **Nie** in der laufenden App. |

Regeln für den Tenant-Client:

- Keine `$transaction` und kein Raw-SQL. Jede Abfrage ist ihre eigene Transaktion.
- Abfragen innerhalb der Anfrage abwarten, denn Prisma ist lazy. Ohne Kontext gibt es keinen Tenant.
- Die App-Rolle bekommt Schreibrechte nur gezielt per GRANT in der Story, die sie braucht, möglichst als Spaltenrechte. Stand S1.3: auf `User` nur `UPDATE ("role", "supervisorId", "updatedAt")`, kein `INSERT`/`DELETE`.
- `User.supervisorId` zeigt per zusammengesetztem Fremdschlüssel `(supervisorId, tenantId)` auf einen Nutzer derselben Firma. Der Trigger `user_keep_last_admin` verhindert, dass eine Firma ihren letzten Admin verliert.
- Verschachtelte Schreibzugriffe prüft die Erweiterung nicht. Dort schützt nur RLS.

**Checkliste: neue Tabelle mit `tenantId`** (eine Migration plus Code):

1. Das Modell in `TENANT_MODELS` (`tenant-extension.ts`) eintragen.
2. In der Migration `GRANT` nur die nötigen Rechte an `helpdesk_app`. Es gibt keine Default Privileges.
3. `ALTER TABLE … ENABLE ROW LEVEL SECURITY` und `… FORCE ROW LEVEL SECURITY`.
4. `CREATE POLICY tenant_isolation ON … TO helpdesk_app USING ("tenantId" = current_setting('app.tenant_id', true))`, bei Schreibrechten zusätzlich `WITH CHECK (…)`.
5. Den Wächter-Test in `test/rls.e2e-spec.ts` laufen lassen. Er schlägt fehl, wenn einer der Punkte 1, 3 oder 4 fehlt. Die Rechte aus Punkt 2 prüft der Allowlist-Test dort: Jedes GRANT an `helpdesk_app` oder `helpdesk_auth` muss in `ALLOWED` stehen, sonst schlägt er fehl. Das gilt für alle Tabellen, Views und Sequenzen in `public`.

Braucht Better Auth eine neue Tabelle, bekommt `helpdesk_auth` die Rechte. DELETE gibt es nur, wenn Better Auth es dort wirklich braucht.

### ESM und CommonJS

Die API kompiliert zu CommonJS (`module: nodenext`, kein `"type": "module"`). ESM-only-Pakete wie Better Auth und Nest 12 lädt sie per `require(esm)` aus Node. Jest bildet relative `.js`-Imports (im generierten Prisma-Client) über `moduleNameMapper` auf `.ts` ab, in `jest.config.ts` und in `test/jest-e2e.json`. Das Seed-Skript läuft mit `tsx`.

### Web (`apps/web/src`)

- `lib/auth-client.ts`: `createAuthClient()` ohne `baseURL`, also gleiche Origin über den Proxy. `inferAdditionalFields` macht `role`, `tenantId` und `supervisorId` in der Session typisiert verfügbar.
- **React Router** (Paket `react-router`, deklarativer Modus mit `BrowserRouter`). `App.tsx`: `/passwort-setzen` ist öffentlich, sonst ohne Session `LoginPage`, mit Session `AppLayout` (Menü) und die Seiten darunter. `RequireRole` schützt Seiten wie `/mitarbeiter` (nur ADMIN). Das ist nur Komfort: Die Rechte prüft die API.
- `lib/api.ts` kapselt Aufrufe der eigenen API und wirft `ApiError` mit Status und der Meldung des Servers. `lib/roles.ts` hat Rollen-Reihenfolge und deutsche Bezeichnungen.
- Änderungen an bestehenden Daten (Rolle, Vorgesetzter, neuer Einladungslink) laufen über `ConfirmDialog` (Rückfrage), abgelehnte Änderungen zeigt `ErrorDialog`.
- Alias `@/` → `src/`.
- `buttonVariants` liegt in `components/ui/button-variants.ts`, nicht in `button.tsx`. Grund ist die Lint-Regel `react-refresh/only-export-components`. Von shadcn generierte Komponenten, die `buttonVariants` aus `@/components/ui/button` importieren, müssen angepasst werden. Dasselbe gilt für andere `*Variants` (eigene Datei). `shadcn add` fragt beim Überschreiben von `button.tsx` nach: mit `yes n | pnpm exec shadcn add …` ablehnen.
- Lint-Regeln, an die man stößt: `erasableSyntaxOnly` (keine Parameter-Properties im Konstruktor), `react-hooks/set-state-in-effect` (im Effect `promise.then(setState)` statt `setState` direkt).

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
- Nginx braucht für den React Router einen SPA-Fallback
  (`try_files $uri /index.html`), sonst ergibt ein Neuladen auf
  `/mitarbeiter` oder `/passwort-setzen` einen 404.
- `SWAGGER_ENABLED` in Produktion nicht setzen und `NODE_ENV=production`
  setzen.
