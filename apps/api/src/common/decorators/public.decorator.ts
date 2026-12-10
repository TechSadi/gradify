import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'isPublic';

/** Marks a route or controller that needs no sign-in. AuthGuard reads it. */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
