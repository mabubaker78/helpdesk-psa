# ADR 0001: Mandanten-Trennung in drei Schichten

- Status: angenommen
- Datum: 2026-12-02
- Story: S1.0

## Kontext

Die Anwendung ist mandantenfähig: Jeder Nutzer gehört zu genau einem `Tenant` (`User.tenantId`). Kein Nutzer darf Daten einer anderen Firma sehen oder ändern, auch dann nicht, wenn im Fachcode ein `where` fehlt oder ein Bug steckt.

Rahmenbedingungen:

- NestJS 12, Prisma 7 mit `@prisma/adapter-pg`, PostgreSQL 17, Better Auth.
- Better Auth muss Nutzer per E-Mail und Sessions per Token finden, **bevor** ein Tenant bekannt ist.
- Möglichst Bordmittel, keine zusätzlichen Pakete für sicherheitskritische Teile.

## Entscheidung

Drei unabhängige Schichten. Jede für sich verhindert den Zugriff auf fremde Daten.

### Schicht 1: Request-Kontext (`src/tenant/tenant-context.ts`)

- Eigener `AsyncLocalStorage` (Node-Bordmittel).
- Eine globale Middleware in `setup-app.ts` öffnet pro Anfrage einen leeren Kontext (`runWithTenantContext`), noch vor Better Auth.
- Der `AuthGuard` trägt nach erfolgreicher Session-Prüfung `tenantId` und `userId` ein (`setTenantContext`). Ein späteres Überschreiben mit einem anderen Tenant wirft einen Fehler.
- `enterWith` im Guard reicht nicht. Der Kontext käme nicht im Controller an, das ist getestet. Deshalb gibt es das Muster „Middleware öffnet, Guard befüllt“.

### Schicht 2: Prisma-Erweiterung (`src/tenant/tenant-extension.ts`)

Für den Fachcode gibt es nur den Client `TENANT_PRISMA`. Seine Erweiterung arbeitet **fail closed**:

- Ohne `tenantId` im Kontext wirft jede Abfrage, bevor die DB erreicht wird.
- Nur Modelle aus `TENANT_MODELS` sind erlaubt, unbekannte Modelle werfen.
- `where` wird um den Tenant ergänzt. Ein abweichender Tenant im Filter wirft.
- `create` setzt die `tenantId`. Ein Ändern von `tenantId` oder der Relation `tenant` wirft.
- `$queryRaw`, `$executeRaw` und die `Unsafe`-Varianten werfen immer.
- Pro Abfrage läuft eine kleine Batch-Transaktion auf einer Verbindung: zuerst `set_config('app.tenant_id', <tenant>, true)`, dann die gefilterte Abfrage. Damit greift auch Schicht 3. Der Wert gilt nur in dieser Transaktion, im Pool bleibt nichts hängen.

### Schicht 3: Row Level Security in PostgreSQL (Migration `tenant_rls`)

Drei DB-Rollen:

| Rolle | Wer nutzt sie | Rechte |
|---|---|---|
| `helpdesk` (Owner, Superuser) | Migrationen, Seed, `db:roles`, Testdaten der e2e-Tests | alles, umgeht RLS |
| `helpdesk_app` | `TENANT_PRISMA` (Fachcode), `APP_DATABASE_URL` | S1.0: nur `SELECT` auf `User` und `Tenant`. Ab S1.3 zusätzlich `UPDATE` auf die Spalten `role`, `supervisorId`, `updatedAt` von `User` |
| `helpdesk_auth` | `AuthPrismaService` (nur Better Auth), `AUTH_DATABASE_URL` | `User`, `Account`: SELECT/INSERT/UPDATE. `Session`, `Verification`, `RateLimit`: auch DELETE. Keine Fachtabellen. |

- Beide App-Rollen: kein Superuser, kein `BYPASSRLS`, nicht Eigentümer von Tabellen.
- `User` und `Tenant` haben `ENABLE` und `FORCE ROW LEVEL SECURITY`.
- Policy für `helpdesk_app`: `"tenantId" = current_setting('app.tenant_id', true)`, bei `Tenant` mit `id`. Fehlt der Wert oder ist er leer, passt keine Zeile, und es gibt keinen Fehler (fail closed). Auf `User` gibt es zusätzlich `WITH CHECK`. Das greift, sobald die App Schreibrechte bekommt.
- Rechte werden pro Tabelle vergeben, es gibt keine `DEFAULT PRIVILEGES`. Eine neue Tabelle ist für die App-Rollen erst erreichbar, wenn sie bewusst freigegeben wird.
- Passwörter stehen nie in der Migration. `prisma/setup-roles.ts` (`pnpm --filter api db:roles`) setzt `LOGIN` und Passwort aus der `.env`.

### Better Auth (Login-Variante B)

Better Auth bekommt die eigene Rolle `helpdesk_auth` mit der Policy `USING (true)` auf `User`. Diese Rolle sieht also alle Nutzer, aber keine einzige Fachtabelle.

Der ungefilterte `AuthPrismaService` liegt in `src/auth/`, wird nur im `AuthModule` bereitgestellt und nicht exportiert. Zwei Dinge sichern das ab:

- `auth-prisma.encapsulation.spec.ts`: Ein anderes Modul kann ihn nicht injizieren.
- Die oxlint-Regel `no-restricted-imports`: Ein Import außerhalb von `src/auth/` ist ein Lint-Fehler.

### Absicherung durch Tests

- Unit-Tests: Kontext, Erweiterung (unter anderem dass eine Abfrage ohne Tenant wirft und Raw-SQL blockiert ist), Guard, Kapselung.
- `test/rls.e2e-spec.ts`: RLS direkt in PostgreSQL, ein **Allowlist-Test** und ein **Wächter-Test**. Der Allowlist-Test prüft für alle Tabellen, Views und Sequenzen in `public`, dass `helpdesk_app` und `helpdesk_auth` genau die erlaubten Rechte haben, auch Spaltenrechte. Jede Tabelle mit `tenantId` muss in `TENANT_MODELS` stehen und RLS, FORCE und eine Policy haben.
- `test/tenant-prisma.e2e-spec.ts`: der echte Tenant-Client über die App-Rolle, auch mit parallelen Anfragen.
- `test/tenant-isolation.e2e-spec.ts`: Über HTTP sieht Admin A nur Firma A, Admin B nur Firma B.
- Gegenproben: Schaltet man RLS ab, entfernt `set_config` oder exportiert den `AuthPrismaService`, schlagen die passenden Tests fehl.

## Verworfene Alternativen

**Nur von Hand filtern** (`where: { tenantId }` in jeder Abfrage): Ein vergessenes `where` reicht für ein Datenleck.

**Nur Schicht 2 ohne RLS:** Verschachtelte Schreibzugriffe (nested writes) laufen nicht durch die Erweiterung, und ein Fehler in der Erweiterung bliebe unbemerkt. RLS ist die zweite, unabhängige Sicherung.

**Eigene DB oder eigenes Schema pro Firma:** Das bietet die stärkste Trennung, ist aber für die erwartete Größe zu aufwendig: Migrationen pro Firma, Verbindungen und Betrieb.

**`nestjs-cls` statt eigenem AsyncLocalStorage:** Ein zusätzliches Paket für etwa 50 Zeilen eigenen Code. Bordmittel gehen bei Sicherheitsthemen vor.

**Login-Varianten:**

| | Variante | Warum nicht |
|---|---|---|
| A | Better Auth nutzt den Owner `helpdesk` (Superuser) | Die laufende App hätte Superuser-Zugang, auch für DDL. Ein Fehler in diesem Pfad umgeht alles. |
| **B** | **Eigene Rolle `helpdesk_auth`, sieht alle Nutzer, keine Fachtabellen** | **gewählt** |
| C | `SECURITY DEFINER`-Funktion „Tenant zu E-Mail“ plus Wrapper um den Adapter, der vor jeder Better-Auth-Abfrage den Tenant setzt | Jede interne Abfrage von Better Auth müsste abgefangen werden, auch die Session-Suche per Token. Das ist anfällig bei Updates und bedeutet viel eigenen Code. |
| D | Den Tenant beim Login mitgeben (Feld oder Subdomain) | Verlangt eine Frontend-Änderung, und die Session-Suche per Cookie läuft trotzdem vor dem Tenant. |

## Folgen und Grenzen

- **Keine Transaktionen über den Tenant-Client.** Jede Abfrage ist ihre eigene Transaktion. Interaktive Transaktionen (`$transaction(async tx => …)`) und Batches darüber sind nicht vorgesehen. Wenn eine Story sie braucht, muss die Erweiterung dafür erweitert werden. Das ist eine eigene Entscheidung.
- **Kosten:** Pro Abfrage laufen `BEGIN`, `set_config`, die Abfrage und `COMMIT`. Für die aktuelle Last ist das unkritisch.
- **Verschachtelte Schreibzugriffe** (zum Beispiel `create` mit verschachteltem `connect` oder `create`) prüft die Erweiterung nicht. Sie deckt nur RLS ab.
- **Prisma-Abfragen starten erst beim `await`.** Sie müssen innerhalb des Request-Kontexts abgewartet werden. In Controllern und Services ist das automatisch so. Für Jobs oder Hintergrundarbeit ohne Anfrage gibt es noch keinen Weg, dort wirft der Tenant-Client. Das wird entschieden, wenn es gebraucht wird.
- **Die App-Rolle darf in S1.0 nur lesen.** Schreibrechte auf `User` kamen mit S1.3 (siehe Nachtrag unten).
- **`GET /api/users`** war bis S1.3 für alle Nutzer einer Firma offen. Seit S1.3 nur ADMIN und TEAMLEAD (`RolesGuard`).
- **`helpdesk_auth` sieht alle Nutzer aller Firmen.** Das ist nötig für den Login und auf den `AuthPrismaService` beschränkt.
- **Passwort im DB-Log:** `ALTER ROLE … PASSWORD` aus `db:roles` kann im PostgreSQL-Log landen, wenn `log_statement` auf `ddl` oder `all` steht. In Produktion `db:roles` nur mit passender Log-Einstellung ausführen.
- **Neue Tabelle mit `tenantId`:** in `TENANT_MODELS` eintragen und in der Migration GRANT, RLS mit FORCE und eine Policy anlegen. Der Wächter-Test schlägt sonst fehl.
- **e2e-Tests** setzen vor dem Lauf die Tabelle `RateLimit` zurück. Alle Logins kommen von 127.0.0.1 und teilen sich einen Zähler.
- **Lokaler Reset:** Nach `prisma migrate reset` müssen `db:seed` und `db:roles` erneut laufen. Die Rollen bleiben bestehen, weil sie clusterweit gelten, aber die Daten sind weg.

## Nachtrag S1.3: Schreibrechte, Vorgesetzter, letzter Admin

Datum: 2026-12-05. Migration `20261203120000_user_supervisor`. Rollen-Matrix und Schutzregeln: [Zugriffskonzept](../compliance/zugriffskonzept.md).

- **Spaltenrechte statt Tabellenrechte:** `GRANT UPDATE ("role", "supervisorId", "updatedAt") ON "User" TO helpdesk_app`. Name, E-Mail und `tenantId` kann die App-Rolle nicht ändern (42501), `INSERT` und `DELETE` hat sie nicht. Neue Nutzer legt Better Auth über `helpdesk_auth` an (`UserProvisioningService` in `src/auth/`, Tenant aus dem Request-Kontext). Der Allowlist-Test kennt Spaltenrechte und schlägt bei einem `GRANT UPDATE` auf die ganze Tabelle fehl.
- **Vorgesetzter derselben Firma:** zusammengesetzter Fremdschlüssel `("supervisorId", "tenantId") → "User"("id", "tenantId")` mit Unique-Index auf `(id, tenantId)`. Ein Vorgesetzter aus einer anderen Firma ist damit in der Datenbank unmöglich, auch über den Owner-Zugang. `ON DELETE/UPDATE NO ACTION` (nicht `RESTRICT`), damit `deleteMany` in Tests und Aufräumskripten mehrere verknüpfte Zeilen in einem Befehl löschen kann. Dazu CHECK `"User_supervisor_not_self"`.
- **Letzter Admin:** Trigger `user_keep_last_admin` nach `UPDATE OF role`, wenn ein `ADMIN` die Rolle verliert. Er nimmt eine Advisory-Lock pro Tenant (`pg_advisory_xact_lock`), damit zwei gleichzeitige Herabstufungen nicht beide durchkommen, und bricht mit SQLSTATE `HD001` ab, wenn kein anderer Admin bleibt. Der Server prüft dasselbe vorher und übersetzt `HD001` in 409. Getestet mit zwei gleichzeitigen Verbindungen.
- **Prisma-Fehler:** Über `@prisma/adapter-pg` kommen Fremdschlüssel-Fehler als `P2003`, Trigger- und CHECK-Fehler als `P2039`. Der echte SQLSTATE steht in `meta.driverAdapterError.cause.originalCode` (`src/prisma/db-error.ts`). Die Original-Meldung enthält Zeilendaten und wird nie an den Client gegeben.

**Bekannte Grenzen:**

- **Kreise in der Vorgesetzten-Kette** (A → B → A) erkennt die Datenbank nicht, nur den direkten Selbstverweis. Lösung mit **S10.4** (Benachrichtigung an Vorgesetzte), sobald die Kette durchlaufen wird.
- **Herabstufen eines Vorgesetzten mit Mitarbeitern** prüft nur der Server, ohne Sperre in der Datenbank (Risiko R5 im Zugriffskonzept).
