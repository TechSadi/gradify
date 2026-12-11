import { cn } from '@/lib/utils';

interface AvatarProps {
  name: string;
  initials: string;
  /** Set it when the name is written next to the avatar, so it isn't read out twice. */
  isDecorative?: boolean;
  className?: string;
}

/** A teacher's initials, on navy. */
export function Avatar({ name, initials, isDecorative = false, className }: AvatarProps) {
  return (
    <span
      {...(isDecorative ? { 'aria-hidden': true } : { role: 'img', 'aria-label': name })}
      className={cn(
        'flex size-8 shrink-0 items-center justify-center rounded-full bg-sidebar-active text-[12px] font-bold text-accent-on-navy',
        className,
      )}
    >
      {initials}
    </span>
  );
}
