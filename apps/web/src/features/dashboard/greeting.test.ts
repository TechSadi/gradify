import { describe, expect, it } from 'vitest';
import { formatToday, greetingFor, greetingName } from './greeting';

const at = (hour: number) => new Date(2026, 11, 9, hour, 30);

describe('greetingName', () => {
  it.each([
    ['Dr. Aminata Ndiaye', 'Dr. Ndiaye'],
    ['Dr Aminata Ndiaye', 'Dr Ndiaye'],
    ['Prof. Moussa Sow', 'Prof. Sow'],
    ['Aminata Ndiaye', 'Aminata'],
    ['  Awa  ', 'Awa'],
    ['Dr. Ndiaye', 'Dr. Ndiaye'],
  ])('greets %s as %s', (name, expected) => {
    expect(greetingName(name)).toBe(expected);
  });

  it('has nothing to say for an empty name', () => {
    expect(greetingName('   ')).toBe('');
  });
});

describe('greetingFor', () => {
  it.each([
    [5, 'Good morning, Aminata'],
    [11, 'Good morning, Aminata'],
    [12, 'Good afternoon, Aminata'],
    [17, 'Good afternoon, Aminata'],
    [18, 'Good evening, Aminata'],
    [23, 'Good evening, Aminata'],
    [2, 'Good evening, Aminata'],
  ])('at %i:30 says "%s"', (hour, expected) => {
    expect(greetingFor('Aminata Ndiaye', at(hour))).toBe(expected);
  });

  it('leaves the name out when there is none', () => {
    expect(greetingFor('', at(9))).toBe('Good morning');
  });
});

describe('formatToday', () => {
  it('writes the date as in the mockup', () => {
    expect(formatToday(at(18))).toBe('Wednesday, 9 December');
  });
});
