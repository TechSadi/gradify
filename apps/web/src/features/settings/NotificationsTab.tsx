import type { UserDTO } from '@gradify/shared';
import { Switch } from '@/components/ui/switch';
import { SETTINGS } from './messages';
import { SettingsList, SettingsRow } from './SettingsRow';

const ROWS = [
  { id: 'notify-results', key: 'notifyResultsReady', copy: SETTINGS.notifications.resultsReady },
  { id: 'notify-import', key: 'notifyImportFinished', copy: SETTINGS.notifications.importFinished },
  { id: 'notify-usage', key: 'notifyUsage80', copy: SETTINGS.notifications.usage },
] as const;

/** The teacher's email choices, read-only until phase 6 sends these emails. */
export function NotificationsTab({ user }: { user: UserDTO }) {
  return (
    <div className="flex flex-col gap-3">
      <p className="text-[13px] text-muted-foreground">{SETTINGS.notifications.note}</p>
      <SettingsList>
        {ROWS.map((row) => (
          <SettingsRow
            key={row.id}
            id={row.id}
            title={row.copy.title}
            description={row.copy.description}
          >
            <Switch
              checked={user[row.key]}
              disabled
              aria-labelledby={`${row.id}-title`}
              aria-describedby={`${row.id}-description`}
            />
          </SettingsRow>
        ))}
      </SettingsList>
    </div>
  );
}
