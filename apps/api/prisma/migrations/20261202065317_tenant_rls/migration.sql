-- Mandanten-Trennung, Schicht 3: Row Level Security (siehe docs/adr/0001-mandanten-trennung.md)
--
-- Rollen:
--   helpdesk (Owner, Superuser) – Migrationen, Seed, Testdaten. Umgeht RLS.
--   helpdesk_app  – Fachcode (TENANT_PRISMA). Sieht nur den Tenant aus app.tenant_id.
--   helpdesk_auth – nur Better Auth. Nur Auth-Tabellen, keine Fachtabellen.
-- LOGIN und Passwort setzt prisma/setup-roles.ts aus der .env (nie in einer Migration).

-- 1. Rollen anlegen, falls sie fehlen (Rollen gelten clusterweit).
--    Kein Superuser, kein BYPASSRLS, nicht Eigentümer der Tabellen.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'helpdesk_app') THEN
    CREATE ROLE helpdesk_app NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'helpdesk_auth') THEN
    CREATE ROLE helpdesk_auth NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT;
  END IF;
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO helpdesk_app, helpdesk_auth', current_database());
END
$$;

GRANT USAGE ON SCHEMA public TO helpdesk_app, helpdesk_auth;

-- 2. Rechte gezielt pro Tabelle (keine DEFAULT PRIVILEGES: neue Tabellen sind
--    für die App-Rollen erst erreichbar, wenn sie hier bewusst freigegeben werden).
-- App: in S1.0 nur lesen. Schreibrechte auf "User" erst, wenn eine Story sie braucht (S1.3).
GRANT SELECT ON "User", "Tenant" TO helpdesk_app;

-- Auth: kein DELETE auf "User"/"Account" – Better Auth löscht dort bei uns nichts
-- (delete-user ist aus, unlink-account scheitert am letzten Konto, keine Plugins).
GRANT SELECT, INSERT, UPDATE ON "User", "Account" TO helpdesk_auth;
GRANT SELECT, INSERT, UPDATE, DELETE
  ON "Session", "Verification", "RateLimit"
  TO helpdesk_auth;

-- 3. RLS einschalten. FORCE: gilt auch für den Tabellen-Eigentümer, falls er
--    kein Superuser ist (ein Superuser umgeht RLS immer).
ALTER TABLE "User" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "User" FORCE ROW LEVEL SECURITY;
ALTER TABLE "Tenant" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Tenant" FORCE ROW LEVEL SECURITY;

-- 4. Policies. current_setting(..., true) liefert ohne gesetzten Tenant NULL
--    bzw. '' → keine Zeile passt (fail closed), kein Fehler. Gesetzt wird
--    app.tenant_id transaktionslokal per set_config(..., true) durch die
--    Tenant-Erweiterung. WITH CHECK auf "User" greift erst, wenn die App
--    Schreibrechte bekommt – ist dann aber schon richtig.
CREATE POLICY tenant_isolation ON "User"
  TO helpdesk_app
  USING ("tenantId" = current_setting('app.tenant_id', true))
  WITH CHECK ("tenantId" = current_setting('app.tenant_id', true));

CREATE POLICY tenant_isolation ON "Tenant"
  TO helpdesk_app
  USING ("id" = current_setting('app.tenant_id', true));

-- Better Auth sucht Nutzer per E-Mail/Session, bevor ein Tenant bekannt ist
-- (Login-Variante B): Die Auth-Rolle sieht alle Nutzer – aber keine Fachtabellen.
CREATE POLICY auth_full_access ON "User"
  TO helpdesk_auth
  USING (true)
  WITH CHECK (true);
