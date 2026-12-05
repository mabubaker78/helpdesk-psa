# Zugriffskonzept

Stand: S1.3 (Rollen und Mitarbeiter anlegen). Technische Grundlage der
Mandanten-Trennung: [ADR 0001](../adr/0001-mandanten-trennung.md).

## Grundsätze

- Jeder Nutzer gehört zu genau **einer Firma** (Tenant) und hat genau **eine
  Rolle**. Alle Rechte gelten nur innerhalb der eigenen Firma. Nutzer anderer
  Firmen sind für die API nicht vorhanden (404, nicht 403).
- **Standard: verboten.** Jede API-Route braucht eine gültige Session, außer
  sie ist ausdrücklich öffentlich. Routen mit `@Roles(...)` lassen nur die
  genannten Rollen zu, alle anderen erhalten 403.
- Rolle und Firma kommen **nur aus der Session** auf dem Server, nie aus
  Anfrage-Daten (Body, Query, Header). Unbekannte Felder im Body werden
  abgelehnt (400), z. B. `tenantId`.
- Rolle, Firma und Vorgesetzter lassen sich nicht über die Auth-Schnittstelle
  (`/api/auth/*`) ändern, auch nicht für das eigene Konto. Es gibt keine
  öffentliche Registrierung.

## Rollen

| Rolle | Bezeichnung in der Oberfläche | Zweck |
|---|---|---|
| `ADMIN` | Admin | Verwaltet die Mitarbeiter der eigenen Firma |
| `TEAMLEAD` | Teamleitung | Leitet ein Team, kann Vorgesetzter sein |
| `EMPLOYEE` | Mitarbeiter | Bearbeitet Tickets (ab späteren Stories) |
| `CUSTOMER` | Kunde | Meldet Tickets (ab späteren Stories) |

Vorgesetzter kann nur ein `ADMIN` oder `TEAMLEAD` **derselben Firma** sein.

## Rollen-Matrix (Stand S1.3)

✅ erlaubt · ❌ verboten (403) · – nicht angemeldet: 401

| Funktion | Schnittstelle | ADMIN | TEAMLEAD | EMPLOYEE | CUSTOMER |
|---|---|:-:|:-:|:-:|:-:|
| Anmelden, Abmelden | `/api/auth/sign-in/email`, `/sign-out` | ✅ | ✅ | ✅ | ✅ |
| Eigene Daten anzeigen | `GET /api/me` | ✅ | ✅ | ✅ | ✅ |
| Eigenen Namen ändern | `/api/auth/update-user` | ✅ | ✅ | ✅ | ✅ |
| Erstes Passwort per Link setzen | `/api/auth/reset-password` (öffentlich, mit Token) | ✅ | ✅ | ✅ | ✅ |
| Mitarbeiter der Firma auflisten | `GET /api/users` | ✅ | ✅ ¹ | ❌ | ❌ |
| Mitarbeiter anlegen | `POST /api/users` | ✅ | ❌ | ❌ | ❌ |
| Neuen Einladungslink erzeugen | `POST /api/users/:id/invite-link` | ✅ | ❌ | ❌ | ❌ |
| Rolle oder Vorgesetzten ändern | `PATCH /api/users/:id` | ✅ | ❌ | ❌ | ❌ |
| Eigene Rolle, Firma oder Vorgesetzten ändern | – | ❌ ² | ❌ | ❌ | ❌ |
| Nutzer löschen | – | ❌ ³ | ❌ | ❌ | ❌ |

1. Nur über die API. Die Seite „Mitarbeiter“ in der Oberfläche ist ADMIN
   vorbehalten.
2. Ein Admin kann über `PATCH /api/users/:id` seinen eigenen Vorgesetzten
   ändern, sich aber nicht selbst die Rolle `ADMIN` entziehen (403). Das muss
   ein anderer Admin tun.
3. Nicht Teil von S1.3. Die App-Rolle der Datenbank hat kein `DELETE`.

## Schutzregeln bei Änderungen

| Regel | Antwort | Wo durchgesetzt |
|---|---|---|
| Nutzer einer anderen Firma | 404 | Server (Tenant-Client), Datenbank (RLS) |
| Vorgesetzter aus einer anderen Firma oder unbekannt | 400 | Server, Datenbank (zusammengesetzter Fremdschlüssel) |
| Vorgesetzter ist nicht ADMIN oder TEAMLEAD | 400 | Server |
| Nutzer als eigener Vorgesetzter | 400 | Server, Datenbank (CHECK) |
| Admin entzieht sich selbst die Rolle `ADMIN` | 403 | Server |
| Letzter Admin der Firma wird herabgestuft | 409 | Server, Datenbank (Trigger, auch bei gleichzeitigen Anfragen) |
| ADMIN oder TEAMLEAD mit zugeordneten Mitarbeitern wird zu EMPLOYEE oder CUSTOMER | 409 („erst Mitarbeiter neu zuordnen“) | Server (siehe R5) |
| E-Mail-Adresse schon vergeben | 409 | Server, Datenbank (Unique) |
| Unbekannte Felder im Body (`tenantId`, …) oder `null` als Rolle | 400 | Server (`ValidationPipe`) |
| Einladungslink für Nutzer mit Passwort | 409 | Server |

Die Oberfläche fragt vor jeder Änderung nach („Rolle von X von A auf B
ändern?“). Lehnt der Server ab, zeigt sie die Meldung in einem Dialog, der
bestätigt werden muss. Die Prüfung findet aber immer auf dem Server statt.

## Durchsetzung in Schichten

1. **API:** globaler `AuthGuard` (Session) und `RolesGuard` (`@Roles`), danach
   die Regeln im `UsersService`.
2. **Tenant-Client:** jede Abfrage nur für die Firma aus der Session
   ([ADR 0001](../adr/0001-mandanten-trennung.md)).
3. **Datenbank:** Row Level Security. Die App-Rolle `helpdesk_app` darf auf
   `User` nur lesen und die Spalten `role`, `supervisorId` und `updatedAt`
   ändern – kein `INSERT`, kein `DELETE`, kein Ändern von Name, E-Mail oder
   Firma. Neue Nutzer legt nur der Auth-Teil an (Rolle `helpdesk_auth`).

## Nachweis durch Tests

- `roles.guard.spec.ts`, `users.service.spec.ts`: Rollen-Prüfung und alle
  Schutzregeln.
- `test/users.e2e-spec.ts`: Rollen-Matrix über HTTP, auch Rolle aus Query,
  Header oder Body (wirkungslos), Nutzer anderer Firmen (404),
  gleichzeitige Herabstufung der letzten beiden Admins, Einladungslink (einmal
  gültig, alter Link ungültig, Token in keinem Log).
- `test/rls.e2e-spec.ts`: Spaltenrechte, Fremdschlüssel, CHECK und Trigger
  direkt in PostgreSQL; Allowlist aller Rechte der App-Rollen.
- `auth.spec.ts`: `role`, `tenantId` und `supervisorId` nicht über
  `update-user` änderbar, Einladungslink 72 Stunden, Sessions enden nach dem
  Setzen des Passworts.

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
