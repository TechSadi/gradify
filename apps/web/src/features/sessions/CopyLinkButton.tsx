'use client';

import { Check, Copy } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { SESSIONS } from './messages';
import { joinUrlOf } from './sessionDisplay';

const COPIED_MS = 2_000;

/** Copies the session's join link, the way the publish page does. */
export function CopyLinkButton({ joinCode }: { joinCode: string }) {
  const [isCopied, setIsCopied] = useState(false);

  useEffect(() => {
    if (!isCopied) return;
    const timer = setTimeout(() => setIsCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [isCopied]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(joinUrlOf(joinCode));
      setIsCopied(true);
    } catch {
      toast.error(SESSIONS.action.copyFailed);
    }
  };

  // The label stays plain text so browsers name the button by it; a status region inside a
  // button doesn't name it (WCAG 4.1.2). The copy is announced by the region beside it. The
  // wrapper is `relative` so that sr-only (absolute) region stays inside the table's scroll box
  // instead of widening the page.
  return (
    <span className="relative inline-flex">
      <Button
        type="button"
        variant="secondary"
        size="sm"
        onClick={() => void copy()}
        className="md:h-[34px]"
      >
        {isCopied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
        {isCopied ? SESSIONS.action.copied : SESSIONS.action.copyLink}
      </Button>
      <span role="status" className="sr-only">
        {isCopied ? SESSIONS.action.linkCopied : ''}
      </span>
    </span>
  );
}
