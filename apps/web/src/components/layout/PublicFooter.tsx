import Link from 'next/link';
import { APP_NAME, CONTACT_EMAIL } from '@/config';

const LINK = 'flex min-h-11 items-center hover:text-primary-foreground';

export function PublicFooter() {
  return (
    <footer className="bg-navbar text-body font-normal text-navbar-muted">
      <div className="mx-auto flex max-w-public flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-[22px] md:px-8">
        <span className="text-[17px] font-extrabold text-primary-foreground">{APP_NAME}</span>
        <nav aria-label="Footer" className="flex flex-wrap gap-x-[22px]">
          <Link href="/privacy" className={LINK}>
            Privacy
          </Link>
          <Link href="/terms" className={LINK}>
            Terms
          </Link>
          <a href={`mailto:${CONTACT_EMAIL}`} className={LINK}>
            Contact
          </a>
        </nav>
        <span>{`© 2026 ${APP_NAME}`}</span>
      </div>
    </footer>
  );
}
