import type { ReactNode } from 'react';
import { PublicNavbar } from '@/components/layout/PublicNavbar';
import { SkipLink } from '@/components/layout/SkipLink';

export default function PublicLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <SkipLink />
      <PublicNavbar />
      <main
        id="main"
        tabIndex={-1}
        className="mx-auto max-w-[1240px] px-4 py-8 outline-none md:px-8 md:py-14"
      >
        {children}
      </main>
    </>
  );
}
