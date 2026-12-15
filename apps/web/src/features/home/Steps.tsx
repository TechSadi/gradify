import { messages } from './messages';
import { SectionTitle } from './SectionTitle';

const { steps } = messages;

export function Steps() {
  return (
    // The negative margin cancels the page's scroll padding: the section has its own.
    <section id="how" className="-scroll-mt-20 border-y bg-band">
      <div className="mx-auto max-w-public px-4 py-[72px] md:px-8">
        <SectionTitle>{steps.title}</SectionTitle>
        <ol className="mt-11 grid grid-cols-[repeat(auto-fit,minmax(260px,1fr))] gap-6">
          {steps.items.map(({ title, description }, index) => (
            <li key={title} className="rounded-[18px] border bg-card p-[26px]">
              <div
                aria-hidden="true"
                className="flex size-10 items-center justify-center rounded-[12px] bg-sky-soft text-[17px] font-extrabold text-sky-text"
              >
                {index + 1}
              </div>
              <h3 className="mt-[18px] mb-2 text-[19px] leading-[1.26] font-bold">{title}</h3>
              <p className="text-[15px] leading-[1.6] font-normal text-foreground-sub">
                {description}
              </p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
