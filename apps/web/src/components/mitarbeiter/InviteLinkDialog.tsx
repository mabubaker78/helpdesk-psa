import { useState } from 'react'
import type { Invite } from '@helpdesk/shared'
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

export interface InviteForUser {
  name: string
  invite: Invite
}

/**
 * Zeigt einen Einladungslink genau einmal. Nach dem Schließen ist er weg –
 * die API speichert ihn nicht und liefert ihn nicht erneut aus.
 */
export function InviteLinkDialog({
  value,
  onClose,
}: {
  value: InviteForUser | null
  onClose: () => void
}) {
  const [copied, setCopied] = useState(false)

  async function copy() {
    if (!value) return
    try {
      await navigator.clipboard.writeText(value.invite.inviteLink)
      setCopied(true)
    } catch {
      // z. B. ohne Berechtigung: Link bleibt markierbar im Feld.
      setCopied(false)
    }
  }

  const expires = value
    ? new Date(value.invite.inviteExpiresAt).toLocaleString('de-DE', {
        dateStyle: 'medium',
        timeStyle: 'short',
      })
    : ''

  return (
    <Dialog
      open={value !== null}
      onOpenChange={(open) => {
        if (!open) {
          setCopied(false)
          onClose()
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Einladungslink für {value?.name}</DialogTitle>
          <DialogDescription>
            Über diesen Link setzt die Person ihr erstes Passwort. Der Link ist nur
            jetzt sichtbar, einmal verwendbar und gültig bis {expires}. Bitte auf
            einem sicheren Weg weitergeben.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-2">
          <Label htmlFor="invite-link">Link</Label>
          <Input
            id="invite-link"
            readOnly
            value={value?.invite.inviteLink ?? ''}
            onFocus={(e) => e.currentTarget.select()}
          />
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={copy}>
            {copied ? 'Kopiert' : 'Kopieren'}
          </Button>
          <Button
            onClick={() => {
              setCopied(false)
              onClose()
            }}
          >
            Fertig
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
