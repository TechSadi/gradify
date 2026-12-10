// @vitest-environment jsdom
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { describe, expect, it, vi } from 'vitest';
import { Badge } from './badge';
import { Button } from './button';
import { Card, CardContent, CardHeader, CardTitle } from './card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from './dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from './dropdown-menu';
import { Input } from './input';
import { Switch } from './switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './tabs';
import { Tooltip, TooltipContent, TooltipTrigger } from './tooltip';

/** Colour contrast needs a real browser; tokens.test.ts checks the colour pairs. */
async function expectAccessible(container: Element) {
  const { violations } = await axe.run(container, {
    rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
  });
  expect(violations.map(({ id, help }) => `${id}: ${help}`)).toEqual([]);
}

describe('Button', () => {
  it('can render as a link and keep its look', () => {
    render(
      <Button asChild>
        <a href="/join">Join exam</a>
      </Button>,
    );
    expect(screen.getByRole('link', { name: 'Join exam' }).className).toContain('bg-primary');
  });
});

describe('Dialog', () => {
  it('opens with the keyboard, is named, and gives focus back on Escape', async () => {
    const user = userEvent.setup();
    render(
      <Dialog>
        <DialogTrigger asChild>
          <Button>Open</Button>
        </DialogTrigger>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Title</DialogTitle>
            <DialogDescription>Description</DialogDescription>
          </DialogHeader>
        </DialogContent>
      </Dialog>,
    );
    const trigger = screen.getByRole('button', { name: 'Open' });
    trigger.focus();
    await user.keyboard('{Enter}');

    const dialog = screen.getByRole('dialog', { name: 'Title' });
    expect(within(dialog).getByRole('button', { name: 'Close' })).toBeDefined();
    await expectAccessible(dialog);

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});

describe('Tabs', () => {
  it.each(['segmented', 'underline'] as const)(
    '%s tabs move with the arrow keys',
    async (variant) => {
      const user = userEvent.setup();
      const { container } = render(
        <Tabs defaultValue="all">
          <TabsList variant={variant} aria-label="Filter exams">
            <TabsTrigger value="all">All</TabsTrigger>
            <TabsTrigger value="drafts">Drafts</TabsTrigger>
          </TabsList>
          <TabsContent value="all">Every exam</TabsContent>
          <TabsContent value="drafts">Only drafts</TabsContent>
        </Tabs>,
      );
      await expectAccessible(container);
      await user.click(screen.getByRole('tab', { name: 'All' }));
      await user.keyboard('{ArrowRight}');
      expect(screen.getByRole('tab', { name: 'Drafts' }).getAttribute('aria-selected')).toBe(
        'true',
      );
      expect(screen.getByText('Only drafts')).toBeDefined();
    },
  );
});

describe('Switch', () => {
  it('flips with the space bar', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Switch aria-label="Shuffle questions" onCheckedChange={onChange} />);
    screen.getByRole('switch', { name: 'Shuffle questions' }).focus();
    await user.keyboard(' ');
    expect(onChange).toHaveBeenCalledWith(true);
  });
});

describe('DropdownMenu', () => {
  it('opens and chooses with the keyboard', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button>Actions</Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem>Edit</DropdownMenuItem>
          <DropdownMenuItem onSelect={onSelect}>Duplicate</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>,
    );
    screen.getByRole('button', { name: 'Actions' }).focus();
    await user.keyboard('{Enter}{ArrowDown}{Enter}');
    expect(onSelect).toHaveBeenCalledOnce();
  });
});

describe('Tooltip', () => {
  it('shows on keyboard focus', async () => {
    const user = userEvent.setup();
    render(
      <Tooltip>
        <TooltipTrigger asChild>
          <Button>Overview</Button>
        </TooltipTrigger>
        <TooltipContent>Go to overview</TooltipContent>
      </Tooltip>,
    );
    await user.tab();
    await waitFor(() => expect(screen.getByRole('tooltip').textContent).toBe('Go to overview'));
  });
});

describe('static components', () => {
  it('have no accessibility problems', async () => {
    const { container } = render(
      <Card>
        <CardHeader>
          <CardTitle>Exams</CardTitle>
        </CardHeader>
        <CardContent>
          <label htmlFor="email">Email</label>
          <Input id="email" aria-invalid aria-describedby="email-error" />
          <p id="email-error">Enter your email</p>
          <Table label="Exams">
            <TableHeader>
              <TableRow>
                <TableHead>Exam</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow>
                <TableCell>Quiz</TableCell>
                <TableCell>
                  <Badge variant="success" dot>
                    Live
                  </Badge>
                </TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </CardContent>
      </Card>,
    );
    await expectAccessible(container);
  });

  it('lets the keyboard scroll a wide table', () => {
    render(
      <Table label="Exams">
        <TableBody />
      </Table>,
    );
    expect(screen.getByRole('region', { name: 'Exams' }).tabIndex).toBe(0);
  });
});
