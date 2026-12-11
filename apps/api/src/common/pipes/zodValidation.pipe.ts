import type { ValidationErrorDetail } from '@gradify/shared';
import type { PipeTransform } from '@nestjs/common';
import type { z } from 'zod';
import { AppError } from '../errors/appError';

const MAX_DETAILS = 20;

/** Usage: `@Body(new ZodValidationPipe(signUpSchema)) body: SignUpInput` */
export class ZodValidationPipe<Schema extends z.ZodType> implements PipeTransform<
  unknown,
  z.output<Schema>
> {
  constructor(private readonly schema: Schema) {}

  transform(value: unknown): z.output<Schema> {
    const result = this.schema.safeParse(value);
    if (result.success) return result.data;

    const details: ValidationErrorDetail[] = result.error.issues
      .slice(0, MAX_DETAILS)
      .map(({ path, message }) => ({ path: path.join('.'), message }));
    throw new AppError('VALIDATION_ERROR', { details });
  }
}
