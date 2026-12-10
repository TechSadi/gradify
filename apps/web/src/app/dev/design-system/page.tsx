import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { ThemeToggle } from '@/components/common/ThemeToggle';
import { Toaster } from '@/components/ui/sonner';
import { APP_NAME, IS_PRODUCTION } from '@/config';
import { cn } from '@/lib/utils';
import { Components } from './Components';
import { Swatch } from './Swatch';
import { MAIN_COLOURS, TOKEN_GROUPS } from './tokens';
import { TypeScale } from './TypeScale';

export const metadata: Metadata = { title: 'Design system', robots: { index: false } };

const THEMES = ['light', 'dark'] as const;

const RULES = [
  'Never pure #000 or #FFF backgrounds side by side',
  'Navy for primary buttons and the sidebar; sky blue for selection, links and focus; amber for progress and highlights',
  'Radius: pill buttons, 16 px cards, 14 px answer options',
  '1 px warm borders; shadows only on pop-overs',
  'Spacing on a 4 px grid; cards pad 20–24 px',
  'Answer options at least 62 px tall for phones',
  'Status pairs colour with a label or icon, never colour alone',
  'Theme follows the device setting, with a sun/moon override',
];

/** Living style guide, to compare with the mockup's design system board. */
export default function DesignSystemPage() {
  if (IS_PRODUCTION) notFound();

  return (
    <main className="mx-auto flex max-w-[1432px] flex-col gap-9 px-4 py-8 md:px-14 md:py-12">
      <header className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-[26px] leading-tight font-extrabold tracking-[-0.03em] md:text-[34px]">
            {APP_NAME} design system · Style C
          </h1>
          <p className="mt-2 max-w-[820px] text-[15px] leading-relaxed text-foreground-sub">
            Calm and trustworthy: deep slate-navy for the sidebar and main buttons, a warm cream
            background, sky blue for selection and links, and amber for progress and highlights.
            Matching light and dark themes. Built for shadcn/ui + Tailwind CSS with CSS variables,
            Plus Jakarta Sans and Lucide icons. Every colour below is a token, so the accent can
            change in one place.
          </p>
        </div>
        <ThemeToggle />
      </header>

      <BothThemes title={(theme) => `${theme} theme`}>
        {() => (
          <SwatchGrid>
            {MAIN_COLOURS.map(({ label, token }) => (
              <Swatch key={token} token={token} label={label} />
            ))}
          </SwatchGrid>
        )}
      </BothThemes>

      <div className="grid gap-6 lg:grid-cols-[4fr_3fr]">
        <section>
          <Heading>Type · Plus Jakarta Sans</Heading>
          <TypeScale />
        </section>
        <section>
          <Heading>Rules</Heading>
          <ul className="list-disc pl-[18px] text-body leading-[1.9] text-foreground-sub">
            {RULES.map((rule) => (
              <li key={rule}>{rule}</li>
            ))}
          </ul>
        </section>
      </div>

      <BothThemes title={(theme) => `Components · ${theme}`}>
        {(theme) => (
          <>
            <SelectedAnswer />
            <Components theme={theme} />
          </>
        )}
      </BothThemes>

      <BothThemes title={(theme) => `All tokens · ${theme}`}>
        {() =>
          TOKEN_GROUPS.map(({ title, tokens }) => (
            <section key={title} className="flex flex-col gap-3">
              <h3 className="text-card-title">{title}</h3>
              <SwatchGrid>
                {tokens.map((token) => (
                  <Swatch key={token} token={token} />
                ))}
              </SwatchGrid>
            </section>
          ))
        }
      </BothThemes>

      <Toaster />
    </main>
  );
}

interface BothThemesProps {
  title: (theme: string) => string;
  children: (theme: string) => ReactNode;
}

/** The same content twice, whatever theme the page itself uses. */
function BothThemes({ title, children }: BothThemesProps) {
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      {THEMES.map((theme) => (
        <section
          key={theme}
          className={cn(
            theme,
            'flex min-w-0 flex-col gap-6 rounded-panel border bg-card p-4 text-foreground md:p-6',
          )}
        >
          <Heading className="mb-0">{title(theme)}</Heading>
          {children(theme)}
        </section>
      ))}
    </div>
  );
}

function Heading({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <h2 className={cn('mb-3.5 text-label text-muted-foreground uppercase', className)}>
      {children}
    </h2>
  );
}

function SwatchGrid({ children }: { children: ReactNode }) {
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(140px,1fr))] gap-3">{children}</div>
  );
}

/** From the mockup board. The real answer option is built with the exam screen. */
function SelectedAnswer() {
  return (
    <div className="flex min-h-[62px] items-center gap-4 rounded-option border-[1.5px] border-sky-strong bg-sky-soft px-[18px] py-3 text-option">
      <span className="flex size-[30px] items-center justify-center rounded-[8px] bg-sky-strong text-[13px] font-bold text-primary-foreground">
        B
      </span>
      Selected answer
    </div>
  );
}
