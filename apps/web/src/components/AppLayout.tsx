import { NavLink, Outlet } from 'react-router'
import { Button } from '@/components/ui/button'
import { authClient } from '@/lib/auth-client'
import { cn } from '@/lib/utils'

const linkClass = ({ isActive }: { isActive: boolean }) =>
  cn(
    'rounded-md px-3 py-1.5 text-sm font-medium transition-colors hover:bg-muted',
    isActive ? 'bg-muted text-foreground' : 'text-muted-foreground',
  )

/** Rahmen für angemeldete Nutzer: Menü oben, Seite darunter. */
export function AppLayout() {
  const { data: session } = authClient.useSession()
  // Menüpunkt nur für ADMIN – zusätzlich prüft die API selbst.
  const isAdmin = session?.user.role === 'ADMIN'

  // POST /api/auth/sign-out – löscht Session und Cookie;
  // useSession() in App.tsx zeigt danach wieder die Login-Seite.
  const logout = () => authClient.signOut()

  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b">
        <nav className="mx-auto flex max-w-5xl items-center gap-2 p-3">
          <span className="mr-4 font-bold">Helpdesk PSA</span>
          <NavLink to="/" end className={linkClass}>
            Start
          </NavLink>
          {isAdmin && (
            <NavLink to="/mitarbeiter" className={linkClass}>
              Mitarbeiter
            </NavLink>
          )}
          <Button variant="outline" size="sm" className="ml-auto" onClick={logout}>
            Abmelden
          </Button>
        </nav>
      </header>
      <main className="mx-auto w-full max-w-5xl flex-1 p-4">
        <Outlet />
      </main>
    </div>
  )
}
