'use client';

import { type UserDTO, userSchema } from '@gradify/shared';
import { useState } from 'react';
import { Switch } from '@/components/ui/switch';
import { api } from '@/lib/api';
import { updateUser } from '@/lib/auth/session';
import { SHOW_PLANS } from '@/lib/features';
import { SETTINGS } from './messages';
import { SettingsList, SettingsRow } from './SettingsRow';

const ROWS = [
  { id: 'notify-results', key: 'notifyResultsReady', copy: SETTINGS.notifications.resultsReady },
  { id: 'notify-import', key: 'notifyImportFinished', copy: SETTINGS.notifications.importFinished },
  { id: 'notify-usage', key: 'notifyUsage80', copy: SETTINGS.notifications.usage },
] as const;

/** The only email sent so far (step 4.5); the others stay read-only until phase 6. */
const SAVED_KEY = 'notifyImportFinished';

/** The teacher's email choices. */
export function NotificationsTab({ user }: { user: UserDTO }) {
  const rows = ROWS.filter((row) => SHOW_PLANS || row.key !== 'notifyUsage80');
  // Shown at once and put back if the save fails.
  const [importFinished, setImportFinished] = useState(user.notifyImportFinished);
  const [failed, setFailed] = useState(false);

  const save = async (next: boolean) => {
    setImportFinished(next);
    setFailed(false);
    try {
      updateUser(
        await api('/api/users/me', {
          method: 'PATCH',
          body: { notifyImportFinished: next },
          schema: userSchema,
        }),
      );
    } catch {
      setImportFinished(!next);
      setFailed(true);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <p className="text-[13px] text-muted-foreground">
        {SHOW_PLANS ? SETTINGS.notifications.noteWithUsage : SETTINGS.notifications.note}
      </p>
      <SettingsList>
        {rows.map((row) => {
          const isSaved = row.key === SAVED_KEY;
          return (
            <SettingsRow
              key={row.id}
              id={row.id}
              title={row.copy.title}
              description={row.copy.description}
            >
              <Switch
                checked={isSaved ? importFinished : user[row.key]}
                disabled={!isSaved}
                onCheckedChange={isSaved ? (next) => void save(next) : undefined}
                aria-labelledby={`${row.id}-title`}
                aria-describedby={`${row.id}-description`}
              />
            </SettingsRow>
          );
        })}
      </SettingsList>
      <p role="alert" className="text-[13px] font-semibold text-danger-text empty:hidden">
        {failed ? SETTINGS.notifications.failed : ''}
      </p>
    </div>
  );
}
