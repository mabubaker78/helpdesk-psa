import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { authClient } from '@/lib/auth-client'

const MIN_LENGTH = 12

/** Token aus dem Fragment (#token=…) – das Fragment geht nie an einen Server. */
function readTokenFromHash(): string | null {
  return new URLSearchParams(window.location.hash.slice(1)).get('token')
}

function errorMessage(error: { status: number; code?: string }): string {
  if (error.code === 'INVALID_TOKEN') {
    return 'Der Link ist ungültig, abgelaufen oder wurde schon benutzt. Bitte beim Admin einen neuen Link anfordern.'
  }
  if (error.code === 'PASSWORD_TOO_SHORT') {
    return `Das Passwort muss mindestens ${MIN_LENGTH} Zeichen haben.`
  }
  if (error.status === 429) {
    return 'Zu viele Versuche. Bitte warte eine Minute.'
  }
  return 'Das Passwort konnte nicht gesetzt werden. Bitte versuche es erneut.'
}

/**
 * Erstes Passwort über den Einladungslink setzen (öffentliche Seite).
 * Das Token wird sofort aus der Adresszeile entfernt, damit es nicht im
 * Verlauf stehen bleibt.
 */
export function SetPasswordPage() {
  // Einmal beim ersten Rendern lesen – danach ist es aus der URL entfernt.
  const [token] = useState(readTokenFromHash)
  const [password, setPassword] = useState('')
  const [repeat, setRepeat] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [done, setDone] = useState(false)

  useEffect(() => {
    if (window.location.hash) {
      window.history.replaceState(null, '', window.location.pathname)
    }
  }, [])

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    if (password.length < MIN_LENGTH) {
      setError(`Das Passwort muss mindestens ${MIN_LENGTH} Zeichen haben.`)
      return
    }
    if (password !== repeat) {
      setError('Die beiden Passwörter stimmen nicht überein.')
      return
    }
    if (!token) return

    setPending(true)
    // POST /api/auth/reset-password – Better Auth prüft und verbraucht das Token.
    const { error } = await authClient.resetPassword({ newPassword: password, token })
    setPending(false)
    if (error) {
      setError(errorMessage(error))
    } else {
      setPassword('')
      setRepeat('')
      setDone(true)
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <div className="flex w-full max-w-sm flex-col gap-4">
        <h1 className="text-2xl font-bold">Passwort setzen</h1>

        {done ? (
          <>
            <p role="status">Ihr Passwort ist gesetzt. Sie können sich jetzt anmelden.</p>
            <Button asChild>
              <Link to="/">Zur Anmeldung</Link>
            </Button>
          </>
        ) : !token ? (
          <p role="alert" className="text-sm text-destructive">
            Dieser Link ist unvollständig. Bitte beim Admin einen neuen Link anfordern.
          </p>
        ) : (
          <form onSubmit={handleSubmit} className="flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <Label htmlFor="new-password">Neues Passwort</Label>
              <Input
                id="new-password"
                type="password"
                autoComplete="new-password"
                required
                minLength={MIN_LENGTH}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                Mindestens {MIN_LENGTH} Zeichen.
              </p>
            </div>

            <div className="flex flex-col gap-2">
              <Label htmlFor="repeat-password">Passwort wiederholen</Label>
              <Input
                id="repeat-password"
                type="password"
                autoComplete="new-password"
                required
                value={repeat}
                onChange={(e) => setRepeat(e.target.value)}
              />
            </div>

            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}

            <Button type="submit" disabled={pending}>
              {pending ? 'Speichern …' : 'Passwort setzen'}
            </Button>
          </form>
        )}
      </div>
    </main>
  )
}
