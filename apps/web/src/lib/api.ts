import type { CreatedUser, Invite, Role, UserListItem } from '@helpdesk/shared'

/** Antwort von GET /api/me */
export interface Me {
  id: string
  email: string
  name: string
  role: Role
  tenant: { id: string; name: string; slug: string }
}

/** Fehler der eigenen API, mit lesbarer Meldung für die Oberfläche. */
export class ApiError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

/**
 * Meldung aus der Fehlerantwort von Nest: { message: string | string[] }.
 * Validierungsfehler kommen als Liste.
 */
async function errorMessage(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { message?: unknown }
    if (Array.isArray(body.message)) return body.message.join(' ')
    if (typeof body.message === 'string') return body.message
  } catch {
    // kein JSON – Standardmeldung unten
  }
  if (res.status === 401) return 'Nicht angemeldet.'
  if (res.status === 403) return 'Keine Berechtigung.'
  return `Anfrage fehlgeschlagen (${res.status}).`
}

/** JSON-Anfrage an die eigene API (gleiche Origin, Session-Cookie automatisch). */
async function request<T>(
  method: string,
  path: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const res = await fetch(path, {
    method,
    signal,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!res.ok) {
    throw new ApiError(res.status, await errorMessage(res))
  }
  return (await res.json()) as T
}

export function fetchMe(signal?: AbortSignal): Promise<Me> {
  return request<Me>('GET', '/api/me', undefined, signal)
}

/** GET /api/users – Nutzer der eigenen Firma (ADMIN, TEAMLEAD). */
export function listUsers(signal?: AbortSignal): Promise<UserListItem[]> {
  return request<UserListItem[]>('GET', '/api/users', undefined, signal)
}

export interface NewUser {
  name: string
  email: string
  role: Role
  supervisorId?: string | null
}

/** POST /api/users – liefert einmalig den Einladungslink (nur ADMIN). */
export function createUser(user: NewUser): Promise<CreatedUser> {
  return request<CreatedUser>('POST', '/api/users', user)
}

/** PATCH /api/users/:id – Rolle und/oder Vorgesetzten ändern (nur ADMIN). */
export function updateUser(
  id: string,
  change: { role?: Role; supervisorId?: string | null },
): Promise<UserListItem> {
  return request<UserListItem>('PATCH', `/api/users/${encodeURIComponent(id)}`, change)
}

/** POST /api/users/:id/invite-link – neuer Link, der alte wird ungültig (nur ADMIN). */
export function reissueInvite(id: string): Promise<Invite> {
  return request<Invite>('POST', `/api/users/${encodeURIComponent(id)}/invite-link`)
}
