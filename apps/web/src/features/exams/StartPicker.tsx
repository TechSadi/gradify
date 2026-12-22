import { Copy, FileUp, type LucideIcon, PencilLine } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { NEW_EXAM } from './messages';

export type Start = 'blank' | 'import' | 'duplicate';

interface StartPickerProps {
  value: Start;
  onChange: (value: Start) => void;
  /** False when there is nothing to duplicate. */
  canDuplicate: boolean;
  labelledBy: string;
}

/** Step 1 of a new exam: three cards, one choice. */
export function StartPicker({ value, onChange, canDuplicate, labelledBy }: StartPickerProps) {
  const { blank, import: importPaper, duplicate } = NEW_EXAM.start;
  return (
    <div role="radiogroup" aria-labelledby={labelledBy} className="grid gap-3.5 md:grid-cols-3">
      <StartOption
        id="blank"
        icon={PencilLine}
        title={blank.title}
        description={blank.description}
        checked={value === 'blank'}
        onSelect={() => onChange('blank')}
      />
      <StartOption
        id="import"
        icon={FileUp}
        title={importPaper.title}
        description={importPaper.description}
        checked={value === 'import'}
        onSelect={() => onChange('import')}
      />
      <StartOption
        id="duplicate"
        icon={Copy}
        title={duplicate.title}
        description={canDuplicate ? duplicate.description : duplicate.none}
        checked={value === 'duplicate'}
        onSelect={() => onChange('duplicate')}
        disabled={!canDuplicate}
      />
    </div>
  );
}

interface StartOptionProps {
  id: string;
  icon: LucideIcon;
  title: string;
  description: string;
  badge?: string;
  checked?: boolean;
  onSelect?: () => void;
  disabled?: boolean;
}

function StartOption({
  id,
  icon: Icon,
  title,
  description,
  badge,
  checked = false,
  onSelect,
  disabled = false,
}: StartOptionProps) {
  const titleId = `start-${id}-title`;
  const descriptionId = `start-${id}-description`;
  return (
    <label
      className={cn(
        'relative flex flex-col gap-2.5 rounded-option p-[18px] transition-colors duration-150 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring has-[:focus-visible]:outline-solid',
        // The padding makes up for the thicker border, so nothing moves.
        checked ? 'border-2 border-sky bg-sky-soft p-[17px]' : 'border bg-card',
        disabled ? 'cursor-not-allowed' : 'cursor-pointer',
        !checked && !disabled && 'hover:bg-surface',
      )}
    >
      <input
        type="radio"
        name="start"
        value={id}
        checked={checked}
        disabled={disabled}
        onChange={() => onSelect?.()}
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        className="sr-only"
      />
      <span className="flex items-start justify-between gap-2">
        <span
          className={cn(
            'flex size-11 items-center justify-center rounded-input',
            disabled ? 'bg-neutral-soft text-muted-foreground' : 'bg-sky-soft text-sky-text',
          )}
        >
          <Icon aria-hidden="true" className="size-[22px]" strokeWidth={1.8} />
        </span>
        {badge && <Badge>{badge}</Badge>}
      </span>
      <span
        id={titleId}
        className={cn('text-[15px] font-bold', disabled && 'text-muted-foreground')}
      >
        {title}
      </span>
      <span
        id={descriptionId}
        className={cn(
          'text-[13px] leading-normal',
          disabled ? 'text-muted-foreground' : 'text-foreground-sub',
        )}
      >
        {description}
      </span>
    </label>
  );
}
