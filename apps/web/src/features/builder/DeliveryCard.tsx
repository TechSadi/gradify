'use client';

import type { Delivery } from '@gradify/shared';
import { Switch } from '@/components/ui/switch';
import { DELIVERY } from './messages';

const MODES = ['live', 'scheduled'] as const satisfies Delivery['mode'][];

interface DeliveryCardProps {
  delivery: Delivery;
  onChange: (changes: Partial<Delivery>) => void;
}

/** How the exam will be given. Publishing starts from these settings. */
export function DeliveryCard({ delivery, onChange }: DeliveryCardProps) {
  return (
    <section
      aria-labelledby="delivery-title"
      className="flex flex-col gap-3.5 rounded-card border bg-card p-5"
    >
      <h2 id="delivery-title" className="text-body font-bold">
        {DELIVERY.title}
      </h2>
      <div
        role="radiogroup"
        aria-label={DELIVERY.mode}
        className="grid grid-cols-2 gap-[3px] rounded-[10px] bg-surface p-[3px]"
      >
        {MODES.map((mode) => (
          <label
            key={mode}
            className="relative flex h-11 cursor-pointer items-center justify-center rounded-[8px] text-[13px] font-semibold text-foreground-sub has-checked:bg-segment-active has-checked:text-foreground has-checked:shadow-segment has-focus-visible:outline-2 has-focus-visible:outline-ring md:h-8"
          >
            <input
              type="radio"
              name="delivery-mode"
              checked={delivery.mode === mode}
              onChange={() => onChange({ mode })}
              className="absolute size-px opacity-0"
            />
            {DELIVERY.modes[mode]}
          </label>
        ))}
      </div>
      <Setting
        id="delivery-shuffle-questions"
        label={DELIVERY.shuffleQuestions}
        checked={delivery.shuffleQuestions}
        onChange={(shuffleQuestions) => onChange({ shuffleQuestions })}
      />
      <Setting
        id="delivery-shuffle-options"
        label={DELIVERY.shuffleOptions}
        checked={delivery.shuffleOptions}
        onChange={(shuffleOptions) => onChange({ shuffleOptions })}
      />
      <Setting
        id="delivery-auto-submit"
        label={DELIVERY.autoSubmit}
        hint={DELIVERY.alwaysOn}
        checked
      />
      <Setting
        id="delivery-late-join"
        label={DELIVERY.allowLateJoin}
        checked={delivery.allowLateJoin}
        onChange={(allowLateJoin) => onChange({ allowLateJoin })}
      />
    </section>
  );
}

interface SettingProps {
  id: string;
  label: string;
  hint?: string;
  checked: boolean;
  /** Without it, the setting can't be changed. */
  onChange?: (checked: boolean) => void;
}

function Setting({ id, label, hint, checked, onChange }: SettingProps) {
  return (
    <div className="flex items-center justify-between gap-3 text-body text-foreground-sub">
      <span>
        <label htmlFor={id}>{label}</label>
        {hint && (
          <span id={`${id}-hint`} className="block text-meta text-muted-foreground">
            {hint}
          </span>
        )}
      </span>
      <Switch
        id={id}
        checked={checked}
        disabled={!onChange}
        {...(onChange && { onCheckedChange: onChange })}
        {...(hint && { 'aria-describedby': `${id}-hint` })}
      />
    </div>
  );
}
