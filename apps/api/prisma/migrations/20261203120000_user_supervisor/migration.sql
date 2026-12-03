-- S1.3: Vorgesetzter, eng begrenzte Schreibrechte für die App-Rolle und
-- Schutz des letzten Admins (siehe docs/adr/0001-mandanten-trennung.md).

-- 1. Vorgesetzter (von Prisma erzeugt).
--    Der Fremdschlüssel umfasst tenantId: Ein Vorgesetzter aus einer anderen
--    Firma ist für die Datenbank ein unbekannter Nutzer (23503) – auch für
--    den Owner-Zugang, der RLS umgeht. Ist supervisorId NULL, prüft
--    PostgreSQL nichts (MATCH SIMPLE). NO ACTION statt RESTRICT: geprüft wird
--    am Ende der Anweisung – so kann ein deleteMany Vorgesetzte und ihre
--    Mitarbeiter gemeinsam löschen; einzeln bleibt der Vorgesetzte geschützt.
ALTER TABLE "User" ADD COLUMN     "supervisorId" TEXT;

CREATE INDEX "User_supervisorId_idx" ON "User"("supervisorId");

CREATE UNIQUE INDEX "User_id_tenantId_key" ON "User"("id", "tenantId");

ALTER TABLE "User" ADD CONSTRAINT "User_supervisorId_tenantId_fkey" FOREIGN KEY ("supervisorId", "tenantId") REFERENCES "User"("id", "tenantId") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- 2. Niemand ist sein eigener Vorgesetzter (von Hand; Prisma kennt keine CHECKs).
--    Kreise über mehrere Stufen (A → B → A) schließt das nicht aus – bekannte
--    Grenze, siehe docs/compliance/zugriffskonzept.md.
ALTER TABLE "User" ADD CONSTRAINT "User_supervisor_not_self"
  CHECK ("supervisorId" IS NULL OR "supervisorId" <> id);

-- 3. Rechte: Die App-Rolle darf nur Rolle und Vorgesetzten ändern.
--    "updatedAt" schreibt Prisma bei jedem update mit (@updatedAt).
--    Kein INSERT (neue Nutzer legt Better Auth an), kein DELETE.
--    Die Policy tenant_isolation hat bereits WITH CHECK (Migration tenant_rls).
GRANT UPDATE ("role", "supervisorId", "updatedAt") ON "User" TO helpdesk_app;

-- 4. Die letzte Admin-Rolle einer Firma kann nicht entfernt werden.
--    Die Advisory-Sperre pro Tenant reiht gleichzeitige Herabstufungen
--    hintereinander: Die zweite zählt erst, wenn die erste fertig ist
--    (READ COMMITTED: jede Abfrage im Trigger sieht den neuesten Stand).
--    Läuft als aufrufende Rolle (SECURITY INVOKER) – unter RLS sieht sie
--    genau die eigene Firma. DELETE prüft der Trigger bewusst nicht, damit
--    eine ganze Firma (z. B. Testdaten) gelöscht werden kann.
CREATE FUNCTION "user_keep_last_admin"() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('last-admin:' || OLD."tenantId", 0));
  IF NOT EXISTS (
    SELECT 1 FROM "User"
    WHERE "tenantId" = OLD."tenantId" AND role = 'ADMIN' AND id <> OLD.id
  ) THEN
    RAISE EXCEPTION 'Die letzte Admin-Rolle einer Firma kann nicht entfernt werden.'
      USING ERRCODE = 'HD001';
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER "user_keep_last_admin"
  AFTER UPDATE OF role ON "User"
  FOR EACH ROW
  WHEN (OLD.role = 'ADMIN' AND NEW.role IS DISTINCT FROM 'ADMIN')
  EXECUTE FUNCTION "user_keep_last_admin"();
