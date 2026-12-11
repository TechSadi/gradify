import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

// tailwind-merge takes an unknown text-* name for a colour and would drop it next to a real
// colour, so the names added in tailwind.config.ts are listed here.
const twMerge = extendTailwindMerge({
  extend: {
    classGroups: {
      'font-size': [
        {
          text: [
            'page-title',
            'page-title-sm',
            'question',
            'question-sm',
            'section',
            'card-title',
            'option',
            'body',
            'label',
            'meta',
            'join-code',
          ],
        },
      ],
      rounded: [{ rounded: ['card', 'option', 'input', 'panel', 'segment'] }],
      shadow: [{ shadow: ['segment', 'popover'] }],
    },
  },
});

/** Joins class names; when two set the same property, the last one wins. */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
