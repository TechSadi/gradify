'use client';

import type { UserDTO } from '@gradify/shared';
import { Switch } from '@/components/ui/switch';
import { SHOW_PLANS } from '@/lib/features';
import { SETTINGS } from './messages';
import { useNotificationChoices } from './notificationSaves';
import { SettingsList, SettingsRow } from './SettingsRow';

const ROWS = [
  { id: 'notify-results', key: 'notifyResultsReady', copy: SETTINGS.notifications.resultsReady },
  { id: 'notify-import', key: 'notifyImportFinished', copy: SETTINGS.notifications.importFinished },
] as const;

/** The teacher's email choices. Each switch saves at once. */
export function NotificationsTab({ user }: { user: UserDTO }) {
  const { isOn, choose, failed } = useNotificationChoices(user);

  return (
    <div className="flex flex-col gap-3">
      {SHOW_PLANS && (
        <p className="text-[13px] text-muted-foreground">{SETTINGS.notifications.usageNote}</p>
      )}
      <SettingsList>
        {ROWS.map((row) => (
          <EmailRow
            key={row.id}
            id={row.id}
            copy={row.copy}
            checked={isOn(row.key)}
            onChange={(next) => choose(row.key, next)}
          />
        ))}
        {SHOW_PLANS && (
          <EmailRow
            id="notify-usage"
            copy={SETTINGS.notifications.usage}
            checked={user.notifyUsage80}
          />
        )}
      </SettingsList>
      <p role="alert" className="text-[13px] font-semibold text-danger-text empty:hidden">
        {failed ? SETTINGS.notifications.failed : ''}
      </p>
    </div>
  );
}

interface EmailRowProps {
  id: string;
  copy: { title: string; description: string };
  checked: boolean;
  /** Without it, the switch is read-only. */
  onChange?: (checked: boolean) => void;
}

function EmailRow({ id, copy, checked, onChange }: EmailRowProps) {
  return (
    <SettingsRow id={id} title={copy.title} description={copy.description} nowrap>
      <Switch
        checked={checked}
        disabled={!onChange}
        onCheckedChange={onChange}
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-description`}
      />
    </SettingsRow>
  );
}
