const ROLES = [
  { label: 'Page title 32/700', className: 'text-page-title', sample: 'Good evening' },
  {
    label: 'Question 28/700',
    className: 'text-question',
    sample: 'Which traversal is in order?',
  },
  { label: 'Section heading 20/700', className: 'text-section', sample: 'Score distribution' },
  { label: 'Option 18/500', className: 'text-option', sample: 'Selected answer' },
  { label: 'Card title 16/700', className: 'text-card-title', sample: 'Publish checklist' },
  {
    label: 'Body 14/500',
    className: 'text-body text-foreground-sub',
    sample: 'Students see only their score after they submit.',
  },
  {
    label: 'Label 12/700 caps',
    className: 'text-label uppercase text-foreground-sub',
    sample: 'Multiple choice',
  },
  {
    label: 'Meta 12/500',
    className: 'text-meta text-muted-foreground',
    sample: 'Edited 2 h ago',
  },
  { label: 'Join code 48/800', className: 'text-join-code text-sky-text', sample: '482 913' },
];

export function TypeScale() {
  return (
    <dl className="flex flex-col gap-3">
      {ROLES.map(({ label, className, sample }) => (
        <div key={label} className="flex flex-col gap-x-5 md:flex-row md:items-baseline">
          <dt className="w-[150px] shrink-0 text-meta text-muted-foreground">{label}</dt>
          <dd className={className}>{sample}</dd>
        </div>
      ))}
    </dl>
  );
}
