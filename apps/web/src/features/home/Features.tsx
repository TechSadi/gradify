import { Check, Clock, FileUp, LineChart, ShieldCheck, Shuffle } from 'lucide-react';
import { messages } from './messages';
import { SectionTitle } from './SectionTitle';

const { features } = messages;

const ITEMS = [
  { ...features.import, icon: FileUp },
  { ...features.modes, icon: Clock },
  { ...features.marking, icon: Check },
  { ...features.shuffle, icon: Shuffle },
  { ...features.monitoring, icon: ShieldCheck },
  { ...features.analytics, icon: LineChart },
];

export function Features() {
  return (
    <section id="features" className="mx-auto max-w-public -scroll-mt-20 px-4 py-20 md:px-8">
      <SectionTitle>{features.title}</SectionTitle>
      <p className="mx-auto mt-3 max-w-[640px] text-center text-[17px] leading-[1.6] font-normal text-foreground-sub">
        {features.description}
      </p>
      <ul className="mt-[52px] grid grid-cols-[repeat(auto-fit,minmax(300px,1fr))] gap-x-10 gap-y-9">
        {ITEMS.map(({ title, description, icon: Icon }) => (
          <li key={title} className="flex gap-4">
            <span className="flex size-12 shrink-0 items-center justify-center rounded-option border-[1.5px] border-sky-soft-border text-sky">
              <Icon aria-hidden="true" className="size-[22px]" strokeWidth={1.8} />
            </span>
            <div>
              <h3 className="mt-0.5 mb-1.5 text-[17px] leading-[1.26] font-bold">{title}</h3>
              <p className="text-[15px] leading-[1.6] font-normal text-foreground-sub">
                {description}
              </p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
