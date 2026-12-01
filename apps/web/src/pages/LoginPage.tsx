import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { authClient } from '@/lib/auth-client'

/** Übersetzt Fehler von Better Auth in eine Meldung für den Nutzer. */
function errorMessage(error: { status: number; code?: string }): string {
  if (error.status === 429) {
    return 'Zu viele Anmeldeversuche. Bitte warte eine Minute.'
  }
  if (error.code === 'INVALID_EMAIL_OR_PASSWORD' || error.status === 401) {
    return 'E-Mail oder Passwort ist falsch.'
  }
  return 'Anmeldung fehlgeschlagen. Bitte versuche es erneut.'
}

export function LoginPage() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    setPending(true)

    // POST /api/auth/sign-in/email – bei Erfolg setzt die API das httpOnly-Cookie,
    // und useSession() in App.tsx schaltet automatisch auf die Startseite um.
    const { error } = await authClient.signIn.email({ email, password })

    setPending(false)
    if (error) {
      setError(errorMessage(error))
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <form onSubmit={handleSubmit} className="flex w-full max-w-sm flex-col gap-4">
        <h1 className="text-2xl font-bold">Helpdesk PSA</h1>

        <div className="flex flex-col gap-2">
          <Label htmlFor="email">E-Mail</Label>
          <Input
            id="email"
            type="email"
            autoComplete="username"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>

        <div className="flex flex-col gap-2">
          <Label htmlFor="password">Passwort</Label>
          <Input
            id="password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>

        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}

        <Button type="submit" disabled={pending}>
          {pending ? 'Anmelden …' : 'Anmelden'}
        </Button>
      </form>
    </main>
  )
}
