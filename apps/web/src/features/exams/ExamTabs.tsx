import { TabsList, TabsTrigger } from '@/components/ui/tabs';
import { EXAM_TABS, EXAMS } from './messages';

/** All / Drafts / Scheduled / Live / Closed. Goes inside Tabs. */
export function ExamTabs() {
  return (
    <TabsList aria-label={EXAMS.filterLabel}>
      {EXAM_TABS.map(({ id, label }) => (
        <TabsTrigger key={id} value={id}>
          {label}
        </TabsTrigger>
      ))}
    </TabsList>
  );
}
