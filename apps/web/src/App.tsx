import { authClient } from '@/lib/auth-client'
import { HomePage } from '@/pages/HomePage'
import { LoginPage } from '@/pages/LoginPage'

export default function App() {
  // Fragt GET /api/auth/get-session ab und aktualisiert sich nach Login/Logout.
  const { data: session, isPending } = authClient.useSession()

  if (isPending) {
    return null
  }
  return session ? <HomePage /> : <LoginPage />
}
