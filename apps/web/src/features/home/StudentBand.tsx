import Link from 'next/link';
import { messages } from './messages';

const { students } = messages;

export function StudentBand() {
  return (
    <section className="mx-auto max-w-public px-4 pb-20 md:px-8">
      <div className="flex flex-wrap items-center justify-between gap-7 rounded-[24px] bg-navbar px-5 py-7 md:px-12 md:py-11">
        <div className="max-w-[620px]">
          <h2 className="text-[26px] leading-[1.25] font-extrabold tracking-[-0.02em] text-primary-foreground md:text-[30px]">
            {students.title}
          </h2>
          <p className="mt-2.5 text-[16px] leading-[1.6] font-normal text-navbar-sub">
            {students.description}
          </p>
        </div>
        {/* `light` keeps the text dark on amber in both themes. */}
        <Link
          href="/join"
          className="light flex h-[52px] w-full items-center justify-center rounded-full sm:w-auto bg-amber px-[26px] text-[16px] font-bold text-foreground transition-colors duration-150 hover:bg-amber/90"
        >
          {students.action}
        </Link>
      </div>
    </section>
  );
}
