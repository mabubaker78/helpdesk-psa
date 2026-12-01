import { SetMetadata } from '@nestjs/common';

export const ALLOW_ANONYMOUS_KEY = 'auth:allowAnonymous';

/**
 * Markiert eine Route (oder einen ganzen Controller) als öffentlich.
 * Ohne diesen Decorator verlangt der globale AuthGuard eine gültige Session.
 */
export const AllowAnonymous = () => SetMetadata(ALLOW_ANONYMOUS_KEY, true);
