import { useCallback, useEffect, useState } from 'react'
import type { Role, UserListItem } from '@helpdesk/shared'
import { ConfirmDialog, type Confirmation } from '@/components/ConfirmDialog'
import { ErrorDialog } from '@/components/ErrorDialog'
import { CreateUserDialog } from '@/components/mitarbeiter/CreateUserDialog'
import {
  InviteLinkDialog,
  type InviteForUser,
} from '@/components/mitarbeiter/InviteLinkDialog'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { listUsers, reissueInvite, updateUser } from '@/lib/api'
import { authClient } from '@/lib/auth-client'
import { isRole, NO_SUPERVISOR, ROLE_LABELS, ROLES, SUPERVISOR_ROLES } from '@/lib/roles'

const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

/**
 * Admin-Seite „Mitarbeiter“: Liste, anlegen, Rolle und Vorgesetzten ändern.
 * Jede Änderung erst nach Rückfrage. Alle Regeln (letzter Admin, Vorgesetzter
 * derselben Firma, …) prüft die API. Lehnt sie ab, erscheint ihre Meldung in
 * einem Dialog, und die Auswahl zeigt wieder den gespeicherten Wert.
 */
export function MitarbeiterPage() {
  const { data: session } = authClient.useSession()
  const [users, setUsers] = useState<UserListItem[] | null>(null)
  /** Fehler beim Laden der Liste (Zeile über der Tabelle). */
  const [error, setError] = useState<string | null>(null)
  /** Abgelehnte Änderung (Dialog, muss bestätigt werden). */
  const [rejection, setRejection] = useState<string | null>(null)
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const [invite, setInvite] = useState<InviteForUser | null>(null)

  // Erstes Laden beim Öffnen der Seite.
  useEffect(() => {
    const controller = new AbortController()
    listUsers(controller.signal)
      .then(setUsers)
      .catch((e: unknown) => {
        if (!controller.signal.aborted) setError(message(e))
      })
    return () => controller.abort()
  }, [])

  /** Neu laden nach einer Änderung. */
  const load = useCallback(async () => {
    try {
      setUsers(await listUsers())
      setError(null)
    } catch (e) {
      setError(message(e))
    }
  }, [])

  /**
   * Führt eine bestätigte Änderung aus und lädt neu. Die Selects sind
   * kontrolliert (`value` aus `users`), zeigen also nach einer Ablehnung
   * automatisch wieder den gespeicherten Wert.
   */
  function ask(confirm: Omit<Confirmation, 'run'>, action: () => Promise<void>) {
    setConfirmation({
      ...confirm,
      run: async () => {
        try {
          await action()
        } catch (e) {
          setRejection(message(e))
        }
        await load()
      },
    })
  }

  function changeRole(user: UserListItem, role: Role) {
    if (role === user.role) return
    ask(
      {
        title: 'Rolle ändern?',
        description: `Rolle von ${user.name} von ${ROLE_LABELS[user.role]} auf ${ROLE_LABELS[role]} ändern?`,
        confirmLabel: 'Rolle ändern',
      },
      async () => {
        await updateUser(user.id, { role })
      },
    )
  }

  function changeSupervisor(user: UserListItem, value: string) {
    const supervisorId = value === NO_SUPERVISOR ? null : value
    if (supervisorId === (user.supervisor?.id ?? null)) return
    const from = user.supervisor?.name ?? 'keinem'
    const to = users?.find((u) => u.id === supervisorId)?.name ?? 'keinen'
    ask(
      {
        title: 'Vorgesetzten ändern?',
        description: `Vorgesetzten von ${user.name} von ${from} auf ${to} ändern?`,
        confirmLabel: 'Vorgesetzten ändern',
      },
      async () => {
        await updateUser(user.id, { supervisorId })
      },
    )
  }

  function newInviteLink(user: UserListItem) {
    ask(
      {
        title: 'Neuen Einladungslink erzeugen?',
        description: `Neuen Einladungslink für ${user.name} erzeugen? Ein früherer Link wird damit ungültig. Nur möglich, solange noch kein Passwort gesetzt ist.`,
        confirmLabel: 'Link erzeugen',
      },
      async () => {
        setInvite({ name: user.name, invite: await reissueInvite(user.id) })
      },
    )
  }

  /** Mögliche Vorgesetzte für `user`: ADMIN/TEAMLEAD, nicht er selbst. */
  function supervisorOptions(user?: UserListItem) {
    const options = (users ?? []).filter(
      (u) => SUPERVISOR_ROLES.includes(u.role) && u.id !== user?.id,
    )
    // Aktuellen Vorgesetzten immer anzeigen, auch wenn er die Rolle nicht mehr hat.
    const current = user?.supervisor
    if (current && !options.some((u) => u.id === current.id)) {
      return [...options, { ...current, role: undefined }]
    }
    return options
  }

  return (
    <section className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-bold">Mitarbeiter</h1>
        <Button onClick={() => setCreateOpen(true)} disabled={!users}>
          Mitarbeiter anlegen
        </Button>
      </div>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {!users && !error && <p className="text-muted-foreground">Lade …</p>}

      {users && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>E-Mail</TableHead>
              <TableHead>Rolle</TableHead>
              <TableHead>Vorgesetzter</TableHead>
              <TableHead className="text-right">Aktionen</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {users.map((user) => (
              <TableRow key={user.id}>
                <TableCell className="font-medium">
                  {user.name}
                  {user.id === session?.user.id && (
                    <span className="text-muted-foreground"> (Sie)</span>
                  )}
                </TableCell>
                <TableCell>{user.email}</TableCell>
                <TableCell>
                  <Select
                    value={user.role}
                    onValueChange={(role) => isRole(role) && changeRole(user, role)}
                  >
                    <SelectTrigger
                      className="w-40"
                      aria-label={`Rolle von ${user.name}`}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {ROLES.map((role) => (
                        <SelectItem key={role} value={role}>
                          {ROLE_LABELS[role]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </TableCell>
                <TableCell>
                  <Select
                    value={user.supervisor?.id ?? NO_SUPERVISOR}
                    onValueChange={(value) => changeSupervisor(user, value)}
                  >
                    <SelectTrigger
                      className="w-48"
                      aria-label={`Vorgesetzter von ${user.name}`}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NO_SUPERVISOR}>Keiner</SelectItem>
                      {supervisorOptions(user).map((s) => (
                        <SelectItem key={s.id} value={s.id}>
                          {s.name}
                          {s.role ? ` (${ROLE_LABELS[s.role]})` : ''}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </TableCell>
                <TableCell className="text-right">
                  <Button variant="ghost" size="sm" onClick={() => newInviteLink(user)}>
                    Neuer Einladungslink
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      <CreateUserDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        supervisors={supervisorOptions().filter((u): u is UserListItem => !!u.role)}
        onCreated={(result) => {
          setInvite({ name: result.user.name, invite: result })
          void load()
        }}
      />
      <ConfirmDialog confirmation={confirmation} onClose={() => setConfirmation(null)} />
      <InviteLinkDialog value={invite} onClose={() => setInvite(null)} />
      <ErrorDialog message={rejection} onClose={() => setRejection(null)} />
    </section>
  )
}
