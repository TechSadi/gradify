import type { LucideIcon } from 'lucide-react';
import type { ReactNode, Ref } from 'react';
import { cn } from '@/lib/utils';

const TONES = {
  neutral: 'bg-neutral-soft text-foreground-sub',
  info: 'bg-info-soft text-info-text',
  amber: 'bg-amber-soft text-amber-text',
  danger: 'bg-danger-soft text-danger-text',
};

interface MessageCardProps {
  icon: LucideIcon;
  tone?: keyof typeof TONES;
  /** Large text above the title, such as "404". */
  code?: string;
  title: string;
  description: string;
  /** Makes the title focusable, for a card that replaces another state on the same page. */
  headingRef?: Ref<HTMLHeadingElement>;
  /** The buttons. */
  children: ReactNode;
}

/** A page that is one message, for the error states. Goes inside a Stage. */
export function MessageCard({
  icon: Icon,
  tone = 'neutral',
  code,
  title,
  description,
  headingRef,
  children,
}: MessageCardProps) {
  return (
    <div className="w-full max-w-[560px] rounded-[24px] bg-card px-5 py-7 text-center shadow-popover md:px-12 md:py-11">
      <span
        className={cn(
          'mx-auto mb-[18px] flex size-16 items-center justify-center rounded-full',
          TONES[tone],
        )}
      >
        <Icon aria-hidden="true" className="size-[30px]" strokeWidth={1.8} />
      </span>
      {code && (
        <p className="mb-2 text-[64px] leading-none font-extrabold tracking-[-0.04em] text-muted-foreground">
          {code}
        </p>
      )}
      <h1
        ref={headingRef}
        tabIndex={headingRef ? -1 : undefined}
        className="text-[24px] leading-tight font-extrabold tracking-[-0.02em] break-words outline-none"
      >
        {title}
      </h1>
      <p className="mt-2.5 mb-[26px] text-[15px] leading-[1.55] break-words text-foreground-sub">
        {description}
      </p>
      <div className="flex flex-wrap justify-center gap-2.5">{children}</div>
    </div>
  );
}
