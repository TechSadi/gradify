import { MAX_STUDENTS_PER_SESSION, type PublishExamInput } from '@gradify/shared';
import { Controller, type UseFormReturn, useWatch } from 'react-hook-form';
import { SegmentedRadio } from '@/components/common/SegmentedRadio';
import { Input } from '@/components/ui/input';
import { fieldAria, TextField } from '@/features/auth/TextField';
import { PUBLISH } from './messages';
import type { PublishFormInput } from './publishForm';
import { AlwaysOn, SettingRow, SettingsSection, SwitchRow } from './SettingRows';

type PublishForm = UseFormReturn<PublishFormInput, unknown, PublishExamInput>;

const MONITORING_LEVELS = PUBLISH.fairness.levels.map((level) => ({
  ...level,
  describedBy: `publish-monitoring-${level.id}`,
}));

/** Everything the teacher chooses for this session. */
export function PublishSettings({ form }: { form: PublishForm }) {
  return (
    <div className="flex min-w-0 flex-col gap-[18px]">
      <ModeSection form={form} />
      <TimingSection form={form} />
      <FairnessSection form={form} />
      <AccessSection />
    </div>
  );
}

function ModeSection({ form: { control, register, formState } }: { form: PublishForm }) {
  const { mode: copy } = PUBLISH;
  const mode = useWatch({ control, name: 'mode' });
  const { errors } = formState;
  return (
    <section className="rounded-card border bg-card p-5 md:px-6 md:py-[22px]">
      <h2 id="publish-mode" className="mb-3.5 text-card-title">
        {copy.title}
      </h2>
      <Controller
        control={control}
        name="mode"
        render={({ field }) => (
          <SegmentedRadio
            name="publish-mode"
            labelledBy="publish-mode"
            options={copy.options}
            value={field.value}
            onChange={field.onChange}
          />
        )}
      />
      {mode === 'scheduled' ? (
        <>
          <div className="mt-[18px] grid grid-cols-[repeat(auto-fit,minmax(min(100%,210px),1fr))] gap-3.5">
            <TextField
              id="publish-opens"
              type="datetime-local"
              label={copy.opens}
              error={errors.opensAt?.message}
              // Safari gives date fields a width of their own.
              className="appearance-none"
              {...register('opensAt')}
            />
            <TextField
              id="publish-closes"
              type="datetime-local"
              label={copy.closes}
              error={errors.closesAt?.message}
              className="appearance-none"
              {...register('closesAt')}
            />
          </div>
          <p className="mt-2.5 text-[13px] text-muted-foreground">{copy.scheduledHint}</p>
        </>
      ) : (
        <p className="mt-4 text-body text-foreground-sub">{copy.liveHint}</p>
      )}
    </section>
  );
}

function TimingSection({ form: { register, formState } }: { form: PublishForm }) {
  const { timing } = PUBLISH;
  const error = formState.errors.timeLimitSec?.message;
  return (
    <SettingsSection title={timing.title}>
      <SettingRow id="publish-time" label={timing.limit} hint={timing.limitHint}>
        <div className="relative w-[120px] shrink-0">
          <Input
            id="publish-time"
            inputMode="numeric"
            autoComplete="off"
            className="h-11 pr-12 md:h-10"
            {...fieldAria('publish-time', error, 'publish-time-hint publish-time-unit')}
            {...register('timeLimitSec')}
          />
          <span
            id="publish-time-unit"
            className="pointer-events-none absolute inset-y-0 right-3.5 flex items-center text-body text-muted-foreground"
          >
            {timing.minutes}
          </span>
        </div>
      </SettingRow>
      {error && (
        <p id="publish-time-error" className="pb-3.5 text-[13px] text-danger-text">
          {error}
        </p>
      )}
      <SwitchRow
        id="publish-auto-submit"
        label={timing.autoSubmit}
        hint={timing.autoSubmitHint}
        checked
      />
    </SettingsSection>
  );
}

function FairnessSection({
  form: { control, register, setValue, clearErrors, formState },
}: {
  form: PublishForm;
}) {
  const { fairness } = PUBLISH;
  const monitoring = useWatch({ control, name: 'settings.monitoring' });
  return (
    <SettingsSection title={fairness.title}>
      <Controller
        control={control}
        name="settings.shuffleQuestions"
        render={({ field }) => (
          <SwitchRow
            id="publish-shuffle-questions"
            label={fairness.questions}
            hint={fairness.questionsHint}
            checked={field.value}
            onChange={field.onChange}
          />
        )}
      />
      <Controller
        control={control}
        name="settings.shuffleOptions"
        render={({ field }) => (
          <SwitchRow
            id="publish-shuffle-options"
            label={fairness.options}
            hint={fairness.optionsHint}
            checked={field.value}
            onChange={field.onChange}
          />
        )}
      />
      <div className="border-t py-3.5">
        <p id="publish-monitoring" className="text-body font-semibold">
          {fairness.monitoring}
        </p>
        <p className="mt-0.5 mb-3 text-[13px] text-muted-foreground">{fairness.monitoringHint}</p>
        <Controller
          control={control}
          name="settings.monitoring"
          render={({ field }) => (
            <SegmentedRadio
              name="publish-monitoring"
              labelledBy="publish-monitoring"
              options={MONITORING_LEVELS}
              value={field.value}
              onChange={(level) => {
                field.onChange(level);
                if (level === 'strict') return;
                // Its field is hidden, so a mistake in it must not stop the publish.
                setValue('settings.strictAutoSubmitAfter', '');
                clearErrors('settings.strictAutoSubmitAfter');
              }}
            />
          )}
        />
        <ul className="mt-3 flex flex-col gap-1 text-[13px] text-muted-foreground">
          {MONITORING_LEVELS.map(({ id, label, hint, describedBy }) => (
            <li key={id}>
              <span className="font-semibold text-foreground-sub">{label}:</span>{' '}
              <span id={describedBy}>{hint}</span>
            </li>
          ))}
        </ul>
        {monitoring === 'strict' && (
          <div className="mt-3.5 max-w-[320px]">
            <TextField
              id="publish-violations"
              label={fairness.violations}
              inputMode="numeric"
              autoComplete="off"
              placeholder={fairness.never}
              error={formState.errors.settings?.strictAutoSubmitAfter?.message}
              aria-describedby="publish-violations-hint"
              below={
                <p
                  id="publish-violations-hint"
                  className="mt-1.5 text-[13px] text-muted-foreground"
                >
                  {fairness.violationsHint}
                </p>
              }
              {...register('settings.strictAutoSubmitAfter')}
            />
          </div>
        )}
      </div>
    </SettingsSection>
  );
}

function AccessSection() {
  const { access } = PUBLISH;
  return (
    <SettingsSection title={access.title}>
      <SwitchRow id="publish-name" label={access.name} hint={access.nameHint} checked />
      <SettingRow label={access.score} hint={access.scoreHint}>
        <AlwaysOn />
      </SettingRow>
      <SettingRow label={access.maximum} hint={access.maximumHint}>
        <span className="text-body font-bold">{MAX_STUDENTS_PER_SESSION}</span>
      </SettingRow>
    </SettingsSection>
  );
}
