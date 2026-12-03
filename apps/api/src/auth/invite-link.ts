import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Einladungslink (S1.3): Better Auth erzeugt das Reset-Token und ruft damit
 * emailAndPassword.sendResetPassword auf. Bis zum Mailversand (S1.5) reicht
 * diese Funktion das Token per AsyncLocalStorage an den Server-Code zurück,
 * der es angefordert hat (UserProvisioningService). In S1.5 wird nur
 * sendResetPassword gegen den Mailversand getauscht.
 *
 * Das Token ist ein Geheimnis: nie loggen, nie in Fehlermeldungen.
 */

/** Gültigkeit eines Einladungs-/Reset-Links: 72 Stunden. */
export const RESET_TOKEN_TTL_SECONDS = 72 * 60 * 60;

/**
 * Präfix, unter dem Better Auth 1.7 Reset-Tokens in "Verification" ablegt
 * (identifier = "reset-password:<token>", value = userId). Wird NUR genutzt,
 * um ältere Tokens zu löschen. Ändert Better Auth das Format, schlägt der
 * e2e-Test "neuer Link macht den alten ungültig" fehl.
 */
export const RESET_IDENTIFIER_PREFIX = 'reset-password:';

/** Pfad der Frontend-Seite, auf der das Passwort gesetzt wird. */
export const SET_PASSWORD_PATH = '/passwort-setzen';

interface Capture {
  token?: string;
}

const storage = new AsyncLocalStorage<Capture>();

/**
 * Führt `fn` aus (darin: auth.api.requestPasswordReset) und liefert das
 * Token, das Better Auth dabei an sendResetPassword übergeben hat.
 */
export async function captureResetToken(
  fn: () => Promise<unknown>,
): Promise<string | undefined> {
  const capture: Capture = {};
  await storage.run(capture, fn);
  return capture.token;
}

/**
 * Aus sendResetPassword: übergibt das Token an einen laufenden
 * captureResetToken(). Läuft keiner, wird es verworfen – kein Log.
 */
export function handOverResetToken(token: string): void {
  const capture = storage.getStore();
  if (capture) {
    capture.token = token;
  }
}

/**
 * Link für die Frontend-Seite. Das Token steht im Fragment (#token=…):
 * Browser schicken das Fragment nie an einen Server – es landet in keinem
 * Zugriffslog und in keinem Referer.
 */
export function buildInviteLink(baseURL: string, token: string): string {
  const url = new URL(SET_PASSWORD_PATH, baseURL);
  url.hash = new URLSearchParams({ token }).toString();
  return url.toString();
}
