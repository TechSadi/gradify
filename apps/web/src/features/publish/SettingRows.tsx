import type { ReactNode } from 'react';
import { Switch } from '@/components/ui/switch';
import { PUBLISH } from './messages';

/** A card of settings with a line above each. */
export function SettingsSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-card border bg-card px-5 pt-[22px] pb-2 md:px-6">
      <h2 className="mb-1 text-card-title">{title}</h2>
      {children}
    </section>
  );
}

interface SettingRowProps {
  /** The control's id. Its description is `${id}-hint`. */
  id?: string;
  label: string;
  hint: string;
  children: ReactNode;
}

export function SettingRow({ id, label, hint, children }: SettingRowProps) {
  return (
    <div className="flex items-center justify-between gap-[18px] border-t py-3.5">
      <div className="min-w-0">
        {id ? (
          <label htmlFor={id} className="text-body font-semibold">
            {label}
          </label>
        ) : (
          <p className="text-body font-semibold">{label}</p>
        )}
        <p id={id && `${id}-hint`} className="mt-0.5 text-[13px] text-muted-foreground">
          {hint}
        </p>
      </div>
      {children}
    </div>
  );
}

interface SwitchRowProps {
  id: string;
  label: string;
  hint: string;
  checked: boolean;
  /** Without it, the setting is always on. */
  onChange?: (checked: boolean) => void;
}

export function SwitchRow({ id, label, hint, checked, onChange }: SwitchRowProps) {
  return (
    <SettingRow id={id} label={label} hint={hint}>
      <span className="flex shrink-0 items-center gap-2.5">
        {!onChange && <AlwaysOn id={`${id}-fixed`} />}
        <Switch
          id={id}
          checked={checked}
          disabled={!onChange}
          aria-describedby={onChange ? `${id}-hint` : `${id}-hint ${id}-fixed`}
          {...(onChange && { onCheckedChange: onChange })}
        />
      </span>
    </SettingRow>
  );
}

export function AlwaysOn({ id }: { id?: string }) {
  return (
    <span id={id} className="shrink-0 text-[13px] font-semibold text-muted-foreground">
      {PUBLISH.alwaysOn}
    </span>
  );
}
