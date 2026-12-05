import { useState, type MouseEvent } from 'react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'

export interface Confirmation {
  title: string
  description: string
  confirmLabel: string
  /** Wird erst nach „Bestätigen“ ausgeführt. Fehler behandelt der Aufrufer. */
  run: () => Promise<void>
}

/**
 * Rückfrage vor einer Änderung. Der Dialog bleibt offen, bis `run` fertig
 * ist – so kann man nicht doppelt klicken.
 */
export function ConfirmDialog({
  confirmation,
  onClose,
}: {
  confirmation: Confirmation | null
  onClose: () => void
}) {
  const [pending, setPending] = useState(false)

  async function handleConfirm(event: MouseEvent) {
    // AlertDialogAction würde sofort schließen – erst nach run() schließen.
    event.preventDefault()
    if (!confirmation) return
    setPending(true)
    try {
      await confirmation.run()
    } finally {
      setPending(false)
      onClose()
    }
  }

  return (
    <AlertDialog
      open={confirmation !== null}
      onOpenChange={(open) => {
        if (!open && !pending) onClose()
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{confirmation?.title}</AlertDialogTitle>
          <AlertDialogDescription>{confirmation?.description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Abbrechen</AlertDialogCancel>
          <AlertDialogAction disabled={pending} onClick={handleConfirm}>
            {pending ? 'Speichern …' : confirmation?.confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
