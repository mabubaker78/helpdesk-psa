export type Role = 'ADMIN' | 'TEAMLEAD' | 'EMPLOYEE' | 'CUSTOMER'

/** Antwort von GET /api/me */
export interface Me {
  id: string
  email: string
  name: string
  role: Role
  tenant: { id: string; name: string; slug: string }
}

export async function fetchMe(signal?: AbortSignal): Promise<Me> {
  const res = await fetch('/api/me', { signal })
  if (!res.ok) {
    throw new Error(`GET /api/me fehlgeschlagen (${res.status})`)
  }
  return (await res.json()) as Me
}
