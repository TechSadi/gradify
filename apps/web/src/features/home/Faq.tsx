import { messages } from './messages';

const { faq } = messages;

/** Plain <details>, so it needs no JavaScript. The shared name keeps one open at a time. */
export function Faq() {
  return (
    <section id="faq" className="mx-auto max-w-[924px] px-4 pb-20 md:px-8">
      <h2 className="mb-6 text-center text-[32px] leading-[1.25] font-extrabold tracking-[-0.03em]">
        {faq.title}
      </h2>
      {faq.items.map(({ question, answer }, index) => (
        <details key={question} name="faq" open={index === 0} className="group border-t">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-4 px-1 py-5 text-[17px] font-bold [&::-webkit-details-marker]:hidden">
            <span className="min-w-0 break-words">{question}</span>
            <span
              aria-hidden="true"
              className="text-[22px] leading-none font-medium text-muted-foreground before:content-['+'] group-open:before:content-['−']"
            />
          </summary>
          <p className="mx-1 mb-5 text-[15px] leading-[1.6] font-normal text-foreground-sub">
            {answer}
          </p>
        </details>
      ))}
    </section>
  );
}
