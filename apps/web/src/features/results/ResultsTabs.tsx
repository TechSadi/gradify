import { TabsList, TabsTrigger } from '@/components/ui/tabs';
import { RESULTS } from './messages';

export const RESULTS_TABS = ['overview', 'questions', 'students'] as const;
export type ResultsTab = (typeof RESULTS_TABS)[number];

/** Overview / Questions / Students, under the header's title. Goes inside Tabs. */
export function ResultsTabs() {
  return (
    <TabsList variant="underline" aria-label={RESULTS.tabsLabel} className="gap-1 border-b-0">
      {RESULTS_TABS.map((tab) => (
        <TabsTrigger
          key={tab}
          value={tab}
          className="text-[14px] text-muted-foreground group-data-[variant=underline]/tabs:px-3.5"
        >
          {RESULTS.tabs[tab]}
        </TabsTrigger>
      ))}
    </TabsList>
  );
}
