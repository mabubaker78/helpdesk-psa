import type { ReactNode } from 'react'
import { Navigate } from 'react-router'
import type { Role } from '@helpdesk/shared'
import { authClient } from '@/lib/auth-client'

/**
 * Zeigt den Inhalt nur für die angegebenen Rollen, sonst Umleitung auf die
 * Startseite. Reine Bequemlichkeit für die Oberfläche: Die Berechtigung
 * prüft die API (RolesGuard) bei jeder Anfrage selbst.
 */
export function RequireRole({ roles, children }: { roles: Role[]; children: ReactNode }) {
  const { data: session, isPending } = authClient.useSession()
  if (isPending) return null
  const role = session?.user.role as Role | undefined
  if (!role || !roles.includes(role)) {
    return <Navigate to="/" replace />
  }
  return children
}
