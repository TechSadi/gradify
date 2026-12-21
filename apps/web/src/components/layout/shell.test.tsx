// @vitest-environment jsdom
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { expectAccessible } from '@/test/axe';
import { FocusHeader } from './FocusHeader';
import { MobileTabBar } from './MobileTabBar';
import { PageHeader } from './PageHeader';
import { Sidebar } from './Sidebar';
import { TopBar } from './TopBar';

const usePathname = vi.hoisted(() => vi.fn<() => string>());
vi.mock('next/navigation', () => ({ usePathname }));

// The real flag, unless a test turns the plans on.
const plans = vi.hoisted(() => ({ shown: undefined as boolean | undefined }));
vi.mock('@/lib/features', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/features')>();
  return {
    get SHOW_PLANS() {
      return plans.shown ?? actual.SHOW_PLANS;
    },
  };
});

const teacher = {
  name: 'Ms B. Test',
  title: 'Teacher',
  initials: 'BT',
  email: 'b.test@example.com',
};
const onSignOut = vi.fn();
const HREFS = ['/dashboard', '/exams', '/sessions', '/analytics', '/settings'];

beforeEach(() => {
  usePathname.mockReturnValue('/exams/new');
  onSignOut.mockReset();
  plans.shown = undefined;
});

/** Opens the account menu from its trigger and signs out. */
async function signOutFrom(trigger: HTMLElement) {
  const user = userEvent.setup();
  await user.click(trigger);
  const menu = await screen.findByRole('menu');
  expect(within(menu).getByText('b.test@example.com')).toBeDefined();
  await user.click(within(menu).getByRole('menuitem', { name: 'Sign out' }));
  expect(onSignOut).toHaveBeenCalledTimes(1);
}

const links = () =>
  within(screen.getByRole('navigation', { name: 'Main' })).getAllByRole('link') as HTMLElement[];
const current = () =>
  links()
    .filter((link) => link.getAttribute('aria-current'))
    .map((link) => link.textContent);

describe('Sidebar', () => {
  const sidebar = (
    <Sidebar teacher={teacher} attempts={{ used: 250, limit: 1_000 }} onSignOut={onSignOut} />
  );

  it('links to the five sections and marks the current one', () => {
    render(sidebar);
    expect(links().map((link) => link.textContent)).toEqual([
      'Overview',
      'Exams',
      'Sessions',
      'Analytics',
      'Settings',
    ]);
    expect(links().map((link) => link.getAttribute('href'))).toEqual(HREFS);
    expect(current()).toEqual(['Exams']);
  });

  it('shows the teacher at the bottom, and nothing about a plan', async () => {
    const { container } = render(sidebar);
    expect(screen.getByText('Ms B. Test')).toBeDefined();
    expect(screen.getByText('Teacher')).toBeDefined();
    expect(screen.queryByRole('meter')).toBeNull();
    expect(container.textContent).not.toMatch(/plan|attempts/i);
    // Pinned to the bottom at every width: nothing above it takes the free space.
    const account = screen.getByRole('button', { name: 'Account menu, Ms B. Test' });
    expect(account.parentElement?.className.split(' ')).toContain('mt-auto');
    await expectAccessible(container);
  });

  it('shows the plan usage and the teacher when plans are on', async () => {
    plans.shown = true;
    const { container } = render(sidebar);
    expect(screen.getByRole('complementary', { name: 'Sidebar' })).toBeDefined();
    expect(screen.getByText('Free plan')).toBeDefined();
    expect(screen.getByText('25%')).toBeDefined();
    expect(screen.getByText('250 of 1,000 attempts this month')).toBeDefined();
    expect(screen.getByText('Ms B. Test')).toBeDefined();
    expect(screen.getByText('Teacher')).toBeDefined();
    await expectAccessible(container);
  });

  it('signs out from the account menu', async () => {
    render(sidebar);
    const account = screen.getByRole('button', { name: 'Account menu, Ms B. Test' });
    expect(account.hasAttribute('aria-label')).toBe(false);
    await signOutFrom(account);
  });
});

describe('MobileTabBar', () => {
  it('calls the dashboard Home and marks the current tab', async () => {
    usePathname.mockReturnValue('/dashboard');
    const { container } = render(<MobileTabBar />);
    expect(links().map((link) => link.textContent)).toEqual([
      'Home',
      'Exams',
      'Sessions',
      'Analytics',
      'Settings',
    ]);
    expect(links().map((link) => link.getAttribute('href'))).toEqual(HREFS);
    expect(current()).toEqual(['Home']);
    await expectAccessible(container);
  });
});

describe('TopBar', () => {
  it('has the logo, the theme button and the teacher', async () => {
    const { container } = render(<TopBar teacher={teacher} onSignOut={onSignOut} />);
    expect(screen.getByRole('link', { name: 'Test Name' }).getAttribute('href')).toBe('/dashboard');
    expect(screen.getByRole('button', { name: /^Switch to/ })).toBeDefined();
    const account = screen.getByRole('button', { name: 'Account menu, Ms B. Test' });
    // Named by its content, not an aria-label the visible initials don't match (WCAG 2.5.3).
    expect(account.hasAttribute('aria-label')).toBe(false);
    expect(within(account).getByText('BT')).toBeDefined();
    await expectAccessible(container);
  });

  it('signs out from the account menu', async () => {
    render(<TopBar teacher={teacher} onSignOut={onSignOut} />);
    await signOutFrom(screen.getByRole('button', { name: 'Account menu, Ms B. Test' }));
  });
});

describe('PageHeader', () => {
  it('has the title, the line above it, the actions and the theme button', async () => {
    const { container } = render(
      <PageHeader title="Create a new exam" eyebrow="Exams / New exam">
        <button type="button">Save</button>
      </PageHeader>,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Create a new exam' })).toBeDefined();
    expect(screen.getByText('Exams / New exam')).toBeDefined();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDefined();
    expect(screen.getByRole('button', { name: /^Switch to/ })).toBeDefined();
    await expectAccessible(container);
  });
});

describe('FocusHeader', () => {
  it('leads back to the overview', async () => {
    const { container } = render(<FocusHeader title="Exam builder" />);
    expect(screen.getByRole('heading', { level: 1, name: 'Exam builder' })).toBeDefined();
    const back = screen.getByRole('link', { name: 'Back to overview' });
    expect(back.getAttribute('href')).toBe('/dashboard');
    await expectAccessible(container);
  });

  it('shows a subtitle under the heading', async () => {
    const { container } = render(
      <FocusHeader title="Quiz 3" subtitle="15 questions · 15 min · Live classroom" />,
    );
    const heading = screen.getByRole('heading', { level: 1, name: 'Quiz 3' });
    expect(heading.nextElementSibling?.textContent).toBe('15 questions · 15 min · Live classroom');
    await expectAccessible(container);
  });

  it('shows a breadcrumb and a status, and leaves the heading to the page', async () => {
    const { container } = render(
      <FocusHeader
        title="Quiz 3"
        parent={{ label: 'Exams', href: '/exams' }}
        status={<span>Draft · saved</span>}
      />,
    );
    const trail = screen.getByRole('navigation', { name: 'Breadcrumb' });
    expect(within(trail).getByRole('link', { name: 'Exams' }).getAttribute('href')).toBe('/exams');
    expect(within(trail).getByText('Quiz 3').getAttribute('aria-current')).toBe('page');
    expect(screen.queryByRole('heading')).toBeNull();
    expect(screen.getByText('Draft · saved')).toBeDefined();
    await expectAccessible(container);
  });
});
