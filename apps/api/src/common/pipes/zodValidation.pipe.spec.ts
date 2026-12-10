import { z } from 'zod';
import { AppError } from '../errors/appError';
import { ZodValidationPipe } from './zodValidation.pipe';

const pipe = new ZodValidationPipe(
  z.strictObject({
    name: z.string().trim().min(2, 'Enter your name.'),
    tags: z.array(z.string().max(3, 'Too long.')).optional(),
  }),
);

function failure(value: unknown): AppError {
  try {
    pipe.transform(value);
  } catch (error) {
    if (error instanceof AppError) return error;
    throw error;
  }
  throw new Error('Expected the pipe to reject');
}

describe('ZodValidationPipe', () => {
  it('returns the parsed value', () => {
    expect(pipe.transform({ name: '  Ada ' })).toEqual({ name: 'Ada' });
  });

  it('reports which fields failed', () => {
    const error = failure({ name: 'A', tags: ['ok', 'long tag'] });

    expect(error.code).toBe('VALIDATION_ERROR');
    expect(error.details).toEqual([
      { path: 'name', message: 'Enter your name.' },
      { path: 'tags.1', message: 'Too long.' },
    ]);
  });

  it('rejects unknown keys and a missing body', () => {
    expect(failure({ name: 'Ada', admin: true }).code).toBe('VALIDATION_ERROR');
    expect(failure(undefined).code).toBe('VALIDATION_ERROR');
  });

  it('never echoes the submitted value', () => {
    expect(JSON.stringify(failure({ name: 'Ada', tags: ['hunter2'] }).details)).not.toContain(
      'hunter2',
    );
  });

  it('limits how many problems it lists', () => {
    const tags = Array.from({ length: 500 }, () => 'long tag');

    expect(failure({ name: 'Ada', tags }).details).toHaveLength(20);
  });
});
