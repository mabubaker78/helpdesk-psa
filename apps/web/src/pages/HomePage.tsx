import { useEffect, useState } from 'react'
import { fetchMe, type Me } from '@/lib/api'
import { ROLE_LABELS } from '@/lib/roles'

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

  return (
    <section className="flex flex-col gap-2 py-8">
      {me && (
        <p className="text-lg">
          Angemeldet als <strong>{me.email}</strong> ({ROLE_LABELS[me.role]},{' '}
          {me.tenant.name})
        </p>
      )}
      {error && <p className="text-sm text-destructive">{error}</p>}
      {!me && !error && <p className="text-muted-foreground">Lade …</p>}
    </section>
  )
}
