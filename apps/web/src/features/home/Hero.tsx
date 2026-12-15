import Link from 'next/link';
import { HeroExamCodeField } from '@/components/layout/ExamCodeField';
import { Button } from '@/components/ui/button';
import { DashboardGlimpse } from './DashboardGlimpse';
import { HeroWave } from './HeroWave';
import { messages } from './messages';

const { hero } = messages;

const ACTION = 'h-[54px] w-full text-[16px] md:h-[54px] md:w-auto';

export function Hero() {
  return (
    <section className="mx-auto flex max-w-public flex-col gap-[30px] px-4 pt-16 pb-12 md:gap-14 md:px-8 md:pt-[110px] md:pb-[88px] lg:flex-row lg:items-start">
      <HeroWave />
      <div className="min-w-0 flex-1">
        {/* Narrow until the two columns, so the headline stays clear of the wave. */}
        <h1 className="max-w-[210px] leading-[1.15] font-medium min-[390px]:max-w-[300px] md:max-w-[480px] lg:max-w-none">
          <span className="block text-[23px] md:text-[34px]">{hero.titleLead}</span>{' '}
          <span className="block text-[32px] md:text-[52px]">{hero.title}</span>
        </h1>
        <p className="mt-[22px] max-w-[520px] text-[17px] leading-[1.6] font-normal text-foreground-sub">
          {hero.description}
        </p>
        <div className="mt-[34px] flex flex-wrap gap-3.5">
          <Button asChild className={`${ACTION} px-7 font-bold`}>
            <Link href="/signup">{hero.teacherAction}</Link>
          </Button>
          <Button
            asChild
            variant="secondary"
            className={`${ACTION} border-[1.5px] border-outline bg-transparent px-[26px]`}
          >
            <Link href="/join">{hero.studentAction}</Link>
          </Button>
        </div>
        <div className="mt-[22px] md:hidden">
          <HeroExamCodeField />
        </div>
        <p className="mt-4 text-body font-normal text-muted-foreground">{hero.hint}</p>
      </div>
      {/* Lower below 1280 px, where the narrower wave still dips over the card's corner. */}
      <div className="flex justify-center lg:w-[440px] lg:shrink-0 lg:pt-[220px] xl:pt-[170px]">
        <DashboardGlimpse />
      </div>
    </section>
  );
}
