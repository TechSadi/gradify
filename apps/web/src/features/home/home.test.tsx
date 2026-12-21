// @vitest-environment jsdom
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import HomePage from '@/app/(public)/page';
import { PublicNavbar } from '@/components/layout/PublicNavbar';
import { expectAccessible } from '@/test/axe';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/',
}));

const hrefOf = (name: string) => screen.getByRole('link', { name }).getAttribute('href');
const sectionOf = (heading: string) => {
  const section = screen.getByRole('heading', { level: 2, name: heading }).closest('section');
  if (!section) throw new Error(`"${heading}" is not in a section`);
  return section;
};

describe('homepage', () => {
  it('has one main heading and is accessible', async () => {
    const { container } = render(<HomePage />);
    const headings = screen.getAllByRole('heading', { level: 1 });
    expect(headings.map((heading) => heading.textContent)).toEqual([
      'Online exams, made simple for teachers',
    ]);
    await expectAccessible(container);
  });

  it('sends teachers to sign up and students to the join page', () => {
    render(<HomePage />);
    expect(hrefOf('Create a free teacher account')).toBe('/signup');
    expect(hrefOf("I'm a student, join an exam")).toBe('/join');
    expect(hrefOf('Try the student view')).toBe('/join');
  });

  it('has every section the navbar links to', () => {
    const { container } = render(
      <>
        <PublicNavbar />
        <HomePage />
      </>,
    );
    const anchors = within(screen.getByRole('navigation', { name: 'Main' }))
      .getAllByRole('link')
      .map((link) => link.getAttribute('href')?.replace('/', ''));
    expect(anchors).toEqual(['#how', '#features', '#faq']);
    for (const anchor of anchors) expect(container.querySelector(anchor ?? '')).not.toBeNull();
  });

  it('shows the three steps and the six features', () => {
    render(<HomePage />);
    const titlesIn = (heading: string) =>
      within(sectionOf(heading))
        .getAllByRole('heading', { level: 3 })
        .map((title) => title.textContent);
    expect(titlesIn('From question paper to results in three steps')).toEqual([
      'Create or import',
      'Share a code',
      'Get results instantly',
    ]);
    expect(titlesIn('Everything you need to run fair exams')).toEqual([
      'Import from PDF or Word',
      'Live or scheduled',
      'Automatic marking',
      'Shuffle and fairness',
      'Browser monitoring',
      'Analytics and exports',
    ]);
  });

  it('starts with only the first of the four questions open', () => {
    render(<HomePage />);
    const questions = [...sectionOf('Questions teachers ask').querySelectorAll('details')];
    expect(questions.map((question) => question.open)).toEqual([true, false, false, false]);
    // The same name is what makes the browser close one when another opens.
    expect(new Set(questions.map((question) => question.getAttribute('name')))).toEqual(
      new Set(['faq']),
    );
  });

  it('says it is free, without limits', () => {
    render(<HomePage />);
    expect(screen.getByText('Yes, Test Name is free for teachers.')).toBeDefined();
  });

  it('takes the product name from the config', () => {
    const { container } = render(<HomePage />);
    expect(container.textContent).toContain('Students open Test Name on a phone or laptop');
    expect(container.textContent).not.toContain('Gradify');
  });
});
