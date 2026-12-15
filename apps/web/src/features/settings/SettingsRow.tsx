import type { ReactNode } from 'react';

interface SettingsRowProps {
  title: ReactNode;
  description?: ReactNode;
  /** Ids for the title and description, so a control on the right can point at them. */
  id?: string;
  icon?: ReactNode;
  /** The row's action, on the right (below on narrow phones). */
  children?: ReactNode;
}

/** One line of a settings list: title and hint on the left, an action on the right. */
export function SettingsRow({ title, description, id, icon, children }: SettingsRowProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-border py-4 [&+&]:border-t">
      <div className="flex min-w-0 items-center gap-3">
        {icon}
        <div className="min-w-0">
          <p id={id && `${id}-title`} className="text-body font-semibold">
            {title}
          </p>
          {description && (
            <p
              id={id && `${id}-description`}
              className="text-[13px] break-words text-muted-foreground"
            >
              {description}
            </p>
          )}
        </div>
      </div>
      {children}
    </div>
  );
}

/** The card that holds settings rows. */
export function SettingsList({ children }: { children: ReactNode }) {
  return <section className="rounded-card border bg-card px-5 py-2 md:px-6">{children}</section>;
}
