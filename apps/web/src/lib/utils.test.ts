import { describe, expect, it } from 'vitest';
import { cn } from './utils';

describe('cn', () => {
  it('keeps a type role next to a text colour', () => {
    expect(cn('text-page-title', 'text-foreground')).toBe('text-page-title text-foreground');
  });

  it('lets the last type role, colour or radius win', () => {
    expect(cn('text-body', 'text-meta')).toBe('text-meta');
    expect(cn('text-foreground', 'text-muted-foreground')).toBe('text-muted-foreground');
    expect(cn('rounded-card', 'rounded-input')).toBe('rounded-input');
    expect(cn('shadow-popover', 'shadow-none')).toBe('shadow-none');
  });
});
