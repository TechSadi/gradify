import { SetMetadata } from '@nestjs/common';

export const ALLOW_DIRECT_KEY = 'allowDirect';

/** Answers requests that don't come through the web app's proxy (health checks). */
export const AllowDirect = () => SetMetadata(ALLOW_DIRECT_KEY, true);
