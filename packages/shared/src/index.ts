export type Role = 'ADMIN' | 'TEAMLEAD' | 'EMPLOYEE' | 'CUSTOMER';

/** Eintrag in GET /api/users (S1.3). */
export interface UserListItem {
  id: string;
  name: string;
  email: string;
  role: Role;
  supervisor: { id: string; name: string } | null;
}

/** Einladungslink zum Setzen des ersten Passworts (S1.3). */
export interface Invite {
  /** Enthält das Token im Fragment (#token=…). Einmal gültig. */
  inviteLink: string;
  /** ISO-Datum, 72 Stunden nach dem Erzeugen. */
  inviteExpiresAt: string;
}

/** Antwort von POST /api/users. */
export interface CreatedUser extends Invite {
  user: UserListItem;
}
