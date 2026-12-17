'use client';

import { googleLinkResponseSchema, type UserDTO, userSchema } from '@gradify/shared';
import { LoaderCircle } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { Button } from '@/components/ui/button';
import { messageOf } from '@/features/auth/formErrors';
import { GoogleMark } from '@/features/auth/GoogleButton';
import { api } from '@/lib/api';
import { updateUser } from '@/lib/auth/session';
import { useAuth } from '@/lib/auth/useAuth';
import { AppearancePicker } from './AppearancePicker';
import { ChangePasswordDialog } from './ChangePasswordDialog';
import { timeAgo } from './dates';
import { leaveFor } from './leavePage';
import { SETTINGS } from './messages';
import { SettingsList, SettingsRow } from './SettingsRow';

/** Google, password, appearance and Sign out of all devices. */
export function SignInCard({ user }: { user: UserDTO }) {
  return (
    <SettingsList>
      <GoogleRow user={user} />
      <PasswordRow user={user} />
      <SettingsRow
        id="appearance"
        title={SETTINGS.appearance.title}
        description={SETTINGS.appearance.description}
      >
        <AppearancePicker user={user} labelledBy="appearance-title" />
      </SettingsRow>
      <SignOutEverywhereRow />
    </SettingsList>
  );
}

/** Runs one action at a time for a button, with a spinner while it runs. */
function useAction() {
  const [busy, setBusy] = useState(false);
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
    } catch (error) {
      toast.error(messageOf(error));
    } finally {
      setBusy(false);
    }
  };
  return { busy, run };
}

function GoogleRow({ user }: { user: UserDTO }) {
  const { busy, run } = useAction();

  // Leaves for Google; the callback brings the teacher back with ?google=linked|taken|error.
  const connect = () =>
    run(async () => {
      const { url } = await api('/api/auth/google/link', {
        method: 'POST',
        schema: googleLinkResponseSchema,
      });
      leaveFor(url);
    });

  const disconnect = () =>
    run(async () => {
      updateUser(await api('/api/auth/google/link', { method: 'DELETE', schema: userSchema }));
      toast.success(SETTINGS.google.disconnected);
    });

  const action = user.googleEmail
    ? // Without a password, Google is the only way in: no Disconnect.
      user.hasPassword && { label: SETTINGS.google.disconnect, onClick: disconnect }
    : { label: SETTINGS.google.connect, onClick: connect };

  return (
    <SettingsRow
      icon={<GoogleMark />}
      title={SETTINGS.google.title}
      description={
        user.googleEmail
          ? SETTINGS.google.connectedAs(user.googleEmail)
          : SETTINGS.google.notConnected
      }
    >
      {action && (
        <Button
          variant="secondary"
          size="sm"
          disabled={busy}
          aria-busy={busy}
          onClick={() => void action.onClick()}
        >
          {busy && <LoaderCircle aria-hidden="true" className="animate-spin" />}
          {action.label}
        </Button>
      )}
    </SettingsRow>
  );
}

function PasswordRow({ user }: { user: UserDTO }) {
  const { busy, run } = useAction();

  // A Google-only account adds a password through the reset link (docs/ARCHITECTURE.md).
  const sendLink = () =>
    run(async () => {
      await api('/api/auth/password/forgot', {
        method: 'POST',
        body: { email: user.email },
        auth: false,
      });
      toast.success(SETTINGS.password.linkSent);
    });

  if (!user.hasPassword) {
    return (
      <SettingsRow title={SETTINGS.password.title} description={SETTINGS.password.none}>
        <Button
          variant="secondary"
          size="sm"
          disabled={busy}
          aria-busy={busy}
          onClick={() => void sendLink()}
        >
          {busy && <LoaderCircle aria-hidden="true" className="animate-spin" />}
          {SETTINGS.password.set}
        </Button>
      </SettingsRow>
    );
  }
  return (
    <SettingsRow
      title={SETTINGS.password.title}
      description={
        user.passwordChangedAt &&
        SETTINGS.password.lastChanged(timeAgo(user.passwordChangedAt, new Date()))
      }
    >
      <ChangePasswordDialog user={user} />
    </SettingsRow>
  );
}

function SignOutEverywhereRow() {
  const { endSession } = useAuth();

  const signOutEverywhere = async () => {
    try {
      await api('/api/auth/signout-all', { method: 'POST' });
    } catch (error) {
      toast.error(messageOf(error));
      throw error;
    }
    endSession('/signin');
  };

  return (
    <SettingsRow title={SETTINGS.signOutAll.title} description={SETTINGS.signOutAll.description}>
      <ConfirmDialog
        trigger={
          <Button variant="secondary" size="sm">
            {SETTINGS.signOutAll.action}
          </Button>
        }
        title={SETTINGS.signOutAll.confirmTitle}
        description={SETTINGS.signOutAll.confirmDescription}
        confirmLabel={SETTINGS.signOutAll.action}
        onConfirm={signOutEverywhere}
      />
    </SettingsRow>
  );
}
