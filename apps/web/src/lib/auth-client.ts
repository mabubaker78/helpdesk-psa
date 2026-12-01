import { createAuthClient } from 'better-auth/react'

/**
 * Better-Auth-Client. Ohne baseURL nutzt er die aktuelle Origin
 * (localhost:5173 bzw. später die Nginx-Domain) und den Pfad /api/auth.
 * Das Session-Cookie ist httpOnly – JavaScript sieht es nie, der Browser
 * schickt es automatisch mit.
 */
export const authClient = createAuthClient()
