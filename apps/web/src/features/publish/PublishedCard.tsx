import { formatJoinCode, type PublishResult, type SessionDTO } from '@gradify/shared';
import { Check, Copy } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { formatDateTime } from '@/lib/format';
import { PUBLISH } from './messages';

const { published } = PUBLISH;

function whenOf({ state, opensAt, closesAt }: SessionDTO, now: Date): string {
  if (!opensAt || !closesAt) return published.lobby;
  return state === 'scheduled'
    ? published.opens(formatDateTime(opensAt, now))
    : published.openUntil(formatDateTime(closesAt, now));
}

/** The success state: what students need to join. */
export function PublishedCard({ result: { session, joinUrl, qrSvg } }: { result: PublishResult }) {
  const [isCopied, setIsCopied] = useState(false);
  const ref = useRef<HTMLElement>(null);
  // It replaces the button that had the focus.
  useEffect(() => ref.current?.focus(), []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(joinUrl);
      setIsCopied(true);
    } catch {
      toast.error(published.copyFailed);
    }
  };

  return (
    <section
      ref={ref}
      tabIndex={-1}
      aria-labelledby="published-title"
      className="flex flex-col gap-3.5 rounded-card border bg-card p-5 outline-none"
    >
      <div className="flex items-center gap-2.5">
        <span
          aria-hidden="true"
          className="flex size-8 shrink-0 items-center justify-center rounded-full bg-success-soft text-success-text"
        >
          <Check className="size-4" strokeWidth={2.6} />
        </span>
        <div className="min-w-0">
          <h2 id="published-title" className="text-body font-bold">
            {published.title}
          </h2>
          <p className="text-meta text-muted-foreground">{whenOf(session, new Date())}</p>
        </div>
      </div>
      <div className="rounded-option bg-surface p-4 text-center">
        <p className="text-meta font-semibold text-muted-foreground">{published.code}</p>
        <p className="mt-1 text-[36px] leading-tight font-extrabold tracking-[0.08em]">
          {formatJoinCode(session.joinCode)}
        </p>
      </div>
      <div className="flex items-center gap-2 rounded-input border py-1 pr-1.5 pl-3 text-[13px] text-foreground-sub">
        <span className="min-w-0 flex-1 truncate">{joinUrl.replace(/^https?:\/\//, '')}</span>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => void copy()}
          className="md:h-8"
        >
          {isCopied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
          <span role="status">{isCopied ? published.copied : published.copy}</span>
        </Button>
      </div>
      <div className="flex items-center gap-3.5">
        {/* An image, so the SVG is never inserted into the page as markup. */}
        <Image
          unoptimized
          src={`data:image/svg+xml,${encodeURIComponent(qrSvg)}`}
          alt={published.qr}
          width={96}
          height={96}
          className="shrink-0 rounded-[8px]"
        />
        <p className="text-[13px] text-foreground-sub">{published.share}</p>
      </div>
      <Button asChild variant="secondary" size="lg" className="w-full font-semibold">
        <Link href="/sessions">{published.sessions}</Link>
      </Button>
    </section>
  );
}
