// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { FormAlert } from './FormAlert';

// Two children, like the sign-in form: React gets a new array on every render.
const Form = ({ message }: { message: string }) => (
  <>
    <FormAlert>
      {message}
      {false}
    </FormAlert>
    <input aria-label="Email" />
  </>
);

describe('FormAlert', () => {
  it('takes focus when it appears, and again when its message changes', () => {
    const { rerender } = render(<Form message="Wrong email or password." />);
    expect(document.activeElement).toBe(screen.getByRole('alert'));

    screen.getByLabelText('Email').focus();
    rerender(<Form message="Too many attempts." />);
    expect(document.activeElement).toBe(screen.getByRole('alert'));
  });

  it('leaves focus in the field being corrected when the form renders again', () => {
    const { rerender } = render(<Form message="Wrong email or password." />);
    screen.getByLabelText('Email').focus();

    rerender(<Form message="Wrong email or password." />);

    expect(document.activeElement).toBe(screen.getByLabelText('Email'));
  });
});
