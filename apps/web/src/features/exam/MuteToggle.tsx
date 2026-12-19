'use client';

import { Volume2, VolumeX } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import { isMuted, setMuted, subscribeMuted } from '@/lib/sound';
import { STUDENT_EXAM } from './messages';

/** Turns the one-minute chime off or on, next to the timer (DESIGN-NOTES 8). */
export function MuteToggle() {
  // localStorage only exists in the browser: the server renders the unmuted button.
  const muted = useSyncExternalStore(subscribeMuted, isMuted, () => false);
  const Icon = muted ? VolumeX : Volume2;
  return (
    <button
      type="button"
      aria-pressed={muted}
      aria-label={muted ? STUDENT_EXAM.unmute : STUDENT_EXAM.mute}
      onClick={() => setMuted(!muted)}
      className="flex size-11 shrink-0 items-center justify-center rounded-[11px] border bg-card text-foreground-sub transition-colors duration-150 hover:bg-surface md:size-10"
    >
      <Icon aria-hidden="true" className="size-[17px]" />
    </button>
  );
}
