import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import tailwindConfig from '../../tailwind.config';

type Tokens = Map<string, string>;

const css = readFileSync(new URL('./tokens.css', import.meta.url), 'utf8');
const notes = readFileSync(
  new URL('../../../../docs/design/DESIGN-NOTES.md', import.meta.url),
  'utf8',
);

const light = tokensIn(':root,\n.light');
const dark = tokensIn('.dark');

function tokensIn(selector: string): Tokens {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`No "${selector}" block in tokens.css`);
  const block = css.slice(start, css.indexOf('}', start));
  return new Map(
    [...block.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [
      name ?? '',
      (value ?? '').toUpperCase(),
    ]),
  );
}

/** Rows like "| `--card` | `#FFFFFF` | `#1F2735` | … |" in sections 3.1 and 3.2. */
const documented = [
  ...notes.matchAll(/^\| `(--[\w-]+)` \| `(#[0-9A-F]{6})`[^|]*\| `(#[0-9A-F]{6})`/gm),
].map(([, name, lightHex, darkHex]) => ({
  name: name ?? '',
  light: lightHex ?? '',
  dark: darkHex ?? '',
}));

function contrast(a: string, b: string): number {
  const luminance = (hex: string) => {
    const [r = 0, g = 0, b = 0] = [1, 3, 5]
      .map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
      .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

describe('tokens.css', () => {
  it('finds the token tables in DESIGN-NOTES.md', () => {
    // 51 colours in section 3.1 and 9 in 3.2. Fewer means a row no longer parses.
    expect(documented.length).toBeGreaterThanOrEqual(60);
  });

  it.each(documented)('$name matches DESIGN-NOTES.md', ({ name, light: l, dark: d }) => {
    expect({ light: light.get(name), dark: dark.get(name) }).toEqual({ light: l, dark: d });
  });

  it('has no colour that DESIGN-NOTES.md leaves out', () => {
    const names = documented.map(({ name }) => name).sort();
    const colours = (tokens: Tokens) =>
      [...tokens].filter(([, value]) => value.startsWith('#')).map(([name]) => name);
    expect(colours(light).sort()).toEqual(names);
    expect(colours(dark).sort()).toEqual(names);
  });

  it('gives every colour a Tailwind name', () => {
    const wired = JSON.stringify(tailwindConfig.theme?.colors);
    for (const { name } of documented) expect(wired).toContain(`"var(${name})"`);
  });
});

describe.each([
  ['light', light],
  ['dark', dark],
])('contrast in the %s theme', (_, tokens) => {
  const ratio = (a: string, b: string) => contrast(tokens.get(a) ?? '', tokens.get(b) ?? '');

  it.each([
    ['--foreground', '--background'],
    ['--foreground', '--segment-active'],
    ['--foreground', '--input'],
    ['--foreground', '--option-ground'],
    ['--foreground', '--success-soft'],
    ['--foreground-sub', '--background'],
    ['--foreground-sub', '--surface'],
    ['--foreground-sub', '--neutral-soft'],
    ['--foreground', '--band'],
    ['--muted-foreground', '--background'],
    ['--muted-foreground', '--card'],
    ['--muted-foreground', '--input'],
    ['--primary-foreground', '--primary'],
    ['--primary-foreground', '--danger-solid'],
    ['--primary-foreground', '--danger-solid-hover'],
    ['--sky-text', '--background'],
    ['--sky-text', '--card'],
    ['--sky-text', '--sky-soft'],
    ['--amber-text', '--amber-soft'],
    ['--success-text', '--success-soft'],
    ['--warning-text', '--warning-soft'],
    ['--warning-text', '--card'],
    ['--danger-text', '--card'],
    ['--danger-text', '--danger-soft'],
    ['--info-text', '--info-soft'],
    ['--sidebar-foreground', '--sidebar'],
    ['--sidebar-sub', '--sidebar'],
    ['--sidebar-muted', '--sidebar'],
    ['--sidebar-foreground', '--sidebar-card'],
    ['--sidebar-muted', '--sidebar-card'],
    ['--accent-on-navy', '--sidebar-active'],
    ['--navbar-foreground', '--navbar'],
    ['--navbar-sub', '--navbar'],
    ['--navbar-muted', '--navbar'],
    ['--sidebar-active-foreground', '--sidebar-active'],
  ])('%s on %s is readable (4.5:1)', (text, ground) => {
    expect(ratio(text, ground)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(['--background', '--card'])('the focus ring shows on %s (3:1)', (ground) => {
    expect(ratio('--ring', ground)).toBeGreaterThanOrEqual(3);
  });
});
