import { FONT_FALLBACK, fontFor } from './engine';

describe('fontFor', () => {
  it('keeps Plus Jakarta Sans for text it can draw', () => {
    for (const text of [
      'Fatou Ceesay',
      'Data Structures — Quiz 3',
      'Zoë Müller-Señor',
      'Nguyễn Thị Ánh',
      'Ŋaaŋ',
      '"2/n"',
      '',
    ]) {
      expect({ text, font: fontFor(text) }).toEqual({ text, font: undefined });
    }
  });

  it('switches to Noto Sans when a character is missing from Plus Jakarta Sans', () => {
    for (const text of ['Ɔmar Njie', 'kɔrɔ', 'Алексей Иванов', 'Νίκος']) {
      expect({ text, font: fontFor(text) }).toEqual({ text, font: FONT_FALLBACK });
    }
  });
});
