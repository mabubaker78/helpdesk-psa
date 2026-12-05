import type { Role } from '@helpdesk/shared'

/** Reihenfolge und Anzeigenamen der Rollen (wie ROLES in der API). */
export const ROLES: readonly Role[] = ['ADMIN', 'TEAMLEAD', 'EMPLOYEE', 'CUSTOMER']

export const ROLE_LABELS: Record<Role, string> = {
  ADMIN: 'Admin',
  TEAMLEAD: 'Teamleitung',
  EMPLOYEE: 'Mitarbeiter',
  CUSTOMER: 'Kunde',
}

/** Rollen, die Vorgesetzte sein dürfen (wie SUPERVISOR_ROLES in der API). */
export const SUPERVISOR_ROLES: readonly Role[] = ['ADMIN', 'TEAMLEAD']

export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && (ROLES as readonly string[]).includes(value)
}

/** Radix-Select erlaubt keinen leeren Wert – Platzhalter für „kein Vorgesetzter“. */
export const NO_SUPERVISOR = '__none__'
