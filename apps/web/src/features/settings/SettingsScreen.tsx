'use client';

import { GOOGLE_LINK_PARAM, type GoogleLinkResult, type UserDTO } from '@gradify/shared';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { toast } from 'sonner';
import { PageContainer } from '@/components/layout/PageContainer';
import { PageHeader } from '@/components/layout/PageHeader';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAuth } from '@/lib/auth/useAuth';
import { SHOW_PLANS } from '@/lib/features';
import { DangerZone } from './DangerZone';
import { SETTINGS, type SettingsTab } from './messages';
import { NotificationsTab } from './NotificationsTab';
import { PlanTab } from './PlanTab';
import { ProfileCard } from './ProfileCard';
import { SignInCard } from './SignInCard';

const shownTabs = () => SETTINGS.tabs.filter((tab) => SHOW_PLANS || tab.id !== 'plan');
const tabOf = (value: string | null): SettingsTab =>
  shownTabs().find((tab) => tab.id === value)?.id ?? 'profile';

const LINK_RESULTS: Record<GoogleLinkResult, { kind: 'success' | 'error'; text: string }> = {
  linked: { kind: 'success', text: SETTINGS.google.linked },
  taken: { kind: 'error', text: SETTINGS.google.taken },
  error: { kind: 'error', text: SETTINGS.google.failed },
};

/** /settings for the signed-in teacher. The shell renders pages only when signed in. */
export function Settings() {
  const { user } = useAuth();
  return user ? <SettingsScreen user={user} /> : null;
}

/** Account settings (DESIGN-NOTES 2.2 row 18): `?tab=profile|notifications`, plus `plan` (SHOW_PLANS). */
export function SettingsScreen({ user }: { user: UserDTO }) {
  const router = useRouter();
  const params = useSearchParams();
  const tab = tabOf(params.get('tab'));
  useLinkResult(params.get(GOOGLE_LINK_PARAM));

  return (
    <PageContainer width="narrow">
      <PageHeader title={SETTINGS.title} eyebrow={SETTINGS.eyebrow} />
      <Tabs
        value={tab}
        onValueChange={(next) => router.replace(`/settings?tab=${next}`, { scroll: false })}
      >
        <TabsList aria-label={SETTINGS.tabsLabel}>
          {shownTabs().map((item) => (
            <TabsTrigger key={item.id} value={item.id}>
              {item.label}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="profile" className="flex flex-col gap-[22px] pt-[22px]">
          <ProfileCard user={user} />
          <SignInCard user={user} />
          <DangerZone user={user} />
        </TabsContent>
        {SHOW_PLANS && (
          <TabsContent value="plan" className="pt-[22px]">
            <PlanTab />
          </TabsContent>
        )}
        <TabsContent value="notifications" className="pt-[22px]">
          <NotificationsTab user={user} />
        </TabsContent>
      </Tabs>
    </PageContainer>
  );
}

/** Says how linking Google ended (the API's redirect adds ?google=…), then tidies the URL. */
function useLinkResult(value: string | null) {
  const router = useRouter();
  const shown = useRef(false);

  useEffect(() => {
    if (!value || shown.current) return;
    shown.current = true;
    const result = LINK_RESULTS[value as GoogleLinkResult] as
      (typeof LINK_RESULTS)[GoogleLinkResult] | undefined;
    if (result) toast[result.kind](result.text);
    router.replace('/settings?tab=profile', { scroll: false });
  }, [value, router]);
}
