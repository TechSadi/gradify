'use client';

import type { ExamDTO } from '@gradify/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { MouseEvent } from 'react';
import { StatusPill } from '@/components/common/StatusPill';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { builderPath, dateOf, modeOf } from '@/features/exams/examDisplay';
import { DASHBOARD } from './messages';

const { columns } = DASHBOARD;

/** The dashboard's exams (docs/design: StyleCDashboard). Scrolls inside its card on phones. */
export function ExamsTable({ exams }: { exams: ExamDTO[] }) {
  const now = new Date();
  return (
    <Table label={DASHBOARD.tableLabel} className="min-w-[760px]">
      <TableHeader>
        <TableRow>
          <TableHead>{columns.exam}</TableHead>
          <TableHead>{columns.mode}</TableHead>
          <TableHead>{columns.status}</TableHead>
          <TableHead className="text-right">{columns.questions}</TableHead>
          <TableHead className="text-right">{columns.attempts}</TableHead>
          <TableHead>{columns.date}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {exams.map((exam) => (
          <ExamRow key={exam.id} exam={exam} now={now} />
        ))}
      </TableBody>
    </Table>
  );
}

function ExamRow({ exam, now }: { exam: ExamDTO; now: Date }) {
  const router = useRouter();
  const href = builderPath(exam.id);

  // The whole row opens the exam with a mouse or a finger; the link serves everybody else.
  const onClick = (event: MouseEvent) => {
    if ((event.target as Element).closest('a') || window.getSelection()?.toString()) return;
    router.push(href);
  };

  const started = exam.status === 'live' || exam.status === 'closed';
  return (
    <TableRow onClick={onClick} className="cursor-pointer">
      <TableCell className="max-w-[320px] max-md:max-w-[190px]">
        <Link href={href} className="font-semibold hover:underline">
          {exam.title}
        </Link>
        {exam.course && <p className="mt-0.5 text-meta text-muted-foreground">{exam.course}</p>}
      </TableCell>
      <TableCell className="whitespace-nowrap text-foreground-sub">{modeOf(exam)}</TableCell>
      <TableCell>
        <StatusPill status={exam.status} />
      </TableCell>
      <TableCell className="text-right text-foreground-sub tabular-nums">
        {exam.questionCount}
      </TableCell>
      <TableCell className="text-right text-foreground-sub tabular-nums">
        {started ? (exam.session?.attemptCount ?? 0) : DASHBOARD.none}
      </TableCell>
      <TableCell className="whitespace-nowrap text-muted-foreground">{dateOf(exam, now)}</TableCell>
    </TableRow>
  );
}
