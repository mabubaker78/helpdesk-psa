import { Navigate, Route, Routes } from 'react-router'
import { AppLayout } from '@/components/AppLayout'
import { RequireRole } from '@/components/RequireRole'
import { authClient } from '@/lib/auth-client'
import { HomePage } from '@/pages/HomePage'
import { LoginPage } from '@/pages/LoginPage'
import { MitarbeiterPage } from '@/pages/MitarbeiterPage'
import { SetPasswordPage } from '@/pages/SetPasswordPage'

export default function App() {
  // Fragt GET /api/auth/get-session ab und aktualisiert sich nach Login/Logout.
  const { data: session, isPending } = authClient.useSession()

  return (
    <Routes>
      {/* Öffentlich: Einladungslink – auch ohne Anmeldung erreichbar. */}
      <Route path="/passwort-setzen" element={<SetPasswordPage />} />

      <Route
        path="*"
        element={
          isPending ? null : session ? <SignedInRoutes /> : <LoginPage />
        }
      />
    </Routes>
  )
}

/** Alle Seiten für angemeldete Nutzer, mit Menü. */
function SignedInRoutes() {
  return (
    <Routes>
      <Route element={<AppLayout />}>
        <Route index element={<HomePage />} />
        {/* Nur Oberfläche – die API prüft die Rolle ohnehin selbst. */}
        <Route
          path="mitarbeiter"
          element={
            <RequireRole roles={['ADMIN']}>
              <MitarbeiterPage />
            </RequireRole>
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  )
}
