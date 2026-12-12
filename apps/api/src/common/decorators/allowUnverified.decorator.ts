import { SetMetadata } from '@nestjs/common';

export const ALLOW_UNVERIFIED_KEY = 'allowUnverified';

/**
 * Lets a signed-in teacher whose email isn't verified yet reach this route: their own session
 * (refresh, sign-out), their profile and the verify-email routes. VerifiedEmailGuard reads it.
 */
export const AllowUnverified = () => SetMetadata(ALLOW_UNVERIFIED_KEY, true);
