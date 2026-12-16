import { z } from 'zod';
import { ZodValidationPipe } from './zodValidation.pipe';

/** For ids in the path: Postgres refuses a malformed uuid, which would end as a 500. */
export const uuidParam = new ZodValidationPipe(z.uuid());
