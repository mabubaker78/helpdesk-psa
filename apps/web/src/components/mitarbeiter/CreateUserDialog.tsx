import { useState, type FormEvent } from 'react'
import type { CreatedUser, Role, UserListItem } from '@helpdesk/shared'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { createUser } from '@/lib/api'
import { isRole, NO_SUPERVISOR, ROLE_LABELS, ROLES } from '@/lib/roles'

const EMPTY = { name: '', email: '', role: 'EMPLOYEE' as Role, supervisorId: NO_SUPERVISOR }

/** Formular „Mitarbeiter anlegen“. Die Firma bestimmt die API aus der Session. */
export function CreateUserDialog({
  open,
  onOpenChange,
  supervisors,
  onCreated,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Mögliche Vorgesetzte (ADMIN, TEAMLEAD der eigenen Firma). */
  supervisors: UserListItem[]
  onCreated: (result: CreatedUser) => void
}) {
  const [form, setForm] = useState(EMPTY)
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

  function close(next: boolean) {
    if (!next) {
      setForm(EMPTY)
      setError(null)
    }
    onOpenChange(next)
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    setPending(true)
    try {
      const result = await createUser({
        name: form.name,
        email: form.email,
        role: form.role,
        supervisorId: form.supervisorId === NO_SUPERVISOR ? null : form.supervisorId,
      })
      close(false)
      onCreated(result)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent>
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>Mitarbeiter anlegen</DialogTitle>
            <DialogDescription>
              Danach erhalten Sie einen Einladungslink, mit dem die Person ihr
              Passwort selbst setzt.
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-col gap-2">
            <Label htmlFor="new-name">Name</Label>
            <Input
              id="new-name"
              required
              maxLength={100}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="new-email">E-Mail</Label>
            <Input
              id="new-email"
              type="email"
              required
              maxLength={254}
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
            />
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="new-role">Rolle</Label>
            <Select
              value={form.role}
              onValueChange={(role) => isRole(role) && setForm({ ...form, role })}
            >
              <SelectTrigger id="new-role" className="w-full">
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
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="new-supervisor">Vorgesetzter</Label>
            <Select
              value={form.supervisorId}
              onValueChange={(supervisorId) => setForm({ ...form, supervisorId })}
            >
              <SelectTrigger id="new-supervisor" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_SUPERVISOR}>Keiner</SelectItem>
                {supervisors.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.name} ({ROLE_LABELS[s.role]})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => close(false)}>
              Abbrechen
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? 'Anlegen …' : 'Anlegen'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
