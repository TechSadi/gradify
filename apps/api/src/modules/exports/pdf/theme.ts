// The PDF report's look: Style C light (docs/design/DESIGN-NOTES.md), on white paper. A PDF has no
// CSS tokens, so the light theme's values are written out here, once.

export const COLORS = {
  foreground: '#253041',
  foregroundSub: '#4A5568',
  muted: '#667085',
  primary: '#2C3648',
  sky: '#1EA7E1',
  skySoft: '#E6F6FC',
  skyText: '#0B6E99',
  border: '#E8E1D4',
  surface: '#F4EFE6',
  optionGround: '#FFFDF9',
  successText: '#047857',
  warningText: '#9A3412',
  dangerText: '#B42318',
  amberText: '#8A5A12',
  white: '#FFFFFF',
} as const;

/** Font sizes in points. */
export const SIZES = {
  wordmark: 13,
  title: 20,
  heading: 13,
  body: 9,
  small: 8,
  caps: 7.5,
  stat: 16,
} as const;

/** A4 portrait, in points. */
export const PAGE = {
  width: 595.28,
  height: 841.89,
  margin: 40,
} as const;

export const CONTENT_WIDTH = PAGE.width - 2 * PAGE.margin;

/** The family name the document uses; its files are in ./fonts. */
export const FONT = 'PlusJakartaSans';
