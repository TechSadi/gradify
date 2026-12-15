import type { ReactNode } from 'react';

interface LegalPageProps {
  title: string;
  children: ReactNode;
}

/** The privacy policy and the terms. */
export function LegalPage({ title, children }: LegalPageProps) {
  return (
    <div className="mx-auto max-w-public px-4 py-8 md:px-8 md:py-14">
      <h1 className="text-center text-page-title-sm md:text-page-title">{title}</h1>
      {children}
    </div>
  );
}
