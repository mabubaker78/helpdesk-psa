import { createAuthClient } from 'better-auth/react'
import { inferAdditionalFields } from 'better-auth/client/plugins'

/**
 * Better-Auth-Client. Ohne baseURL nutzt er die aktuelle Origin
 * (localhost:5173 bzw. später die Nginx-Domain) und den Pfad /api/auth.
 * Das Session-Cookie ist httpOnly – JavaScript sieht es nie, der Browser
 * schickt es automatisch mit.
 *
 * inferAdditionalFields liefert nur die TYPEN für unsere Zusatzfelder
 * (session.user.role usw.). Setzen kann der Client sie nicht – auf dem
 * Server haben sie input: false.
 */
export const authClient = createAuthClient({
  plugins: [
    inferAdditionalFields({
      user: {
        role: { type: 'string', input: false },
        tenantId: { type: 'string', input: false },
        supervisorId: { type: 'string', required: false, input: false },
      },
    }),
  ],
})
