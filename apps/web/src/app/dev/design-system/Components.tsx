'use client';

import { Copy, Ellipsis, FileText, Pencil, Plus, Trash2 } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Logo } from '@/components/brand/Logo';
import { EmptyState } from '@/components/common/EmptyState';
import { StatCard } from '@/components/common/StatCard';
import { StatusPill } from '@/components/common/StatusPill';
import { UsageMeter } from '@/components/common/UsageMeter';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

/** Every component once. The page shows this in a light and a dark panel. */
export function Components({ theme }: { theme: string }) {
  const id = useId();
  return (
    <div className="flex min-w-0 flex-col gap-7">
      <Sample title="Logo">
        <Logo />
        <span className="rounded-option bg-navbar p-3">
          <Logo variant="onDark" />
        </span>
      </Sample>

      <Sample title="Button">
        <Button>Primary</Button>
        <Button variant="secondary">Secondary</Button>
        <Button variant="soft">Soft</Button>
        <Button variant="danger">Danger</Button>
        <Button variant="ghost">Ghost</Button>
        <Button>
          <Plus aria-hidden="true" />
          New exam
        </Button>
        <Button disabled>Disabled</Button>
      </Sample>

      <Sample title="Badge">
        <StatusPill status="draft" />
        <StatusPill status="scheduled" />
        <StatusPill status="live" />
        <StatusPill status="closed" />
        <Badge variant="warning">0:48 left</Badge>
        <Badge variant="danger">Wrong code</Badge>
        <Badge variant="sky">From PDF</Badge>
      </Sample>

      <Sample title="Input">
        <div className="flex w-full flex-col gap-1.5">
          <label htmlFor={`${id}-email`} className="text-[13px] font-semibold">
            Email
          </label>
          <Input id={`${id}-email`} type="email" placeholder="you@university.edu" />
        </div>
        <div className="flex w-full flex-col gap-1.5">
          <label htmlFor={`${id}-password`} className="text-[13px] font-semibold">
            Password
          </label>
          <Input
            id={`${id}-password`}
            type="password"
            placeholder="At least 10 characters"
            aria-invalid
            aria-describedby={`${id}-error`}
          />
          <p id={`${id}-error`} className="text-[13px] text-danger-text">
            At least 10 characters
          </p>
        </div>
      </Sample>

      <Sample title="Switch">
        <Switch id={`${id}-on`} defaultChecked />
        <label htmlFor={`${id}-on`}>Shuffle questions</label>
        <Switch id={`${id}-off`} />
        <label htmlFor={`${id}-off`}>Shuffle answer options</label>
      </Sample>

      <Sample title="Tabs">
        <Tabs defaultValue="all" className="w-full">
          <TabsList aria-label={`Filter exams, ${theme}`}>
            <TabsTrigger value="all">All</TabsTrigger>
            <TabsTrigger value="drafts">Drafts</TabsTrigger>
            <TabsTrigger value="scheduled">Scheduled</TabsTrigger>
          </TabsList>
          <TabsContent value="all">All</TabsContent>
          <TabsContent value="drafts">Drafts</TabsContent>
          <TabsContent value="scheduled">Scheduled</TabsContent>
        </Tabs>
        <Tabs defaultValue="overview" className="w-full">
          <TabsList variant="underline" aria-label={`Results, ${theme}`}>
            <TabsTrigger value="overview">Overview</TabsTrigger>
            <TabsTrigger value="questions">Questions</TabsTrigger>
            <TabsTrigger value="students">Students</TabsTrigger>
          </TabsList>
          <TabsContent value="overview">Overview</TabsContent>
          <TabsContent value="questions">Questions</TabsContent>
          <TabsContent value="students">Students</TabsContent>
        </Tabs>
      </Sample>

      <Sample title="Card">
        <Card className="w-full">
          <CardHeader>
            <CardTitle>Publish checklist</CardTitle>
            <CardDescription>5 questions · 7 points · 15 minutes</CardDescription>
          </CardHeader>
          <CardContent>Students see only their score after they submit.</CardContent>
          <CardFooter>
            <Button>Publish</Button>
            <Button variant="secondary">Preview</Button>
          </CardFooter>
        </Card>
      </Sample>

      <Sample title="Stat card">
        <StatCard label="Average score" value="71%" trend="+4 pts" isPositive />
        <StatCard label="Attempts this month" value="412" trend="of 1,000" />
      </Sample>

      <Sample title="Usage meter">
        <div className="flex w-full flex-col gap-5">
          <UsageMeter label="Published exams this month" used={8} limit={20} />
          <UsageMeter label="Student attempts this month" used={412} limit={1_000} isHighlighted />
          <div className="max-w-[212px]">
            <UsageMeter
              variant="compact"
              label="Free plan"
              used={412}
              limit={1_000}
              unit="attempts this month"
            />
          </div>
        </div>
      </Sample>

      <Sample title="Empty state">
        <Card className="w-full">
          <EmptyState
            icon={FileText}
            title="No exams yet"
            description="Your exams will be listed here."
          >
            <Button>
              <Plus aria-hidden="true" />
              New exam
            </Button>
          </EmptyState>
        </Card>
      </Sample>

      <Sample title="Table">
        <div className="w-full overflow-hidden rounded-card border">
          <Table label={`Exams, ${theme}`} className="min-w-[520px]">
            <TableHeader>
              <TableRow>
                <TableHead>Exam</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Questions</TableHead>
                <TableHead>Date</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow>
                <TableCell className="font-semibold">Biology quiz</TableCell>
                <TableCell>
                  <Badge variant="success" dot>
                    Live
                  </Badge>
                </TableCell>
                <TableCell className="text-right tabular-nums">15</TableCell>
                <TableCell className="text-foreground-sub">Today</TableCell>
              </TableRow>
              <TableRow>
                <TableCell className="font-semibold">Algebra practice</TableCell>
                <TableCell>
                  <Badge dot>Draft</Badge>
                </TableCell>
                <TableCell className="text-right tabular-nums">8</TableCell>
                <TableCell className="text-foreground-sub">Edited 2 h ago</TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </div>
      </Sample>

      <Sample title="Dialog, menu, tooltip and toast (these open in the page theme)">
        <Dialog>
          <DialogTrigger asChild>
            <Button variant="secondary">Dialog</Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Delete account</DialogTitle>
              <DialogDescription>
                Deletes your exams and all student results. This cannot be undone.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <DialogClose asChild>
                <Button variant="secondary">Cancel</Button>
              </DialogClose>
              <DialogClose asChild>
                <Button variant="danger">Delete account</Button>
              </DialogClose>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="secondary">Menu</Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuItem>
              <Pencil aria-hidden="true" />
              Edit
            </DropdownMenuItem>
            <DropdownMenuItem>
              <Copy aria-hidden="true" />
              Duplicate
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>Sort</DropdownMenuLabel>
            <DropdownMenuRadioGroup value="edited">
              <DropdownMenuRadioItem value="edited">Last edited</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="title">Title</DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="danger">
              <Trash2 aria-hidden="true" />
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon" aria-label="More actions">
              <Ellipsis aria-hidden="true" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>More actions</TooltipContent>
        </Tooltip>

        <Button
          variant="secondary"
          onClick={() => toast('1 minute left', { description: 'Your answers are saved.' })}
        >
          Toast
        </Button>
      </Sample>
    </div>
  );
}

function Sample({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col gap-3">
      <h3 className="text-meta text-muted-foreground">{title}</h3>
      <div className="flex min-w-0 flex-wrap items-center gap-3">{children}</div>
    </section>
  );
}
