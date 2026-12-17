'use client';

import type { Delivery } from '@gradify/shared';
import { SegmentedRadio } from '@/components/common/SegmentedRadio';
import { Switch } from '@/components/ui/switch';
import { DELIVERY } from './messages';

const MODES = (['live', 'scheduled'] as const).map((id) => ({ id, label: DELIVERY.modes[id] }));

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
      <SegmentedRadio
        isFullWidth
        name="delivery-mode"
        label={DELIVERY.mode}
        options={MODES}
        value={delivery.mode}
        onChange={(mode) => onChange({ mode })}
      />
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
