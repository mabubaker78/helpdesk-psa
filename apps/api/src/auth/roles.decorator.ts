import { SetMetadata } from '@nestjs/common';
import type { Role } from './auth';

export const ROLES_KEY = 'auth:roles';

/**
 * Beschränkt eine Route (oder einen ganzen Controller) auf bestimmte Rollen:
 *   @Roles('ADMIN', 'TEAMLEAD')
 * Eine Angabe an der Methode hat Vorrang vor der am Controller.
 * Ohne @Roles genügt eine gültige Session. Geprüft wird im RolesGuard.
 */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);
