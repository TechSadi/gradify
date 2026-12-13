// @vitest-environment jsdom
import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { USER } from '@/test/fixtures';
import { ThemeSync } from './ThemeSync';

const setTheme = vi.fn();
vi.mock('next-themes', () => ({ useTheme: () => ({ setTheme }) }));

beforeEach(() => setTheme.mockReset());

describe('ThemeSync', () => {
  it('applies the account’s theme the first time this teacher is signed in here', () => {
    render(<ThemeSync user={{ ...USER, theme: 'dark' }} />);

    expect(setTheme).toHaveBeenCalledWith('dark');
    expect(localStorage.getItem('gr-theme-user')).toBe(USER.id);
  });

  it('leaves the browser’s own choice alone on later page loads', () => {
    localStorage.setItem('gr-theme-user', USER.id);

    render(<ThemeSync user={{ ...USER, theme: 'dark' }} />);

    expect(setTheme).not.toHaveBeenCalled();
  });

  it('applies it again for another teacher on the same browser', () => {
    localStorage.setItem('gr-theme-user', 'someone-else');

    render(<ThemeSync user={{ ...USER, theme: 'light' }} />);

    expect(setTheme).toHaveBeenCalledWith('light');
  });
});
