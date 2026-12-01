import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { fetchMe, type Me } from '@/lib/api'
import { authClient } from '@/lib/auth-client'

export function HomePage() {
  const [me, setMe] = useState<Me | null>(null)
  const [error, setError] = useState<string | null>(null)

  // Tenant-Name kommt von GET /api/me (die Session kennt nur die tenantId).
  useEffect(() => {
    const controller = new AbortController()
    fetchMe(controller.signal)
      .then(setMe)
      .catch((e: unknown) => {
        if (!controller.signal.aborted) {
          setError(e instanceof Error ? e.message : String(e))
        }
      })
    return () => controller.abort()
  }, [])

  // POST /api/auth/sign-out – löscht Session und Cookie;
  // useSession() in App.tsx zeigt danach wieder die Login-Seite.
  const logout = () => authClient.signOut()

  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-4 p-4">
      {me && (
        <p className="text-lg">
          Angemeldet als <strong>{me.email}</strong> ({me.tenant.name})
        </p>
      )}
      {error && <p className="text-sm text-destructive">{error}</p>}
      {!me && !error && <p className="text-muted-foreground">Lade …</p>}

      <Button variant="outline" onClick={logout}>
        Abmelden
      </Button>
    </main>
  )
}
