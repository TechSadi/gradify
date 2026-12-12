// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CONTACT_EMAIL } from '@/config';
import { expectAccessible } from '@/test/axe';
import { AuthSplit } from './AuthSplit';
import { ExamCodeField, HeroExamCodeField } from './ExamCodeField';
import { PublicFooter } from './PublicFooter';
import { PublicNavbar } from './PublicNavbar';
import { Stage } from './Stage';

const push = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));

beforeEach(() => push.mockReset());

const hrefOf = (name: string) => screen.getByRole('link', { name }).getAttribute('href');

describe('PublicNavbar', () => {
  it('links to the homepage sections and the teacher pages', async () => {
    const { container } = render(<PublicNavbar />);
    expect(hrefOf('Test Name')).toBe('/');
    expect(hrefOf('How it works')).toBe('/#how');
    expect(hrefOf('Features')).toBe('/#features');
    expect(hrefOf('FAQ')).toBe('/#faq');
    expect(hrefOf('Teacher sign up')).toBe('/signup');
    expect(hrefOf('Teacher sign in')).toBe('/signin');
    expect(screen.getByRole('button', { name: /^Switch to/ })).toBeDefined();
    await expectAccessible(container);
  });
});

describe.each([
  ['navbar', ExamCodeField, 'Student exam code', 'Join exam'],
  ['hero', HeroExamCodeField, 'Student? Enter your exam code', 'Join'],
])('exam code field in the %s', (_, Field, label, button) => {
  it.each([
    ['482 913', '/j/482913'],
    ['482913', '/j/482913'],
    ['482', '/join'],
    ['4829131', '/join'],
    [' ', '/join'],
  ])('sends a student who types "%s" to %s', async (typed, path) => {
    render(<Field />);
    await userEvent.type(screen.getByRole('textbox', { name: label }), typed);
    await userEvent.click(screen.getByRole('button', { name: button }));
    expect(push.mock.calls).toEqual([[path]]);
  });

  it('only takes digits and spaces', async () => {
    render(<Field />);
    const input = screen.getByRole<HTMLInputElement>('textbox', { name: label });
    await userEvent.type(input, 'a48-2 91x3');
    expect(input.value).toBe('482 913');
  });

  it('is accessible', async () => {
    const { container } = render(<Field />);
    await expectAccessible(container);
  });
});

describe('PublicFooter', () => {
  it('links to the legal pages and the contact address', async () => {
    const { container } = render(<PublicFooter />);
    expect(hrefOf('Privacy')).toBe('/privacy');
    expect(hrefOf('Terms')).toBe('/terms');
    expect(hrefOf('Contact')).toBe(`mailto:${CONTACT_EMAIL}`);
    expect(screen.getByText('© 2026 Test Name')).toBeDefined();
    await expectAccessible(container);
  });
});

describe('AuthSplit', () => {
  it('shows the tagline, the benefits and the ways out', async () => {
    const { container } = render(
      <AuthSplit tagline="One last step." title="Verify your email">
        form
      </AuthSplit>,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Verify your email' })).toBeDefined();
    expect(screen.getByText('One last step.')).toBeDefined();
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    expect(hrefOf('Are you a student? Join an exam with your code →')).toBe('/join');
    expect(hrefOf('← Back to home')).toBe('/');
    await expectAccessible(container);
  });
});

describe('Stage', () => {
  it('only links home when asked', () => {
    const { rerender } = render(<Stage>content</Stage>);
    expect(screen.queryByRole('link', { name: 'Home' })).toBeNull();
    rerender(<Stage homeLink>content</Stage>);
    expect(hrefOf('Home')).toBe('/');
  });
});
