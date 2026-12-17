'use client';

import { LoaderCircle } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Button } from '@/components/ui/button';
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

interface ConfirmDialogProps {
  /** The button that opens it. Without one, use `open` and `onOpenChange`. */
  trigger?: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  title: string;
  description: string;
  confirmLabel: string;
  /** `danger` for what can't be undone. */
  variant?: 'primary' | 'danger';
  /** What went wrong, above the buttons. */
  error?: ReactNode;
  /** Resolves when done; a rejection keeps the dialog open. */
  onConfirm: () => Promise<void>;
  /** Moves the focus when it closes. By default it goes back to where it was. */
  onCloseAutoFocus?: (event: Event) => void;
}

/** "Are you sure?" with Cancel and one action. */
export function ConfirmDialog({
  trigger,
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  variant = 'primary',
  error,
  onConfirm,
  onCloseAutoFocus,
}: ConfirmDialogProps) {
  const [busy, setBusy] = useState(false);

  const confirm = async () => {
    setBusy(true);
    try {
      await onConfirm();
    } catch {
      // onConfirm has told the teacher what went wrong.
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog {...(open !== undefined && { open })} {...(onOpenChange && { onOpenChange })}>
      {trigger && <DialogTrigger asChild>{trigger}</DialogTrigger>}
      <DialogContent {...(onCloseAutoFocus && { onCloseAutoFocus })}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {error}
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="secondary">Cancel</Button>
          </DialogClose>
          <Button variant={variant} onClick={() => void confirm()} disabled={busy} aria-busy={busy}>
            {busy && <LoaderCircle aria-hidden="true" className="animate-spin" />}
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
