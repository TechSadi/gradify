import { formatJoinCode, type LiveSession, type SessionCounts } from '@gradify/shared';
import { QrCode } from '@/components/common/QrCode';
import { APP_URL } from '@/config';
import { LIVE } from './messages';

const { join: copy } = LIVE;

/** "gradify.app/join" in production: the address students type, never hard-coded. */
const JOIN_ADDRESS = `${new URL(APP_URL).host}/join`;

interface LiveLobbyProps {
  session: LiveSession;
  counts: SessionCounts;
}

/**
 * The projector view before Start (DESIGN-NOTES 4.7): where to go, the big code, the joined
 * count and the QR code of the join link.
 */
export function LiveLobby({ session, counts }: LiveLobbyProps) {
  return (
    <div className="flex flex-wrap items-center justify-center gap-6 px-4 pt-6 pb-2 md:gap-12 md:px-8 md:pt-12 md:pb-6">
      <div className="max-w-[640px] min-w-0 flex-[1_1_520px]">
        <p className="text-[18px] font-medium break-words text-foreground-sub md:text-[20px]">
          {copy.before} <strong className="font-bold text-foreground">{JOIN_ADDRESS}</strong>{' '}
          {copy.after}
        </p>
        <p className="mt-2.5 mb-4 text-[64px] leading-[1.05] font-extrabold tracking-[0.02em] whitespace-nowrap text-sky-text tabular-nums md:text-[120px]">
          {formatJoinCode(session.joinCode)}
        </p>
        <p className="text-[16px] text-foreground-sub md:text-[18px]">{copy.noAccount}</p>
        <p
          aria-live="polite"
          aria-atomic="true"
          className="mt-8 inline-flex items-center gap-3 rounded-option border bg-card px-[18px] py-3"
        >
          <span
            aria-hidden="true"
            className="size-[9px] shrink-0 rounded-full bg-live-dot ring-4 ring-live-dot/20"
          />
          <strong className="text-[30px] leading-none font-extrabold tracking-[-0.02em] tabular-nums">
            {counts.joined.toLocaleString('en')}
          </strong>{' '}
          <span className="text-[16px] text-foreground-sub">{copy.joined(counts.joined)}</span>
        </p>
      </div>
      <QrCode value={session.joinUrl} label={copy.qr} className="size-[180px] md:size-[240px]" />
    </div>
  );
}
