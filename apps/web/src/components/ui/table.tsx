import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

interface TableProps extends ComponentProps<'table'> {
  /** Names the area for screen readers, such as "Exams". */
  label: string;
}

/** Scrolls sideways on small screens while the first column stays in place. */
function Table({ className, label, ...props }: TableProps) {
  return (
    <div
      role="region"
      aria-label={label}
      tabIndex={0}
      className="w-full overflow-x-auto focus-visible:-outline-offset-2"
    >
      <table
        className={cn(
          'w-full border-collapse text-left text-body max-md:[&_tr>:first-child]:sticky max-md:[&_tr>:first-child]:left-0 max-md:[&_tr>:first-child]:bg-inherit',
          className,
        )}
        {...props}
      />
    </div>
  );
}

function TableHeader({ className, ...props }: ComponentProps<'thead'>) {
  return <thead className={cn('[&_tr]:border-t-0 [&_tr]:bg-surface', className)} {...props} />;
}

function TableBody({ className, ...props }: ComponentProps<'tbody'>) {
  return <tbody className={cn('[&_tr]:hover:bg-surface', className)} {...props} />;
}

function TableRow({ className, ...props }: ComponentProps<'tr'>) {
  return (
    <tr className={cn('border-t bg-card transition-colors duration-150', className)} {...props} />
  );
}

function TableHead({ className, ...props }: ComponentProps<'th'>) {
  return (
    <th
      scope="col"
      className={cn(
        'px-3 py-2.5 text-meta font-semibold whitespace-nowrap text-foreground-sub first:pl-[22px] last:pr-[22px]',
        className,
      )}
      {...props}
    />
  );
}

function TableCell({ className, ...props }: ComponentProps<'td'>) {
  return <td className={cn('px-3 py-3.5 first:pl-[22px] last:pr-[22px]', className)} {...props} />;
}

export { Table, TableBody, TableCell, TableHead, TableHeader, TableRow };
