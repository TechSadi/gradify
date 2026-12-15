// Next.js runs this in the browser before the app starts.
import { SENTRY_DSN } from '@/config';
import { initSentry } from '@/lib/sentry';

void initSentry(SENTRY_DSN);
