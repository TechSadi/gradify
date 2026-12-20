// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { expectAccessible } from '@/test/axe';
import { counts, LIVE_SESSION } from './liveFixtures';
import { LiveLobby } from './LiveLobby';

describe('LiveLobby', () => {
  it('tells students where to go, with the address from APP_URL and the code', async () => {
    const { container } = render(
      <LiveLobby session={LIVE_SESSION} counts={counts({ joined: 38, waiting: 38 })} />,
    );
    // vitest.config.ts sets NEXT_PUBLIC_APP_URL to http://localhost:3000.
    expect(screen.getByText('localhost:3000/join').tagName).toBe('STRONG');
    expect(screen.getByText(/^Go to/).textContent).toBe('Go to localhost:3000/join and enter');
    const code = screen.getByText('482 913');
    expect(code.className).toContain('text-sky-text');
    expect(code.className).toContain('tabular-nums');
    expect(screen.getByText('No account needed. Just type your name.')).toBeTruthy();
    expect(screen.getByRole('img', { name: 'QR code to join' })).toBeTruthy();
    await expectAccessible(container);
  });

  it('counts every student who joined, politely announced', () => {
    render(<LiveLobby session={LIVE_SESSION} counts={counts({ joined: 38, waiting: 30 })} />);
    const chip = screen.getByText('students joined').parentElement;
    expect(chip?.textContent).toBe('38 students joined');
    expect(chip?.getAttribute('aria-live')).toBe('polite');
  });

  it('says "student" for one', () => {
    render(<LiveLobby session={LIVE_SESSION} counts={counts({ joined: 1, waiting: 1 })} />);
    expect(screen.getByText('student joined').parentElement?.textContent).toBe('1 student joined');
  });

  it('shrinks the code on phones', () => {
    render(<LiveLobby session={LIVE_SESSION} counts={counts()} />);
    const { className } = screen.getByText('482 913');
    expect(className).toContain('text-[64px]');
    expect(className).toContain('md:text-[120px]');
  });
});
