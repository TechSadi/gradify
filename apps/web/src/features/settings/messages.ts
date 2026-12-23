// Settings copy (docs/design: StyleCAccount). Lines marked "1.7" are not in the mockup and were
// decided in step 1.7 (DESIGN-NOTES 2.2 row 18).

export const SETTINGS = {
  eyebrow: 'Settings',
  title: 'Account settings',
  tabsLabel: 'Settings sections',
  tabs: [
    { id: 'profile', label: 'Profile and sign-in' },
    { id: 'plan', label: 'Plan and usage' },
    { id: 'notifications', label: 'Notifications' },
  ],

  profile: {
    name: 'Full name',
    title: 'Display title',
    email: 'Email',
    school: 'School or university',
    save: 'Save changes',
    saved: 'Changes saved.', // 1.7
  },

  google: {
    title: 'Google',
    connectedAs: (email: string) => `Connected as ${email}`,
    notConnected: 'Not connected', // 1.7
    connect: 'Connect', // 1.7
    disconnect: 'Disconnect',
    disconnected: 'Google is disconnected.', // 1.7
    linked: 'Google is connected.', // 1.7
    taken: 'That Google account is already connected to another account.', // 1.7
    failed: 'We couldn’t connect Google. Try again.', // 1.7
  },

  password: {
    title: 'Password',
    lastChanged: (when: string) => `Last changed ${when}`,
    none: 'No password yet. You sign in with Google.', // 1.7
    change: 'Change password',
    set: 'Set a password', // 1.7
    linkSent: 'We sent you a link to set a password.', // 1.7
    dialogDescription: 'You’ll stay signed in here. Your other devices will be signed out.', // 1.7
    current: 'Current password', // 1.7
    next: 'New password',
    wrong: 'That password isn’t right.', // 1.7
    changed: 'Password changed. You’re signed out on your other devices.', // 1.7
  },

  appearance: {
    title: 'Appearance',
    description: 'Light, dark, or match your device',
    options: [
      { id: 'light', label: 'Light' },
      { id: 'dark', label: 'Dark' },
      { id: 'system', label: 'System' },
    ],
    failed: 'We couldn’t save your appearance. Try again.', // 1.7
  },

  signOutAll: {
    title: 'Sign out of all devices', // 1.7
    description: 'Signs you out everywhere, including this browser.', // 1.7
    action: 'Sign out everywhere', // 1.7
    confirmTitle: 'Sign out of all devices?', // 1.7
    confirmDescription: 'You’ll need to sign in again on every device, this one too.', // 1.7
  },

  deleteAccount: {
    title: 'Delete account',
    description: 'Deletes your exams and all student results. This cannot be undone.',
    action: 'Delete account',
    confirmTitle: 'Delete your account?', // 1.7
    confirmDescription:
      'This deletes your exams, sessions and every student result, for good. You can’t undo it.', // 1.7
    email: 'Type your email to confirm', // 1.7
    password: 'Password', // 1.7
    done: 'Your account was deleted.', // 1.7
  },

  plan: {
    name: 'Free plan',
    active: 'Active',
    resetsOn: (date: string) => `Usage resets on ${date}`,
    pro: 'Pro coming soon',
    published: 'Published exams this month',
    attempts: 'Student attempts this month',
    ocr: 'Scanned pages read (OCR)',
    storage: 'Storage for uploads',
    perSession: (students: string) => ['Up to ', `${students} students`, ' per session'] as const,
    fileSize: (size: string) => ['Files up to ', size, ' each'] as const,
  },

  notifications: {
    // 4.5: only the import email is sent so far.
    note: 'Results emails are coming soon.',
    noteWithUsage: 'Results and usage emails are coming soon.',
    failed: 'We couldn’t save your email choice. Try again.',
    resultsReady: {
      title: 'Results are ready',
      description: 'Email me when a scheduled exam closes',
    },
    importFinished: {
      title: 'Import finished',
      description: 'Email me when a PDF or Word import is ready to review',
    },
    usage: { title: 'Usage limits', description: 'Warn me at 80% of a free-plan limit' },
  },

  cancel: 'Cancel', // 1.7
} as const;

export type SettingsTab = (typeof SETTINGS.tabs)[number]['id'];
