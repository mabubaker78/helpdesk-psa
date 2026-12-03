# Zugriffskonzept

Stand: S1.3 (Rollen und Mitarbeiter anlegen). Technische Grundlage der
Mandanten-Trennung: [ADR 0001](../adr/0001-mandanten-trennung.md).

> Die Rollen-Matrix („welche Rolle darf was“) folgt mit dem Abschluss von S1.3.

## Erstes Passwort: Einladungslink

- Ein ADMIN legt Mitarbeiter über `POST /api/users` an. Der neue Nutzer hat
  **kein** Passwort, bis er es selbst über den Einladungslink setzt. Der Admin
  kennt das Passwort zu keinem Zeitpunkt.
- Der Link wird einmal in der Antwort angezeigt (`Cache-Control: no-store`)
  und muss vom Admin auf einem sicheren Weg weitergegeben werden. Ab S1.5 wird
  er per E-Mail verschickt.
- Das Token steht im Fragment der URL (`/passwort-setzen#token=…`). Browser
  senden das Fragment nicht an Server; es erscheint daher in keinem
  Zugriffslog und keinem Referer. Der Server-Code schreibt das Token nie in
  ein Log (geprüft im e2e-Test `users.e2e-spec.ts`).
- Ein Link ist **einmal** gültig und **72 Stunden** lang. Ein neuer Link
  (`POST /api/users/:id/invite-link`) macht alle älteren Links des Nutzers
  ungültig.
- Neue Links gibt es nur für Nutzer **ohne** Passwort. Sonst könnte ein Admin
  das Passwort eines anderen Nutzers (auch eines anderen Admins) neu setzen
  und dessen Konto übernehmen.
- Wird ein Passwort über einen Link gesetzt, enden alle Sessions des Nutzers.
- Mindestlänge für Passwörter: 12 Zeichen.
- „Passwort vergessen“ (`/api/auth/request-password-reset`) ist bis S1.5
  gesperrt (404).

## Bekannte Risiken und Grenzen

| # | Thema | Beschreibung | Bewertung / Maßnahme |
|---|---|---|---|
| R1 | Reset-Tokens im Klartext | Better Auth speichert Einladungs- und Reset-Tokens im Klartext in der Tabelle `Verification` (`identifier = reset-password:<token>`). Wer Lesezugriff auf die Datenbank hat, könnte ein offenes Token nutzen. Die App-Rolle `helpdesk_app` hat keinen Zugriff auf `Verification`. | Akzeptiert bis S1.5. Gehashte Speicherung (`verification.storeIdentifier: 'hashed'`) ist möglich, verträgt sich aber nicht mit dem Ungültigmachen älterer Links über den Präfix. **Neubewertung in S1.5.** |
| R2 | Gültigkeit 72 Stunden | Die Gültigkeit gilt für alle Reset-Tokens, auch für das künftige „Passwort vergessen“ (dort üblich: ca. 1 Stunde). | Akzeptiert bis S1.5, da „Passwort vergessen“ gesperrt ist. **Neubewertung in S1.5** (getrennte Gültigkeit für Einladung und Reset). |
| R3 | Kreise in der Vorgesetzten-Kette | Die Datenbank verhindert nur, dass jemand sein eigener Vorgesetzter ist. Ketten wie A → B → A werden nicht erkannt. | Bekannte Grenze. Relevant, sobald Benachrichtigungen die Kette entlanglaufen: **Lösung mit S10.4** (Benachrichtigung an Vorgesetzte). |
| R4 | E-Mail-Adresse schon vergeben | E-Mail-Adressen sind über alle Firmen hinweg eindeutig. `POST /api/users` antwortet mit 409, wenn die Adresse in irgendeiner Firma existiert – ein Admin erfährt so, dass es die Adresse im System gibt, nicht aber, in welcher Firma. | Akzeptiert: Nur Admins können anlegen; es werden keine weiteren Daten preisgegeben. |
| R5 | Herabstufen eines Vorgesetzten | Ein ADMIN oder TEAMLEAD mit zugeordneten Mitarbeitern kann nicht zu EMPLOYEE oder CUSTOMER herabgestuft werden (409, „erst Mitarbeiter neu zuordnen“). Die Prüfung macht nur der Server: Wird **gleichzeitig** jemandem dieser Vorgesetzte zugewiesen, kann ein Mitarbeiter einen herabgestuften Vorgesetzten behalten. | Akzeptiert (seltene, nicht sicherheitskritische Konstellation). Anders als „letzter Admin“ ohne Absicherung in der Datenbank. |
