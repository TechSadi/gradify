'use client';

import type { SessionListItem } from '@gradify/shared';
import Link from 'next/link';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { CopyLinkButton } from './CopyLinkButton';
import { SESSIONS } from './messages';
import { RunAgainButton } from './RunAgainButton';
import { codeOf, ctaOf, studentsOf, whenOf } from './sessionDisplay';

const { columns } = SESSIONS;

/** `analytics`: the /analytics index, where every row only links to its results. */
export type SessionsTableVariant = 'sessions' | 'analytics';

interface SessionsTableProps {
  sessions: SessionListItem[];
  variant?: SessionsTableVariant;
}

/**
 * The sessions of one tab (docs/design: StyleCSessions), and the /analytics index with the same
 * styling (DESIGN-NOTES 2.2). Scrolls inside its card on phones.
 */
export function SessionsTable({ sessions, variant = 'sessions' }: SessionsTableProps) {
  const now = new Date();
  return (
    <Table label={SESSIONS.tableLabel} className="min-w-[760px]">
      <TableHeader>
        <TableRow>
          <TableHead>{columns.exam}</TableHead>
          <TableHead>{columns.type}</TableHead>
          <TableHead>{columns.when}</TableHead>
          <TableHead>{columns.code}</TableHead>
          <TableHead>{columns.students}</TableHead>
          <TableHead className="text-right">{columns.actions}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {sessions.map((session) => (
          <SessionRow key={session.id} session={session} now={now} variant={variant} />
        ))}
      </TableBody>
    </Table>
  );
}

interface SessionRowProps {
  session: SessionListItem;
  now: Date;
  variant: SessionsTableVariant;
}

function SessionRow({ session, now, variant }: SessionRowProps) {
  const isAnalytics = variant === 'analytics';
  const cta = isAnalytics
    ? { label: SESSIONS.action.results, href: `/sessions/${session.id}/results` }
    : ctaOf(session);
  const isEnded = session.state === 'ended';
  return (
    <TableRow>
      <TableCell className="max-w-[320px] max-md:max-w-[190px]">
        <p className="font-semibold break-words">{session.examTitle}</p>
        {session.course && (
          <p className="mt-0.5 text-meta break-words text-muted-foreground">{session.course}</p>
        )}
      </TableCell>
      <TableCell>
        <Badge variant={session.mode === 'live' ? 'success' : 'info'}>
          {SESSIONS.type[session.mode]}
        </Badge>
      </TableCell>
      <TableCell className="text-foreground-sub">{whenOf(session, now)}</TableCell>
      <TableCell className="font-bold tracking-[0.04em] whitespace-nowrap tabular-nums">
        {codeOf(session)}
      </TableCell>
      <TableCell className="whitespace-nowrap text-foreground-sub">{studentsOf(session)}</TableCell>
      <TableCell className="text-right">
        <div className="inline-flex gap-2">
          {!isAnalytics &&
            (isEnded ? (
              <RunAgainButton session={session} />
            ) : (
              session.joinCode && <CopyLinkButton joinCode={session.joinCode} />
            ))}
          <Button asChild variant="secondary" size="sm" className="md:h-[34px]">
            <Link href={cta.href}>{cta.label}</Link>
          </Button>
        </div>
      </TableCell>
    </TableRow>
  );
}
